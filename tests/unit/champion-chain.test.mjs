// Membaca NFT Champion dari chain di browser (src/championChain.js), dipakai "To Frame". Jawaban RPC di sini adalah
// jawaban asli kontrak untuk Champion #1 (dibaca 2026-12-08); tidak ada jaringan yang dipakai.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readChampion, decodeChampion, CHAMPION_RPCS } from '../../src/championChain.js';
import { NFT_CONTRACT_ADDRESS } from '../../src/web3Config.js';

const CHAMPION_1 = readFileSync(new URL('./fixtures/champion1.hex', import.meta.url), 'utf8').trim();
const OWNER = '0x40a97dfada59f8a4099c5be00fdfd831a3809df2';
const OWNER_WORD = `0x${'0'.repeat(24)}${OWNER.slice(2)}`;
const ARG_1 = '1'.padStart(64, '0');

/** RPC tiruan. `plan[url]` = fungsi (data panggilan) → isi jawaban JSON, atau 'down' / angka status HTTP. */
function fakeRpc(plan) {
  const calls = [];
  const fetch = async (url, init) => {
    const req = JSON.parse(init.body);
    calls.push({ url, to: req.params[0].to, data: req.params[0].data, method: req.method });
    const how = plan[url];
    if (how === 'down' || how === undefined) throw new TypeError('fetch failed');
    if (typeof how === 'number') return { ok: false, status: how, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => how(req.params[0].data) };
  };
  return { fetch, calls };
}
const chain = (data) => (data.startsWith('0x6352211e') ? { jsonrpc: '2.0', id: 1, result: OWNER_WORD } : { jsonrpc: '2.0', id: 1, result: CHAMPION_1 });
const reverted = () => ({ jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted', data: '0x7e273289' } });

describe('reading a Champion NFT from the chain', () => {
  test('the contract answer for Champion #1 is decoded', () => {
    assert.deepEqual(decodeChampion(CHAMPION_1), { animalId: 'giant_moon_griffin', name: 'Giant Moon Griffin', rarity: 'Mythic', mutation: 'Emerald', wins: 10, mintedAt: 1796562178 });
  });

  test('owner and data are asked from the NFT contract, and come back as one Champion', async () => {
    const rpc = fakeRpc({ 'https://a.test': chain });
    const c = await readChampion(1, { fetch: rpc.fetch, rpcs: ['https://a.test'] });
    assert.deepEqual(c, { id: 1, animalId: 'giant_moon_griffin', name: 'Giant Moon Griffin', rarity: 'Mythic', mutation: 'Emerald', wins: 10, mintedAt: 1796562178, owner: OWNER });
    assert.deepEqual(rpc.calls.map((x) => x.data).sort(), [`0x6080d841${ARG_1}`, `0x6352211e${ARG_1}`]);
    assert.ok(rpc.calls.every((x) => x.to === NFT_CONTRACT_ADDRESS && x.method === 'eth_call'));
  });

  test('when the first endpoint is down or answers with an error page, the next one is used', async () => {
    for (const first of ['down', 429, 503]) {
      const rpc = fakeRpc({ 'https://a.test': first, 'https://b.test': chain });
      assert.equal((await readChampion(1, { fetch: rpc.fetch, rpcs: ['https://a.test', 'https://b.test'] })).name, 'Giant Moon Griffin');
    }
  });

  test('a token that does not exist is "no-token", not a network problem', async () => {
    const rpc = fakeRpc({ 'https://a.test': reverted });
    await assert.rejects(readChampion(999, { fetch: rpc.fetch, rpcs: ['https://a.test'] }), { message: 'no-token' });
    for (const bad of [0, -1, 1.5, 'abc', 'DEMO-1', null]) await assert.rejects(readChampion(bad, { fetch: rpc.fetch, rpcs: ['https://a.test'] }), { message: 'no-token' });
  });

  test('no endpoint answers: "chain"', async () => {
    const rpc = fakeRpc({ 'https://a.test': 'down', 'https://b.test': 500 });
    await assert.rejects(readChampion(1, { fetch: rpc.fetch, rpcs: ['https://a.test', 'https://b.test'] }), { message: 'chain' });
  });

  test('an answer that is cut short or not hex is "chain", never half a Champion', async () => {
    for (const broken of [CHAMPION_1.slice(0, 300), '0x', '0xzz', `0x${'f'.repeat(64)}`]) {
      assert.throws(() => decodeChampion(broken), { message: 'chain' });
      const rpc = fakeRpc({ 'https://a.test': (data) => (data.startsWith('0x6352211e') ? { result: OWNER_WORD } : { result: broken }) });
      await assert.rejects(readChampion(1, { fetch: rpc.fetch, rpcs: ['https://a.test'] }), { message: 'chain' });
    }
  });

  test('the endpoints the page uses are allowed by the site security header', () => {
    const csp = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).headers
      .flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
    const connect = /connect-src ([^;]+)/.exec(csp)[1].split(' ');
    assert.ok(CHAMPION_RPCS.length >= 2);
    for (const url of CHAMPION_RPCS) assert.ok(connect.includes(new URL(url).origin), `${url} is missing from connect-src`);
  });
});
