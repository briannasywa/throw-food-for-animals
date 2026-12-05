-- Zoo Toss 0.19.0: global leaderboard (checked on the server), client error log, and nightly cleanup of
-- abandoned guest accounts. Run once in Supabase → SQL Editor, after 20261202120000_create_saves.sql.
-- Safe to run again.

-- =====================================================================================================
-- 1. Leaderboard
-- Clients never touch the table directly; they read it with get_leaderboard() (SECURITY DEFINER).
-- Since 0.21.0 rows are written only by the game server (api/game.js, service role) from progress it computed
-- itself. submit_score() below was the 0.19–0.20 way for browsers to submit stats; it is kept for reference but
-- nobody may call it any more (see the grants at the end of this section and 20261206090000_server_authoritative.sql).
-- =====================================================================================================
create table if not exists public.leaderboard (
  user_id       uuid        primary key references auth.users (id) on delete cascade,
  name          text        not null check (char_length(name) between 3 and 16),
  catches       bigint      not null default 0 check (catches >= 0),
  best_distance integer     not null default 0 check (best_distance between 0 and 5000),
  rebirths      integer     not null default 0 check (rebirths >= 0),
  achievements  integer     not null default 0 check (achievements between 0 and 100),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.leaderboard is 'Zoo Toss global leaderboard (hard mode). Written only by the game server (service role).';

alter table public.leaderboard enable row level security;
revoke all on public.leaderboard from anon, authenticated;

create index if not exists leaderboard_catches_idx      on public.leaderboard (catches desc);
create index if not exists leaderboard_rebirths_idx     on public.leaderboard (rebirths desc);
create index if not exists leaderboard_achievements_idx on public.leaderboard (achievements desc);

create or replace function public.submit_score(
  p_name text,
  p_catches bigint,
  p_best_distance integer,
  p_rebirths integer,
  p_achievements integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid     uuid := auth.uid();
  prev    public.leaderboard%rowtype;
  had     boolean;
  since   timestamptz;
  secs    double precision;
  v_name  text;
begin
  if uid is null then
    raise exception 'not signed in';
  end if;

  select * into prev from public.leaderboard where user_id = uid;
  had := found;
  if had and prev.updated_at > now() - interval '15 seconds' then
    return; -- rate limit: at most one update per 15 s per player
  end if;

  select coalesce(prev.updated_at, u.created_at) into since from auth.users u where u.id = uid;
  secs := greatest(0, extract(epoch from now() - coalesce(since, now())));

  v_name := btrim(coalesce(p_name, ''));
  if v_name !~ '^[A-Za-z0-9 _.-]{3,16}$' then
    v_name := coalesce(prev.name, 'Player-' || upper(left(replace(uid::text, '-', ''), 4)));
  end if;

  insert into public.leaderboard as l (user_id, name, catches, best_distance, rebirths, achievements, updated_at)
  values (
    uid,
    v_name,
    -- never lower than before; at most ~2 catches per second since the last submission
    least(greatest(coalesce(p_catches, 0), coalesce(prev.catches, 0)), coalesce(prev.catches, 0) + floor(secs * 2)::bigint + 50),
    least(5000, greatest(coalesce(p_best_distance, 0), coalesce(prev.best_distance, 0))),
    -- at most one Rebirth per minute
    least(greatest(coalesce(p_rebirths, 0), coalesce(prev.rebirths, 0)), coalesce(prev.rebirths, 0) + floor(secs / 60)::integer + 1),
    least(100, greatest(coalesce(p_achievements, 0), coalesce(prev.achievements, 0))),
    now()
  )
  on conflict (user_id) do update
    set name = excluded.name,
        catches = excluded.catches,
        best_distance = excluded.best_distance,
        rebirths = excluded.rebirths,
        achievements = excluded.achievements,
        updated_at = now();
end;
$$;

-- Top p_limit players for a board ('catches' | 'rebirths' | 'achievements' | 'distance'),
-- plus the caller's own row (is_me) even when it is not in the top list.
create or replace function public.get_leaderboard(p_board text default 'catches', p_limit integer default 20)
returns table (rank bigint, name text, value bigint, is_me boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with scored as (
    select l.user_id, l.name,
      case p_board
        when 'rebirths'     then l.rebirths::bigint
        when 'achievements' then l.achievements::bigint
        when 'distance'     then l.best_distance::bigint
        else l.catches
      end as value
    from public.leaderboard l
  ),
  ranked as (
    select s.user_id, s.name, s.value, rank() over (order by s.value desc) as rank
    from scored s
    where s.value > 0
  )
  (select r.rank, r.name, r.value, r.user_id = auth.uid() from ranked r
   order by r.rank, r.name
   limit least(greatest(coalesce(p_limit, 20), 1), 50))
  union
  (select r.rank, r.name, r.value, true from ranked r where r.user_id = auth.uid())
  order by 1, 2;
$$;

-- 0.21.0: players can no longer submit stats themselves (the game server writes the leaderboard)
revoke all on function public.submit_score(text, bigint, integer, integer, integer) from public, anon, authenticated;
grant select, insert, update, delete on public.leaderboard to service_role;
revoke all on function public.get_leaderboard(text, integer) from public;
grant execute on function public.get_leaderboard(text, integer) to anon, authenticated;

-- =====================================================================================================
-- 2. Client error log
-- The game reports uncaught errors (max 5 per session). Players can only insert, never read.
-- A trigger drops reports beyond 30 per player per day.
-- =====================================================================================================
create table if not exists public.client_errors (
  id         uuid        primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id    uuid        default auth.uid() references auth.users (id) on delete set null,
  version    text        check (char_length(version) <= 20),
  message    text        not null check (char_length(message) <= 500),
  stack      text        check (char_length(stack) <= 4000),
  url        text        check (char_length(url) <= 300),
  user_agent text        check (char_length(user_agent) <= 300)
);

comment on table public.client_errors is 'Zoo Toss uncaught browser errors. Insert-only for players; read it in the dashboard.';

alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated;
grant insert (version, message, stack, url, user_agent) on public.client_errors to authenticated;

drop policy if exists "client_errors: insert own" on public.client_errors;
create policy "client_errors: insert own" on public.client_errors
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create index if not exists client_errors_user_time_idx on public.client_errors (user_id, created_at desc);

create or replace function public.client_errors_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.client_errors
      where user_id = new.user_id and created_at > now() - interval '1 day') >= 30 then
    return null; -- silently dropped
  end if;
  return new;
end;
$$;

drop trigger if exists client_errors_rate_limit on public.client_errors;
create trigger client_errors_rate_limit
  before insert on public.client_errors
  for each row execute function public.client_errors_rate_limit();

-- =====================================================================================================
-- 3. Nightly cleanup (pg_cron)
-- Every visitor gets an anonymous guest account. Guests created more than 30 days ago whose save has not
-- changed for 30 days are deleted (their saves and leaderboard rows go with them), and error reports
-- older than 30 days are removed. Accounts signed in with a wallet or Google are never touched.
-- =====================================================================================================
create extension if not exists pg_cron;

create or replace function public.zootoss_cleanup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.users u
  where u.is_anonymous
    and u.created_at < now() - interval '30 days'
    and not exists (
      select 1 from public.saves s where s.user_id = u.id and s.updated_at > now() - interval '30 days'
    );
  delete from public.client_errors where created_at < now() - interval '30 days';
end;
$$;

revoke all on function public.zootoss_cleanup() from public, anon, authenticated;

-- Every day at 03:17 UTC (re-running this file updates the same job)
select cron.schedule('zootoss-cleanup', '17 3 * * *', 'select public.zootoss_cleanup()');
