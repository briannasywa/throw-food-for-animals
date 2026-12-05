# Cloud save (Supabase)

Since 0.17.0 the game keeps each player's save in Supabase, so progress follows them to other devices. Players never see a login form unless they want one:

1. **Guest:** on first visit the game signs the player in anonymously. Their save is backed up for that browser.
2. **Google or wallet:** from Menu → Account, a player can sign in to play the same save on other devices.
   - **Google:** links to the guest account (same user id, same save), when "manual linking" is on. If that Google account already has its own account (it was used on another device), Supabase refuses the link (`identity_already_exists`) and the game signs in to that account instead, then compares the two saves.
   - **Wallet:** uses Sign in with Ethereum, a signed message, no transaction. A wallet account is separate from the guest account, so the game uploads the guest save to it, or asks which save to keep.

Without Supabase settings (for example `npm run dev` with no `.env.local`) the Account panel is hidden and the game only uses localStorage, as before.

Code: `src/cloudSave.js` (Supabase calls, `decideSync`) and the "Akun & cloud save" section of `src/main.js`. Database: `supabase/migrations/20261202120000_create_saves.sql`.

## One-time setup

The Supabase project is connected to the Vercel project `wawasakti/web-game` through the Vercel Marketplace. That integration adds the env vars, including `VITE_PUBLIC_SUPABASE_URL` and `VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, which Vite puts into the build. Both are public by design; Row Level Security protects the data.

In the Supabase dashboard:

1. **Create the table.** SQL Editor → paste `supabase/migrations/20261202120000_create_saves.sql` → Run. It is safe to run again.
2. **Turn on guest sign-in.** Authentication → Sign In / Providers → turn on **Allow anonymous sign-ins**.
3. **Turn on wallet sign-in.** Authentication → Sign In / Providers → **Web3 Wallet** → enable **Ethereum**.
4. **Google (optional).** Authentication → Sign In / Providers → **Google**, with a client ID and secret from Google Cloud Console. Their authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Also turn on **Allow manual linking**, so a guest who signs in with Google keeps their account and save.
5. **Allow the game's URLs.** Authentication → URL Configuration. Wallet sign-in messages and Google redirects are checked against this list.
   - **Site URL:** `https://web-game-drab.vercel.app`
   - **Redirect URLs:**
     - `https://web-game-drab.vercel.app/**`
     - `https://web-game-*-wawasakti.vercel.app/**` (preview deployments)
     - `http://localhost:5173/**` (local dev)
6. **Limit abuse.** Authentication → Rate Limits: keep anonymous and Web3 sign-ins limited per IP. Supabase also recommends CAPTCHA (Attack Protection) for anonymous and wallet sign-ins.

The game shows the Google button only when Google is enabled; it reads `/auth/v1/settings`. That endpoint does not report Web3, so the wallet button always shows; if Web3 is off, signing in shows "Wallet sign-in is not enabled yet".

## Local development

The Vercel integration stores its env vars as **Sensitive**, so `vercel env pull` only gets placeholders. For `npm run dev`, copy the two public values from Supabase → Project Settings → API into `.env.local`, which is git-ignored:

```
VITE_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Never put the secret or `service_role` key in a `VITE_` variable: Vite ships those to the browser.

## How syncing works

- **One tab at a time:** since 0.18.3, only one tab per mode saves; this uses the Web Locks lock `zootoss-active-<mode>`. A second tab pauses and stops all saving and uploads until the player presses "Play here". That button takes the lock and reloads the tab with the latest save. Before this, an idle second tab kept saving its stale state over the first, both locally and in the cloud. Browsers without `navigator.locks` still behave the old way.
- **Uploads:** the save uploads at most every 15 s after a change, and right away (fetch `keepalive`) when the tab is hidden or closed.
- **Versions:** each save has a version, `savedAt`. It only moves when the save's content changes; running payout counters don't count, so an idle open tab doesn't look like new progress.
- **No silent overwrites:** an upload is one conditional UPDATE (`data->>savedAt = <version this device last saw>`). If another device saved in between, the upload is refused and the game re-syncs instead of overwriting.
- **Choosing a save on start, sign-in and tab return** (`decideSync`):
  - Only the cloud changed since this device's last sync: download it.
  - Only this device changed: upload it.
  - Both changed, or a new sign-in where both saves have progress: ask the player, showing a summary of each save.
- **Sign out:** the save stays in the account; the device starts a new guest game.

Each upload also stores `writer` (a random id per device) and `prev` (the version it replaced). These let a device recognise its own uploads, including keepalive uploads whose result it could not wait for.

## Limits

- **The save can still be edited:** the client writes the save, so a player can still edit their own save. That is fine for syncing progress. A global leaderboard or rewards would need server-side checks, such as an Edge Function that rejects impossible jumps in money or Power.
- **One save per mode:** each mode (easy/hard) has its own row.
