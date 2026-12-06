// Battle teman: room + PIN, giliran dua pemain, chat & stiker (server/rooms.js, src/roomRules.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, importSrc } from './helpers/env.mjs';

installBrowserStubs({ search: '?mode=hard' });
const B = await importSrc('battleRules.js');
const R = await importSrc('roomRules.js');
const { animalById } = await importSrc('gameRules.js');
const { createGameServer, memoryStore, MODE } = await import(new URL('../../server/gameServer.js', import.meta.url).href);

const T0 = 1_800_000_000_000;
const STEP = 300; // tiap permintaan memajukan jam 0,3 dtk (pembatas kecepatan server memakai jam yang sama)
const pet = (id, uid, mutation = 'Normal') => ({ ...animalById(id), uid, mutation, zoneName: 'x' });
const users = { 'tok-a': { id: 'user-a' }, 'tok-b': { id: 'user-b' }, 'tok-c': { id: 'user-c' } };

function setup({ store: given, rng = Math.random } = {}) {
  const clock = { t: T0 };
  const store = given || memoryStore(() => clock.t);
  const srv = createGameServer({
    store, secret: 's', rng, now: () => clock.t, log: { warn() {}, error() {} },
    verifyUser: async (t) => users[t] || null,
  });
  const raw = async (tok, action, params = {}) => {
    clock.t += STEP;
    return srv.handle(new Request('http://x', {
      method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify({ action, params, timeZone: 'Asia/Jakarta' }),
    }));
  };
  const call = async (tok, action, params = {}) => (await raw(tok, action, params)).json();
  const give = (uid, inv, extra = {}) => store.rows?.set(`${uid}:${MODE}`, { inventory: inv, ...extra });
  return { store, clock, raw, call, give };
}

/** Room dengan dua pemain: a (pembuat) punya tim kuat, b (tamu) punya tim lemah. */
async function duel(opts) {
  const ctx = setup(opts);
  ctx.give('user-a', [pet('cosmic_dragon', 1, 'Rainbow'), pet('farm_llama', 2)], { nickname: 'Alya', battle: { trophies: 120, energy: 7, wins: 2 } });
  ctx.give('user-b', [pet('rabbit', 5), pet('pastel_donkey', 6)], { nickname: 'Budi' });
  const made = await ctx.call('tok-a', 'roomCreate', {});
  const pin = made.result.room.pin;
  const joined = await ctx.call('tok-b', 'roomJoin', { pin });
  const host = await ctx.call('tok-a', 'roomState', { pin }); // pembuat room masuk arena: jam giliran mulai
  return { ...ctx, pin, made, joined, host };
}

describe('friend battle rooms', () => {
  test('create gives a 6-digit PIN; a friend joins with it; each player sees themselves as side 0', async () => {
    const { made, joined, host, pin, call } = await duel();
    assert.match(pin, /^[0-9]{6}$/);
    assert.equal(made.result.room.status, 'waiting');
    assert.equal(made.result.room.foe, null);
    assert.equal(made.state, undefined, 'room answers carry no save');
    assert.equal(joined.result.room.status, 'playing');
    assert.equal(joined.result.room.host, false);
    assert.equal(joined.result.room.me.name, 'Budi');
    assert.equal(joined.result.room.foe.name, 'Alya');
    assert.deepEqual(joined.result.room.live.sides[0].team.map(u => u.id).sort(), ['pastel_donkey', 'rabbit']);
    assert.equal(joined.result.room.live.sides[1].team[0].id, 'cosmic_dragon');
    assert.equal(host.result.room.live.sides[0].team[0].id, 'cosmic_dragon');
    assert.equal(host.result.room.live.opp.name, 'Budi');
    assert.equal(host.result.room.live.opp.friend, true);
    for (const body of [made, joined, host]) assert.ok(!/user-[ab]/.test(JSON.stringify(body)), 'user ids are never sent');
    // PIN salah / room penuh / bukan pemain room itu
    assert.equal((await call('tok-c', 'roomJoin', { pin: pin === '000000' ? '000001' : '000000' })).error, 'room_not_found');
    assert.equal((await call('tok-c', 'roomJoin', { pin })).error, 'room_full');
    assert.equal((await call('tok-c', 'roomState', { pin })).error, 'room_not_found');
    assert.equal((await call('tok-c', 'roomMove', { pin, move: 'strike', turn: 0 })).error, 'room_not_found');
    assert.equal((await call('tok-c', 'roomJoin', { pin: '12ab' })).error, 'bad_pin');
  });

  test('the team comes from the player\'s own Pen', async () => {
    const { call, give } = setup();
    give('user-a', [pet('rabbit', 1), pet('farm_llama', 2)]);
    assert.equal((await call('tok-a', 'roomCreate', { uids: [99] })).error, 'bad_team');
    assert.equal((await call('tok-b', 'roomCreate', {})).error, 'no_team');
    const made = await call('tok-a', 'roomCreate', { uids: [2] });
    const pin = made.result.room.pin;
    assert.equal((await call('tok-b', 'roomJoin', { pin })).error, 'no_team');
    give('user-b', [pet('rabbit', 5)]);
    const joined = await call('tok-b', 'roomJoin', { pin, uids: [5] });
    assert.deepEqual(joined.result.room.live.sides[1].team.map(u => u.id), ['farm_llama']);
  });

  test('a turn is resolved only when both players picked; the other pick stays hidden until then', async () => {
    const { call, pin } = await duel();
    const first = await call('tok-b', 'roomMove', { pin, move: 'strike', turn: 0, seq: 0 });
    assert.deepEqual(first.result.room.moved, [true, false]);
    assert.equal(first.result.room.seq, 0);
    const waiting = await call('tok-a', 'roomState', { pin, seq: 0 });
    assert.deepEqual(waiting.result.room.moved, [false, true]);
    assert.ok(!JSON.stringify(waiting).includes('strike'), 'the opponent\'s pick is not sent');
    assert.equal((await call('tok-b', 'roomMove', { pin, move: 'element', turn: 0 })).error, 'already_moved');
    const done = await call('tok-a', 'roomMove', { pin, move: 'element', turn: 0, seq: 0 });
    assert.equal(done.result.room.seq, 1);
    assert.deepEqual(done.result.room.moved, [false, false]);
    const evA = done.result.room.events[0].ev;
    const evB = (await call('tok-b', 'roomState', { pin, seq: 0 })).result.room.events[0].ev;
    assert.equal(evA.length, evB.length);
    evA.forEach((e, i) => {
      if ('s' in e) assert.equal(evB[i].s, 1 - e.s, 'sides are mirrored for the other player');
      if ('ts' in e) assert.equal(evB[i].ts, 1 - e.ts);
      if ('winner' in e) assert.equal(evB[i].winner, 1 - e.winner);
    });
    assert.ok(evA.some(e => e.t === 'move' && e.s === 0 && e.key === 'element'));
    assert.ok(evB.some(e => e.t === 'move' && e.s === 1 && e.key === 'element'), 'the same move, seen from the other side');
    // tidak ada kejadian baru untuk browser yang sudah punya giliran itu
    assert.equal((await call('tok-b', 'roomState', { pin, seq: 1 })).result.room.events.length, 0);
  });

  test('illegal moves are refused', async () => {
    const { call, pin } = await duel();
    assert.equal((await call('tok-a', 'roomMove', { pin, move: 'win_now', turn: 0 })).error, 'bad_move');
    assert.equal((await call('tok-a', 'roomMove', { pin, move: { switch: 0 }, turn: 0 })).error, 'bad_switch');
    assert.equal((await call('tok-a', 'roomMove', { pin, move: { switch: 2 }, turn: 0 })).error, 'bad_switch');
    assert.equal((await call('tok-a', 'roomMove', { pin, move: 'strike', turn: 3 })).error, 'stale_turn');
    const ok = await call('tok-a', 'roomMove', { pin, move: { switch: 1 }, turn: 0 });
    assert.deepEqual(ok.result.room.moved, [true, false]);
  });

  test('the turn clock starts when the room owner is in the arena; a missed turn is played by the AI', async () => {
    const ctx = setup();
    ctx.give('user-a', [pet('farm_llama', 1)]);
    ctx.give('user-b', [pet('pastel_donkey', 5)]);
    const pin = (await ctx.call('tok-a', 'roomCreate', {})).result.room.pin;
    const joined = await ctx.call('tok-b', 'roomJoin', { pin });
    assert.equal(joined.result.room.deadline, null, 'no clock before the owner enters');
    assert.equal(joined.result.room.foe.here, false);
    ctx.clock.t += 40_000; // pembuat room masih di luar arena: belum ada giliran yang hangus
    assert.equal((await ctx.call('tok-b', 'roomState', { pin, seq: 0 })).result.room.seq, 0);
    const host = await ctx.call('tok-a', 'roomState', { pin, seq: 0 });
    assert.equal(host.result.room.deadline, ctx.clock.t + R.TURN_SECONDS * 1000);
    await ctx.call('tok-b', 'roomMove', { pin, move: 'strike', turn: 0 });
    ctx.clock.t += R.TURN_SECONDS * 1000 + 2000;
    const late = await ctx.call('tok-a', 'roomState', { pin, seq: 0 });
    assert.equal(late.result.room.seq, 1, 'time ran out: the turn was resolved');
    assert.ok(late.result.room.events[0].ev.some(e => e.t === 'move' && e.s === 0), 'the AI moved for the idle player');
    assert.equal((await ctx.call('tok-a', 'roomMove', { pin, move: 'strike', turn: 0 })).error, 'stale_turn');
  });

  test('a player who goes silent loses; the other player wins', async () => {
    const { call, pin, clock } = await duel();
    for (let i = 0; i < 5; i++) { clock.t += 9000; await call('tok-a', 'roomState', { pin, seq: 99 }); }
    const end = await call('tok-a', 'roomState', { pin, seq: 99 });
    assert.equal(end.result.room.status, 'over');
    assert.deepEqual(end.result.room.result, { win: true, reason: 'left' });
    assert.equal(end.result.room.foe.left, true);
    assert.equal((await call('tok-a', 'roomRematch', { pin })).error, 'friend_left');
    // yang pergi kembali: melihat hasilnya, dan bisa diajak main lagi
    const back = await call('tok-b', 'roomState', { pin });
    assert.deepEqual(back.result.room.result, { win: false, reason: 'left' });
    assert.deepEqual((await call('tok-a', 'roomRematch', { pin })).result.room.again, [true, false]);
  });

  test('friendly match: the full battle changes no save (no trophies, cash, daily battles, animal wins)', async () => {
    const { call, pin, store } = await duel();
    const before = JSON.stringify([...store.rows.entries()]);
    let view = null;
    for (let turn = 0; turn < B.MAX_TURNS && view?.status !== 'over'; turn++) {
      await call('tok-a', 'roomMove', { pin, move: 'strike', turn });
      view = (await call('tok-b', 'roomMove', { pin, move: 'strike', turn })).result.room;
    }
    assert.equal(view.status, 'over');
    assert.deepEqual(view.result, { win: false, reason: 'ko' });
    assert.equal(view.live.over, true);
    assert.equal(view.live.winner, 1);
    const hostView = (await call('tok-a', 'roomState', { pin })).result.room;
    assert.deepEqual(hostView.result, { win: true, reason: 'ko' });
    assert.equal(hostView.live.winner, 0);
    assert.equal(JSON.stringify([...store.rows.entries()]), before);
    assert.equal(store.teams.size, 0);
    assert.equal((await call('tok-a', 'roomMove', { pin, move: 'strike', turn: 0 })).error, 'no_battle');
  });

  test('rematch starts a new battle when both ask; leaving forfeits, and the room is removed once both left', async () => {
    const { call, pin, store } = await duel();
    assert.equal((await call('tok-a', 'roomRematch', { pin })).error, 'no_battle');
    const forfeit = await call('tok-b', 'roomLeave', { pin });
    assert.deepEqual(forfeit.result.room.result, { win: false, reason: 'forfeit' });
    assert.deepEqual((await call('tok-a', 'roomState', { pin })).result.room.result, { win: true, reason: 'forfeit' });
    // b kembali (masih di room), keduanya minta main lagi
    await call('tok-b', 'roomState', { pin });
    assert.deepEqual((await call('tok-a', 'roomRematch', { pin })).result.room.again, [true, false]);
    const again = await call('tok-b', 'roomRematch', { pin });
    assert.equal(again.result.room.status, 'playing');
    assert.equal(again.result.room.game, 2);
    assert.equal(again.result.room.live.turn, 0);
    assert.equal(again.result.room.result, null);
    assert.ok(again.result.room.deadline > 0, 'both are already in the arena');
    await call('tok-a', 'roomLeave', { pin });
    assert.ok(store.rooms.has(pin), 'kept until the other player leaves too');
    assert.equal((await call('tok-b', 'roomLeave', { pin })).result.room, null);
    assert.equal(store.rooms.has(pin), false);
  });

  test('cancelling a waiting room removes it; a new room replaces the old one; waiting rooms expire', async () => {
    const { call, give, store, clock } = setup();
    give('user-a', [pet('rabbit', 1)]);
    give('user-b', [pet('rabbit', 5)]);
    const p1 = (await call('tok-a', 'roomCreate', {})).result.room.pin;
    assert.equal((await call('tok-a', 'roomLeave', { pin: p1 })).result.room, null);
    assert.equal(store.rooms.size, 0);
    const p2 = (await call('tok-a', 'roomCreate', {})).result.room.pin;
    const made = await call('tok-a', 'roomCreate', {});
    const p3 = made.result.room.pin;
    assert.deepEqual([...store.rooms.keys()], [p3], 'one open room per player');
    assert.ok(p2);
    assert.ok(made.result.room.expiresAt > clock.t);
    clock.t += 11 * 60_000;
    assert.equal((await call('tok-b', 'roomJoin', { pin: p3 })).error, 'room_not_found');
    assert.equal((await call('tok-a', 'roomState', { pin: p3 })).error, 'room_not_found');
  });

  test('wrong PIN guesses are limited', async () => {
    const { call, give } = setup();
    give('user-b', [pet('rabbit', 5)]);
    const codes = [];
    for (let i = 0; i < 10; i++) codes.push((await call('tok-b', 'roomJoin', { pin: String(100000 + i) })).error);
    assert.deepEqual(codes.slice(0, 8), Array(8).fill('room_not_found'));
    assert.deepEqual(codes.slice(8), ['too_fast', 'too_fast']);
  });

  test('without room storage the feature answers "unavailable" instead of failing', async () => {
    const plain = memoryStore();
    for (const k of ['roomGet', 'roomInsert', 'roomUpdate', 'roomDelete', 'roomCleanup']) delete plain[k];
    const a = setup({ store: plain });
    a.give('user-a', [pet('rabbit', 1)]);
    const res = await a.raw('tok-a', 'roomCreate', {});
    assert.equal(res.status, 200);
    assert.equal((await res.json()).error, 'room_unavailable');
    // tabel belum dibuat: store melempar error
    const broken = memoryStore();
    broken.roomInsert = async () => { throw new Error('relation "battle_rooms" does not exist'); };
    const b = setup({ store: broken });
    b.give('user-a', [pet('rabbit', 1)]);
    const res2 = await b.raw('tok-a', 'roomCreate', {});
    assert.equal(res2.status, 200);
    assert.equal((await res2.json()).error, 'room_unavailable');
  });

  test('two requests writing the same room do not lose each other\'s change', async () => {
    const { call, pin, store } = await duel();
    // tamu menulis di antara muat dan simpan milik pembuat room: simpan pertama ditolak, lalu diulang
    const update = store.roomUpdate.bind(store);
    let raced = false;
    store.roomUpdate = async (p, patch, version) => {
      if (!raced) {
        raced = true;
        const row = await store.roomGet(p);
        row.data.moves[1] = 'strike';
        await update(p, { data: row.data }, row.version);
      }
      return update(p, patch, version);
    };
    const done = await call('tok-a', 'roomMove', { pin, move: 'strike', turn: 0, seq: 0 });
    assert.equal(done.result.room.seq, 1, 'both picks counted: the turn was resolved');
  });
});

describe('friend battle chat & stickers', () => {
  test('text is cleaned and capped; stickers must be on the list; only for players in the room', async () => {
    const { call, pin, clock } = await duel();
    const sent = await call('tok-a', 'roomChat', { pin, text: `  hello\n<b>friend</b>${String.fromCharCode(0x202E)} ` });
    assert.deepEqual(sent.result.room.chat.at(-1), { n: 1, mine: true, k: 't', v: 'hello <b>friend</b>' });
    clock.t += 1000;
    const long = await call('tok-b', 'roomChat', { pin, text: 'x'.repeat(500), chatN: 0 });
    assert.equal(long.result.room.chat.at(-1).v.length, R.CHAT_MAX);
    assert.deepEqual(long.result.room.chat.map(c => c.mine), [false, true]);
    clock.t += 1000;
    const st = await call('tok-b', 'roomChat', { pin, sticker: 'gg', chatN: 2 });
    assert.deepEqual(st.result.room.chat, [{ n: 3, mine: true, k: 's', v: 'gg' }]);
    clock.t += 1000;
    const bad = await call('tok-b', 'roomChat', { pin, sticker: '<img src=x>' });
    assert.equal(bad.error, 'bad_params');
    assert.equal((await call('tok-b', 'roomChat', { pin, text: '   ' })).error, 'bad_params');
    assert.equal((await call('tok-b', 'roomChat', { pin, text: 42 })).error, 'bad_params');
    assert.equal((await call('tok-c', 'roomChat', { pin, text: 'hi' })).error, 'room_not_found');
    // pemain lain menerima pesan yang belum ia punya saja
    const got = await call('tok-a', 'roomState', { pin, chatN: 1 });
    assert.deepEqual(got.result.room.chat.map(c => [c.n, c.mine, c.k]), [[2, false, 't'], [3, false, 's']]);
    assert.equal(got.result.room.chatN, 3);
  });

  test('chat is rate limited and only the latest messages are kept', async () => {
    const { call, pin, clock } = await duel();
    assert.equal((await call('tok-a', 'roomChat', { pin, text: 'one' })).error, undefined);
    assert.equal((await call('tok-a', 'roomChat', { pin, text: 'two' })).error, 'too_fast');
    for (let i = 0; i < R.CHAT_KEEP + 5; i++) { clock.t += 1000; await call('tok-b', 'roomChat', { pin, sticker: 'wow' }); }
    const all = await call('tok-a', 'roomState', { pin, chatN: 0 });
    assert.equal(all.result.room.chat.length, R.CHAT_KEEP);
    assert.equal(all.result.room.chatN, R.CHAT_KEEP + 6);
  });

  test('no chat before a friend has joined', async () => {
    const { call, give } = setup();
    give('user-a', [pet('rabbit', 1)]);
    const pin = (await call('tok-a', 'roomCreate', {})).result.room.pin;
    assert.equal((await call('tok-a', 'roomChat', { pin, text: 'anyone?' })).error, 'no_battle');
  });

  test('chat helpers', () => {
    assert.equal(R.cleanChat(`a${String.fromCharCode(0)}b${String.fromCharCode(0x200B)}c`), 'a b c');
    assert.equal(R.cleanChat(null), '');
    assert.equal(R.cleanPin(' 482-913 '), '482913');
    assert.equal(R.formatPin('482913'), '482 913');
    assert.equal(R.isPin('482913'), true);
    assert.equal(R.isPin(482913), false);
    assert.equal(R.stickerById('nope'), null);
    assert.equal(new Set(R.STICKERS.map(s => s.id)).size, R.STICKERS.length);
  });
});

describe('friend battle rooms: instant news (Realtime pokes)', () => {
  test('both players get the same secret topic; outsiders never see it', async () => {
    const { made, joined, host, call, pin } = await duel();
    const topic = made.result.room.topic;
    assert.match(topic, /^zt-room-[0-9a-f]{32}$/);
    assert.equal(joined.result.room.topic, topic);
    assert.equal(host.result.room.topic, topic);
    const outsider = await call('tok-c', 'roomState', { pin });
    assert.equal(outsider.error, 'room_not_found');
    assert.ok(!JSON.stringify(outsider).includes(topic));
    const other = await duel();
    assert.notEqual(other.made.result.room.topic, topic, 'every room has its own topic');
  });

  test('a poke is sent when something the other player can see changes, and it carries no room content', async () => {
    const { store, call, pin, made } = await duel();
    const topic = made.result.room.topic;
    const pokes = () => store.notes.filter((n) => n.topic === topic).length;
    // joining and the host entering the arena were announced
    assert.ok(pokes() >= 2);
    for (const n of store.notes) assert.deepEqual(Object.keys(n.payload).sort(), ['by', 'n', 's', 'seq']);
    assert.equal(store.notes[0].payload.by, 1, 'the guest joined');

    let n0 = pokes();
    await call('tok-a', 'roomState', { pin }); // nothing new: no poke
    await call('tok-b', 'roomState', { pin });
    assert.equal(pokes(), n0, 'plain polls are silent');

    const turn = (await call('tok-a', 'roomState', { pin })).result.room.live.turn;
    n0 = pokes();
    await call('tok-a', 'roomMove', { pin, turn, move: 'strike' });
    assert.equal(pokes(), n0 + 1, 'a pick is announced (the other player sees "is ready")');
    assert.ok(!JSON.stringify(store.notes.at(-1)).includes('strike'), 'the pick itself is not in the poke');
    await call('tok-b', 'roomMove', { pin, turn, move: 'strike' });
    assert.equal(pokes(), n0 + 2, 'the played turn is announced');
    assert.equal(store.notes.at(-1).payload.seq, 1);

    n0 = pokes();
    await call('tok-b', 'roomChat', { pin, sticker: 'gg' });
    assert.equal(pokes(), n0 + 1, 'chat is announced');
    assert.equal(store.notes.at(-1).payload.n, 1);
  });

  test('the "still here" mark alone is saved without a poke', async () => {
    const { store, call, clock, pin, made } = await duel();
    const topic = made.result.room.topic;
    const n0 = store.notes.filter((n) => n.topic === topic).length;
    clock.t += 6000; // past the 5 s "seen" write interval, far from any deadline
    const v0 = store.rooms.get(pin).version;
    await call('tok-a', 'roomState', { pin });
    assert.ok(store.rooms.get(pin).version > v0, 'the mark was written');
    assert.equal(store.notes.filter((n) => n.topic === topic).length, n0, 'but nobody was poked');
  });

  test('leaving and closing the room are announced', async () => {
    const { store, call, pin } = await duel();
    let n0 = store.notes.length;
    await call('tok-b', 'roomLeave', { pin });
    assert.equal(store.notes.length, n0 + 1);
    assert.equal(store.notes.at(-1).payload.s, 'over');
    n0 = store.notes.length;
    await call('tok-a', 'roomLeave', { pin });
    assert.equal(store.notes.at(-1).payload.s, 'closed', 'room removed');
    assert.equal(store.notes.length, n0 + 1);
  });

  test('a failing or missing notifier never breaks the room, and the browser is told not to rely on pokes', async () => {
    const ok = await duel();
    assert.equal(ok.host.result.room.push, true, 'pokes are going out');

    const store = memoryStore(() => 0);
    let down = true;
    store.roomNotify = async () => { if (down) throw new Error('realtime down'); };
    const a = await duel({ store });
    assert.equal(a.joined.result.room.status, 'playing');
    assert.equal(a.host.result.room.push, false, 'the last poke failed: ask every second instead');
    const turn = a.host.result.room.live.turn;
    assert.equal((await a.call('tok-a', 'roomMove', { pin: a.pin, turn, move: 'strike' })).error, undefined);
    down = false; // Realtime is back: the next poke that goes out restores it
    const again = await a.call('tok-b', 'roomMove', { pin: a.pin, turn, move: 'strike' });
    assert.equal(again.result.room.push, true);

    const bare = memoryStore(() => 0);
    delete bare.roomNotify;
    const b = await duel({ store: bare });
    assert.equal(b.joined.result.room.status, 'playing');
    assert.equal(b.host.result.room.push, false);
  });
});
