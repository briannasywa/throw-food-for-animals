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
//                save(uid, mode, data, prevVersion) → { version } | 'ok' | 'conflict'   (prevVersion null = baris baru),
//                upsertLeaderboard(uid, row) }
//              version = penanda versi baris (Supabase: kolom updated_at, diisi trigger di TIAP penulisan); save hanya
//              berhasil kalau baris belum berubah. save yang mengembalikan { version } (versi baris sesudah ditulis)
//              memungkinkan cache save di bawah; 'ok' tanpa versi = tanpa cache.
//              Battle teman (sejak 0.26.0): roomGet / roomInsert / roomUpdate / roomDelete / roomCleanup / roomNotify,
//              lihat rooms.js.
//
// Cache save per instance (sejak 0.27.0): setelah menyimpan, server mengingat save itu + versi barisnya. Aksi berikutnya
// dari pemain yang sama langsung dihitung dari ingatan itu dan ditulis dengan syarat "versi baris masih sama" — satu
// panggilan database, bukan dua (muat + simpan). Kalau baris sudah ditulis pihak lain (instance lain, tab lain, admin),
// penulisan ditolak database dan aksi diulang dari save yang dimuat ulang. Penolakan aturan game (uang kurang, …) yang
// dihitung dari ingatan juga dicek ulang ke database dulu, supaya ingatan yang basi tidak pernah menolak aksi yang sah.
//   verifyUser (token) → { id, web3Address?, loadWeb3Address?() } | null   (alamat wallet dari identitas Web3 akun)
//   chain      { inventory(shopAddress, wallet) → { powerUnits, baitUnits, powerPerBuy } }  (opsional)
//   secret     kunci HMAC untuk tiket pemindahan progres guest → akun wallet
//   nft        { privateKey, contract, chainId } penanda tangan voucher NFT Champion (opsional; tanpa ini mint mati)
// Battle (sejak 0.22.0): tim pertahanan pemain disimpan di store (battle_teams) lewat findTeams / upsertTeam.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { GameState, isFreshSave, saveSummary } from '../src/gameState.js';
import { runAction, sanitizeSaveData, ActionError, ACTION_NAMES, SERVER_AUTH_VERSION, autoTeam } from '../src/gameActions.js';
import { SHOP_CONTRACT_ADDRESS, PREVIOUS_SHOP_ADDRESSES } from '../src/web3Config.js';
import { CHAMPION_WINS, TEAM_SIZE, teamSnapshot } from '../src/battleRules.js';
import { USDC_SKINS } from '../src/gameData.js';
import { animalKey, signChampion } from './nft.js';
import { createRooms, ROOM_ACTIONS } from './rooms.js';

export const MODE = 'hard'; // mode online; Easy hanya untuk uji lokal (tanpa server)
const MAX_BODY = 8 * 1024;
const RATE = { windowMs: 10_000, max: 40 }; // per pemain per instance
const TICKET_TTL_MS = 10 * 60 * 1000;
const WEB3_SYNC_MIN_MS = 4000;
const SERVER_ACTIONS = ['web3Sync', 'transferPrepare', 'transferClaim', 'nftVoucher', 'nftSync'];
const VOUCHER_TTL_S = 3600;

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

const CACHE_MAX = 300;               // save yang diingat per instance
const CACHE_TTL_MS = 10 * 60 * 1000; // ingatan lebih tua dari ini dimuat ulang dari database

export function createGameServer({ store, verifyUser, chain = null, secret, nft = null, now = () => Date.now(), rng = Math.random, log = console, roomLimits }) {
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

  // ---------- cache save per instance (lihat catatan di atas) ----------
  const cache = new Map(); // uid → { json, version, at }; urutan sisip = urutan pakai (yang terlama dibuang dulu)
  function cached(uid) {
    const c = cache.get(uid);
    if (!c) return null;
    if (now() - c.at > CACHE_TTL_MS) { cache.delete(uid); return null; }
    // Disimpan sebagai teks: tiap pemakaian mendapat salinan baru, jadi aksi yang gagal tidak bisa merusak ingatan
    return { state: new GameState({ data: JSON.parse(c.json), persist: false }), exists: true, version: c.version, migrated: false, cached: true };
  }
  function remember(uid, data, version) {
    cache.delete(uid);
    if (version === undefined || version === null) return;
    cache.set(uid, { json: JSON.stringify(data), version, at: now() });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  /** @returns {Promise<{ ok: boolean, data?: object, version?: any }>} version = versi baris sesudah ditulis (kalau store memberi tahu) */
  async function saveState(uid, loaded) {
    const { state, version } = loaded;
    state.rev = (state.rev || 0) + 1; // nomor revisi (informasi); bentrok dicek lewat version
    const data = state.toSaveData();
    data.sig = signSave(data);
    const res = await store.save(uid, MODE, data, version);
    if (res === 'conflict') return { ok: false };
    return { ok: true, data, version: res && typeof res === 'object' ? res.version : null };
  }

  const displayName = (uid, state) => state.nickname || `Player-${uid.replace(/-/g, '').slice(0, 4).toUpperCase()}`;

  async function updateLeaderboard(uid, state) {
    if (!store.upsertLeaderboard) return;
    try {
      await store.upsertLeaderboard(uid, {
        name: displayName(uid, state),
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
    for (let attempt = 0; attempt < 5; attempt++) {
      const loaded = (attempt === 0 && cached(uid)) || await loadState(uid);
      let result;
      try {
        result = await mutate(loaded.state, loaded);
      } catch (err) {
        // Ditolak aturan game berdasarkan ingatan: bisa saja basi (instance lain sudah menyimpan yang lebih baru),
        // jadi diputuskan ulang dari database. Error lain diteruskan apa adanya.
        if (loaded.cached && err instanceof ActionError) { cache.delete(uid); continue; }
        throw err;
      }
      const res = await saveState(uid, loaded);
      if (res.ok) {
        remember(uid, res.data, res.version);
        return { state: loaded.state, result, loaded };
      }
      cache.delete(uid);
    }
    throw new ActionError('busy');
  }

  // ---------- battle ----------
  // Id lawan di save pemain disamarkan (HMAC), supaya state yang dikirim ke browser tidak berisi user id orang lain.
  const opponentId = (userId) => createHmac('sha256', secret).update(`opp:${userId}`).digest('base64url').slice(0, 16);

  /** Simpan tim pertahanan (dibaca saat pemain lain mencari lawan). */
  async function saveTeam(uid, state) {
    if (!store.upsertTeam) return;
    const byUid = (u) => state.inventory.find(a => a.uid === u);
    const uids = (state.battle.team || []).filter(byUid).slice(0, TEAM_SIZE);
    const animals = (uids.length ? uids : autoTeam(state)).map(byUid).filter(Boolean);
    if (!animals.length) return;
    try {
      await store.upsertTeam(uid, { name: displayName(uid, state), trophies: state.battle.trophies, team: teamSnapshot(animals) });
    } catch (err) {
      log.warn?.('[game] battle team not saved', err?.message || err);
    }
  }

  /** Lawan pemain dengan trofi mirip (rentang melebar kalau kosong), bukan diri sendiri / lawan barusan. */
  async function pickOpponent(uid, state) {
    if (!store.findTeams) return null;
    const t = state.battle.trophies || 0;
    const recent = new Set(state.battle.recent || []);
    try {
      for (const range of [150, 400, 1200]) {
        const rows = (await store.findTeams(uid, { min: Math.max(0, t - range), max: t + range, limit: 30 }))
          .filter(r => r.user_id !== uid && !recent.has(opponentId(r.user_id)) && Array.isArray(r.team) && r.team.length);
        if (rows.length) {
          const r = rows[Math.floor(rng() * rows.length)];
          return { id: opponentId(r.user_id), name: r.name, trophies: r.trophies, team: r.team };
        }
      }
    } catch (err) {
      log.warn?.('[game] opponent search failed', err?.message || err);
    }
    return null; // runAction memakai tim liar
  }

  /** Mulai battle: server mencarikan lawan (kecuali ada battle yang belum selesai: itu yang dilanjutkan). */
  async function battleStart(uid, params, ctx) {
    const { state } = await loadState(uid);
    const opponent = state.battleLive && !state.battleLive.over ? null : await pickOpponent(uid, state);
    return withState(uid, (s) => runAction(s, 'battleStart', params, { ...ctx, now: now(), opponent }));
  }

  // ---------- NFT Champion ----------
  async function walletOf(user) {
    const wallet = user.web3Address ?? (await user.loadWeb3Address?.()) ?? null;
    if (!wallet) throw new ActionError('wallet_required');
    return wallet;
  }
  const isUid = (v) => typeof v === 'number' && Number.isFinite(v);

  async function mintedToken(userId, uid) {
    try {
      return await chain.tokenOfAnimal(nft.contract, animalKey(userId, uid));
    } catch (err) {
      log.warn?.('[game] NFT read failed', err?.message || err);
      throw new ActionError('unavailable');
    }
  }

  /** Voucher mint untuk hewan Champion milik pemain ini, ditujukan ke wallet akunnya. */
  async function nftVoucher(user, params) {
    if (!nft?.contract || !nft?.privateKey || !chain) throw new ActionError('unavailable');
    if (!isUid(params.uid)) throw new ActionError('bad_params');
    const wallet = await walletOf(user);
    const { state } = await loadState(user.id);
    const animal = [...state.inventory, ...state.storage].find(a => a.uid === params.uid);
    if (!animal) throw new ActionError('not_found');
    const wins = state.animalWins[params.uid] || 0;
    if (wins < CHAMPION_WINS) throw new ActionError('not_champion');
    if (state.nftTokens[params.uid]) throw new ActionError('already_minted');
    if ((await mintedToken(user.id, params.uid)) > 0) {
      await nftSync(user, params);
      throw new ActionError('already_minted');
    }
    const voucher = {
      to: wallet, animalKey: animalKey(user.id, params.uid), animalId: animal.id, name: animal.name,
      rarity: animal.rarity, mutation: animal.mutation || 'Normal', wins, deadline: Math.floor(now() / 1000) + VOUCHER_TTL_S,
    };
    const signature = signChampion(voucher, nft);
    return { state, result: { voucher, signature, contract: nft.contract, chainId: nft.chainId } };
  }

  /** Setelah mint: catat token id dari kontrak (bukan dari browser). */
  async function nftSync(user, params) {
    if (!nft?.contract || !chain) throw new ActionError('unavailable');
    if (!isUid(params.uid)) throw new ActionError('bad_params');
    const tokenId = await mintedToken(user.id, params.uid);
    if (!tokenId) return { state: (await loadState(user.id)).state, result: { tokenId: 0 } };
    return withState(user.id, (s) => {
      if ([...s.inventory, ...s.storage].some(a => a.uid === params.uid)) s.nftTokens[params.uid] = tokenId;
      return { tokenId };
    });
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
    // Skin USDC (toko v2: purchasedUnits per item). Toko tanpa fungsi itu (v1) dilewati.
    const skinIds = new Set();
    for (const { shop, inv } of invs) {
      if (!inv || !USDC_SKINS.length || !chain.purchasedUnits) continue;
      try {
        const units = await chain.purchasedUnits(shop, wallet, USDC_SKINS.map(k => k.usdcItemId));
        USDC_SKINS.forEach(k => { if (units[k.usdcItemId] > 0) skinIds.add(k.id); });
      } catch { /* toko lama tanpa purchasedUnits */ }
    }
    return withState(uid, (s) => {
      if (now() - (s.lastWeb3SyncAt || 0) < WEB3_SYNC_MIN_MS) throw new ActionError('too_fast');
      s.lastWeb3SyncAt = now();
      const total = { buys: 0, powerGained: 0, baits: 0, skins: [] };
      for (const { shop, inv } of invs) {
        if (!inv) continue;
        const r = s.applyWeb3Inventory(`${shop}:${wallet}`.toLowerCase(), inv.powerUnits, inv.baitUnits, inv.powerPerBuy);
        total.buys += r.buys; total.powerGained += r.powerGained; total.baits += r.baits;
      }
      skinIds.forEach(id => { if (s.unlockSkin(id)) total.skins.push(id); });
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

  // ---------- battle teman (room + PIN, lihat server/rooms.js) ----------
  const rooms = createRooms({ store, loadState, displayName, now, rng, log, limits: roomLimits });

  // ---------- HTTP ----------
  async function handle(request) {
    if (request.method === 'GET') return json({ ok: true, mode: MODE, actions: [...new Set([...ACTION_NAMES, ...SERVER_ACTIONS, ...ROOM_ACTIONS])] });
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
      // Room battle teman: tidak menyentuh save pemain, jadi jawabannya tanpa state
      if (ROOM_ACTIONS.includes(action)) {
        const out = await rooms.handle(user, action, params);
        return json({ result: out.result, serverTime: now() });
      }
      let out;
      if (action === 'web3Sync') out = await web3Sync(user.id, user);
      else if (action === 'transferPrepare') out = { state: (await loadState(user.id)).state, result: { ticket: makeTicket(user.id) } };
      else if (action === 'transferClaim') out = await transferClaim(user.id, params);
      else if (action === 'battleStart') out = await battleStart(user.id, params, ctx);
      else if (action === 'nftVoucher') out = await nftVoucher(user, params);
      else if (action === 'nftSync') out = await nftSync(user, params);
      else {
        out = await withState(user.id, (s) => {
          ctx.now = now();
          return runAction(s, action, params, ctx);
        });
      }
      // Leaderboard dari data server: saat dimuat, rebirth, ganti nama, achievement baru, tiap 10 tangkapan
      const r = out.result || {};
      const caughtNow = Boolean(r.caught || r.outcome);
      const extra = []; // dua tabel berbeda: ditulis bersamaan, bukan bergantian
      if (['sync', 'rebirth', 'setName', 'transferClaim'].includes(action) || r.achievements?.length
        || (caughtNow && out.state.totalCatches % 10 === 0)) {
        extra.push(updateLeaderboard(user.id, out.state));
      }
      // Tim pertahanan: saat dimuat (tim otomatis untuk pemain yang belum pernah battle), ganti tim, ganti nama
      // … dan saat battle selesai (trofi berubah)
      if (['sync', 'battleSetTeam', 'setName'].includes(action) || r.final) extra.push(saveTeam(user.id, out.state));
      if (extra.length) await Promise.all(extra);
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
export function memoryStore(clock = () => Date.now()) {
  const rows = new Map();
  const leaderboard = new Map();
  return {
    // Room battle teman: pin → { host, guest, data, version, updatedAt }
    rooms: new Map(),
    async roomGet(pin) {
      const r = this.rooms.get(pin);
      return r ? { host: r.host, guest: r.guest, data: structuredClone(r.data), version: r.version } : null;
    },
    async roomInsert(pin, { host, data }) {
      if (this.rooms.has(pin)) return 'conflict';
      this.rooms.set(pin, { host, guest: null, data: structuredClone(data), version: 1, updatedAt: clock() });
      return 'ok';
    },
    async roomUpdate(pin, { data, guest }, prevVersion) {
      const r = this.rooms.get(pin);
      if (!r || r.version !== prevVersion) return 'conflict';
      r.data = structuredClone(data);
      if (guest !== undefined) r.guest = guest;
      r.version += 1;
      r.updatedAt = clock();
      return 'ok';
    },
    async roomDelete(pin) { this.rooms.delete(pin); },
    // Colekan Realtime: di memori hanya dicatat (tes) dan diteruskan ke pendengar lokal (server dev: api/game.js)
    notes: [],
    onNotify: null,
    async roomNotify(topic, payload) {
      this.notes.push({ topic, payload });
      this.onNotify?.(topic, payload);
    },
    async roomCleanup(host, olderThanMs) {
      for (const [pin, r] of this.rooms) if (r.host === host || r.updatedAt < olderThanMs) this.rooms.delete(pin);
    },
    rows, leaderboard,
    // Versi baris = cap pada objek barisnya. Baris yang diganti dari luar server (tes: store.rows.set(...)) otomatis
    // mendapat versi baru, sama seperti trigger updated_at di database yang berjalan di tiap penulisan.
    stamps: new WeakMap(),
    stampCount: 0,
    calls: { load: 0, save: 0 }, // untuk tes: berapa kali "database" dipanggil
    versionOf(row) {
      if (!this.stamps.has(row)) this.stamps.set(row, ++this.stampCount);
      return this.stamps.get(row);
    },
    async load(uid, mode) {
      this.calls.load++;
      const r = rows.get(`${uid}:${mode}`);
      return r ? { data: structuredClone(r), version: this.versionOf(r) } : null;
    },
    async save(uid, mode, data, prevVersion) {
      this.calls.save++;
      const key = `${uid}:${mode}`;
      const cur = rows.get(key);
      if (prevVersion === null) { if (cur) return 'conflict'; }
      else if (!cur || this.versionOf(cur) !== prevVersion) return 'conflict';
      const row = structuredClone(data);
      rows.set(key, row);
      return { version: this.versionOf(row) };
    },
    async upsertLeaderboard(uid, row) { leaderboard.set(uid, { ...row }); },
    teams: new Map(),
    async findTeams(uid, { min, max, limit }) {
      return [...this.teams.entries()]
        .filter(([id, t]) => id !== uid && t.trophies >= min && t.trophies <= max)
        .slice(0, limit).map(([id, t]) => ({ user_id: id, ...structuredClone(t) }));
    },
    async upsertTeam(uid, row) { this.teams.set(uid, structuredClone(row)); },
  };
}
