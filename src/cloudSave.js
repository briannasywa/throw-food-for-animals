// Zoo Toss — akun pemain di Supabase (sejak 0.17.0; sejak 0.21.0 save hanya ditulis server game).
//
// - Pemain otomatis jadi guest (akun anonim Supabase) tanpa form login.
// - Login Google (akun guest ditautkan, jadi id & progres tetap sama) atau wallet (Sign in with Ethereum)
//   supaya progres bisa dibuka di perangkat lain, dan supaya item toko USDC bisa dikreditkan ke wallet itu.
// - Progres TIDAK lagi dibaca / ditulis dari sini: browser mengirim aksi ke server game (src/gameClient.js →
//   api/game.js) dengan access token dari getAccessToken(). Setup: docs/cloud-save.md.
// - Tanpa konfigurasi (env VITE_PUBLIC_SUPABASE_* kosong, mis. npm run dev tanpa .env.local) semuanya nonaktif
//   dan game berjalan lokal (localStorage) seperti sebelumnya.
//
// supabase-js dimuat dinamis (chunk terpisah), sama seperti ethers.

import { captchaToken } from './captcha.js';

// Diisi integrasi Supabase di Vercel saat build. Keduanya memang publik (aman di browser): aksesnya dijaga RLS.
const SUPABASE_URL = import.meta.env.VITE_PUBLIC_SUPABASE_URL || '';
const SUPABASE_KEY = import.meta.env.VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY || '';
// "[SENSITIVE]" = placeholder dari `vercel env pull` untuk env Sensitive, bukan nilai asli
export const CLOUD_CONFIGURED = /^https:\/\/\S+$/.test(SUPABASE_URL) && SUPABASE_KEY.length > 20 && !/SENSITIVE/.test(SUPABASE_KEY);
// Hanya npm run dev / tes e2e (VITE_GAME_TEST_AUTH=1): akun palsu tanpa Supabase untuk server game lokal
// (vite.config.js, GAME_STORE=memory). Tidak pernah ada di build rilis (import.meta.env.DEV = false), dan server
// di Vercel menolak token palsu.
const TEST_AUTH = Boolean(import.meta.env.DEV) && import.meta.env.VITE_GAME_TEST_AUTH === '1';
/** Server game tersedia (mode online): Supabase terkonfigurasi, atau akun uji lokal. */
export const SERVER_GAME = CLOUD_CONFIGURED || TEST_AUTH;

const WALLET_STATEMENT = 'Sign in to Zoo Toss to keep your save on every device.';

/** Data user untuk tampilan: label "Guest", email, atau "Wallet 0x12…ab". */
function describeUser(u) {
  if (!u) return null;
  const anonymous = Boolean(u.is_anonymous);
  const email = u.email || u.user_metadata?.email || null;
  // Dari identitas Web3 saja (sama seperti server, api/game.js): user_metadata bisa diubah pemain sendiri
  const web3 = (u.identities || []).filter(i => /web3|ethereum/i.test(i?.provider || ''));
  const wallet = JSON.stringify(web3).match(/0x[a-fA-F0-9]{40}/)?.[0] || null;
  const label = anonymous ? 'Guest' : email || (wallet ? `Wallet ${wallet.slice(0, 6)}…${wallet.slice(-4)}` : 'Player');
  return { id: u.id, anonymous, email, wallet, label };
}

const AUTH_ERROR_PARAMS = ['error', 'error_code', 'error_description'];

/**
 * Error login yang dikirim Supabase lewat URL saat kembali dari Google (?error_code=… atau #error_code=…),
 * mis. identity_already_exists (akun Google itu sudah dipakai akun lain) atau access_denied (dibatalkan).
 * Dibaca lalu dihapus dari URL sebelum supabase-js membacanya, supaya tidak tersisa di alamat / redirect berikutnya.
 * @returns {{ error: string, code: string, description: string }|null}
 */
function takeAuthRedirectError() {
  try {
    const url = new URL(window.location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    const pick = (k) => url.searchParams.get(k) || hash.get(k) || '';
    if (!AUTH_ERROR_PARAMS.some(pick)) return null;
    const err = { error: pick('error'), code: pick('error_code'), description: pick('error_description') };
    AUTH_ERROR_PARAMS.forEach(k => { url.searchParams.delete(k); hash.delete(k); });
    url.hash = hash.toString();
    window.history.replaceState(window.history.state, '', url.toString());
    return err;
  } catch {
    return null;
  }
}

/** Halaman ini tanpa #fragment: tujuan kembali setelah login Google. */
function returnUrl() {
  const url = new URL(window.location.href);
  url.hash = '';
  return url.toString();
}

/** Error dengan alasan yang dibaca main.js: 'no-wallet' | 'rejected' | 'disabled' | 'failed'. */
function cloudError(reason, cause) {
  const e = new Error(cause?.message || reason);
  e.reason = reason;
  e.cause = cause;
  return e;
}

class CloudSave {
  constructor() {
    this.client = null;
    this.user = null;          // describeUser(...)
    this.providers = { anonymous: false, google: false, web3: false };
    this.status = SERVER_GAME ? 'connecting' : 'off'; // off | connecting | synced | offline | signed-out
    this.lastSyncAt = 0;
    this.redirectError = null; // takeAuthRedirectError(): login Google gagal, dibaca main.js setelah start()
    this._started = false;     // start() selesai: pergantian akun setelah ini memicu onAuthChange
    this._listeners = new Set();
    this._authListeners = new Set();
  }

  markSynced() { this.lastSyncAt = Date.now(); this._setStatus('synced'); }
  markOffline() { this._setStatus('offline'); }

  onChange(fn) { this._listeners.add(fn); }
  onAuthChange(fn) { this._authListeners.add(fn); }
  _emit() { this._listeners.forEach(fn => fn(this)); }
  _setStatus(s) { this.status = s; this._emit(); }

  async _getClient() {
    if (!CLOUD_CONFIGURED) return null;
    if (!this.client) {
      const { createClient } = await import('@supabase/supabase-js');
      this.redirectError = takeAuthRedirectError(); // sebelum createClient: supabase-js membaca URL saat dibuat
      this.client = createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      this.client.auth.onAuthStateChange((event, session) => {
        const prevId = this.user?.id;
        this.user = describeUser(session?.user);
        this._emit();
        // Ganti akun setelah start() selesai (mis. login wallet): main.js menyinkronkan ulang.
        // Ditunda: supabase-js tidak boleh dipanggil lagi langsung di dalam callback ini.
        if (this._started && this.user && this.user.id !== prevId) {
          const user = this.user;
          setTimeout(() => this._authListeners.forEach(fn => fn(user)), 0);
        }
      });
    }
    return this.client;
  }

  /** Login yang aktif di project Supabase (Authentication → Providers). Gagal dibaca = anggap semua aktif. */
  async _loadProviders() {
    try {
      const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } });
      const ext = (await r.json()).external || {};
      // /auth/v1/settings (Desember 2026) tidak melaporkan Web3 sama sekali: kalau tidak ada kuncinya, anggap aktif.
      // Kalau ternyata mati, login wallet gagal dengan pesan "WALLET SIGN-IN IS NOT ENABLED YET" (main.js).
      const web3Keys = Object.keys(ext).filter(k => /web3|ethereum/i.test(k));
      this.providers = {
        anonymous: Boolean(ext.anonymous_users),
        google: Boolean(ext.google),
        web3: web3Keys.length ? web3Keys.some(k => ext[k]) : true,
      };
    } catch (err) {
      console.warn('[cloud] could not read auth settings', err);
      this.providers = { anonymous: true, google: true, web3: true };
    }
  }

  /**
   * Siapkan sesi: pakai sesi yang tersimpan (atau dari redirect login Google), kalau tidak ada masuk sebagai guest.
   * @returns {Promise<object|null>} user, atau null kalau cloud mati / login guest dimatikan di Supabase
   */
  async start() {
    if (TEST_AUTH) return this._startTest();
    const client = await this._getClient();
    if (!client) return null;
    try {
      await this._loadProviders();
      let { data: { session } } = await client.auth.getSession();
      if (!session && this.providers.anonymous) {
        const { data, error } = await client.auth.signInAnonymously({ options: { captchaToken: await captchaToken() } });
        if (error) throw error;
        session = data.session;
      }
      this.user = describeUser(session?.user);
      this._setStatus(this.user ? 'connecting' : 'signed-out');
      return this.user;
    } catch (err) {
      console.warn('[cloud] start failed', err);
      this._setStatus('offline');
      return null;
    } finally {
      this._started = true;
    }
  }

  /** Access token sesi sekarang (diperbarui otomatis oleh supabase-js kalau hampir kedaluwarsa), untuk server game. */
  async getAccessToken() {
    if (TEST_AUTH) return this._testToken();
    const client = await this._getClient();
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return data.session?.access_token || null;
  }

  // ---------- akun uji lokal (TEST_AUTH, hanya npm run dev / e2e) ----------
  _startTest() {
    let id = null;
    try {
      id = localStorage.getItem('zootoss-test-user');
      if (!id) { id = `test-${Math.random().toString(36).slice(2, 10)}`; localStorage.setItem('zootoss-test-user', id); }
    } catch { id = 'test-user'; }
    const wallet = (() => { try { return localStorage.getItem('zootoss-test-wallet'); } catch { return null; } })();
    this.providers = { anonymous: true, google: false, web3: false };
    this.user = { id, anonymous: !wallet, email: null, wallet, label: wallet ? `Wallet ${wallet.slice(0, 6)}…${wallet.slice(-4)}` : 'Guest' };
    this._started = true;
    this._setStatus('connecting');
    return this.user;
  }

  _testToken() {
    if (!this.user) return null;
    const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    return `${b64({ alg: 'none' })}.${b64({ sub: this.user.id, test_web3: this.user.wallet || undefined })}.test`;
  }

  /**
   * Login Google; pindah halaman ke Google lalu kembali ke game.  /**
   * Login Google; pindah halaman ke Google lalu kembali ke game.
   * Guest → identitas Google ditautkan ke akun guest (id & save tetap). Kalau "manual linking" mati, login biasa.
   * Kalau akun Google itu ternyata sudah punya akun sendiri (dipakai di perangkat lain), Supabase menolak
   * penautannya setelah kembali (redirectError identity_already_exists); main.js lalu memanggil ini dengan
   * link: false untuk login ke akun tersebut.
   */
  async signInWithGoogle({ link = true } = {}) {
    const client = await this._getClient();
    if (!client) throw cloudError('disabled');
    const options = { redirectTo: returnUrl() };
    if (link && this.user?.anonymous) {
      const { error } = await client.auth.linkIdentity({ provider: 'google', options });
      if (!error) return;
      console.warn('[cloud] linkIdentity failed, falling back to sign-in', error);
    }
    const { error } = await client.auth.signInWithOAuth({ provider: 'google', options });
    if (error) throw cloudError('failed', error);
  }

  /** Login wallet (Sign in with Ethereum: tanda tangan pesan, tanpa transaksi). Akun wallet = akun terpisah dari guest. */
  async signInWithWallet(wallet) {
    const client = await this._getClient();
    if (!client) throw cloudError('disabled');
    if (!wallet) throw cloudError('no-wallet');
    const reasonOf = (err) => {
      const msg = `${err?.code || ''} ${err?.message || ''}`;
      return /rejected|denied|4001|ACTION_REJECTED/i.test(msg) ? 'rejected'
        : /disabled|not enabled|provider/i.test(msg) ? 'disabled' : 'failed';
    };
    let res;
    try {
      // Menolak tanda tangan di wallet dilempar langsung (bukan dikembalikan sebagai error)
      res = await client.auth.signInWithWeb3({
        chain: 'ethereum', statement: WALLET_STATEMENT, wallet, options: { captchaToken: await captchaToken() },
      });
    } catch (err) {
      throw cloudError(reasonOf(err), err);
    }
    if (res.error) throw cloudError(reasonOf(res.error), res.error);
    return describeUser(res.data.user);
  }

  // ---------- Leaderboard global (sejak 0.19.0; SQL: supabase/migrations/*_leaderboard_errors_cleanup.sql) ----------
  // Ditulis server game dari progres di server (sejak 0.21.0); browser hanya membaca get_leaderboard.
  // Fungsi SQL belum dijalankan di Supabase → PostgREST menjawab "function not found": leaderboard disembunyikan.
  leaderboardAvailable = true;

  _rpcMissing(error) {
    return /PGRST202|Could not find the function|does not exist|404/i.test(`${error?.code || ''} ${error?.message || ''}`);
  }

  /** Papan peringkat: [{ rank, name, value, is_me }] atau null kalau belum tersedia. */
  async getLeaderboard(board = 'catches', limit = 20) {
    if (TEST_AUTH) return null;
    const client = await this._getClient();
    const trophies = board === 'trophies';
    if (!client || !(trophies ? this.trophyBoardAvailable : this.leaderboardAvailable)) return null;
    // Trofi battle (sejak 0.22.0) ada di tabel sendiri: get_battle_leaderboard (SQL *_battles.sql)
    const { data, error } = trophies
      ? await client.rpc('get_battle_leaderboard', { p_limit: limit })
      : await client.rpc('get_leaderboard', { p_board: board, p_limit: limit });
    if (error) {
      if (!this._rpcMissing(error)) console.warn('[cloud] get_leaderboard failed', error);
      else if (trophies) this.trophyBoardAvailable = false;
      else this.leaderboardAvailable = false;
      return null;
    }
    return data || [];
  }
  trophyBoardAvailable = true;

  // ---------- Laporan error (tabel client_errors, hanya insert) ----------
  /** Kirim satu laporan error. Gagal diam-diam (tabel belum dibuat / offline). */
  async reportError({ version, message, stack, url, userAgent }) {
    if (TEST_AUTH) return false;
    const client = await this._getClient();
    if (!client || !this.user) return false;
    const cut = (t, n) => (t == null ? null : String(t).slice(0, n));
    const { error } = await client.from('client_errors').insert({
      version: cut(version, 20), message: cut(message, 500) || 'unknown', stack: cut(stack, 4000),
      url: cut(url, 300), user_agent: cut(userAgent, 300),
    });
    return !error;
  }

  /**
   * Dengarkan "colekan" di satu topik Realtime (Broadcast): kabar bahwa room battle teman berubah (server/rooms.js).
   * Isi colekan tidak dipercaya; pemanggil hanya memakainya sebagai tanda untuk bertanya ke server game.
   * @param {string} topic                           nama topik dari server (acak, hanya untuk dua pemain room)
   * @param {(payload: object) => void} onPoke
   * @param {(live: boolean) => void} [onStatus]     true = tersambung (kabar datang seketika), false = terputus
   * @returns {Promise<() => void>} berhenti mendengarkan
   */
  async listenTopic(topic, onPoke, onStatus = () => {}) {
    if (TEST_AUTH) {
      // Server uji lokal: Server-Sent Events dari vite.config.js menggantikan Supabase Realtime.
      // window.__ztNoPush = true (dipasang tes) meniru Realtime yang tidak tersambung: game bertanya tiap detik.
      if (globalThis.__ztNoPush) { onStatus(false); return () => {}; }
      const es = new EventSource(`/__dev/room-events?topic=${encodeURIComponent(topic)}`);
      es.onopen = () => onStatus(true);
      es.onerror = () => onStatus(false);
      es.onmessage = (e) => { let p = {}; try { p = JSON.parse(e.data) || {}; } catch { /* colekan tanpa isi */ } onPoke(p); };
      return () => es.close();
    }
    const client = await this._getClient();
    if (!client) return () => {};
    const channel = client.channel(topic, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'poke' }, (m) => onPoke(m?.payload || {}))
      .subscribe((status) => onStatus(status === 'SUBSCRIBED'));
    return () => { Promise.resolve(client.removeChannel(channel)).catch(() => {}); };
  }

  async signOut() {
    if (TEST_AUTH) {
      try { localStorage.removeItem('zootoss-test-user'); localStorage.removeItem('zootoss-test-wallet'); } catch { /* abaikan */ }
      this.user = null;
      return;
    }
    const client = await this._getClient();
    if (!client) return;
    await client.auth.signOut();
    this.user = null;
  }
}

export const cloud = new CloudSave();
