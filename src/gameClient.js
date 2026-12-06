// Zoo Toss — jalur semua aksi yang mengubah progres (sejak 0.21.0).
//
// Mode online (cloud aktif & mode Hard): aksi dikirim ke server game (POST /api/game, lihat server/gameServer.js).
// Server menghitung hasilnya dengan RNG & jamnya sendiri lalu mengembalikan state baru; browser hanya menampilkan.
// Save tidak lagi ditulis browser, jadi mengedit localStorage / memanggil Supabase langsung tidak mengubah progres.
//
// Mode lokal (npm run dev tanpa Supabase, atau mode Easy): aksi yang sama dijalankan di browser (src/gameActions.js)
// dan disimpan di localStorage seperti dulu.
//
// Gaji per menit & Power latihan: di antara permintaan, browser menghitung perkiraannya sendiri (predict) dengan jam
// yang disamakan dengan server; tiap jawaban server menggantinya dengan angka resmi. Detak `tick` tiap 30 dtk
// membuat server membayar gaji selama pemain online (server membayar paling banyak 120 dtk sekaligus).

import { GameState } from './gameState.js';
import { runAction, settle, ActionError } from './gameActions.js';

export const HEARTBEAT_MS = 30_000;
const API_URL = '/api/game';

/** Gagal menghubungi server (jaringan putus, server error, sesi login hilang). */
export class OfflineError extends Error {
  constructor(message = 'offline') {
    super(message);
    this.code = 'offline';
  }
}

function browserTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

/**
 * @param {object}   opts
 * @param {GameState} opts.state      state yang ditampilkan game
 * @param {boolean}  opts.online      true = server game; false = dijalankan di browser
 * @param {() => Promise<string|null>} [opts.getToken]   access token Supabase (mode online)
 * @param {(status: 'online'|'offline') => void} [opts.onStatus]
 * @param {(data: object) => void} [opts.onState]       dipanggil setelah state dari server dipasang
 */
export function createGameClient({ state, online, getToken = async () => null, onStatus = () => {}, onState = () => {}, fetchImpl }) {
  const timeZone = browserTimeZone();
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  let offset = 0;          // jam server − jam browser (ms)
  let queue = Promise.resolve();
  let pendingCommit = null; // hasil yang ditunda (lemparan sedang terbang)
  let paused = false;       // tab ini dijeda (game terbuka di tab lain)
  let lastOk = 0;

  const now = () => Date.now() + offset;

  function flush() {
    const c = pendingCommit;
    pendingCommit = null;
    c?.();
  }

  // ---------- mode online ----------
  /** Kirim satu permintaan ke server game. needState = jawaban harus berisi save (aksi game); false = hasil saja. */
  async function post(action, params, needState = true) {
    if (paused) throw new OfflineError('paused');
    const token = await getToken();
    if (!token) throw new OfflineError('no_session');
    const sentAt = Date.now();
    let res;
    try {
      res = await doFetch(API_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, params, timeZone }),
      });
    } catch (err) {
      throw new OfflineError(err?.message || 'network');
    }
    let body = null;
    try { body = await res.json(); } catch { /* bukan JSON */ }
    if (res.ok && body?.error) throw new ActionError(body.error, body.detail); // ditolak aturan game
    if (res.ok && (needState ? body?.state : body?.result)) {
      if (Number.isFinite(body.serverTime)) offset = body.serverTime - (sentAt + Date.now()) / 2;
      lastOk = Date.now();
      onStatus('online');
      return body;
    }
    if (res.status === 401 || res.status >= 500 || !body?.error) throw new OfflineError(body?.error || `http_${res.status}`);
    throw new ActionError(res.status === 429 ? 'rate_limited' : body.error, body.detail);
  }

  function applyServerState(data) {
    state.loadData(data);
    onState(data);
  }

  // ---------- mode lokal ----------
  function runLocal(action, params) {
    const next = new GameState({ data: state.toSaveData(), persist: false });
    next.timeZone = timeZone;
    const result = runAction(next, action, params, { now: Date.now(), rng: Math.random, timeZone });
    const data = next.toSaveData();
    return {
      result,
      commit: () => {
        state.loadData(data);
        state.save();
      },
    };
  }

  /** Satu permintaan sekaligus, berurutan. */
  function enqueue(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  }

  /**
   * Jalankan aksi dan pasang hasilnya. @returns {Promise<object>} hasil untuk tampilan.
   * Gagal: ActionError (code: no_cash, pen_full, …) atau OfflineError.
   */
  function act(action, params = {}) {
    return actDeferred(action, params).then(({ result, commit }) => {
      commit();
      return result;
    });
  }

  /**
   * Seperti act(), tapi state baru baru dipasang saat commit() dipanggil (mis. setelah animasi lemparan), supaya
   * uang & hewan tidak muncul sebelum makanan mendarat. Aksi berikutnya memasangnya lebih dulu kalau belum.
   * @returns {Promise<{ result: object, commit: () => void }>}
   */
  function actDeferred(action, params = {}) {
    return enqueue(async () => {
      flush();
      let out;
      if (!online) {
        out = runLocal(action, params);
      } else {
        try {
          const body = await post(action, params);
          out = { result: body.result || {}, commit: () => applyServerState(body.state) };
        } catch (err) {
          if (err instanceof OfflineError) onStatus('offline');
          throw err;
        }
      }
      let done = false;
      const commit = () => {
        if (done) return;
        done = true;
        if (pendingCommit === commit) pendingCommit = null;
        out.commit();
      };
      pendingCommit = commit;
      return { result: out.result, commit };
    });
  }

  /**
   * Permintaan yang tidak mengubah save (room battle teman: server/rooms.js). Tidak lewat antrean aksi dan tidak
   * memasang state, jadi boleh dipanggil berkala (tiap ±1 dtk) tanpa menahan aksi lain. Hanya ada di mode online.
   * @returns {Promise<object>} result dari server. Gagal: ActionError atau OfflineError.
   */
  async function query(action, params = {}) {
    if (!online) throw new ActionError('room_unavailable');
    return (await post(action, params, false)).result;
  }

  /**
   * Perkiraan gaji & Power latihan sampai detik ini (dipanggil tiap detik untuk tampilan).
   * Mode lokal: ini pembayaran sungguhan dan disimpan. Mode online: hanya tampilan, server tetap yang menghitung.
   */
  function predict() {
    if (pendingCommit) return { income: 0, power: 0 }; // tunggu lemparan mendarat
    const paid = settle(state, now());
    if (!online && (paid.income > 0 || paid.power > 0)) state.save();
    return paid;
  }

  return {
    online,
    timeZone,
    now,
    act,
    actDeferred,
    query,
    predict,
    flush,
    get busy() { return Boolean(pendingCommit); },
    get lastOkAt() { return lastOk; },
    pause() { paused = true; },
  };
}
