// Zoo Toss — cloud save di Supabase (sejak 0.17.0).
//
// - Pemain otomatis jadi guest (akun anonim Supabase): save langsung tersimpan di cloud tanpa form login.
// - Login Google (akun guest ditautkan, jadi id & save tetap sama) atau wallet (Sign in with Ethereum)
//   supaya save bisa dibuka di perangkat lain.
// - Tabel & aturan aksesnya (Row Level Security): supabase/migrations/*_create_saves.sql, setup: docs/cloud-save.md.
// - Tanpa konfigurasi (env VITE_PUBLIC_SUPABASE_* kosong, mis. npm run dev tanpa .env.local) semuanya nonaktif
//   dan game hanya memakai localStorage seperti sebelumnya.
//
// supabase-js dimuat dinamis (chunk terpisah), sama seperti ethers.

import { isFreshSave } from './gameState.js';

// Diisi integrasi Supabase di Vercel saat build. Keduanya memang publik (aman di browser): aksesnya dijaga RLS.
const SUPABASE_URL = import.meta.env.VITE_PUBLIC_SUPABASE_URL || '';
const SUPABASE_KEY = import.meta.env.VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY || '';
// "[SENSITIVE]" = placeholder dari `vercel env pull` untuk env Sensitive, bukan nilai asli
export const CLOUD_CONFIGURED = /^https:\/\/\S+$/.test(SUPABASE_URL) && SUPABASE_KEY.length > 20 && !/SENSITIVE/.test(SUPABASE_KEY);

const WALLET_STATEMENT = 'Sign in to Zoo Toss to keep your save on every device.';

/** Data user untuk tampilan: label "Guest", email, atau "Wallet 0x12…ab". */
function describeUser(u) {
  if (!u) return null;
  const anonymous = Boolean(u.is_anonymous);
  const email = u.email || u.user_metadata?.email || null;
  const wallet = (JSON.stringify(u.identities || []) + JSON.stringify(u.user_metadata || {})).match(/0x[a-fA-F0-9]{40}/)?.[0] || null;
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

/**
 * Pilih tindakan sinkron saat sesi cloud siap.
 *
 * Versi save = savedAt. Tiap upload mencatat `writer` (id perangkat) dan `prev` (versi yang digantikannya).
 * "Save terbaru" tidak bisa dinilai dari savedAt saja: savedAt berubah di tiap save() (bayaran per menit,
 * tab ditutup), jadi perangkat yang dibiarkan terbuka selalu tampak "lebih baru" dari progres asli di perangkat lain.
 *
 * @param {object|null} local       save di perangkat ini (GameState.toSaveData())
 * @param {object|null} cloud       save di cloud untuk akun ini (kolom data), null kalau belum ada
 * @param {boolean}     sameAccount perangkat ini terakhir sinkron dengan akun yang sama
 * @param {number}      baseVersion versi cloud yang terakhir dikonfirmasi perangkat ini
 * @param {string}      deviceId    id perangkat ini
 * @returns {'upload'|'download'|'none'|'ask'}
 */
export function decideSync({ local, cloud, sameAccount, baseVersion, deviceId }) {
  if (!cloud) return 'upload';
  const l = local?.savedAt ?? 0, c = cloud.savedAt ?? 0;
  if (c === l) return 'none';
  if (!sameAccount) {
    // Akun lain dari yang terakhir dipakai di perangkat ini (baru login / perangkat baru): jangan diam-diam menimpa progres
    if (isFreshSave(local)) return 'download';
    if (isFreshSave(cloud)) return 'upload';
    return 'ask';
  }
  // Cloud masih versi yang terakhir disinkronkan, atau ditulis perangkat ini sendiri → perangkat ini yang terbaru
  if (c === baseVersion || cloud.writer === deviceId) return 'upload';
  // Perangkat lain menyimpan sejak sinkron terakhir: aman diunduh kalau di sini tidak ada perubahan sejak itu
  if (l === baseVersion) return 'download';
  return 'ask'; // dua-duanya berubah
}

class CloudSave {
  constructor() {
    this.client = null;
    this.user = null;          // describeUser(...)
    this.accessToken = null;   // untuk upload keepalive saat tab ditutup
    this.providers = { anonymous: false, google: false, web3: false };
    this.status = CLOUD_CONFIGURED ? 'connecting' : 'off'; // off | connecting | synced | saving | offline | signed-out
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
        this.accessToken = session?.access_token || null;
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
    const client = await this._getClient();
    if (!client) return null;
    try {
      await this._loadProviders();
      let { data: { session } } = await client.auth.getSession();
      if (!session && this.providers.anonymous) {
        const { data, error } = await client.auth.signInAnonymously();
        if (error) throw error;
        session = data.session;
      }
      this.accessToken = session?.access_token || null;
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

  /** Save di cloud untuk akun ini & mode ini: { data, updatedAt } atau null. */
  async load(mode) {
    const client = await this._getClient();
    if (!client || !this.user) return null;
    const { data, error } = await client.from('saves')
      .select('data, updated_at')
      .eq('user_id', this.user.id)
      .eq('mode', mode)
      .limit(1);
    if (error) throw error;
    return data?.[0] ? { data: data[0].data, updatedAt: data[0].updated_at } : null;
  }

  /**
   * Tulis save ke cloud HANYA kalau save di cloud masih versi `baseVersion` (savedAt yang terakhir diketahui
   * perangkat ini): satu UPDATE atomik dengan filter data->>savedAt. Jadi dua perangkat tidak saling menimpa
   * diam-diam; yang kalah dapat 'conflict' lalu menyinkronkan ulang. baseVersion null = belum ada baris (INSERT).
   * @returns {Promise<'ok'|'conflict'|'error'>}
   */
  async upload(mode, saveData, baseVersion) {
    const client = await this._getClient();
    if (!client || !this.user) return 'error';
    this._setStatus('saving');
    let res;
    if (baseVersion == null) {
      res = await client.from('saves').insert({ user_id: this.user.id, mode, data: saveData });
      if (res.error?.code === '23505') return this._conflict(); // baris sudah dibuat perangkat lain
    } else {
      res = await client.from('saves')
        .update({ data: saveData })
        .eq('user_id', this.user.id)
        .eq('mode', mode)
        .eq('data->>savedAt', String(baseVersion))
        .select('mode');
      if (!res.error && !res.data?.length) return this._conflict(); // versi di cloud sudah berganti
    }
    if (res.error) {
      console.warn('[cloud] upload failed', res.error);
      this._setStatus('offline');
      return 'error';
    }
    this.markSynced();
    return 'ok';
  }

  _conflict() {
    this._setStatus('connecting');
    return 'conflict';
  }

  /**
   * Upload terakhir saat tab ditutup / disembunyikan: fetch keepalive supaya tetap terkirim setelah halaman pergi.
   * Aturan versinya sama dengan upload(); hasilnya tidak bisa ditunggu, jadi main.js mencatatnya sebagai "pending".
   */
  uploadOnExit(mode, saveData, baseVersion) {
    if (!this.user || !this.accessToken) return;
    const headers = {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${this.accessToken}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    };
    const params = new URLSearchParams();
    let method = 'POST', body = { user_id: this.user.id, mode, data: saveData };
    if (baseVersion != null) {
      method = 'PATCH';
      body = { data: saveData };
      params.set('user_id', `eq.${this.user.id}`);
      params.set('mode', `eq.${mode}`);
      params.set('data->>savedAt', `eq.${baseVersion}`);
    }
    try {
      fetch(`${SUPABASE_URL}/rest/v1/saves${method === 'PATCH' ? `?${params}` : ''}`, {
        method, keepalive: true, headers, body: JSON.stringify(body),
      }).catch(() => {});
    } catch { /* keepalive tidak didukung / body terlalu besar: save lokal tetap ada */ }
  }

  /**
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
      res = await client.auth.signInWithWeb3({ chain: 'ethereum', statement: WALLET_STATEMENT, wallet });
    } catch (err) {
      throw cloudError(reasonOf(err), err);
    }
    if (res.error) throw cloudError(reasonOf(res.error), res.error);
    return describeUser(res.data.user);
  }

  // ---------- Leaderboard global (sejak 0.19.0; SQL: supabase/migrations/*_leaderboard_errors_cleanup.sql) ----------
  // Fungsi SQL belum dijalankan di Supabase → PostgREST menjawab "function not found": leaderboard disembunyikan.
  leaderboardAvailable = true;

  _rpcMissing(error) {
    return /PGRST202|Could not find the function|does not exist|404/i.test(`${error?.code || ''} ${error?.message || ''}`);
  }

  /** Kirim statistik pemain (server memeriksa kewajarannya, lihat submit_score). @returns {Promise<boolean>} */
  async submitScore({ name, catches, bestDistance, rebirths, achievements }) {
    const client = await this._getClient();
    if (!client || !this.user || !this.leaderboardAvailable) return false;
    const { error } = await client.rpc('submit_score', {
      p_name: name || '', p_catches: Math.floor(catches || 0), p_best_distance: Math.floor(bestDistance || 0),
      p_rebirths: Math.floor(rebirths || 0), p_achievements: Math.floor(achievements || 0),
    });
    if (error) {
      if (this._rpcMissing(error)) this.leaderboardAvailable = false;
      else console.warn('[cloud] submit_score failed', error);
      return false;
    }
    return true;
  }

  /** Papan peringkat: [{ rank, name, value, is_me }] atau null kalau belum tersedia. */
  async getLeaderboard(board = 'catches', limit = 20) {
    const client = await this._getClient();
    if (!client || !this.leaderboardAvailable) return null;
    const { data, error } = await client.rpc('get_leaderboard', { p_board: board, p_limit: limit });
    if (error) {
      if (this._rpcMissing(error)) this.leaderboardAvailable = false;
      else console.warn('[cloud] get_leaderboard failed', error);
      return null;
    }
    return data || [];
  }

  // ---------- Laporan error (tabel client_errors, hanya insert) ----------
  /** Kirim satu laporan error. Gagal diam-diam (tabel belum dibuat / offline). */
  async reportError({ version, message, stack, url, userAgent }) {
    const client = await this._getClient();
    if (!client || !this.user) return false;
    const cut = (t, n) => (t == null ? null : String(t).slice(0, n));
    const { error } = await client.from('client_errors').insert({
      version: cut(version, 20), message: cut(message, 500) || 'unknown', stack: cut(stack, 4000),
      url: cut(url, 300), user_agent: cut(userAgent, 300),
    });
    return !error;
  }

  async signOut() {
    const client = await this._getClient();
    if (!client) return;
    await client.auth.signOut();
    this.user = null;
    this.accessToken = null;
  }
}

export const cloud = new CloudSave();
