-- KartCoin league v1, part 3 (follows kartcoin_league_private_impl): abuse hardening.
-- 1) Limits that do not depend on the client-chosen player id (anyone can send a fresh uuid):
--    per client IP (hashed, from the API gateway's request headers) and global per UTC day.
--    Hitting one returns {"ok":false,"error":"busy","retry_after":s}. The per-player limits stay.
-- 2) kc_top_players picks the top N first, then looks up the N latest names (was: one name
--    lookup per distinct player of the period before the LIMIT).
-- 3) Names: more invisible characters are dropped (U+034F, U+17B4/5, U+FFFC, tag characters),
--    and a name needs at least one letter or digit.
-- 4) The SECURITY DEFINER functions run with an empty search_path (every table reference is
--    schema-qualified; builtins come from pg_catalog). Future league migrations must keep their
--    explicit revoke/grant lines: the project's default privileges still auto-grant new objects
--    in public to anon.
-- Honest limit: v1 still trusts the client inside these bounds (no auth, no replay check).

alter table public.kc_results add column if not exists client_key text;
create index if not exists kc_results_client_created_idx
  on public.kc_results (client_key, created_at) where client_key is not null;

-- ---------------------------------------------------------------------------------------------
-- kc_submit
-- error codes: bad_player bad_team bad_score bad_place bad_finish bad_mode bad_hash bad_name
--              rate_limited (+ retry_after) daily_limit busy (+ retry_after)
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
set search_path = ''
as $$
declare
  -- limits
  c_ip_per_min     constant int := 10;     -- results per client IP per minute
  c_ip_per_day     constant int := 300;    -- results per client IP per UTC day
  c_ip_players     constant int := 20;     -- distinct player ids per client IP per UTC day
  c_day_total      constant int := 20000;  -- all results per UTC day
  c_day_team       constant int := 4000;   -- results per team per UTC day

  v_now   timestamptz := now();
  v_day   date        := (now() at time zone 'utc')::date;
  v_day0  timestamptz := ((now() at time zone 'utc')::date)::timestamp at time zone 'utc';
  v_team  text        := upper(btrim(coalesce(p_team, '')));
  v_mode  text        := lower(btrim(coalesce(p_mode, 'quick')));
  v_hash  text        := nullif(btrim(coalesce(p_hash, '')), '');
  v_hdrs  json;
  v_ip    text;
  v_key   text;
  v_name  text;
  v_last  timestamptz;
  v_count int;
  -- character classes built with chr() (code points in decimal) so the source stays ASCII:
  -- whitespace: [:space:], U+0085, U+00A0, U+1680, U+2000-200A, U+2028, U+2029, U+202F, U+205F, U+3000
  v_ws    text := '[[:space:]' || chr(133) || chr(160) || chr(5760) || chr(8192) || '-' || chr(8202)
                  || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || ']+';
  -- invisible: C0/C1 controls, U+00AD, U+034F, U+115F, U+1160, U+17B4, U+17B5, U+180E,
  -- U+200B-200F, U+202A-202E, U+2060-206F, U+3164, U+FEFF, U+FFA0, U+FFFC, U+E0000-E007F
  v_inv   text := '[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || chr(173)
                  || chr(847) || chr(4447) || chr(4448) || chr(6068) || chr(6069) || chr(6158)
                  || chr(8203) || '-' || chr(8207) || chr(8234) || '-' || chr(8238)
                  || chr(8288) || '-' || chr(8303) || chr(12644) || chr(65279) || chr(65440)
                  || chr(65532) || chr(917504) || '-' || chr(917631) || ']';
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

  -- name: whitespace -> one space; drop control / zero-width / bidi / filler / tag characters;
  -- trim; at most 20 characters; at least one letter or digit
  v_name := regexp_replace(coalesce(p_name, ''), v_ws, ' ', 'g');
  v_name := regexp_replace(v_name, v_inv, '', 'g');
  v_name := btrim(regexp_replace(v_name, ' {2,}', ' ', 'g'));
  v_name := btrim(left(v_name, 20));
  if char_length(v_name) < 1 or v_name !~ '[[:alnum:]]' then
    return json_build_object('ok', false, 'error', 'bad_name');
  end if;

  -- client IP from the API gateway (Cloudflare header first: clients cannot set it through
  -- the gateway). Only a hash is stored. No header (direct SQL / service role): no IP limits.
  begin
    v_hdrs := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_hdrs := null;
  end;
  v_ip := nullif(btrim(coalesce(
            v_hdrs ->> 'cf-connecting-ip',
            v_hdrs ->> 'x-real-ip',
            split_part(coalesce(v_hdrs ->> 'x-forwarded-for', ''), ',', 1))), '');
  if v_ip is not null then
    v_key := md5('kc-ip:' || v_ip);
  end if;

  -- per client IP (serialised per IP, then per player: always in this order)
  if v_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kc_submit_ip:' || v_key, 0));
    select count(*) into v_count
      from public.kc_results r
     where r.client_key = v_key and r.created_at > v_now - interval '1 minute';
    if v_count >= c_ip_per_min then
      return json_build_object('ok', false, 'error', 'busy', 'retry_after', 60);
    end if;
    select count(*) into v_count
      from public.kc_results r
     where r.client_key = v_key and r.created_at >= v_day0;
    if v_count >= c_ip_per_day then
      return json_build_object('ok', false, 'error', 'busy',
        'retry_after', greatest(60, ceil(extract(epoch from (v_day0 + interval '1 day' - v_now))))::int);
    end if;
    if not exists (select 1 from public.kc_results r
                    where r.client_key = v_key and r.created_at >= v_day0 and r.player_id = p_player) then
      select count(distinct r.player_id) into v_count
        from public.kc_results r
       where r.client_key = v_key and r.created_at >= v_day0;
      if v_count >= c_ip_players then
        return json_build_object('ok', false, 'error', 'busy',
          'retry_after', greatest(60, ceil(extract(epoch from (v_day0 + interval '1 day' - v_now))))::int);
      end if;
    end if;
  end if;

  -- global caps per UTC day (bounded table growth and bounded board reads)
  select count(*) into v_count from public.kc_results r where r.day = v_day;
  if v_count >= c_day_total then
    return json_build_object('ok', false, 'error', 'busy', 'retry_after', 600);
  end if;
  select count(*) into v_count from public.kc_results r where r.day = v_day and r.team = v_team;
  if v_count >= c_day_team then
    return json_build_object('ok', false, 'error', 'busy', 'retry_after', 600);
  end if;

  -- per player (as before)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kc_submit:' || p_player::text, 0));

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
     and r.created_at >= v_day0;
  if v_count >= 80 then
    return json_build_object('ok', false, 'error', 'daily_limit');
  end if;

  insert into public.kc_results
    (created_at, day, player_id, player_name, team, score, place, finish_ms, mode, replay_hash, client_key)
  values
    (v_now, v_day, p_player, v_name, v_team, p_score, p_place, p_finish_ms, v_mode, v_hash, v_key);

  return json_build_object('ok', true, 'day', v_day);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- kc_team_standings (unchanged logic, empty search_path)
-- ---------------------------------------------------------------------------------------------
create or replace function kc_private.kc_team_standings(p_period text default 'day')
returns table (team text, points bigint, players bigint, races bigint)
language sql
stable
security definer
set search_path = ''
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
-- kc_top_players: top N best results first, then the latest name of only those N players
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
set search_path = ''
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
  best as (
    select distinct on (f.player_id) f.player_id, f.team, f.score, f.created_at,
           count(*) over (partition by f.player_id)::bigint as races
      from f
     order by f.player_id, f.score desc, f.created_at asc
  ),
  topn as (
    select bt.player_id, bt.team, bt.score, bt.created_at, bt.races
      from best bt
     order by bt.score desc, bt.created_at asc
     limit least(greatest(coalesce(p_limit, 20), 1), 50)
  )
  select ln.player_name as name, t.team, t.score as best, t.races
    from topn t
    cross join lateral (
      select r2.player_name
        from public.kc_results r2
       where r2.player_id = t.player_id
       order by r2.created_at desc
       limit 1
    ) ln
   order by t.score desc, t.created_at asc;
$$;

-- privileges are kept by create or replace; restated for clarity
revoke all on function kc_private.kc_submit(uuid, text, text, int, int, int, text, text) from public, anon, authenticated;
revoke all on function kc_private.kc_team_standings(text)                                from public, anon, authenticated;
revoke all on function kc_private.kc_top_players(text, text, int)                        from public, anon, authenticated;
grant execute on function kc_private.kc_submit(uuid, text, text, int, int, int, text, text) to anon, authenticated, service_role;
grant execute on function kc_private.kc_team_standings(text)                                to anon, authenticated, service_role;
grant execute on function kc_private.kc_top_players(text, text, int)                        to anon, authenticated, service_role;
