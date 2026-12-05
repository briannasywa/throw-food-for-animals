// Zoo Toss — server game (sejak 0.21.0). Dipakai oleh api/game.js (Vercel Function) dan oleh tes.
//
// Semua progres dihitung di sini: browser mengirim aksi ({ action, params }), server memuat save pemain, menjalankan
// aksi dengan RNG & jam server (src/gameActions.js), menyimpan, lalu mengembalikan state baru + hasil untuk animasi.
// Browser tidak bisa lagi menulis save (lihat supabase/migrations/*_server_authoritative.sql). Tiap save ditandatangani
// server (HMAC, field sig); save tanpa tanda tangan yang cocok (ditulis browser versi lama, atau diedit langsung di
// database) dirapikan dulu dengan sanitizeSaveData sebelum dipakai.
//
// Dependensi disuntikkan supaya bisa diuji tanpa jaringan:
//   store      { load(uid, mode) → { data, version } | null,
//                save(uid, mode, data, prevVersion) → 'ok' | 'conflict'   (prevVersion null = baris baru),
//                upsertLeaderboard(uid, row) }
//              version = penanda versi baris (Supabase: kolom updated_at); save hanya berhasil kalau belum berubah.
//   verifyUser (token) → { id, web3Address?, loadWeb3Address?() } | null   (alamat wallet dari identitas Web3 akun)
//   chain      { inventory(shopAddress, wallet) → { powerUnits, baitUnits, powerPerBuy } }  (opsional)
//   secret     kunci HMAC untuk tiket pemindahan progres guest → akun wallet

import { createHmac, timingSafeEqual } from 'node:crypto';
import { GameState, isFreshSave, saveSummary } from '../src/gameState.js';
import { runAction, sanitizeSaveData, ActionError, ACTION_NAMES, SERVER_AUTH_VERSION } from '../src/gameActions.js';
import { SHOP_CONTRACT_ADDRESS, PREVIOUS_SHOP_ADDRESSES } from '../src/web3Config.js';

export const MODE = 'hard'; // mode online; Easy hanya untuk uji lokal (tanpa server)
const MAX_BODY = 8 * 1024;
const RATE = { windowMs: 10_000, max: 40 }; // per pemain per instance
const TICKET_TTL_MS = 10 * 60 * 1000;
const WEB3_SYNC_MIN_MS = 4000;
const SERVER_ACTIONS = ['web3Sync', 'transferPrepare', 'transferClaim'];

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

/** JSON dengan kunci objek terurut: Postgres (jsonb) menyimpan kunci dengan urutan sendiri, tanda tangan harus sama. */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(x => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const sameText = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Zona waktu IANA dari browser, atau null kalau tidak valid. */
function validTimeZone(tz) {
  if (typeof tz !== 'string' || tz.length > 64) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return null; }
}

export function createGameServer({ store, verifyUser, chain = null, secret, now = () => Date.now(), rng = Math.random, log = console }) {
  const hits = new Map();
  const rateLimited = (uid) => {
    const t = now();
    const recent = (hits.get(uid) || []).filter(x => t - x < RATE.windowMs);
    recent.push(t);
    hits.set(uid, recent);
    if (hits.size > 10_000) hits.clear();
    return recent.length > RATE.max;
  };

  // ---------- tiket pemindahan progres (HMAC, tanpa tabel) ----------
  // Satu kunci, dua keperluan yang dipisah awalan (tiket tidak bisa dipakai sebagai tanda tangan save, dan sebaliknya)
  const sign = (payload) => createHmac('sha256', secret).update(`ticket:${payload}`).digest('base64url');
  const signSave = (data) => {
    const { sig, ...rest } = data;
    return createHmac('sha256', secret).update(`save:${canonicalJson(rest)}`).digest('base64url');
  };
  function makeTicket(fromUid) {
    const payload = Buffer.from(JSON.stringify({ from: fromUid, exp: now() + TICKET_TTL_MS })).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }
  function readTicket(ticket) {
    if (typeof ticket !== 'string' || ticket.length > 512 || !ticket.includes('.')) return null;
    const [payload, mac] = ticket.split('.');
    if (!sameText(sign(payload), mac)) return null;
    try {
      const t = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return typeof t.from === 'string' && t.exp > now() ? t : null;
    } catch { return null; }
  }

  // ---------- muat / simpan ----------
  async function loadState(uid) {
    const row = await store.load(uid, MODE);
    let data = row?.data ?? null;
    let migrated = false;
    const trusted = data && (data.serverAuth || 0) >= SERVER_AUTH_VERSION && sameText(data.sig, signSave(data));
    if (data && !trusted) {
      // Save lama dari browser (sebelum 0.21.0): dirapikan sekali. serverAuth ada tapi tanda tangan salah = baris
      // diubah di luar server (mis. sebelum SQL server_authoritative dijalankan): dirapikan juga, dan dicatat.
      if ((data.serverAuth || 0) >= SERVER_AUTH_VERSION) log.warn?.('[game] save changed outside the server, cleaned', uid);
      data = sanitizeSaveData(data, now());
      migrated = true;
    }
    const state = new GameState({ data: data || { lastSettledAt: now(), serverAuth: SERVER_AUTH_VERSION }, persist: false });
    return { state, exists: Boolean(row), version: row ? (row.version ?? 0) : null, migrated };
  }

  async function saveState(uid, loaded) {
    const { state, version } = loaded;
    state.rev = (state.rev || 0) + 1; // nomor revisi (informasi); bentrok dicek lewat version
    const data = state.toSaveData();
    data.sig = signSave(data);
    return store.save(uid, MODE, data, version);
  }

  async function updateLeaderboard(uid, state) {
    if (!store.upsertLeaderboard) return;
    try {
      await store.upsertLeaderboard(uid, {
        name: state.nickname || `Player-${uid.replace(/-/g, '').slice(0, 4).toUpperCase()}`,
        catches: state.totalCatches,
        best_distance: Math.min(5000, state.bestDistance),
        rebirths: state.rebirthCount,
        achievements: state.achievements.length,
      });
    } catch (err) {
      log.warn?.('[game] leaderboard update skipped', err?.message || err);
    }
  }

  /** Muat → ubah → simpan, diulang kalau ada permintaan lain yang menyimpan duluan (kontrol revisi). */
  async function withState(uid, mutate) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const loaded = await loadState(uid);
      const result = await mutate(loaded.state, loaded);
      const res = await saveState(uid, loaded);
      if (res === 'ok') return { state: loaded.state, result, loaded };
    }
    throw new ActionError('busy');
  }

  // ---------- aksi khusus server ----------
  async function web3Sync(uid, user) {
    if (!chain) throw new ActionError('unavailable');
    const wallet = user.web3Address ?? (await user.loadWeb3Address?.()) ?? null;
    if (!wallet) throw new ActionError('wallet_required');
    const shops = [SHOP_CONTRACT_ADDRESS, ...PREVIOUS_SHOP_ADDRESSES.filter(a => a.toLowerCase() !== SHOP_CONTRACT_ADDRESS.toLowerCase())];
    // Baca chain dulu (di luar loop simpan), lalu kreditkan
    const invs = [];
    try {
      for (const shop of shops) invs.push({ shop, inv: await chain.inventory(shop, wallet) });
    } catch (err) {
      log.warn?.('[game] chain read failed', err?.message || err);
      throw new ActionError('unavailable');
    }
    return withState(uid, (s) => {
      if (now() - (s.lastWeb3SyncAt || 0) < WEB3_SYNC_MIN_MS) throw new ActionError('too_fast');
      s.lastWeb3SyncAt = now();
      const total = { buys: 0, powerGained: 0, baits: 0 };
      for (const { shop, inv } of invs) {
        if (!inv) continue;
        const r = s.applyWeb3Inventory(`${shop}:${wallet}`.toLowerCase(), inv.powerUnits, inv.baitUnits, inv.powerPerBuy);
        total.buys += r.buys; total.powerGained += r.powerGained; total.baits += r.baits;
      }
      return total;
    });
  }

  async function transferClaim(uid, params) {
    const t = readTicket(params.ticket);
    if (!t) throw new ActionError('bad_ticket');
    if (t.from === uid) return { state: (await loadState(uid)).state, result: { moved: false } };
    const source = await loadState(t.from);
    const target = await loadState(uid);
    const sourceData = source.state.toSaveData();
    const targetData = target.state.toSaveData();
    const sourceFresh = !source.exists || isFreshSave(sourceData);
    const targetFresh = !target.exists || isFreshSave(targetData);
    if (sourceFresh) return { state: target.state, result: { moved: false } };
    if (!targetFresh && !['guest', 'account'].includes(params.choice)) {
      return { state: target.state, result: { conflict: true, guest: saveSummary(sourceData), account: saveSummary(targetData) } };
    }
    if (!targetFresh && params.choice === 'account') return { state: target.state, result: { moved: false } };
    // Pindahkan progres guest ke akun ini, lalu kosongkan save guest (progres tidak boleh ada di dua akun)
    const moved = await withState(uid, (s) => {
      s.loadData({ ...sourceData, nickname: s.nickname || sourceData.nickname, lastSettledAt: now() });
      return { moved: true };
    });
    await withState(t.from, (s) => { s.loadData({ lastSettledAt: now(), serverAuth: SERVER_AUTH_VERSION }); return {}; });
    return moved;
  }

  // ---------- HTTP ----------
  async function handle(request) {
    if (request.method === 'GET') return json({ ok: true, mode: MODE, actions: [...ACTION_NAMES, ...SERVER_ACTIONS] });
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

    const auth = request.headers.get('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) return json({ error: 'unauthenticated' }, 401);
    let user;
    try {
      user = await verifyUser(token);
    } catch (err) {
      log.warn?.('[game] auth check failed', err?.message || err);
      return json({ error: 'auth_unavailable' }, 503);
    }
    if (!user?.id) return json({ error: 'unauthenticated' }, 401);
    if (rateLimited(user.id)) return json({ error: 'rate_limited' }, 429);

    let body;
    try {
      const text = await request.text();
      if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
      body = JSON.parse(text || '{}');
    } catch {
      return json({ error: 'bad_json' }, 400);
    }
    const action = typeof body?.action === 'string' ? body.action : '';
    const params = body?.params && typeof body.params === 'object' && !Array.isArray(body.params) ? body.params : {};
    const ctx = { now: now(), rng, timeZone: validTimeZone(body?.timeZone) };

    try {
      let out;
      if (action === 'web3Sync') out = await web3Sync(user.id, user);
      else if (action === 'transferPrepare') out = { state: (await loadState(user.id)).state, result: { ticket: makeTicket(user.id) } };
      else if (action === 'transferClaim') out = await transferClaim(user.id, params);
      else {
        out = await withState(user.id, (s) => {
          ctx.now = now();
          return runAction(s, action, params, ctx);
        });
      }
      // Leaderboard dari data server: saat dimuat, rebirth, ganti nama, achievement baru, tiap 10 tangkapan
      const r = out.result || {};
      const caughtNow = Boolean(r.caught || r.outcome);
      if (['sync', 'rebirth', 'setName', 'transferClaim'].includes(action) || r.achievements?.length
        || (caughtNow && out.state.totalCatches % 10 === 0)) {
        await updateLeaderboard(user.id, out.state);
      }
      return json({ state: out.state.toSaveData(), result: out.result || {}, serverTime: now() });
    } catch (err) {
      if (err instanceof ActionError) {
        // Penolakan aturan game (uang kurang, Pen penuh, terlalu cepat, …) = jawaban biasa (200 + error), supaya
        // browser tidak mencatatnya sebagai error jaringan. 400 = permintaan rusak / palsu, 409 = bentrok terus.
        const status = err.code === 'unknown_action' || err.code === 'bad_params' ? 400 : err.code === 'busy' ? 409 : 200;
        return json({ error: err.code, detail: err.message !== err.code ? err.message : undefined }, status);
      }
      log.error?.('[game] action failed', action, err);
      return json({ error: 'server_error' }, 500);
    }
  }

  return { handle, makeTicket, readTicket };
}

/** Penyimpanan di memori: untuk tes & dev lokal (GAME_STORE=memory). */
export function memoryStore() {
  const rows = new Map();
  const leaderboard = new Map();
  return {
    rows, leaderboard,
    versions: new Map(),
    async load(uid, mode) {
      const key = `${uid}:${mode}`;
      const r = rows.get(key);
      return r ? { data: structuredClone(r), version: this.versions.get(key) ?? 0 } : null;
    },
    async save(uid, mode, data, prevVersion) {
      const key = `${uid}:${mode}`;
      const cur = rows.get(key);
      if (prevVersion === null) { if (cur) return 'conflict'; }
      else if (!cur || (this.versions.get(key) ?? 0) !== prevVersion) return 'conflict';
      rows.set(key, structuredClone(data));
      this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
      return 'ok';
    },
    async upsertLeaderboard(uid, row) { leaderboard.set(uid, { ...row }); },
  };
}
