# Operations: game server, leaderboard, error log, cleanup, analytics, CAPTCHA, shop contract

The game server (0.21.0) and the server-side pieces added in 0.19.0. They all use the Supabase project that is connected to Vercel (see [cloud-save.md](cloud-save.md) and [security.md](security.md)).
- **Without the 0.19.0 SQL:** the game still works; the global leaderboard says it is not set up, and errors are not reported.
- **Without the 0.21.0 SQL:** saves can still be edited directly.

## One-time setup

In Supabase → SQL Editor, paste and run these files, in this order:
1. [`supabase/migrations/20261205130000_leaderboard_errors_cleanup.sql`](../supabase/migrations/20261205130000_leaderboard_errors_cleanup.sql): leaderboard, error log, nightly cleanup.
2. [`supabase/migrations/20261206090000_server_authoritative.sql`](../supabase/migrations/20261206090000_server_authoritative.sql): only the game server can touch saves and the leaderboard.
3. [`supabase/migrations/20261207090000_battles.sql`](../supabase/migrations/20261207090000_battles.sql): battle defense teams and the Trophies board (0.22.0, see [battle.md](battle.md)).
4. [`supabase/migrations/20261208090000_battle_rooms.sql`](../supabase/migrations/20261208090000_battle_rooms.sql): rooms for friend battles (0.26.0, see [battle.md](battle.md#friend-battles-rooms-with-a-pin)).

Notes:
- **Order:** both go after `20261202120000_create_saves.sql`.
- **Re-running:** safe, and updates the functions and the cron job in place. Re-running an older file never gives players access again.
- **pg_cron:** the first file enables it with `create extension if not exists pg_cron`. If the project refuses, enable **pg_cron** in Database → Extensions and run the file again.

Check it worked:

```sql
select * from public.get_leaderboard('catches', 5);        -- empty at first, no error
select jobname, schedule from cron.job;                    -- zootoss-cleanup | 17 3 * * *
select has_table_privilege('authenticated', 'public.saves', 'update');  -- false
select has_table_privilege('authenticated', 'public.battle_rooms', 'select');  -- false (and no "relation does not exist" error)
```

## Game server

`POST /api/game` (Vercel Function [`api/game.js`](../api/game.js), logic in [`server/gameServer.js`](../server/gameServer.js)) runs every action that changes progress. `GET /api/game` is a health check: it lists the actions, or answers `503 not_configured` when the server env vars are missing.

- **Logs:** Vercel → Project → Logs, filter `api/game`.
  - `[game] save changed outside the server, cleaned`: a row was edited directly in the database.
  - `[game] chain read failed`: the Base Sepolia RPC did not answer.
  - `[game] leaderboard update skipped`: usually the 0.19.0 SQL is missing.
- **Resetting a player:** `delete from public.saves where user_id = '<uuid>';` (the next request starts a fresh game). To fix a value instead, edit the row in the Table Editor: the server sees the broken signature and cleans the save on the next request.
- **One database call per action** (since 0.27.0): after saving, a server instance remembers the player's save and the row's version (`updated_at`). The next action from that player is worked out from memory and written with "only if the row still has that version", so there is no load.
  - If anything else wrote the row (another instance, another tab, an edit in the Table Editor), the write is refused and the action runs again on the freshly loaded row. A rule refusal worked out from memory ("not enough cash") is also re-checked against the database before it is sent.
  - This relies on the `saves_touch_updated_at` trigger changing `updated_at` on **every** write. Do not remove it.
  - Memory holds up to 300 players for 10 minutes per instance. A request that lands on another instance simply loads the row, as before.
- **Friend battle pokes** (since 0.27.0): the function sends a Realtime Broadcast over REST after each visible room change, using the public key (`VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_PUBLISHABLE_KEY`; the server key is the fallback). `[game] room notify failed` in the logs means the broadcast was refused or timed out (1.5 s limit); friend battles then fall back to asking every second.
- **Region:** the function runs in Singapore (`"regions": ["sin1"]` in [`vercel.json`](../vercel.json), since 0.26.2), next to the Supabase project. Every action calls the database, so the two must stay close.
  - Before 0.26.2 the function ran in Vercel's default region (`iad1`, Washington) while the database answers from the Singapore side. Measured from Indonesia on 2026-12-06: a throw took 0.9–2.0 s, against 45 ms for a static file.
  - To check where it runs: `curl -sI https://web-game-drab.vercel.app/api/game` and read `x-vercel-id` (`<edge>::<function region>::…`).
  - If the Supabase project ever moves, move the function with it. The Hobby plan allows one region.

## Global leaderboard

Menu → Records (R) shows the player's own records and the top 20 players for **Catches**, **Rebirths** and **Achievements** (hard mode only).

### How scores get in
- **Written by the game server** (since 0.21.0) from the progress it computed itself. It writes on load, after a Rebirth, a name change, a new achievement, and every 10th catch. Players cannot write to the table or call `submit_score()` any more; that function is left over from 0.19–0.20.
- **Names:**
  - Allowed: 3–16 characters, letters, digits, space, `_ . -`.
  - Anything else becomes `Player-XXXX`, from the user id.
  - Players set their name in Records. It is saved on the server (`setName`); names kept in the browser by 0.19–0.20 are moved over on the next visit.
- **Accounts:** a guest and the same player's wallet or Google account are different accounts, so they are separate rows. When guest progress moves to a wallet account, the guest row stops updating.

### Limits
Numbers can no longer be faked, but a script can still play perfectly (always a MAX throw, see [security.md](security.md#known-limits)). To remove a cheater:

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
- **old guests:** created more than 30 days ago, with no save change in the last 30 days. Their save and leaderboard row are deleted with them. A guest who keeps playing is never removed: the game server updates the save on every visit.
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
- **Unit tests:** `npm test`, with Node's built-in runner, in `tests/unit/`. They cover:
  - the economy and save logic: save/load, purchases, Rebirth, USDC crediting, daily quests, Index pages, `formatNum`, and the `?mode` guard;
  - the game server: every action's checks, server time and dice, rate limits, cleaning old or edited saves, signatures, revision clashes, transfer tickets, chain reads, and wallet identity;
  - friend battle rooms: PINs, turns between two players, the turn clock, leaving, rematch, chat and stickers.
- **Production build:** `npm run build`.
- **End-to-end smoke tests:** `npm run test:e2e`, with Playwright on two Vite dev servers, in `tests/e2e/`.
  - **`chromium` project (local mode):**
    - onboarding through the first catch;
    - every menu hotkey;
    - a shop purchase;
    - reload persistence;
    - phone vs desktop layout;
    - the second-tab pause.
  - **`server` project (online mode, in-memory game server):**
    - progress survives a reload, and edits made in the browser are ignored;
    - made-up actions are refused;
    - the "Connection Lost" overlay appears and the game reconnects;
    - a turn-based battle in the 3D arena: start, a turn by keyboard, Auto + Skip, result, and resuming the same fight after a reload;
    - a friend battle between two browsers (two test accounts): create a room, join with the PIN, play, chat and stickers, rematch, leaving, a wrong PIN, and a reload in the middle of the battle.

Locally the e2e tests use the installed Chrome; CI downloads Chromium. Make **Tests** a required check in GitHub → Settings → Branches → `main`, so a red build can't be merged. Merging to `main` deploys to production.

## CAPTCHA

Cloudflare Turnstile protects guest and wallet sign-in from bots that create accounts in bulk ([`src/captcha.js`](../src/captcha.js)). It is **off** until a site key is set. To turn it on:
1. **Cloudflare:** Turnstile → Add widget, for the domains `web-game-drab.vercel.app` (and `localhost` for testing). Copy the **site key** and the **secret key**.
2. **Supabase** → Authentication → Attack Protection → **Enable CAPTCHA protection** → provider Turnstile → paste the **secret key**.
3. **Vercel** → Settings → Environment Variables → `VITE_PUBLIC_TURNSTILE_SITE_KEY` = the **site key** (public), for Production and Preview. Redeploy.

Do steps 2 and 3 together: once CAPTCHA is on, Supabase refuses sign-ins without a token. The widget is invisible for most players and shows a check only when Cloudflare is unsure. The CSP in `vercel.json` already allows `challenges.cloudflare.com`.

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
- **v2 (live since 0.24.0):** [`0x4A5567Bf2F22D606bC319F882549a5F3209D4d16`](https://sepolia.basescan.org/address/0x4A5567Bf2F22D606bC319F882549a5F3209D4d16)
  - deployed 2026-12-05 from `0x55F0…410b2D` through MetaMask; that wallet is the **owner**. It adds and manages items and calls `withdrawUsdc`.
  - **Items:**

    | Id | Item | Price |
    |---|---|---|
    | 1 | +100 Power Boost | 0.10 USDC |
    | 2 | Legendary Bait (5x) | 0.50 USDC |
    | 3 | Skin: Toxic Hazmat | 0.50 USDC |
    | 4 | Skin: Lava Firefighter | 0.50 USDC |
    | 5 | Skin: Glow Sea Diver | 0.75 USDC |
    | 6 | Skin: Christmas Elf | 0.75 USDC |
    | 7 | Skin: Frost Explorer | 1.00 USDC |
    | 8 | Skin: Galaxy Astronaut | 1.00 USDC |

    Skins map to items through `usdcItemId` in `src/gameData.js` → `SKINS`.
- **v1:** `0xC534030255AD3EB0b57f4c3A8894721248b7dd89` (owner `0x7373…33B3`). It is in `PREVIOUS_SHOP_ADDRESSES`, so Power Boosts and Legendary Baits bought there are still credited. Each contract has its own key in the save, so nothing is credited twice.

### How purchases are credited
- The game server reads the shop for the account's signed-in Web3 wallet during `web3Sync`:
  - `getPlayerInventory` for items 1–2 (all shops);
  - `purchasedUnits(wallet, itemId)` for the skins (v2 only; v1 has no such function and is skipped).
- Buying always goes to `SHOP_CONTRACT_ADDRESS`. The player approves exactly the item price, then calls `buyItem(id)`.

### Adding an item
1. The owner calls `addItem(id, name, priceUsdc /* 6 decimals */, quantity)` on v2. Use a new id; ids are never reused.
2. Add the game effect. Examples:
   - a skin: add `usdcItemId` to its entry in `SKINS`;
   - something else: credit it in `server/gameServer.js` → `web3Sync`.

   The contract alone only records the purchase.
3. Add a CHANGELOG entry and deploy the game.A new item needs game code for its effect (items 1 and 2 are hard-wired in `gameState.applyWeb3Inventory`). The contract alone only records the purchase.
