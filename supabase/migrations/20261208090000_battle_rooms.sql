-- Zoo Toss 0.26.0: friend battles (rooms with a PIN).
--
-- A player creates a room and gets a 6-digit PIN; a friend joins with that PIN and the two play a turn-based battle
-- in real time, with chat and stickers. The whole room (teams, battle state, picked moves, chat) lives in one row.
-- Only the game server (api/game.js, service role) reads and writes it: players never touch the table, so they cannot
-- read the other player's pick or change the battle.
--
-- Run once in Supabase → SQL Editor, after 20261207090000_battles.sql. Safe to run again.
-- Until it runs, "Play with a friend" answers that friend battles are not set up; everything else keeps working.

create table if not exists public.battle_rooms (
  pin        text        primary key check (pin ~ '^[0-9]{6}$'),
  host_id    uuid        not null references auth.users (id) on delete cascade,
  guest_id   uuid        references auth.users (id) on delete cascade,
  data       jsonb       not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 65536),
  -- Row version: the server only writes when the version is still the one it loaded (two players write the same room).
  version    integer     not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.battle_rooms is
  'Zoo Toss friend battle rooms (PIN). Read and written only by the game server (service role).';

alter table public.battle_rooms enable row level security;
revoke all on public.battle_rooms from public, anon, authenticated;
grant select, insert, update, delete on public.battle_rooms to service_role;

-- The server removes a player's old room when they create a new one, and rooms nobody touched for 30 minutes.
create index if not exists battle_rooms_host_idx on public.battle_rooms (host_id);
create index if not exists battle_rooms_updated_idx on public.battle_rooms (updated_at);
