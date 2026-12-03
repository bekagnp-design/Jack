-- KartCoin league v1, part 2 (follows kartcoin_league).
-- 1) Security advisor (lint 0028/0029): the SECURITY DEFINER implementations move to the
--    non-exposed schema kc_private; the API keeps the same RPC names/arguments in public as thin
--    SECURITY INVOKER wrappers. Clients still cannot touch public.kc_results (RLS on, no
--    policies, privileges revoked); only these RPCs reach it.
-- 2) Names: tabs/newlines/unicode spaces become one space before invisible characters are dropped
--    ("Test\tGio" -> "Test Gio", not "TestGio").
-- Note: non-ASCII characters in regular expressions are written as \uXXXX escapes (Postgres ARE).

create schema if not exists kc_private;
revoke all on schema kc_private from public;
grant usage on schema kc_private to anon, authenticated, service_role;

drop function if exists public.kc_submit(uuid, text, text, int, int, int, text, text);
drop function if exists public.kc_team_standings(text);
drop function if exists public.kc_top_players(text, text, int);

-- ---------------------------------------------------------------------------------------------
-- kc_submit: validate + rate limit + insert. Returns {"ok":true,"day":...} or {"ok":false,"error":code}
-- error codes: bad_player bad_team bad_score bad_place bad_finish bad_mode bad_hash bad_name
--              rate_limited (+ retry_after seconds) daily_limit
-- ---------------------------------------------------------------------------------------------
create or replace function kc_private.kc_submit(
  p_player    uuid,
  p_name      text,
  p_team      text,
  p_score     int,
  p_place     int,
  p_finish_ms int,
  p_mode      text default 'quick',
  p_hash      text default null
)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_now   timestamptz := now();
  v_day   date        := (now() at time zone 'utc')::date;
  v_team  text        := upper(btrim(coalesce(p_team, '')));
  v_mode  text        := lower(btrim(coalesce(p_mode, 'quick')));
  v_hash  text        := nullif(btrim(coalesce(p_hash, '')), '');
  v_name  text;
  v_last  timestamptz;
  v_count int;
begin
  if p_player is null then
    return json_build_object('ok', false, 'error', 'bad_player');
  end if;
  if not (v_team = any (array[
      'DOGE','SHIB','PEPE','BONK','WIF','FLOKI','BRETT','POPCAT','MOG','MEW',
      'TURBO','FWOG','NEIRO','PNUT','MOODENG','PENGU','GOAT','NOT','DOGS','FART'])) then
    return json_build_object('ok', false, 'error', 'bad_team');
  end if;
  if p_score is null or p_score < 0 or p_score > 2000 then
    return json_build_object('ok', false, 'error', 'bad_score');
  end if;
  if p_place is null or p_place < 1 or p_place > 8 then
    return json_build_object('ok', false, 'error', 'bad_place');
  end if;
  if p_finish_ms is null or p_finish_ms < 15000 or p_finish_ms > 600000 then
    return json_build_object('ok', false, 'error', 'bad_finish');
  end if;
  if v_mode not in ('quick', 'daily', 'race') then
    return json_build_object('ok', false, 'error', 'bad_mode');
  end if;
  if v_hash is not null and (char_length(v_hash) > 128 or v_hash !~ '^[A-Za-z0-9_:.+/=-]+$') then
    return json_build_object('ok', false, 'error', 'bad_hash');
  end if;

  -- name: any whitespace (tab, newline, unicode spaces) -> one space; then drop control,
  -- zero-width, bidi-override and filler characters; trim; keep at most 20 characters
  v_name := regexp_replace(coalesce(p_name, ''),
              '[\s\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g');
  v_name := regexp_replace(v_name,
              '[\u0001-\u001f\u007f-\u009f\u00ad\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0]',
              '', 'g');
  v_name := btrim(regexp_replace(v_name, ' {2,}', ' ', 'g'));
  v_name := btrim(left(v_name, 20));
  if char_length(v_name) < 1 then
    return json_build_object('ok', false, 'error', 'bad_name');
  end if;

  -- serialise submissions of one player so parallel calls cannot slip past the limits
  perform pg_advisory_xact_lock(hashtextextended('kc_submit:' || p_player::text, 0));

  select max(r.created_at) into v_last
    from public.kc_results r
   where r.player_id = p_player;
  if v_last is not null and v_now - v_last < interval '20 seconds' then
    return json_build_object('ok', false, 'error', 'rate_limited',
      'retry_after', greatest(1, ceil(20 - extract(epoch from (v_now - v_last))))::int);
  end if;

  select count(*) into v_count
    from public.kc_results r
   where r.player_id = p_player
     and r.created_at >= (v_day::timestamp at time zone 'utc');
  if v_count >= 80 then
    return json_build_object('ok', false, 'error', 'daily_limit');
  end if;

  insert into public.kc_results
    (created_at, day, player_id, player_name, team, score, place, finish_ms, mode, replay_hash)
  values
    (v_now, v_day, p_player, v_name, v_team, p_score, p_place, p_finish_ms, v_mode, v_hash);

  return json_build_object('ok', true, 'day', v_day);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- kc_team_standings('day' | 'week'): points = sum of scores, players = distinct racers,
-- races = results. 'day' = today (UTC), 'week' = the last 7 UTC days including today.
-- Any other period returns no rows.
-- ---------------------------------------------------------------------------------------------
create or replace function kc_private.kc_team_standings(p_period text default 'day')
returns table (team text, points bigint, players bigint, races bigint)
language sql
stable
security definer
set search_path = public
as $$
  with b as (
    select (now() at time zone 'utc')::date as today,
           lower(btrim(coalesce(p_period, ''))) as period
  )
  select r.team,
         sum(r.score)::bigint                as points,
         count(distinct r.player_id)::bigint as players,
         count(*)::bigint                    as races
    from public.kc_results r
   cross join b
   where b.period in ('day', 'week')
     and r.day >= case when b.period = 'week' then b.today - 6 else b.today end
     and r.day <= b.today
   group by r.team
   order by points desc, races desc, r.team asc;
$$;

-- ---------------------------------------------------------------------------------------------
-- kc_top_players(period, team?, limit): best score per player in the period (optionally only
-- results for one team). name = the player's latest name, team = the team of the best result.
-- limit is clamped to 1..50. Player ids are never returned.
-- ---------------------------------------------------------------------------------------------
create or replace function kc_private.kc_top_players(
  p_period text default 'day',
  p_team   text default null,
  p_limit  int  default 20
)
returns table (name text, team text, best int, races bigint)
language sql
stable
security definer
set search_path = public
as $$
  with b as (
    select (now() at time zone 'utc')::date as today,
           lower(btrim(coalesce(p_period, ''))) as period,
           nullif(upper(btrim(coalesce(p_team, ''))), '') as team
  ),
  f as (
    select r.player_id, r.team, r.score, r.created_at
      from public.kc_results r
     cross join b
     where b.period in ('day', 'week')
       and r.day >= case when b.period = 'week' then b.today - 6 else b.today end
       and r.day <= b.today
       and (b.team is null or r.team = b.team)
  ),
  agg as (
    select f.player_id, count(*)::bigint as races
      from f
     group by f.player_id
  ),
  best as (
    select distinct on (f.player_id) f.player_id, f.team, f.score, f.created_at
      from f
     order by f.player_id, f.score desc, f.created_at asc
  )
  select ln.player_name as name, bt.team, bt.score as best, a.races
    from best bt
    join agg a on a.player_id = bt.player_id
    cross join lateral (
      select r2.player_name
        from public.kc_results r2
       where r2.player_id = bt.player_id
       order by r2.created_at desc
       limit 1
    ) ln
   order by bt.score desc, bt.created_at asc
   limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

-- ---------------------------------------------------------------------------------------------
-- public API: same names and arguments as before (POST /rest/v1/rpc/kc_*), SECURITY INVOKER
-- ---------------------------------------------------------------------------------------------
create or replace function public.kc_submit(
  p_player    uuid,
  p_name      text,
  p_team      text,
  p_score     int,
  p_place     int,
  p_finish_ms int,
  p_mode      text default 'quick',
  p_hash      text default null
)
returns json
language sql
volatile
security invoker
set search_path = public
as $$
  select kc_private.kc_submit(p_player, p_name, p_team, p_score, p_place, p_finish_ms, p_mode, p_hash);
$$;

create or replace function public.kc_team_standings(p_period text default 'day')
returns table (team text, points bigint, players bigint, races bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select s.team, s.points, s.players, s.races from kc_private.kc_team_standings(p_period) s;
$$;

create or replace function public.kc_top_players(
  p_period text default 'day',
  p_team   text default null,
  p_limit  int  default 20
)
returns table (name text, team text, best int, races bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select t.name, t.team, t.best, t.races from kc_private.kc_top_players(p_period, p_team, p_limit) t;
$$;

-- ---------------------------------------------------------------------------------------------
-- privileges: only the RPCs, only for the API roles
-- ---------------------------------------------------------------------------------------------
revoke all on function kc_private.kc_submit(uuid, text, text, int, int, int, text, text) from public, anon, authenticated;
revoke all on function kc_private.kc_team_standings(text)                                from public, anon, authenticated;
revoke all on function kc_private.kc_top_players(text, text, int)                        from public, anon, authenticated;
revoke all on function public.kc_submit(uuid, text, text, int, int, int, text, text)     from public, anon, authenticated;
revoke all on function public.kc_team_standings(text)                                    from public, anon, authenticated;
revoke all on function public.kc_top_players(text, text, int)                            from public, anon, authenticated;

grant execute on function kc_private.kc_submit(uuid, text, text, int, int, int, text, text) to anon, authenticated, service_role;
grant execute on function kc_private.kc_team_standings(text)                                to anon, authenticated, service_role;
grant execute on function kc_private.kc_top_players(text, text, int)                        to anon, authenticated, service_role;
grant execute on function public.kc_submit(uuid, text, text, int, int, int, text, text)     to anon, authenticated, service_role;
grant execute on function public.kc_team_standings(text)                                    to anon, authenticated, service_role;
grant execute on function public.kc_top_players(text, text, int)                            to anon, authenticated, service_role;
