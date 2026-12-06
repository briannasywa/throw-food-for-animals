# Security: the game server (0.21.0)

Up to 0.20 the browser computed everything and saved the result itself (localStorage, then the `saves` table). A player could edit money, animals or Power in devtools, or write any save straight to Supabase with their own token. Since 0.21.0 the game is **server-authoritative**: the browser only sends what the player did, and the server decides what happens.

## How it works

```
browser (src/main.js)                       Vercel Function (api/game.js → server/gameServer.js)        Supabase
  act('throw', { meter: 17.3 })  ── POST /api/game, Bearer <Supabase access token> ──▶  verify token (JWKS, local)
                                                                                       load save ─────────────▶ saves (service role)
                                                                                       runAction(): server clock + server dice
                                                                                       sign + save (if row unchanged) ─▶ saves
  state.loadData(newState)  ◀── { state, result, serverTime } ──────────────────────  leaderboard upsert ───▶ leaderboard
```

- **One rule book.** The rules live in `src/gameRules.js` (distance, catches, eggs) and `src/gameActions.js` (every action, payouts, `sanitizeSaveData`). The server runs them; local mode runs the same code in the browser.
- **What the browser sends:** an action name and a few parameters, for example `throw { meter }`, `buyMagicFood { qty }`, `sellStorage { uid }`. Each parameter is validated. Prices, odds, wind, animals, distances and time all come from the server.
- **Time-based income.** Pen income and pull-up training are paid from the server clock (`settle`). They are capped at 120 s since the last request, so a closed or frozen tab does not earn. The game sends a `tick` every 30 s while it is open.
- **Rate limits:**
  - 40 requests per 10 s per player (per server instance);
  - throws at least 700 ms apart (stored in the save, so it holds across instances);
  - chain reads for USDC credit at most every 4 s;
  - request bodies up to 8 KB.
- **Concurrency:** a save is written only if the row's `updated_at` is still the one that was loaded. On a clash, the server reloads and retries up to 4 times, then answers `busy`.
- **Signed saves.** Every save the server writes carries `sig`, an HMAC of the save (with sorted JSON keys, because jsonb reorders them). A save without a valid signature is cleaned with `sanitizeSaveData` before use. That covers saves written by 0.17–0.20 browsers and rows edited in the database.
- **Cleaning old saves** (`sanitizeSaveData`, "use them, but tidy them up"). Progress is kept, but impossible values are removed:
  - animals are rebuilt from game data: unknown ids are dropped, fake mutations become Normal, and duplicate uids are fixed;
  - slot counts are snapped to real upgrade levels, and prices are recomputed from levels;
  - Legendary Baits and USDC Power Boosts are capped by the recorded chain purchases;
  - achievements are kept only when their condition is met;
  - quests are rebuilt from their definitions, and nicknames are checked.
- **USDC shop credit:**
  - The server reads the shop contract itself (`server/chain.js`, plain `eth_call`).
  - It uses the wallet of the **signed-in Web3 identity**, never `user_metadata`, which players can change.
  - Guests and Google accounts must "Sign in with Wallet" before items can be credited. The shop warns before paying if the connected MetaMask account is not the signed-in wallet.
- **Leaderboard:** written by the server from its own numbers, on load, Rebirth, name change, new achievement and every 10th catch. Players can no longer call `submit_score`.
- **Guest → wallet / Google account:**
  - Before switching accounts, the guest asks for a ticket (`transferPrepare`). The ticket is an HMAC over the guest's user id, valid for 10 minutes.
  - After sign-in, the new account claims it (`transferClaim`). The guest progress moves over, or the player picks which save to keep, and the guest save is emptied.
  - Only someone holding the guest's session can get a ticket.

## Database access (run the SQL)

[`supabase/migrations/20261206090000_server_authoritative.sql`](../supabase/migrations/20261206090000_server_authoritative.sql) removes all player access:
- **`saves`:** RLS stays on with no policies and no grants for `anon` / `authenticated`. Only `service_role` (the game server) can read or write it.
- **`leaderboard`:** no grants for players either. `submit_score()` can no longer be called. `get_leaderboard()` stays readable.

The older SQL files now create the same locked-down state, so re-running them does not reopen access. `client_errors` stays insert-only for players (max 30 per player per day).

**Until this SQL runs, saves can still be written directly.** The server cleans unsigned saves, but values that fit within the game's limits stay, so run it together with the deploy.

## Server settings (Vercel env, all Secret)

| Variable | Used for |
|---|---|
| `SUPABASE_URL` | Supabase project |
| `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` | server access to `saves` / `leaderboard` (bypasses RLS: never in a `VITE_` variable) |
| `SUPABASE_JWT_SECRET` (or `GAME_TICKET_SECRET`) | HMAC key for save signatures and transfer tickets. Changing it makes every save "unsigned" once (they are cleaned and re-signed) |
| `BASE_SEPOLIA_RPC_URL` | optional RPC for chain reads (default `https://sepolia.base.org`) |

Without `SUPABASE_URL` + the server key the function answers `503 not_configured`; it never runs unprotected. The test mode `GAME_STORE=memory GAME_TEST_AUTH=1` (fake tokens) only works outside Vercel.

## Browser hardening (`vercel.json`)

- **Content-Security-Policy:**
  - scripts only from the site itself, plus Cloudflare Turnstile;
  - styles from the site, Google Fonts and inline styles;
  - images from the site, `data:` and `blob:`;
  - connections to the site, Supabase, Base Sepolia RPC and Turnstile;
  - `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`.
- **Other headers:** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` (no camera, mic, location or payment), HSTS.
- **API responses:** `Cache-Control: no-store`.
- **Escaping:** player-visible text from saves or the leaderboard (animal names, nicknames) goes through `esc()` before it reaches `innerHTML`.

Adding a new third-party script, font or API means adding its origin to the CSP in `vercel.json`.

## CAPTCHA (ready, off)

Every visitor gets a guest account, so a bot could create many. `src/captcha.js` adds Cloudflare Turnstile to guest and wallet sign-in. It stays off until `VITE_PUBLIC_TURNSTILE_SITE_KEY` is set. Setup steps are in [operations.md](operations.md#captcha).

## Known limits

- **Timing bots:** the needle position is the player's input. A script can always send a perfect MAX throw (×2 distance). The server limits how fast throws come, but it cannot tell a skilled player from a bot. Watch the leaderboard; ban with `delete from public.leaderboard where user_id = …` and reset the save if needed.
- **Many guest accounts:** limited by Supabase's per-IP sign-in rate limits, and by CAPTCHA once it is turned on.
- **Per-instance rate limit:** the 40-per-10-s limit lives in memory per Vercel instance. Throw speed and chain reads are enforced through the save, so they hold everywhere.
- **Battles** (0.22.0):
  - The server picks the opponent and runs the fight.
  - Defenders' trophies never change.
  - The daily battle limit lives in the save.
  - Champion NFTs need a server-signed voucher, issued only to the account's own Web3 wallet.

  Details in [battle.md](battle.md). `NFT_SIGNER_KEY` is a key that only signs vouchers; if it leaks, rotate it with `setSigner`.
- **Friend battles** (0.26.0):
  - The room is kept and resolved by the server; a pick is not sent to the other player before the turn is resolved.
  - They change no save, so they cannot be used to trade wins.
  - Chat is plain text between the two players of a room. It is cleaned and length-capped on the server and never rendered as HTML, but there is **no word filter and no report button**: a player can only mute the other one. Chat is not stored after the room is deleted (rooms are removed when both players leave, or after 30 idle minutes).
  - A PIN has 6 digits. Wrong tries are limited to 8 per minute per player per server instance, so guessing an open room is slow but not impossible; the stake is one friendly match.
  - News about a room is pushed as a "poke" over Supabase Realtime (0.27.0), and the browser then asks the game server for the room. The poke holds no room data. The topic name is random and only given to the two players, because Broadcast channels are public to whoever knows the name; someone who learned it could only see when the room changes or trigger extra requests from the two browsers.
  - While pokes arrive, each browser asks for the room every 4–5 seconds; without them, once a second. Each request is one function call and one database read.
- **Easy mode** (`?mode=easy`, dev only) is local, saved in the browser, and has no leaderboard.
- **Dependencies:** `npm audit --omit=dev` reports only low-severity `elliptic` advisories, through ethers v5 in the browser. MetaMask signs every transaction, so the game never signs with `elliptic`. `ws` is pinned to a fixed version (`overrides` in `package.json`), and the server no longer loads ethers. Moving the browser to ethers v6 would clear the rest.
