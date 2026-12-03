-- KartCoin league v1 (SITE.md "Backend"). Every meme coin is a team; a finished race adds its
-- score to the player's team for the UTC day. Clients never touch kc_results directly: RLS is on
-- with NO policies and table privileges are revoked from anon/authenticated. All access goes
-- through the three SECURITY DEFINER RPCs below (search_path pinned to public).
-- Honest limit: v1 trusts the client inside these bounds; replay verification comes later
-- (replay_hash is stored for that).
-- Note: non-ASCII characters in regular expressions are written as \uXXXX escapes (Postgres ARE).

create table if not exists public.kc_results (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  day         date not null,
  player_id   uuid not null,
  player_name text not null,
  team        text not null,
  score       int  not null,
  place       int  not null,
  finish_ms   int  not null,
  mode        text not null default 'quick',
  replay_hash text,
  constraint kc_results_team_chk check (team = any (array[
    'DOGE','SHIB','PEPE','BONK','WIF','FLOKI','BRETT','POPCAT','MOG','MEW',
    'TURBO','FWOG','NEIRO','PNUT','MOODENG','PENGU','GOAT','NOT','DOGS','FART'])),
  constraint kc_results_score_chk  check (score between 0 and 2000),
  constraint kc_results_place_chk  check (place between 1 and 8),
  constraint kc_results_finish_chk check (finish_ms between 15000 and 600000),
  constraint kc_results_name_chk   check (char_length(player_name) between 1 and 20),
  constraint kc_results_mode_chk   check (mode in ('quick', 'daily', 'race')),
  constraint kc_results_hash_chk   check (replay_hash is null or char_length(replay_hash) <= 128)
);

comment on table public.kc_results is
  'KartCoin league race results. RLS on, no policies: read/write only via kc_submit / kc_team_standings / kc_top_players.';

create index if not exists kc_results_day_team_idx on public.kc_results (day, team);
create index if not exists kc_results_player_created_idx on public.kc_results (player_id, created_at);

alter table public.kc_results enable row level security;
revoke all on table public.kc_results from public, anon, authenticated;
revoke all on sequence public.kc_results_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- kc_submit: validate + rate limit + insert. Returns {"ok":true,"day":...} or {"ok":false,"error":code}
-- error codes: bad_player bad_team bad_score bad_place bad_finish bad_mode bad_hash bad_name
--              rate_limited (+ retry_after seconds) daily_limit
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

  -- name: drop control / zero-width / bidi-override characters, collapse whitespace,
  -- trim, keep at most 20 characters
  v_name := regexp_replace(coalesce(p_name, ''),
              '[\u0001-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]', '', 'g');
  v_name := btrim(regexp_replace(v_name, '\s+', ' ', 'g'));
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
create or replace function public.kc_team_standings(p_period text default 'day')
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
         sum(r.score)::bigint               as points,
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
create or replace function public.kc_top_players(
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
-- privileges: only the RPCs, only for the API roles
-- ---------------------------------------------------------------------------------------------
revoke all on function public.kc_submit(uuid, text, text, int, int, int, text, text) from public, anon, authenticated;
revoke all on function public.kc_team_standings(text)                                from public, anon, authenticated;
revoke all on function public.kc_top_players(text, text, int)                        from public, anon, authenticated;

grant execute on function public.kc_submit(uuid, text, text, int, int, int, text, text) to anon, authenticated;
grant execute on function public.kc_team_standings(text)                                to anon, authenticated;
grant execute on function public.kc_top_players(text, text, int)                        to anon, authenticated;
