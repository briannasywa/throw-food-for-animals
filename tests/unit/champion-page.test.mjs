// Halaman Champion (?champion=N): pembaca NFT di server (server/chain.js) dan rute publik GET /api/champion.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { chainReader, decodeChampion, SELECTORS } from '../../server/chain.js';
import { championResponse } from '../../api/champion.js';

const CONTRACT = '0x28B722c0E68Dd3bE03f7199C4d3434B404aE0356';
// The real answer of champion(1) on Base Sepolia, read on 2026-12-08
const REAL = '0x000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000e00000000000000000000000000000000000000000000000000000000000000120000000000000000000000000000000000000000000000000000000000000016000000000000000000000000000000000000000000000000000000000000001a0000000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000006b155d02e14243e45b59ffd10e05f7fe73cc7d1497145d53b0f2b82e6f1750ce332d52dd00000000000000000000000000000000000000000000000000000000000000126769616e745f6d6f6f6e5f6772696666696e000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000124769616e74204d6f6f6e204772696666696e000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000064d797468696300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000007456d6572616c6400000000000000000000000000000000000000000000000000';
const OWNER = '0x40a97dfada59f8a4099c5be00fdfd831a3809df2';
const TUPLE = ['tuple(string animalId,string name,string rarity,string mutation,uint32 wins,uint64 mintedAt,bytes32 animalKey)'];
const encode = (c) => ethers.utils.defaultAbiCoder.encode(TUPLE, [[c.animalId, c.name, c.rarity, c.mutation, c.wins, c.mintedAt, ethers.constants.HashZero]]);

describe('reading a Champion NFT', () => {
  test('selectors match the contract functions', () => {
    assert.equal(SELECTORS.champion, ethers.utils.id('champion(uint256)').slice(0, 10));
    assert.equal(SELECTORS.ownerOf, ethers.utils.id('ownerOf(uint256)').slice(0, 10));
  });

  test('the real Champion #1 decodes', () => {
    assert.deepEqual(decodeChampion(REAL), { animalId: 'giant_moon_griffin', name: 'Giant Moon Griffin', rarity: 'Mythic', mutation: 'Emerald', wins: 10, mintedAt: 1796562178 });
  });

  test('decoding agrees with ethers for other values', () => {
    const c = { animalId: 'rabbit', name: 'Rabbit', rarity: 'Common', mutation: 'Normal', wins: 4000000000, mintedAt: 1800000000 };
    assert.deepEqual(decodeChampion(encode(c)), c);
  });

  test('broken or hostile answers are refused', () => {
    assert.equal(decodeChampion('0x'), null);
    assert.equal(decodeChampion(REAL.slice(0, REAL.length / 2)), null);
    assert.equal(decodeChampion(REAL.slice(0, 66) + 'f'.repeat(64) + REAL.slice(130)), null, 'a string offset far outside the answer');
    // a name with characters the contract never allows (would be HTML if shown carelessly)
    const evil = encode({ animalId: 'rabbit', name: '<img src=x onerror=alert(1)>', rarity: 'Common', mutation: 'Normal', wins: 1, mintedAt: 1 });
    assert.equal(decodeChampion(evil), null);
  });

  function fakeRpc({ exists = true, calls = [] } = {}) {
    return async (url, init) => {
      const { params, id } = JSON.parse(init.body);
      calls.push(params[0].data.slice(0, 10));
      if (!exists) return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted', data: '0x7e273289' } }));
      const result = params[0].data.startsWith(SELECTORS.champion) ? REAL : `0x${OWNER.slice(2).padStart(64, '0')}`;
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }));
    };
  }

  test('champion(): data and the current owner; a token that does not exist is null', async () => {
    const calls = [];
    const c = await chainReader({ rpcUrl: 'http://rpc', fetchImpl: fakeRpc({ calls }) }).champion(CONTRACT, 1);
    assert.equal(c.name, 'Giant Moon Griffin');
    assert.equal(c.owner, OWNER);
    assert.deepEqual(calls.sort(), [SELECTORS.champion, SELECTORS.ownerOf].sort());
    assert.equal(await chainReader({ rpcUrl: 'http://rpc', fetchImpl: fakeRpc({ exists: false }) }).champion(CONTRACT, 2), null);
    await assert.rejects(() => chainReader({ rpcUrl: 'http://rpc', fetchImpl: fakeRpc() }).champion(CONTRACT, 0), /bad argument/);
  });
});

describe('GET /api/champion', () => {
  const get = (q, opts) => championResponse(new Request(`http://x/api/champion${q}`), opts);
  const griffin = { animalId: 'giant_moon_griffin', name: 'Giant Moon Griffin', rarity: 'Mythic', mutation: 'Emerald', wins: 10, mintedAt: 1796562178, owner: OWNER };

  test('bad ids are refused before anything is read', async () => {
    let reads = 0;
    const readerFor = () => ({ champion: async () => { reads++; return griffin; } });
    for (const q of ['', '?id=', '?id=0', '?id=-1', '?id=1.5', '?id=abc', '?id=01', '?id=99999999', '?id=1%20or%201']) {
      assert.equal((await get(q, { readerFor })).status, 400, q);
    }
    assert.equal(reads, 0);
  });

  test('a minted token is returned and remembered for a minute; an unknown one is 404', async () => {
    let reads = 0, t = 1000;
    const readerFor = () => ({ champion: async (contract, id) => { reads++; assert.equal(contract, CONTRACT); return id === 11 ? griffin : null; } });
    const res = await get('?id=11', { readerFor, now: () => t });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).champion, { id: 11, ...griffin });
    await get('?id=11', { readerFor, now: () => t + 30_000 });
    assert.equal(reads, 1, 'second answer came from memory');
    await get('?id=11', { readerFor, now: () => t + 61_000 });
    assert.equal(reads, 2, 'read again after a minute (the owner can change)');
    const none = await get('?id=12', { readerFor, now: () => t });
    assert.equal(none.status, 404);
    assert.equal((await none.json()).error, 'not_found');
  });

  test('the second RPC is used when the first fails; all failing = 503, and nothing is remembered', async () => {
    const seen = [];
    const readerFor = (url) => ({ champion: async () => { seen.push(url); if (seen.length === 1) throw new Error('down'); return griffin; } });
    assert.equal((await get('?id=21', { readerFor })).status, 200);
    assert.equal(seen.length, 2);
    assert.notEqual(seen[0], seen[1]);
    const dead = () => ({ champion: async () => { throw new Error('down'); } });
    assert.equal((await get('?id=22', { readerFor: dead })).status, 503);
    assert.equal((await get('?id=22', { readerFor })).status, 200, 'a failure is not cached');
  });
});
