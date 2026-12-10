// Kirim NFT ke Champion Frame (src/frameLink.js): protokol baris "ZT …" diuji dengan bingkai tiruan yang menjawab
// seperti firmware 6 (champion-frame/src/main.cpp: tanpa Wi-Fi, data NFT dikirim lewat kabel). Tanpa browser dan
// tanpa papan.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFrameSession, openSerialTransport, helloProblem, parseInfo, cardLine, FRAME_FAIL_TEXT, FRAME_MIN_FIRMWARE, FRAME_MAX_CARDS } from '../../src/frameLink.js';

const WALLET = '0x40a97dfada59f8a4099c5be00fdfd831a3809df2';
// Champion #1 and #2 as they are on chain (read 2026-12-10 with src/championChain.js)
const GRIFFIN = { id: 1, animalId: 'giant_moon_griffin', name: 'Giant Moon Griffin', rarity: 'Mythic', mutation: 'Emerald', wins: 10, mintedAt: 1796562178, owner: WALLET };
const DRAGON = { id: 2, animalId: 'cosmic_dragon', name: 'Cosmic Dragon', rarity: 'Mythic', mutation: 'Rainbow', wins: 11, mintedAt: 1796719545, owner: WALLET };
const SENT_AT = 1796860800;

/** Bingkai tiruan (firmware 6). `boot` = berapa "ZT?" yang diabaikan dulu (papan yang baru menyala belum menjawab). */
function fakeFrame({ fw = 6, boot = 0, saved = [], storage = true } = {}) {
  const sent = [];
  let shown = [...saved]; // yang tampil & tersimpan
  let incoming = [];
  let listener = () => {};
  let closed = false;
  const say = (line) => queueMicrotask(() => listener(line));
  return {
    sent,
    get shown() { return shown; },
    get closed() { return closed; },
    transport: {
      onLine: (fn) => { listener = fn; },
      close: async () => { closed = true; },
      async write(text) {
        const line = text.replace(/\n$/, '');
        sent.push(line);
        if (line === 'ZT?') {
          if (boot-- > 0) return;
          say(`ZT INFO fw=${fw} cards=${shown.length} max=20`);
        } else if (line === 'ZT NEW') {
          incoming = [];
          say('ZT OK new');
        } else if (line.startsWith('ZT ADD ')) {
          if (incoming.length >= 20) return say('ZT ERR full');
          const f = line.slice(7).split('|');
          if (f.length < 8 || f.length > 9) return say('ZT ERR fields');
          if (!/^[0-9]{1,9}$/.test(f[0]) || Number(f[0]) === 0) return say('ZT ERR id');
          if (!f[2].trim()) return say('ZT ERR name');
          if (f[7] && !/^0x[0-9a-fA-F]{40}$/.test(f[7])) return say('ZT ERR owner');
          incoming.push(line.slice(7));
          say(`ZT OK add ${incoming.length}`);
        } else if (line === 'ZT SHOW') {
          shown = incoming;
          incoming = [];
          for (const c of shown) say(`[frame] #${c.split('|')[0]} ${c.split('|')[2]}`);
          say(storage ? `ZT DONE cards=${shown.length}` : 'ZT FAIL storage');
        } else if (line.startsWith('ZT')) {
          say('ZT ERR unknown command');
        }
      },
    },
  };
}

/** Jam palsu: menunggu = memajukan jam, jadi tes batas waktu tidak benar-benar menunggu. */
function fakeClock() {
  let t = 0;
  return { now: () => t, wait: async (ms) => { t += ms; await new Promise((r) => setImmediate(r)); } };
}

describe('the frame info line', () => {
  test('parses what the firmware prints', () => {
    assert.deepEqual(parseInfo('ZT INFO fw=6 cards=2 max=20'), { fw: 6, cards: 2, max: 20 });
    assert.deepEqual(parseInfo('ZT INFO fw=6 cards=0 max=20'), { fw: 6, cards: 0, max: 20 });
  });
  test('an older frame (the Wi-Fi firmware) is still recognised, so the game can say it needs an update', () => {
    const old = parseInfo(`ZT INFO fw=5 ssid=My Home Wi-Fi wallet=${WALLET} token=0 cards=1 wifi=on`);
    assert.equal(old.fw, 5);
    assert.ok(old.fw < FRAME_MIN_FIRMWARE);
    assert.ok(FRAME_FAIL_TEXT['old-firmware']);
  });
  test('other lines are not info', () => {
    for (const l of ['[frame] Starting...', 'ZT OK new', 'ZT INFO', 'ZT BOOT fw=6', '', null, undefined]) assert.equal(parseInfo(l), null);
  });
});

describe('a Champion as a card line', () => {
  test('is exactly what the firmware reads', () => {
    // the same line is the fixture of the firmware tests (champion-frame/test/test_card)
    assert.equal(cardLine(GRIFFIN, SENT_AT), `1|giant_moon_griffin|Giant Moon Griffin|Mythic|Emerald|10|1796562178|${WALLET}|1796860800`);
  });
  test('what is not known stays empty or zero', () => {
    assert.equal(cardLine({ id: 12, animalId: 'rabbit', name: 'Rabbit', rarity: 'Common', mutation: 'Normal', wins: 14 }), '12|rabbit|Rabbit|Common|Normal|14|0||0');
    assert.equal(cardLine({ ...GRIFFIN, owner: 'not-an-address' }, 5).split('|')[7], '');
  });
  test('text cannot break the line: separators, line breaks and letters the screen lacks are removed, long text is cut', () => {
    const line = cardLine({ ...GRIFFIN, name: 'Grif|fin\nZT CLEAR\r Café ünïcode 🦄', rarity: 'x'.repeat(50), animalId: 'a|b' }, SENT_AT);
    assert.ok(!/[\r\n]/.test(line));
    const f = line.split('|');
    assert.equal(f.length, 9);
    assert.equal(f[1], 'ab');
    assert.equal(f[2], 'GriffinZT CLEAR Cafe unicode');
    assert.equal(f[3].length, 16);
    assert.ok(/^[\x20-\x7e]*$/.test(line));
    assert.ok(cardLine({ ...GRIFFIN, name: 'N'.repeat(500) }, SENT_AT).length < 240, 'under the firmware line limit');
  });
});

describe('sending Champions to the frame', () => {
  test('hello, then the NFT data is sent and the frame keeps it', async () => {
    const f = fakeFrame();
    const s = createFrameSession(f.transport, fakeClock());
    const info = await s.hello();
    assert.deepEqual(info, { fw: 6, cards: 0, max: 20 });
    const logs = [];
    assert.deepEqual(await s.show([GRIFFIN], { sentAt: SENT_AT, onLog: (l) => logs.push(l) }), { ok: true, count: 1 });
    assert.deepEqual(f.sent.filter((l) => l !== 'ZT?'), ['ZT NEW', `ZT ADD ${cardLine(GRIFFIN, SENT_AT)}`, 'ZT SHOW']);
    assert.deepEqual(f.shown, [cardLine(GRIFFIN, SENT_AT)]);
    assert.ok(logs.some((l) => l.includes('Giant Moon Griffin')));
    assert.ok(!f.sent.some((l) => /ssid|pass|wifi/i.test(l)), 'no Wi-Fi goes to the frame any more');
    await s.close();
    assert.equal(f.closed, true);
  });

  test('several Champions go in one list, and a new send replaces what the frame had', async () => {
    const f = fakeFrame({ saved: ['9|rabbit|Rabbit|Common|Normal|14|0||0'] });
    const s = createFrameSession(f.transport, fakeClock());
    assert.equal((await s.hello()).cards, 1);
    assert.deepEqual(await s.show([GRIFFIN, DRAGON], { sentAt: SENT_AT }), { ok: true, count: 2 });
    assert.deepEqual(f.shown.map((c) => c.split('|')[2]), ['Giant Moon Griffin', 'Cosmic Dragon']);
    assert.deepEqual(await s.show([DRAGON], { sentAt: SENT_AT }), { ok: true, count: 1 });
    assert.deepEqual(f.shown.map((c) => c.split('|')[0]), ['2']);
    assert.deepEqual(await s.show([]), { ok: true, count: 0 }); // an empty list empties the frame
    assert.deepEqual(f.shown, []);
  });

  test('a frame that is still starting answers late; hello keeps asking', async () => {
    const f = fakeFrame({ boot: 4 });
    const s = createFrameSession(f.transport, fakeClock());
    assert.equal((await s.hello()).fw, 6);
    assert.equal(f.sent.filter((l) => l === 'ZT?').length, 5);
  });

  test('a board without the firmware never answers: hello gives null after its time', async () => {
    const silent = { onLine() {}, async write() {}, async close() {} };
    const s = createFrameSession(silent, fakeClock());
    assert.equal(await s.hello(9000), null);
    assert.equal(helloProblem(s.heard()), 'no-data');
  });

  test('a board running another program is told apart from a silent one', async () => {
    // what the user's board did: it had an OLED test sketch on it, which prints one line and never answers "ZT?"
    let listener = () => {};
    const other = { onLine: (fn) => { listener = fn; }, async write() { queueMicrotask(() => listener('RESULT: SH1106_DISPLAY_SENT')); }, async close() {} };
    const s = createFrameSession(other, fakeClock());
    assert.equal(await s.hello(9000), null);
    assert.equal(s.heard().last, 'RESULT: SH1106_DISPLAY_SENT');
    assert.equal(helloProblem(s.heard()), 'not-frame');
    assert.equal(helloProblem({ bytes: 120, lines: 0 }), 'not-frame'); // text at another speed: bytes but no whole line
    for (const none of [null, undefined, { bytes: 0, lines: 0 }]) assert.equal(helloProblem(none), 'no-data');
    for (const r of ['not-frame', 'no-data']) assert.ok(FRAME_FAIL_TEXT[r], r);
  });

  test('a frame that restarts when the port opens says ZT BOOT and is asked again at once', async () => {
    // the first "ZT?" is lost in the restart; the frame announces itself, then answers the next one
    let listener = () => {};
    const sent = [];
    const say = (line) => queueMicrotask(() => listener(line));
    const frame = {
      onLine: (fn) => { listener = fn; },
      async close() {},
      async write(text) {
        sent.push(text.trim());
        if (sent.length === 1) { say('ets Jul 29 2019 12:21:46'); say('ZT BOOT fw=6'); }
        else say('ZT INFO fw=6 cards=0 max=20');
      },
    };
    const clock = fakeClock();
    const info = await createFrameSession(frame, clock).hello();
    assert.equal(info.fw, 6);
    assert.deepEqual(sent, ['ZT?', 'ZT?']);
    assert.ok(clock.now() < 1000, `no waiting for the next round (${clock.now()} ms)`);
  });

  test('a Champion the frame refuses stops the send before SHOW, so the screen keeps what it had', async () => {
    const f = fakeFrame({ saved: ['9|rabbit|Rabbit|Common|Normal|14|0||0'] });
    const s = createFrameSession(f.transport, fakeClock());
    assert.deepEqual(await s.show([GRIFFIN, { ...DRAGON, id: 0 }], { sentAt: SENT_AT }), { ok: false, reason: 'refused', why: 'id' });
    assert.ok(!f.sent.includes('ZT SHOW'));
    assert.equal(f.shown.length, 1);
    assert.equal(f.shown[0].split('|')[2], 'Rabbit');
  });

  test('more Champions than the frame keeps are not sent at all', async () => {
    const f = fakeFrame();
    const many = Array.from({ length: FRAME_MAX_CARDS + 1 }, (_, i) => ({ ...GRIFFIN, id: i + 1 }));
    assert.deepEqual(await createFrameSession(f.transport, fakeClock()).show(many), { ok: false, reason: 'full' });
    assert.deepEqual(f.sent, []);
    assert.equal((await createFrameSession(fakeFrame().transport, fakeClock()).show(many.slice(0, FRAME_MAX_CARDS))).count, FRAME_MAX_CARDS);
  });

  test('an older frame does not know the new commands: the send is refused, not half done', async () => {
    const f = fakeFrame();
    const write = f.transport.write;
    let listener = () => {};
    const onLine = f.transport.onLine;
    f.transport.onLine = (fn) => { listener = fn; onLine(fn); };
    f.transport.write = async (text) => { if (text.startsWith('ZT NEW')) { queueMicrotask(() => listener('ZT ERR unknown command')); return; } return write(text); };
    assert.deepEqual(await createFrameSession(f.transport, fakeClock()).show([GRIFFIN]), { ok: false, reason: 'old-firmware' });
    assert.ok(!f.sent.some((l) => l.startsWith('ZT ADD') || l === 'ZT SHOW'));
  });

  test('a frame that cannot save says so', async () => {
    const out = await createFrameSession(fakeFrame({ storage: false }).transport, fakeClock()).show([GRIFFIN]);
    assert.deepEqual(out, { ok: false, reason: 'storage' });
    for (const r of ['refused', 'full', 'storage', 'silent', 'chain', 'no-token', 'old-firmware']) assert.ok(FRAME_FAIL_TEXT[r], r);
  });

  test('a frame that goes silent after SHOW is reported, not waited for forever', async () => {
    const f = fakeFrame();
    const write = f.transport.write;
    f.transport.write = async (text) => { if (text !== 'ZT SHOW\n') return write(text); };
    assert.deepEqual(await createFrameSession(f.transport, fakeClock()).show([GRIFFIN]), { ok: false, reason: 'silent' });
  });
});

describe('the Web Serial transport', () => {
  /** A port like the one Chrome gives: after a read error that is not fatal, `readable` hands out a fresh stream. */
  function fakePort() {
    const enc = new TextEncoder();
    let ctrl;
    const fresh = () => new ReadableStream({ start(c) { ctrl = c; } });
    let readable = fresh();
    const port = {
      opened: null, signals: 0, closed: false, written: '',
      async open(o) { port.opened = o; },
      async close() { port.closed = true; },
      async setSignals() { port.signals++; },
      get readable() { return readable; },
      writable: new WritableStream({ write(chunk) { port.written += new TextDecoder().decode(chunk); } }),
      say: (text) => ctrl.enqueue(enc.encode(text)),
      glitch: () => { const old = ctrl; readable = fresh(); old.error(new Error('FramingError')); },
      unplug: () => { const old = ctrl; readable = null; old.error(new Error('NetworkError')); },
    };
    return port;
  }
  const settle = () => new Promise((r) => setTimeout(r, 60));

  test('lines arrive whole, and the control lines are left alone', async () => {
    const port = fakePort();
    const t = await openSerialTransport(port);
    const got = [];
    t.onLine((l) => got.push(l));
    assert.deepEqual(port.opened, { baudRate: 115200 });
    port.say('ZT INFO fw=6 ca');
    port.say('rds=0 max=20\r\n[frame] hi\r\n');
    await settle();
    assert.deepEqual(got, ['ZT INFO fw=6 cards=0 max=20', '[frame] hi']);
    await t.write('ZT?\n');
    assert.equal(port.written, 'ZT?\n');
    assert.equal(port.signals, 0, 'setSignals restarted the real board a second time');
    assert.ok(t.heard().bytes > 30);
    await t.close();
    assert.equal(port.closed, true);
  });

  test('a read error while the board restarts does not end the listening', async () => {
    const port = fakePort();
    const t = await openSerialTransport(port);
    const got = [];
    t.onLine((l) => got.push(l));
    port.say('half a li');
    await settle();
    port.glitch(); // framing error / break: this reader dies, the port lives
    await settle();
    port.say('ZT BOOT fw=6\r\n');
    await settle();
    port.glitch();
    await settle();
    port.say('ZT INFO fw=6 cards=0 max=20\r\n');
    await settle();
    assert.deepEqual(got, ['ZT BOOT fw=6', 'ZT INFO fw=6 cards=0 max=20']);
    await t.close();
    assert.equal(port.closed, true);
  });

  test('an unplugged board ends the listening, and close still works', async () => {
    const port = fakePort();
    const t = await openSerialTransport(port);
    port.unplug();
    await settle();
    await t.close();
    assert.equal(port.closed, true);
  });
});
