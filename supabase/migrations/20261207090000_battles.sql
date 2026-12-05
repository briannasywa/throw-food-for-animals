-- Zoo Toss 0.22.0: async animal battles.
--
-- Each player has a defense team (up to 3 animals, id + mutation only) that other players fight. The game server
-- (api/game.js, service role) writes the rows after loading, battling, changing the team or the name, and picks
-- opponents with a similar trophy count. Players never touch the table; they only read the trophy leaderboard
-- through get_battle_leaderboard().
--
-- Run once in Supabase → SQL Editor, after 20261206090000_server_authoritative.sql. Safe to run again.
-- Until it runs, battles still work against wild (bot) teams and the Trophies board says it is not set up.

create table if not exists public.battle_teams (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  name       text        not null check (char_length(name) between 3 and 16),
  trophies   integer     not null default 0 check (trophies between 0 and 100000),
  team       jsonb       not null check (
               jsonb_typeof(team) = 'array' and jsonb_array_length(team) between 1 and 3 and pg_column_size(team) < 2048
             ),
  updated_at timestamptz not null default now()
);

comment on table public.battle_teams is
  'Zoo Toss battle defense teams. Written only by the game server (service role); read by players only through get_battle_leaderboard().';

alter table public.battle_teams enable row level security;
revoke all on public.battle_teams from public, anon, authenticated;
grant select, insert, update, delete on public.battle_teams to service_role;

create index if not exists battle_teams_trophies_idx on public.battle_teams (trophies desc);

-- Top p_limit players by trophies, plus the caller's own row (is_me) even when it is not in the top list.
-- Same columns as get_leaderboard(), so the game shows both the same way.
create or replace function public.get_battle_leaderboard(p_limit integer default 20)
returns table (rank bigint, name text, value bigint, is_me boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with ranked as (
    select b.user_id, b.name, b.trophies::bigint as value, rank() over (order by b.trophies desc) as rank
    from public.battle_teams b
    where b.trophies > 0
  )
  (select r.rank, r.name, r.value, r.user_id = auth.uid() from ranked r
   order by r.rank, r.name
   limit least(greatest(coalesce(p_limit, 20), 1), 50))
  union
  (select r.rank, r.name, r.value, true from ranked r where r.user_id = auth.uid())
  order by 1, 2;
$$;

revoke all on function public.get_battle_leaderboard(integer) from public;
grant execute on function public.get_battle_leaderboard(integer) to anon, authenticated;
