// Zoo Toss — room battle teman (sejak 0.26.0). Dipakai server/gameServer.js.
//
// Pemain A membuat room dan mendapat PIN 6 angka; pemain B masuk dengan PIN itu; lalu keduanya bertarung giliran
// demi giliran secara langsung. Semua keadaan room ada di server (tabel battle_rooms, hanya service role): browser
// hanya mengirim pilihan aksi / chat dan menanyakan keadaan terbaru (roomState).
//
// Kabar baru tanpa jeda (sejak 0.27.0): tiap kali room berubah (teman bergabung, pilihan aksi, giliran dihitung, chat,
// rematch, keluar) server mengirim "colekan" ke topik Realtime room itu (store.roomNotify). Browser yang menerimanya
// langsung memanggil roomState. Colekan tidak membawa isi room (hanya nomor giliran & jumlah chat) dan tidak
// dipercaya: semua data tetap diambil dari server. Nama topiknya acak (128 bit) dan hanya diberikan ke dua pemain
// room, karena kanal Broadcast itu publik bagi siapa pun yang tahu namanya. Colekan gagal / Realtime mati = browser
// tetap bertanya berkala seperti dulu.
//
//  - Tim diambil server dari Pen masing-masing pemain saat membuat / masuk room (bukan dari browser).
//  - Giliran dihitung saat kedua pemain sudah memilih, atau saat waktu habis (TURN_SECONDS; yang belum memilih
//    dimainkan AI). Pilihan lawan tidak pernah dikirim sebelum giliran dihitung.
//  - Tiap pemain melihat dirinya sebagai sisi 0 (server membalik sisi untuk tamu).
//  - Pemain yang tidak terdengar selama AWAY_MS dianggap pergi: lawannya menang.
//  - Pertandingan persahabatan: save pemain tidak diubah sama sekali (tanpa trofi, uang, jatah battle, kemenangan hewan).
//  - Chat: teks pendek yang dirapikan (src/roomRules.js → cleanChat) atau stiker dari daftar; dibatasi kecepatannya.
//
// store (lihat api/game.js & memoryStore):
//   roomGet(pin) → { host, guest, data, version } | null
//   roomInsert(pin, { host, data }) → 'ok' | 'conflict'            (PIN sudah dipakai)
//   roomUpdate(pin, { data, guest? }, prevVersion) → 'ok' | 'conflict'
//   roomDelete(pin)
//   roomCleanup(host, olderThanMs)   hapus room lama milik host ini & room yang tidak disentuh sejak olderThanMs
//   roomNotify(topic, payload)       opsional: colekan ke topik Realtime room (lihat di atas)

import { randomInt, randomBytes } from 'node:crypto';
import { ActionError, pickTeam } from '../src/gameActions.js';
import { BattleError, createBattle, resolveTurn, teamSnapshot, validateMove } from '../src/battleRules.js';
import { TURN_SECONDS, CHAT_KEEP, CHAT_GAP_MS, PIN_LENGTH, isPin, cleanChat, stickerById } from '../src/roomRules.js';

export const ROOM_ACTIONS = ['roomCreate', 'roomJoin', 'roomState', 'roomMove', 'roomChat', 'roomRematch', 'roomLeave'];

const TURN_MS = TURN_SECONDS * 1000;
const GRACE_MS = 1500;               // kelonggaran jaringan sebelum waktu giliran dianggap habis
const AWAY_MS = 45_000;              // tidak terdengar selama ini saat bertarung = pergi (kalah)
const HOST_ENTER_MS = 120_000;       // waktu pembuat room untuk masuk arena setelah temannya bergabung
const SEEN_WRITE_MS = 5_000;         // tanda "masih di sini" hanya ditulis ulang tiap 5 dtk (hemat tulis)
const WAIT_TTL_MS = 10 * 60_000;     // room yang menunggu teman kedaluwarsa
const ROOM_TTL_MS = 30 * 60_000;     // room yang tidak disentuh dihapus saat ada yang membuat room baru
const LOG_KEEP = 4;                  // giliran terakhir yang disimpan untuk diputar ulang browser yang tertinggal
const JOIN_FAILS = { windowMs: 60_000, max: 8 }; // tebakan PIN salah per pemain per instance

/** Kejadian giliran dari sudut pandang sisi `me` (sisi 0 = diri sendiri). */
const flipEvent = (e, me) => (me === 0 ? e : {
  ...e,
  ...('s' in e ? { s: 1 - e.s } : {}),
  ...('ts' in e ? { ts: 1 - e.ts } : {}),
  ...('winner' in e ? { winner: 1 - e.winner } : {}),
});

/** Keadaan battle dari sudut pandang sisi `me`. */
function flipLive(live, me, foeName) {
  const sides = me === 0 ? live.sides : [live.sides[1], live.sides[0]];
  return {
    turn: live.turn, over: live.over,
    winner: live.winner === null || live.winner === undefined ? null : (me === 0 ? live.winner : 1 - live.winner),
    opp: { id: 'friend', name: foeName || 'Friend', trophies: 0, bot: false, friend: true },
    sides, sw: me === 0 ? live.sw : [live.sw[1], live.sw[0]],
  };
}

/**
 * @param {object} [o.limits] batas waktu lain dari bawaan ({ turnMs, awayMs, hostEnterMs }). Hanya untuk server uji
 *   lokal: tes e2e berjalan di mesin lambat, jadi tidak boleh bergantung pada jam 30 detik (api/game.js).
 */
export function createRooms({ store, loadState, displayName, now = () => Date.now(), rng = Math.random, log = console, limits = {} }) {
  const available = () => ['roomGet', 'roomInsert', 'roomUpdate', 'roomDelete'].every(k => typeof store?.[k] === 'function');
  const fails = new Map();
  const TURN = limits?.turnMs ?? TURN_MS, AWAY = limits?.awayMs ?? AWAY_MS, HOST_ENTER = limits?.hostEnterMs ?? HOST_ENTER_MS;

  /** Colek kedua pemain: "room berubah, tanyakan ke server". Tanpa isi rahasia; gagal = diabaikan (browser tetap bertanya berkala). */
  // Colekan terakhir dari instance ini berhasil terkirim? Dikabarkan ke browser (view.push): kalau tidak, browser
  // kembali bertanya tiap detik alih-alih menunggu colekan yang tidak akan datang.
  let notifyOk = typeof store?.roomNotify === 'function';
  async function poke(d, by, status = d.status) {
    if (!d?.topic || typeof store.roomNotify !== 'function') return;
    try {
      // by = sisi yang permintaannya menyebabkan colekan ini: jawabannya sendiri sudah berisi keadaan terbaru,
      // jadi browser pemain itu tidak perlu bertanya lagi
      await store.roomNotify(d.topic, { seq: d.seq, n: d.chatN, s: status, by });
      notifyOk = true;
    } catch (err) {
      notifyOk = false;
      log.warn?.('[game] room notify failed', err?.message || err);
    }
  }

  /** Panggilan ke store: gagal (mis. tabel belum dibuat) = fitur tidak tersedia, bukan error server. */
  async function db(fn) {
    try {
      return await fn();
    } catch (err) {
      log.warn?.('[game] battle room storage failed', err?.message || err);
      throw new ActionError('room_unavailable');
    }
  }

  function failedJoin(uid) {
    const t = now();
    const recent = (fails.get(uid) || []).filter(x => t - x < JOIN_FAILS.windowMs);
    recent.push(t);
    fails.set(uid, recent);
    if (fails.size > 5000) fails.clear();
  }
  const tooManyFails = (uid) => (fails.get(uid) || []).filter(x => now() - x < JOIN_FAILS.windowMs).length >= JOIN_FAILS.max;

  /** Tim pemain dari Pen-nya (id + mutasi), dan namanya. */
  async function entrant(user, uids) {
    const { state } = await loadState(user.id);
    const picked = pickTeam(state, uids);
    const team = teamSnapshot(picked.map(uid => state.inventory.find(a => a.uid === uid)).filter(Boolean));
    if (!team.length) throw new ActionError('no_team');
    return { name: displayName(user.id, state), team };
  }

  function startBattle(d, t, bothHere) {
    d.status = 'playing';
    d.game = (d.game || 0) + 1;
    d.live = createBattle(d.teams[0], d.teams[1], { id: 'friend', name: '', trophies: 0 });
    d.moves = [null, null];
    d.again = [false, false];
    d.result = null;
    d.ready = bothHere ? [true, true] : [false, true]; // jam giliran mulai saat pembuat room sudah di arena
    d.turnAt = t;
  }

  function finish(d, winner, reason) {
    d.status = 'over';
    d.result = { winner, reason };
    d.moves = [null, null];
    if (d.live) { d.live.over = true; d.live.winner = winner; }
  }

  function resolve(d, t) {
    const ev = resolveTurn(d.live, d.moves[0] ?? 'auto', rng, d.moves[1] ?? 'auto');
    d.seq += 1;
    d.log = [...d.log, { seq: d.seq, game: d.game, ev }].slice(-LOG_KEEP);
    d.moves = [null, null];
    d.turnAt = t;
    if (d.live.over) finish(d, d.live.winner, ev.some(e => e.t === 'end' && e.timeout) ? 'timeout' : 'ko');
  }

  /**
   * Hal yang terjadi karena waktu: pemain ini masih di sini, lawan pergi, waktu giliran habis.
   * @returns {0|1|2} 0 = tidak berubah; 1 = hanya tanda "masih di sini" (perlu disimpan, lawan tidak perlu dicolek);
   *   2 = ada yang terlihat lawan (jam giliran mulai, giliran dihitung, pertandingan selesai)
   */
  function advance(d, me, t) {
    let changed = 0;
    if (t - (d.seen[me] || 0) > SEEN_WRITE_MS) { d.seen[me] = t; changed = 1; }
    if (d.gone[me]) { d.gone[me] = false; changed = 2; } // terdengar lagi = masih di room
    if (d.status !== 'playing') return changed;
    if (!d.ready[me]) { d.ready[me] = true; d.seen[me] = t; if (d.ready[0] && d.ready[1]) d.turnAt = t; changed = 2; }
    const foe = 1 - me;
    const limit = d.ready[foe] ? AWAY : HOST_ENTER;
    if (t - (d.seen[foe] || 0) > limit) { finish(d, me, 'left'); d.gone[foe] = true; return 2; }
    if (d.ready[0] && d.ready[1] && t > d.turnAt + TURN + GRACE_MS) { resolve(d, t); return 2; }
    return changed;
  }

  function viewOf(pin, d, me, since, t) {
    const foe = 1 - me;
    const sinceSeq = Number.isInteger(since?.seq) ? since.seq : d.seq;
    const sinceChat = Number.isInteger(since?.chatN) ? since.chatN : 0;
    return {
      pin,
      status: d.status,
      game: d.game || 0,
      host: me === 0,
      me: { name: d.names[me] },
      foe: d.names[foe] ? { name: d.names[foe], here: Boolean(d.ready?.[foe]) && t - (d.seen[foe] || 0) < AWAY / 2, left: Boolean(d.gone?.[foe]) } : null,
      live: d.live ? flipLive(d.live, me, d.names[foe]) : null,
      seq: d.seq,
      events: d.log.filter(b => b.seq > sinceSeq).map(b => ({ seq: b.seq, game: b.game, ev: b.ev.map(e => flipEvent(e, me)) })),
      moved: [d.moves[me] !== null, d.moves[foe] !== null], // hanya sudah / belum: pilihan lawan tidak dikirim
      deadline: d.status === 'playing' && d.ready[0] && d.ready[1] ? d.turnAt + TURN : null,
      chat: d.chat.filter(c => c.n > sinceChat).map(c => ({ n: c.n, mine: c.s === me, k: c.k, v: c.v })),
      chatN: d.chatN,
      result: d.result ? { win: d.result.winner === me, reason: d.result.reason } : null,
      again: [Boolean(d.again?.[me]), Boolean(d.again?.[foe])],
      expiresAt: d.status === 'waiting' ? d.createdAt + WAIT_TTL_MS : null,
      topic: d.topic || null, // topik Realtime room ini (hanya untuk dua pemainnya); null = room lama, tanpa colekan
      push: Boolean(d.topic) && notifyOk, // false = jangan mengandalkan colekan (tanya tiap detik)
    };
  }

  /**
   * Muat room → jalankan `mutate(d, me, t)` → simpan kalau berubah; diulang kalau pemain lain menyimpan duluan.
   * mutate mengembalikan true kalau mengubah room, 'delete' kalau room harus dihapus.
   */
  async function withRoom(user, params, mutate) {
    if (!isPin(params.pin)) throw new ActionError('bad_pin');
    const pin = params.pin;
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await db(() => store.roomGet(pin));
      if (!row) throw new ActionError('room_not_found');
      const me = row.host === user.id ? 0 : row.guest === user.id ? 1 : -1;
      if (me < 0) throw new ActionError('room_not_found'); // bukan pemain room ini: tidak diberi tahu room-nya ada
      const d = row.data;
      const t = now();
      if (d.status === 'waiting' && t - d.createdAt > WAIT_TTL_MS) {
        await db(() => store.roomDelete(pin));
        throw new ActionError('room_not_found');
      }
      const timed = advance(d, me, t);
      const out = mutate ? await mutate(d, me, t) : false;
      if (out === 'delete') {
        await db(() => store.roomDelete(pin));
        await poke(d, me, 'closed');
        return { result: { room: null } };
      }
      if (!timed && !out) return { result: { room: viewOf(pin, d, me, params, t) } };
      const res = await db(() => store.roomUpdate(pin, { data: d }, row.version));
      if (res === 'ok') {
        if (timed === 2 || out) await poke(d, me); // tanda "masih di sini" saja tidak perlu dikabarkan
        return { result: { room: viewOf(pin, d, me, params, t) } };
      }
    }
    throw new ActionError('busy');
  }

  // ---------- aksi ----------
  async function roomCreate(user, params) {
    const { name, team } = await entrant(user, params.uids);
    const t = now();
    if (store.roomCleanup) await db(() => store.roomCleanup(user.id, t - ROOM_TTL_MS));
    const data = {
      status: 'waiting', game: 0, names: [name, null], teams: [team, null], seen: [t, 0], ready: [true, false],
      live: null, moves: [null, null], turnAt: t, seq: 0, log: [], chat: [], chatN: 0, chatAt: [0, 0],
      result: null, again: [false, false], gone: [false, false], createdAt: t,
      topic: `zt-room-${randomBytes(16).toString('hex')}`,
    };
    for (let attempt = 0; attempt < 6; attempt++) {
      const pin = String(randomInt(0, 10 ** PIN_LENGTH)).padStart(PIN_LENGTH, '0');
      const res = await db(() => store.roomInsert(pin, { host: user.id, data }));
      if (res === 'ok') return { result: { room: viewOf(pin, data, 0, null, t) } };
    }
    throw new ActionError('busy');
  }

  async function roomJoin(user, params) {
    if (!isPin(params.pin)) throw new ActionError('bad_pin');
    if (tooManyFails(user.id)) throw new ActionError('too_fast');
    const pin = params.pin;
    let mine = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await db(() => store.roomGet(pin));
      const t = now();
      const expired = row && row.data.status === 'waiting' && t - row.data.createdAt > WAIT_TTL_MS;
      if (!row || expired) { failedJoin(user.id); throw new ActionError('room_not_found'); }
      if (row.host === user.id || row.guest === user.id) return withRoom(user, params); // sudah di room ini (mis. reload)
      if (row.data.status !== 'waiting' || row.guest) { failedJoin(user.id); throw new ActionError('room_full'); }
      mine = mine || await entrant(user, params.uids);
      const d = row.data;
      d.names[1] = mine.name;
      d.teams[1] = mine.team;
      d.seen = [t, t];
      startBattle(d, t, false);
      const res = await db(() => store.roomUpdate(pin, { data: d, guest: user.id }, row.version));
      if (res === 'ok') {
        await poke(d, 1); // pembuat room langsung tahu temannya masuk
        return { result: { room: viewOf(pin, d, 1, null, t) } };
      }
    }
    throw new ActionError('busy');
  }

  const roomState = (user, params) => withRoom(user, params);

  function roomMove(user, params) {
    return withRoom(user, params, (d, me, t) => {
      if (d.status !== 'playing') throw new ActionError('no_battle');
      if (params.turn !== d.live.turn) throw new ActionError('stale_turn'); // giliran itu sudah dihitung (waktu habis)
      if (d.moves[me] !== null) throw new ActionError('already_moved');
      const side = me; // d.live: sisi 0 = pembuat room
      let move;
      try {
        move = validateMove(d.live, side, params.move);
      } catch (err) {
        if (err instanceof BattleError) throw new ActionError(err.code);
        throw err;
      }
      d.moves[me] = move;
      d.seen[me] = t;
      if (d.moves[0] !== null && d.moves[1] !== null) resolve(d, t);
      return true;
    });
  }

  function roomChat(user, params) {
    const sticker = typeof params.sticker === 'string' ? stickerById(params.sticker) : null;
    const text = sticker ? '' : cleanChat(params.text);
    if (!sticker && !text) throw new ActionError('bad_params');
    return withRoom(user, params, (d, me, t) => {
      if (!d.names[1 - me]) throw new ActionError('no_battle'); // belum ada teman di room
      if (t - (d.chatAt[me] || 0) < CHAT_GAP_MS) throw new ActionError('too_fast');
      d.chatAt[me] = t;
      d.chatN += 1;
      d.chat = [...d.chat, { n: d.chatN, s: me, k: sticker ? 's' : 't', v: sticker ? sticker.id : text }].slice(-CHAT_KEEP);
      return true;
    });
  }

  function roomRematch(user, params) {
    return withRoom(user, params, (d, me, t) => {
      if (d.status !== 'over') throw new ActionError('no_battle');
      if (d.gone[1 - me]) throw new ActionError('friend_left');
      d.again[me] = true;
      if (d.again[0] && d.again[1]) { d.seen = [t, t]; startBattle(d, t, true); }
      return true;
    });
  }

  /** Keluar: saat menunggu = room dibatalkan; saat bertarung = menyerah; setelah selesai = pamit. */
  function roomLeave(user, params) {
    return withRoom(user, params, (d, me) => {
      if (d.status === 'waiting') return 'delete';
      if (d.status === 'playing') finish(d, 1 - me, 'forfeit');
      d.gone[me] = true;
      d.again = [false, false];
      return d.gone[0] && d.gone[1] ? 'delete' : true;
    });
  }

  const HANDLERS = { roomCreate, roomJoin, roomState, roomMove, roomChat, roomRematch, roomLeave };

  /** @returns {Promise<{ result: { room: object | null } }>} */
  async function handle(user, action, params) {
    if (!available()) throw new ActionError('room_unavailable');
    return HANDLERS[action](user, params);
  }

  return { handle };
}
