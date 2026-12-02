-- Zoo Toss cloud save (game 0.17.0)
-- One row per player per difficulty mode. `data` is the same JSON object the game keeps in localStorage
-- (GameState.save()). Players only ever see and change their own rows (Row Level Security).
--
-- Run once in Supabase → SQL Editor. Safe to run again.

create table if not exists public.saves (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  mode       text        not null check (mode in ('easy', 'hard')),
  data       jsonb       not null check (pg_column_size(data) < 262144), -- 256 KB cap against abuse
  updated_at timestamptz not null default now(),
  primary key (user_id, mode)
);

comment on table public.saves is 'Zoo Toss save games, one per player per mode. Written by the game client; protected by RLS.';

-- Only signed-in users (guests from anonymous sign-in included) can reach the table, and only their own rows.
alter table public.saves enable row level security;

revoke all on public.saves from anon;
grant select, insert, update, delete on public.saves to authenticated;

drop policy if exists "saves: read own" on public.saves;
create policy "saves: read own" on public.saves
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "saves: insert own" on public.saves;
create policy "saves: insert own" on public.saves
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "saves: update own" on public.saves;
create policy "saves: update own" on public.saves
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "saves: delete own" on public.saves;
create policy "saves: delete own" on public.saves
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- updated_at is always set by the server, never trusted from the client.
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
