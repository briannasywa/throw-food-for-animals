# Accounts & saves (Supabase + game server)

Since 0.17.0 each player's progress lives in Supabase, so it follows them to other devices. Since 0.21.0 the browser no longer writes it: the game server (`api/game.js`) computes every change and saves it (see [security.md](security.md)). Players never see a login form unless they want one:

1. **Guest:** on first visit the game signs the player in anonymously. Their progress belongs to that browser's guest account.
2. **Google or wallet:** from Menu → Account, a player can sign in to play the same progress on other devices.
   - **Google:** links to the guest account (same user id, same progress), when "manual linking" is on. If that Google account already has its own account (it was used on another device), Supabase refuses the link (`identity_already_exists`) and the game signs in to that account instead, carrying the guest progress over with a transfer ticket.
   - **Wallet:** uses Sign in with Ethereum, a signed message, no transaction. A wallet account is separate from the guest account, so the guest progress moves over with a transfer ticket, or the player picks which save to keep. Only wallet accounts receive USDC shop items.

Without Supabase settings (for example `npm run dev` with no `.env.local`) the Account panel is hidden and the game runs locally on localStorage, as before. Easy mode is always local.

Code:
- `src/cloudSave.js`: sign-in and access tokens;
- `src/gameClient.js`: sending actions;
- `server/gameServer.js`: the server;
- the "Akun & koneksi server game" section of `src/main.js`.

Database: `supabase/migrations/`.

## One-time setup

The Supabase project is connected to the Vercel project `wawasakti/web-game` through the Vercel Marketplace. That integration adds the env vars:
- `VITE_PUBLIC_SUPABASE_URL` and `VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, which Vite puts into the build. They are public by design.
- `SUPABASE_URL`, `SUPABASE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_JWT_SECRET`, which only the game server reads.

In the Supabase dashboard:

1. **Create the tables and lock them down.** In the SQL Editor, run these files in order. Each is safe to run again.
   1. `supabase/migrations/20261202120000_create_saves.sql`
   2. `supabase/migrations/20261205130000_leaderboard_errors_cleanup.sql` (see [operations.md](operations.md))
   3. `supabase/migrations/20261206090000_server_authoritative.sql`: players lose all direct access to saves and the leaderboard.
2. **Turn on guest sign-in.** Authentication → Sign In / Providers → turn on **Allow anonymous sign-ins**.
3. **Turn on wallet sign-in.** Authentication → Sign In / Providers → **Web3 Wallet** → enable **Ethereum**.
4. **Google (optional).** Authentication → Sign In / Providers → **Google**, with a client ID and secret from Google Cloud Console. Their authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Also turn on **Allow manual linking**, so a guest who signs in with Google keeps their account and progress.
5. **Allow the game's URLs.** Authentication → URL Configuration. Wallet sign-in messages and Google redirects are checked against this list.
   - **Site URL:** `https://web-game-drab.vercel.app`
   - **Redirect URLs:**
     - `https://web-game-drab.vercel.app/**`
     - `https://web-game-*-wawasakti.vercel.app/**` (preview deployments)
     - `http://localhost:5173/**` (local dev)
6. **Limit abuse.** Authentication → Rate Limits: keep anonymous and Web3 sign-ins limited per IP. CAPTCHA is ready in the code (see [operations.md](operations.md#captcha)).

The game shows the Google button only when Google is enabled; it reads `/auth/v1/settings`. That endpoint does not report Web3, so the wallet button always shows; if Web3 is off, signing in shows "Wallet sign-in is not enabled yet".

## Local development

- **Local mode (default):** `npm run dev` with no Supabase env runs everything in the browser (localStorage).
- **Online mode without Supabase:** `VITE_GAME_TEST_AUTH=1 npm run dev` serves `api/game.js` from the Vite dev server, with an in-memory store and test accounts. The e2e project `server` uses this. Test accounts never work on Vercel.
- **Against the real Supabase:** the Vercel integration stores its env vars as **Sensitive**, so `vercel env pull` only gets placeholders. Copy the public values into `.env.local`, which is git-ignored. Add the server values only on a trusted machine.

```
VITE_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SECRET_KEY=sb_secret_...
```

Never put the secret or `service_role` key in a `VITE_` variable: Vite ships those to the browser.

## How progress is saved

- **Startup:**
  1. The game shows "Connecting…".
  2. It signs in (guest or the saved session) and sends `sync`.
  3. It plays only after the server answers.

  An old save in localStorage is ignored in online mode; the server copy, cleaned once, is the one used.
- **Every action** (throw, purchase, sell, claim) is one request. The answer carries the full new state, which replaces the browser's. During a throw the result is shown when the food lands.
- **Income between requests** is a local estimate using the server's clock. A `tick` every 30 s makes it official.
- **Connection lost:** the game pauses behind "Connection Lost" and retries (3 s, doubling up to 30 s), with a "Retry now" button. Nothing is lost: the last confirmed state is on the server.
- **One tab at a time:** since 0.18.3, only one tab per mode plays, using the Web Locks lock `zootoss-active-<mode>`. A second tab pauses until the player presses "Play here". Two devices on the same account are fine: the server applies their actions one after another.
- **Sign out:** the progress stays in the account; the device starts a new guest game.
