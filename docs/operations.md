# Operations: leaderboard, error log, cleanup, analytics, shop contract

These are the server-side pieces added in 0.19.0. They all live in the Supabase project that is connected to Vercel (see [cloud-save.md](cloud-save.md)). Without them the game still works: the global leaderboard says it is not set up, and errors are not reported.

## One-time setup

In Supabase → SQL Editor, paste and run [`supabase/migrations/20261205130000_leaderboard_errors_cleanup.sql`](../supabase/migrations/20261205130000_leaderboard_errors_cleanup.sql).
- **Order:** run it after `20261202120000_create_saves.sql`.
- **Re-running:** safe, and updates the functions and the cron job in place.
- **pg_cron:** the file enables it with `create extension if not exists pg_cron`. If the project refuses, enable **pg_cron** in Database → Extensions and run the file again.

Check it worked:

```sql
select * from public.get_leaderboard('catches', 5);        -- empty at first, no error
select jobname, schedule from cron.job;                    -- zootoss-cleanup | 17 3 * * *
```

## Global leaderboard

Menu → Records (R) shows the player's own records and the top 20 players for **Catches**, **Rebirths** and **Achievements** (hard mode only).

### How scores get in
- **Submitting:** the game calls `submit_score()` when Records opens, after a Rebirth, and at most every 2 minutes when the stats changed. Players never write to the table directly.
- **Server checks:** the server accepts only plausible progress.
  - Values never go down.
  - Catches grow by at most about 2 per second, and Rebirths by at most 1 per minute, since the player's previous submission. For a first submission, the limit counts from when the account was created.
  - Best throw is capped at 5,000 m and achievements at 100.
  - One update per player every 15 s.
- **Names:**
  - Allowed: 3–16 characters, letters, digits, space, `_ . -`.
  - Anything else becomes `Player-XXXX`, from the user id.
  - Players set their name in Records; it is kept in the browser (`zootoss-nickname`).
- **Accounts:** a guest and the same player's wallet or Google account are different accounts, so they are separate rows.

### Limits
The game runs in the browser, so a determined player can still send fake numbers within those limits. The limits stop impossible jumps (for example a new account claiming a million catches), not slow, steady cheating. To remove a cheater:

```sql
delete from public.leaderboard where name = 'TheirName';   -- or by user_id
```

## Error log

Uncaught browser errors are inserted into `public.client_errors`:
- at most 5 per page load, without duplicates;
- dropped by the server beyond 30 per player per day;
- ignored when they come from browser extensions or are `ResizeObserver` noise.

Players can insert but never read. Read them in the dashboard (Table Editor → `client_errors`) or with query 9 in [`supabase/analytics/progress.sql`](../supabase/analytics/progress.sql). Each row has the game version, message, stack, page and user agent.

## Nightly cleanup

Every visitor gets an anonymous guest account, so `auth.users` grows with one-time visitors. The `zootoss-cleanup` job runs `public.zootoss_cleanup()` every day at 03:17 UTC. It removes:
- **old guests:** created more than 30 days ago, with no save change in the last 30 days. Their save and leaderboard row are deleted with them.
- **old error reports:** older than 30 days.

Accounts signed in with a wallet or Google are never deleted.

```sql
select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'zootoss-cleanup')
order by start_time desc limit 5;                        -- recent runs
select cron.unschedule('zootoss-cleanup');               -- stop it
```

## Balance analytics

[`supabase/analytics/progress.sql`](../supabase/analytics/progress.sql) contains read-only queries over the saves:
- players per mode, signed in vs guests, active players;
- the farthest zone reached;
- median and 90th percentile of Power, catches and cash;
- Rebirths;
- how many players unlocked each achievement;
- players stuck in the Lobby;
- USDC shop usage;
- the leaderboard top 10;
- the most common errors.

Run them in the SQL Editor, one at a time.

## Automated tests and CI

`.github/workflows/test.yml` runs these on every pull request to `main` and every push to `main`:
- **Unit tests:** `npm test`, with Node's built-in runner, in `tests/unit/`. They cover the economy and save logic: save/load, purchases, Rebirth, USDC crediting, daily quests, Index pages, `formatNum`, and the `?mode` guard.
- **Production build:** `npm run build`.
- **End-to-end smoke tests:** `npm run test:e2e`, with Playwright on the Vite dev server, in `tests/e2e/`. They cover:
  - onboarding through the first catch;
  - every menu hotkey;
  - a shop purchase;
  - reload persistence;
  - phone vs desktop layout;
  - the second-tab pause.

Locally the e2e tests use the installed Chrome; CI downloads Chromium. Make **Tests** a required check in GitHub → Settings → Branches → `main`, so a red build can't be merged. Merging to `main` deploys to production.

## Adaptive graphics quality

`zt-lighting.js` starts at the quality picked by `detectQuality()`. While the game runs, `createAdaptiveQuality` steps down if the frame rate stays low, in this order:
1. lower pixel ratio;
2. no bloom;
3. smaller shadow map;
4. below 1× resolution.

It only steps back up after a long stretch of high frame rates. In dev, `__zt.world.qualityLevel` shows the current step (0 = full quality).

The old CSS color filter on the canvas (saturation and contrast) is now computed on the GPU, which saves a compositor pass every frame. three.js is built into its own `three-*.js` chunk, so players keep it cached across game updates.

## Shop contract v2

The contracts live in the private repo `briannasywa/throw-food-for-animals-contracts`.
- **v1** is deployed at `0xC534030255AD3EB0b57f4c3A8894721248b7dd89` and is what the game uses today.
- **v2** adds `addItem`, `setItemActive`, `setItemQuantity` and per-item accounting. It keeps every function the game calls, so the game works with it unchanged. It is **not deployed yet**.

To switch the game to v2:
1. Deploy v2 from a wallet with a little Base Sepolia ETH (see the contracts README). If needed, transfer ownership to the shop owner (`0x7373…33B3`).
2. In [`src/web3Config.js`](../src/web3Config.js):
   - set `SHOP_CONTRACT_ADDRESS` to the v2 address;
   - add the v1 address to `PREVIOUS_SHOP_ADDRESSES`.

   The game then keeps crediting purchases made on v1. Each contract has its own key in the save, so nothing is credited twice.
3. Add a CHANGELOG entry and deploy the game.

A new item needs game code for its effect (items 1 and 2 are hard-wired in `gameState.applyWeb3Inventory`). The contract alone only records the purchase.
