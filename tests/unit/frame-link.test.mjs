// Kirim NFT ke Champion Frame (src/frameLink.js): protokol baris "ZT …" diuji dengan bingkai tiruan yang menjawab
// seperti firmware (champion-frame/src/main.cpp). Tanpa browser dan tanpa papan.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFrameSession, parseInfo, FRAME_FAIL_TEXT } from '../../src/frameLink.js';

const WALLET = '0x40a97dfada59f8a4099c5be00fdfd831a3809df2';

/** Bingkai tiruan. `boot` = berapa "ZT?" yang diabaikan dulu (papan yang baru menyala belum menjawab). */
function fakeFrame({ ssid = 'uhuy', boot = 0, goodPass = 'secret12', visible = ['uhuy'], chain = true, minted = { 1: WALLET } } = {}) {
  const cfg = { ssid, pass: ssid ? goodPass : '', wallet: '', token: 0 };
  const sent = [];
  let listener = () => {};
  let closed = false;
  const say = (line) => queueMicrotask(() => listener(line));
  return {
    cfg, sent,
    get closed() { return closed; },
    transport: {
      onLine: (fn) => { listener = fn; },
      close: async () => { closed = true; },
      async write(text) {
        const line = text.replace(/\n$/, '');
        sent.push(line);
        if (line === 'ZT?') {
          if (boot-- > 0) return;
          say(`ZT INFO fw=2 ssid=${cfg.ssid || '-'} wallet=${cfg.wallet || '-'} token=${cfg.token} cards=0 wifi=off`);
        } else if (line.startsWith('ZT SET ')) {
          const eq = line.indexOf('=');
          const key = line.slice(7, eq), value = line.slice(eq + 1);
          if (key === 'wallet' && value && !/^0x[0-9a-fA-F]{40}$/.test(value)) return say('ZT ERR bad wallet');
          if (key === 'token' && !/^[0-9]{0,9}$/.test(value)) return say('ZT ERR bad token');
          if (!(key in cfg)) return say(`ZT ERR bad ${key}`);
          cfg[key] = key === 'token' ? Number(value) : value;
          say(`ZT OK ${key}`);
        } else if (line === 'ZT GO') {
          say('[frame] Joining Wi-Fi...');
          if (!cfg.ssid) return say('ZT FAIL no-wifi-set');
          if (!visible.includes(cfg.ssid)) return say('ZT FAIL wifi-not-seen');
          if (cfg.pass !== goodPass) return say('ZT FAIL wifi-join');
          say('[frame] Reading Base Sepolia...');
          if (!chain) return say('ZT FAIL chain');
          const ids = cfg.token ? [cfg.token] : Object.keys(minted).map(Number);
          let n = 0;
          for (const id of ids) {
            if (!minted[id]) continue;
            if (!cfg.token && cfg.wallet && minted[id].toLowerCase() !== cfg.wallet.toLowerCase()) continue;
            say(`ZT CARD ${id}|Giant Moon Griffin|Mythic|Emerald|10|${minted[id]}`);
            n++;
          }
          say(`ZT DONE cards=${n}`);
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
    assert.deepEqual(parseInfo(`ZT INFO fw=2 ssid=uhuy wallet=${WALLET} token=0 cards=1 wifi=on`), { fw: 2, ssid: 'uhuy', wallet: WALLET, token: 0, cards: 1, wifi: true });
    assert.deepEqual(parseInfo('ZT INFO fw=2 ssid=- wallet=- token=3 cards=0 wifi=off'), { fw: 2, ssid: '', wallet: '', token: 3, cards: 0, wifi: false });
  });
  test('a Wi-Fi name with spaces stays whole', () => {
    assert.equal(parseInfo('ZT INFO fw=2 ssid=My Home Wi-Fi 2.4 wallet=- token=0 cards=0 wifi=off').ssid, 'My Home Wi-Fi 2.4');
  });
  test('other lines are not info', () => {
    for (const l of ['[frame] Starting...', 'ZT OK ssid', 'ZT INFO', '', null, undefined]) assert.equal(parseInfo(l), null);
  });
});

describe('sending a Champion to the frame', () => {
  test('hello, then token and wallet are set and the frame reports what it shows', async () => {
    const f = fakeFrame();
    const s = createFrameSession(f.transport, fakeClock());
    const info = await s.hello();
    assert.equal(info.ssid, 'uhuy');
    const logs = [];
    const out = await s.send({ wallet: WALLET, token: 1 }, (l) => logs.push(l));
    assert.deepEqual(out, { ok: true, cards: [{ id: 1, name: 'Giant Moon Griffin', rarity: 'Mythic', mutation: 'Emerald', wins: 10, owner: WALLET }] });
    assert.deepEqual(f.sent.filter((l) => l !== 'ZT?'), [`ZT SET wallet=${WALLET}`, 'ZT SET token=1', 'ZT GO']);
    assert.ok(logs.some((l) => l.includes('Reading Base Sepolia')));
    assert.ok(!f.sent.some((l) => l.includes('pass=')), 'Wi-Fi is not touched unless asked');
    await s.close();
    assert.equal(f.closed, true);
  });

  test('a frame that is still starting answers late; hello keeps asking', async () => {
    const f = fakeFrame({ boot: 4 });
    const s = createFrameSession(f.transport, fakeClock());
    assert.equal((await s.hello()).fw, 2);
    assert.equal(f.sent.filter((l) => l === 'ZT?').length, 5);
  });

  test('a board without the firmware never answers: hello gives null after its time', async () => {
    const silent = { onLine() {}, async write() {}, async close() {} };
    assert.equal(await createFrameSession(silent, fakeClock()).hello(9000), null);
  });

  test('Wi-Fi is sent when given, and its problems come back as reasons with a text', async () => {
    const fresh = fakeFrame({ ssid: '' });
    let s = createFrameSession(fresh.transport, fakeClock());
    assert.equal((await s.hello()).ssid, '');
    assert.deepEqual(await s.send({ wallet: WALLET, token: 1 }), { ok: false, reason: 'no-wifi-set' });
    assert.equal((await s.send({ wallet: WALLET, token: 1, wifi: { ssid: 'uhuy', pass: 'secret12' } })).ok, true);
    assert.equal(fresh.cfg.pass, 'secret12');

    s = createFrameSession(fakeFrame().transport, fakeClock());
    assert.deepEqual(await s.send({ token: 1, wifi: { ssid: 'uhuy', pass: 'wrong' } }), { ok: false, reason: 'wifi-join' });
    assert.deepEqual(await s.send({ token: 1, wifi: { ssid: 'other-5ghz', pass: 'x' } }), { ok: false, reason: 'wifi-not-seen' });
    s = createFrameSession(fakeFrame({ chain: false }).transport, fakeClock());
    assert.deepEqual(await s.send({ token: 1 }), { ok: false, reason: 'chain' });
    for (const r of ['wifi-join', 'wifi-not-seen', 'chain', 'no-wifi-set', 'refused', 'silent']) assert.ok(FRAME_FAIL_TEXT[r], r);
  });

  test('a token that is not minted: done, with nothing to show', async () => {
    const s = createFrameSession(fakeFrame().transport, fakeClock());
    assert.deepEqual(await s.send({ wallet: WALLET, token: 9 }), { ok: true, cards: [] });
  });

  test('a setting the frame refuses stops the send before GO', async () => {
    const f = fakeFrame();
    const s = createFrameSession(f.transport, fakeClock());
    assert.deepEqual(await s.send({ wallet: 'not-a-wallet', token: 1 }), { ok: false, reason: 'refused' });
    assert.ok(!f.sent.includes('ZT GO'));
  });

  test('values cannot smuggle a second command: line breaks are removed and lengths capped', async () => {
    const f = fakeFrame({ ssid: '' });
    const s = createFrameSession(f.transport, fakeClock());
    await s.send({ wallet: WALLET, token: 1, wifi: { ssid: 'uhuy\nZT CLEAR', pass: `p\r\n${'x'.repeat(100)}` } });
    assert.ok(f.sent.every((l) => !l.includes('\n') && !l.includes('\r')));
    assert.ok(!f.sent.includes('ZT CLEAR'));
    assert.equal(f.sent.find((l) => l.startsWith('ZT SET ssid=')), 'ZT SET ssid=uhuyZT CLEAR');
    assert.equal(f.sent.find((l) => l.startsWith('ZT SET pass=')).length, 'ZT SET pass='.length + 64);
  });

  test('a frame that goes silent after GO is reported, not waited for forever', async () => {
    const f = fakeFrame();
    const write = f.transport.write;
    f.transport.write = async (text) => { if (text !== 'ZT GO\n') return write(text); };
    assert.deepEqual(await createFrameSession(f.transport, fakeClock()).send({ token: 1 }), { ok: false, reason: 'silent' });
  });
});
