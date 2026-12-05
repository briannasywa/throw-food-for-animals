-- Zoo Toss 0.21.0: the game server is the only writer of saves and of the leaderboard.
--
-- Since 0.21.0 the browser no longer saves progress. It sends actions ("throw with the needle at 17.3", "buy 5 Magic
-- Food") to the game server (Vercel Function api/game.js), which works out the result with its own clock and dice,
-- signs the save, and writes it with the service-role key. This file removes every direct path from a player to
-- that data, so editing a save (browser devtools, or REST calls with the player's own token) changes nothing.
--
-- Run once in Supabase → SQL Editor, after 20261202120000_create_saves.sql and (for the leaderboard)
-- 20261205130000_leaderboard_errors_cleanup.sql. Safe to run again, in any order with those two files.
-- Run it BEFORE or right after deploying 0.21.0; until it runs, old saves can still be edited directly
-- (the server then cleans them, see sanitizeSaveData in src/gameActions.js, but values inside the game's limits stay).

-- =====================================================================================================
-- 1. saves: no access at all for players (RLS on, no policies, no grants). Only service_role reaches it.
-- =====================================================================================================
drop policy if exists "saves: read own"   on public.saves;
drop policy if exists "saves: insert own" on public.saves;
drop policy if exists "saves: update own" on public.saves;
drop policy if exists "saves: delete own" on public.saves;

alter table public.saves enable row level security;
revoke all on public.saves from public, anon, authenticated;
grant select, insert, update, delete on public.saves to service_role;

comment on table public.saves is
  'Zoo Toss save games, one per player per mode. Written only by the game server (api/game.js, service role); '
  'every save is signed by the server. Players have no access.';

-- =====================================================================================================
-- 2. leaderboard: written only by the game server from server-side progress (submit_score is retired).
--    get_leaderboard() stays public (read-only).
-- =====================================================================================================
do $$
begin
  if to_regprocedure('public.submit_score(text, bigint, integer, integer, integer)') is not null then
    revoke all on function public.submit_score(text, bigint, integer, integer, integer) from public, anon, authenticated;
  end if;
  if to_regclass('public.leaderboard') is not null then
    revoke all on public.leaderboard from public, anon, authenticated;
    grant select, insert, update, delete on public.leaderboard to service_role;
  end if;
end;
$$;
