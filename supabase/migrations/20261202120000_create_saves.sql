-- Zoo Toss cloud save (game 0.17.0; since 0.21.0 written only by the game server)
-- One row per player per difficulty mode. `data` is the save JSON (GameState.toSaveData()).
--
-- 0.17.0–0.20.x let players read and write their own rows from the browser. Since 0.21.0 only the game server
-- (api/game.js, service role) touches this table (see 20261206090000_server_authoritative.sql).
-- This file now creates the table locked down too, so running it again never reopens browser access.
--
-- Run once in Supabase → SQL Editor. Safe to run again.

create table if not exists public.saves (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  mode       text        not null check (mode in ('easy', 'hard')),
  data       jsonb       not null check (pg_column_size(data) < 262144), -- 256 KB cap against abuse
  updated_at timestamptz not null default now(),
  primary key (user_id, mode)
);

comment on table public.saves is
  'Zoo Toss save games, one per player per mode. Written only by the game server (api/game.js, service role); '
  'every save is signed by the server. Players have no access.';

-- RLS on with no policies: players (anon / authenticated) cannot read or write any row. The game server uses the
-- service-role key, which bypasses RLS.
alter table public.saves enable row level security;
revoke all on public.saves from public, anon, authenticated;
grant select, insert, update, delete on public.saves to service_role;
drop policy if exists "saves: read own"   on public.saves;
drop policy if exists "saves: insert own" on public.saves;
drop policy if exists "saves: update own" on public.saves;
drop policy if exists "saves: delete own" on public.saves;

-- updated_at is always set by the database. The game server also uses it as the row version: a save only goes
-- through if the row was not written since it was loaded (no lost updates when two requests race).
create or replace function public.saves_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists saves_touch_updated_at on public.saves;
create trigger saves_touch_updated_at
  before insert or update on public.saves
  for each row execute function public.saves_touch_updated_at();
