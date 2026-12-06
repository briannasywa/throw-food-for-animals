// Server game (server/gameServer.js) dengan penyimpanan di memori, login palsu, dan chain palsu.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs } from './helpers/env.mjs';

installBrowserStubs({ search: '?mode=hard' });
const { createGameServer, memoryStore, MODE, canonicalJson } = await import(new URL('../../server/gameServer.js', import.meta.url).href);
const { SHOP_CONTRACT_ADDRESS } = await import(new URL('../../src/web3Config.js', import.meta.url).href);

const USERS = {
  'tok-guest': { id: 'guest-1', web3Address: null },
  'tok-wallet': { id: 'wallet-1', web3Address: '0xabc0000000000000000000000000000000000001' },
  'tok-other': { id: 'other-1', web3Address: null },
};

function setup({ chainInv = null, prevInv = null, warnings = [] } = {}) {
  let clock = 1_800_000_000_000;
  const store = memoryStore();
  const chainCalls = [];
  const srv = createGameServer({
    store,
    verifyUser: async (t) => USERS[t] || null,
    // pembelian hanya di toko aktif; toko sebelumnya (v1) kosong kecuali diberikan prevInv
    chain: { inventory: async (shop, wallet) => { chainCalls.push([shop, wallet]); return shop === SHOP_CONTRACT_ADDRESS ? chainInv : prevInv; } },
    secret: 'test-secret',
    now: () => clock,
    log: { warn: (...a) => warnings.push(a.join(' ')), error() {} },
  });
  const call = async (token, action, params = {}, extra = {}) => {
    const res = await srv.handle(new Request('http://x/api/game', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: extra.raw ?? JSON.stringify({ action, params, timeZone: 'Asia/Jakarta' }),
    }));
    return { status: res.status, body: await res.json() };
  };
  return { srv, store, call, chainCalls, advance: (ms) => { clock += ms; }, now: () => clock };
}

describe('HTTP & auth', () => {
  test('no / bad token → 401; bad input → 400/413', async () => {
    const { call } = setup();
    assert.equal((await call(null, 'sync')).status, 401);
    assert.equal((await call('nope', 'sync')).status, 401);
    assert.equal((await call('tok-guest', 'giveMeMoney')).status, 400);
    assert.equal((await call('tok-guest', 'sync', {}, { raw: '{oops' })).status, 400);
    assert.equal((await call('tok-guest', 'sync', {}, { raw: JSON.stringify({ action: 'sync', pad: 'x'.repeat(9000) }) })).status, 413);
  });

  test('sync creates a fresh server save and a leaderboard row', async () => {
    const { call, store } = setup();
    const r = await call('tok-guest', 'sync');
    assert.equal(r.status, 200);
    assert.equal(r.body.state.power, 10);
    assert.equal(r.body.state.rev, 1);
    assert.ok(store.rows.has(`guest-1:${MODE}`));
    assert.ok(store.leaderboard.has('guest-1'));
  });
});

describe('server-authoritative progress', () => {
  test('throw result comes from the server and is saved', async () => {
    const { call, store } = setup();
    await call('tok-guest', 'sync');
    const r = await call('tok-guest', 'throw', { meter: 18 });
    assert.equal(r.status, 200);
    assert.ok(r.body.result.distance > 0);
    assert.equal(store.rows.get(`guest-1:${MODE}`).totalCatches, r.body.result.caught ? 1 : 0);
  });

  test('two simultaneous actions both apply (revision check + retry)', async () => {
    const { call, advance } = setup();
    await call('tok-guest', 'sync');
    advance(1000);
    const [a, b] = await Promise.all([call('tok-guest', 'buyPower', { pct: 5 }), call('tok-guest', 'train', { on: true })]);
    assert.ok([a.status, b.status].every(s => s === 200));
    const final = (await call('tok-guest', 'sync')).body.state;
    assert.equal(final.isTraining, true, 'train survived the concurrent write');
  });

  test('old browser-written save is sanitized on first load', async () => {
    const { call, store } = setup();
    store.rows.set(`guest-1:${MODE}`, { money: 1234, power: -9, inventory: [{ id: 'fake', uid: 1 }, { id: 'rabbit', uid: 2, baseCps: 1e12, mutation: 'Normal' }] });
    const r = await call('tok-guest', 'sync');
    assert.equal(r.body.state.money, 1234);
    assert.equal(r.body.state.power, 10);
    assert.deepEqual(r.body.state.inventory.map(a => a.id), ['rabbit']);
    assert.ok(r.body.state.inventory[0].baseCps < 1e12);
    assert.equal(r.body.state.serverAuth, 1);
  });

  test('server-written saves are signed; edits outside the server are detected and cleaned', async () => {
    const warnings = [];
    const { call, store } = setup({ warnings });
    await call('tok-guest', 'sync');
    const row = store.rows.get(`guest-1:${MODE}`);
    assert.equal(typeof row.sig, 'string');
    // tanpa perubahan: dipercaya apa adanya (tidak dirapikan, tidak ada peringatan)
    await call('tok-guest', 'train', { on: true });
    assert.equal(store.rows.get(`guest-1:${MODE}`).isTraining, true);
    assert.equal(warnings.length, 0);
    // diedit langsung di database (serverAuth tetap 1, tanda tangan lama)
    const edited = { ...store.rows.get(`guest-1:${MODE}`), power: 5e9, storageSlots: 999, maxBaseSlots: 7 };
    store.rows.set(`guest-1:${MODE}`, edited);
    const r = await call('tok-guest', 'sync');
    assert.equal(r.body.state.storageSlots, 5);
    assert.equal(r.body.state.maxBaseSlots, 6, 'pen size snapped to a real upgrade level');
    assert.equal(r.body.state.isTraining, false);
    assert.match(warnings.join('|'), /changed outside the server/);
  });

  test('canonical JSON ignores key order (jsonb reorders keys)', () => {
    assert.equal(canonicalJson({ b: 1, a: [{ y: 2, x: null }], c: undefined }), canonicalJson({ a: [{ x: null, y: 2 }], b: 1 }));
    assert.equal(canonicalJson({ a: 'x' }), '{"a":"x"}');
  });

  test('rate limit per player', async () => {
    const { call } = setup();
    let last;
    for (let i = 0; i < 45; i++) last = await call('tok-other', 'sync');
    assert.equal(last.status, 429);
  });
});

describe('USDC purchases are read from the chain by the server', () => {
  test('guest (no wallet identity) cannot claim purchases', async () => {
    const { call } = setup({ chainInv: { powerUnits: 100, baitUnits: 5, powerPerBuy: 100 } });
    const r = await call('tok-guest', 'web3Sync');
    assert.equal(r.status, 200, 'game-rule refusals are normal answers');
    assert.equal(r.body.error, 'wallet_required');
  });

  test('wallet account: credited once, from its own address only', async () => {
    const { call, chainCalls, advance } = setup({ chainInv: { powerUnits: 100, baitUnits: 5, powerPerBuy: 100 } });
    const r = await call('tok-wallet', 'web3Sync');
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.result.buys, r.body.result.baits], [1, 5]);
    assert.ok(chainCalls.every(([, w]) => w === USERS['tok-wallet'].web3Address));
    assert.equal(chainCalls[0][0], SHOP_CONTRACT_ADDRESS);
    assert.equal((await call('tok-wallet', 'web3Sync')).body.error, 'too_fast');
    advance(5000);
    const again = await call('tok-wallet', 'web3Sync');
    assert.deepEqual([again.body.result.buys, again.body.result.baits], [0, 0], 'no double credit');
  });
});

describe('USDC credit edge cases', () => {
  test('wallet address loaded on demand; RPC failure → "unavailable", nothing credited', async () => {
    const store = memoryStore();
    let loads = 0;
    const srv = createGameServer({
      store,
      verifyUser: async () => ({ id: 'w2', loadWeb3Address: async () => { loads++; return '0xabc0000000000000000000000000000000000002'; } }),
      chain: { inventory: async () => { throw new Error('rpc down'); } },
      secret: 's', log: { warn() {}, error() {} },
    });
    const post = async (action) => (await srv.handle(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ action }) }))).json();
    await post('sync');
    assert.equal(loads, 0, 'normal actions do not look up the wallet');
    const r = await post('web3Sync');
    assert.equal(r.error, 'unavailable');
    assert.equal(loads, 1);
    assert.equal(store.rows.get(`w2:${MODE}`).legendaryBaits, 0);
  });
});

describe('guest → wallet progress transfer (signed ticket)', () => {
  test('moves guest progress to a fresh account and empties the guest save', async () => {
    const { call, store, advance } = setup();
    store.rows.set(`guest-1:${MODE}`, { serverAuth: 1, rev: 3, money: 500, totalCatches: 7, power: 80 });
    const ticket = (await call('tok-guest', 'transferPrepare')).body.result.ticket;
    advance(1000);
    const r = await call('tok-wallet', 'transferClaim', { ticket });
    assert.equal(r.body.result.moved, true);
    assert.equal(r.body.state.totalCatches, 7);
    assert.equal(store.rows.get(`guest-1:${MODE}`).totalCatches, 0, 'progress not duplicated');
  });

  test('both have progress → asks; choice "account" keeps the account', async () => {
    const { call, store } = setup();
    store.rows.set(`guest-1:${MODE}`, { serverAuth: 1, rev: 1, totalCatches: 3 });
    store.rows.set(`wallet-1:${MODE}`, { serverAuth: 1, rev: 1, totalCatches: 9 });
    const ticket = (await call('tok-guest', 'transferPrepare')).body.result.ticket;
    const ask = await call('tok-wallet', 'transferClaim', { ticket });
    assert.equal(ask.body.result.conflict, true);
    assert.equal(ask.body.result.account.catches, 9);
    const keep = await call('tok-wallet', 'transferClaim', { ticket, choice: 'account' });
    assert.equal(keep.body.state.totalCatches, 9);
    assert.equal(store.rows.get(`guest-1:${MODE}`).totalCatches, 3);
  });

  test('forged or expired tickets are rejected', async () => {
    const { call, advance } = setup();
    const ticket = (await call('tok-guest', 'transferPrepare')).body.result.ticket;
    const [payload] = ticket.split('.');
    const forged = `${Buffer.from(JSON.stringify({ from: 'someone-else', exp: 9e15 })).toString('base64url')}.${ticket.split('.')[1]}`;
    assert.equal((await call('tok-wallet', 'transferClaim', { ticket: forged })).body.error, 'bad_ticket');
    assert.equal((await call('tok-wallet', 'transferClaim', { ticket: `${payload}.AAAA` })).body.error, 'bad_ticket');
    advance(11 * 60 * 1000);
    assert.equal((await call('tok-wallet', 'transferClaim', { ticket })).body.error, 'bad_ticket');
  });
});

describe('two shops (v2 live, v1 previous)', () => {
  test('purchases on both contracts are credited, each once', async () => {
    const { call, advance } = setup({ chainInv: { powerUnits: 100, baitUnits: 5, powerPerBuy: 100 }, prevInv: { powerUnits: 200, baitUnits: 0, powerPerBuy: 100 } });
    const r = await call('tok-wallet', 'web3Sync');
    assert.deepEqual([r.body.result.buys, r.body.result.baits], [3, 5]);
    advance(5000);
    const again = await call('tok-wallet', 'web3Sync');
    assert.deepEqual([again.body.result.buys, again.body.result.baits], [0, 0]);
  });
});

describe('USDC skins (shop v2 purchasedUnits)', () => {
  test('a skin bought on chain is unlocked once, only for the signed-in wallet', async () => {
    const reads = [];
    const store = memoryStore();
    const srv = createGameServer({
      store, secret: 's', log: { warn() {}, error() {} },
      verifyUser: async () => ({ id: 'w', web3Address: '0x00000000000000000000000000000000000000bb' }),
      chain: {
        inventory: async () => ({ powerUnits: 0, baitUnits: 0, powerPerBuy: 100 }),
        purchasedUnits: async (shop, wallet, ids) => { reads.push(wallet); return Object.fromEntries(ids.map(id => [id, id === 5 ? 1 : 0])); },
      },
    });
    const post = async (action, params = {}) => (await srv.handle(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ action, params }) }))).json();
    const r = await post('web3Sync');
    assert.deepEqual(r.result.skins, ['glowsea_diver']);
    assert.ok(r.state.ownedSkins.includes('glowsea_diver'));
    assert.ok(reads.every(w => w === '0x00000000000000000000000000000000000000bb'));
    // equip works only because the server unlocked it
    assert.equal((await post('equipSkin', { id: 'glowsea_diver' })).state.equippedSkin, 'glowsea_diver');
    assert.equal((await post('equipSkin', { id: 'galaxy_astronaut' })).error, 'skin_locked');
  });

  test('a shop without purchasedUnits (v1) is skipped, purchases there still credit', async () => {
    const srv = createGameServer({
      store: memoryStore(), secret: 's', log: { warn() {}, error() {} },
      verifyUser: async () => ({ id: 'w', web3Address: '0x00000000000000000000000000000000000000bb' }),
      chain: {
        inventory: async (shop) => (shop === SHOP_CONTRACT_ADDRESS ? null : { powerUnits: 100, baitUnits: 0, powerPerBuy: 100 }),
        purchasedUnits: async () => { throw new Error('execution reverted'); },
      },
    });
    const r = await (await srv.handle(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer t' }, body: '{"action":"web3Sync"}' }))).json();
    assert.equal(r.result.buys, 1);
    assert.deepEqual(r.result.skins, []);
  });
});

describe('one database call per action (save remembered by the server instance)', () => {
  test('after the first request, an action writes without loading again', async () => {
    const { call, store } = setup();
    await call('tok-guest', 'sync');
    const before = { ...store.calls };
    const r = await call('tok-guest', 'throw', { meter: 10 });
    assert.equal(r.status, 200);
    assert.equal(store.calls.load - before.load, 0, 'no load');
    assert.equal(store.calls.save - before.save, 1, 'one save');
    // the answer and the stored row are the same save
    assert.equal(store.rows.get(`guest-1:${MODE}`).rev, r.body.state.rev);
    assert.equal(store.rows.get(`guest-1:${MODE}`).totalThrows, r.body.state.totalThrows);
  });

  test('a row written by someone else is noticed: the action runs again on the fresh row', async () => {
    const { call, store } = setup();
    await call('tok-guest', 'sync');
    await call('tok-guest', 'tick');
    // another server instance (or a second tab served by it) saved a newer state: a new row version
    const other = createGameServer({ store, verifyUser: async (t) => USERS[t] || null, secret: 'test-secret', now: () => 1_800_000_000_500, log: { warn() {}, error() {} } });
    const viaOther = await other.handle(new Request('http://x/api/game', { method: 'POST', headers: { authorization: 'Bearer tok-guest' }, body: JSON.stringify({ action: 'setName', params: { name: 'Newer' } }) }));
    assert.equal(viaOther.status, 200);
    const before = { ...store.calls };
    const r = await call('tok-guest', 'tick');
    assert.equal(r.status, 200);
    assert.equal(r.body.state.nickname, 'Newer', 'built on the newer row, not on the remembered one');
    assert.equal(store.rows.get(`guest-1:${MODE}`).nickname, 'Newer', 'the newer write was not overwritten');
    assert.equal(store.calls.save - before.save, 2, 'first write refused, second accepted');
    assert.equal(store.calls.load - before.load, 1, 'reloaded once');
  });

  test('a refusal worked out from memory is checked against the database first', async () => {
    const { call, store } = setup();
    const key = `guest-1:${MODE}`;
    await call('tok-guest', 'sync'); // remembered: no cash
    // meanwhile the row was replaced by a newer one in which the player can afford the upgrade
    store.rows.set(key, { ...store.rows.get(key), money: 1e9 });
    const before = { ...store.calls };
    const r = await call('tok-guest', 'upgradeSlots');
    assert.equal(r.status, 200);
    assert.equal(r.body.error, undefined, 'memory said "no cash"; the database decides');
    assert.ok(r.body.state.maxBaseSlots > 3 || r.body.state.money < 1e9, 'the upgrade was bought');
    assert.equal(store.calls.load - before.load, 1, 'the row was read again before answering');
  });

  test('a real refusal is still a refusal, and it leaves the remembered save untouched', async () => {
    const { call, store } = setup();
    await call('tok-guest', 'sync');
    const before = { ...store.calls };
    const refused = await call('tok-guest', 'upgradeSlots');
    assert.equal(refused.body.error, 'no_cash');
    assert.equal(store.calls.save - before.save, 0, 'nothing written');
    const r = await call('tok-guest', 'tick');
    assert.equal(r.status, 200);
    assert.ok(r.body.state.money >= 0);
    assert.equal(r.body.state.rev, store.rows.get(`guest-1:${MODE}`).rev);
  });

  test('a row edited directly in the database is still caught and cleaned', async () => {
    const warnings = [];
    const { call, store } = setup({ warnings });
    const key = `guest-1:${MODE}`;
    await call('tok-guest', 'sync');
    await call('tok-guest', 'tick'); // remembered
    assert.equal(warnings.length, 0);
    store.rows.set(key, { ...store.rows.get(key), power: 5e9, storageSlots: 999 });
    const r = await call('tok-guest', 'tick');
    assert.equal(r.status, 200);
    assert.equal(r.body.state.storageSlots, 5, 'the edit was cleaned, not kept');
    assert.match(warnings.join('|'), /changed outside the server/);
  });

  test('memory older than ten minutes is loaded again', async () => {
    const { call, store, advance } = setup();
    await call('tok-guest', 'sync');
    advance(11 * 60 * 1000);
    const before = { ...store.calls };
    await call('tok-guest', 'tick');
    assert.equal(store.calls.load - before.load, 1);
  });

  test('a store that does not report row versions keeps working (load + save every time)', async () => {
    const base = memoryStore();
    const plain = { ...base, calls: base.calls, save: async (...a) => ((await base.save(...a)) === 'conflict' ? 'conflict' : 'ok') };
    plain.load = (...a) => base.load(...a);
    const srv = createGameServer({ store: plain, verifyUser: async (t) => USERS[t] || null, secret: 'test-secret', now: () => 1_800_000_000_000, log: { warn() {}, error() {} } });
    const post = (action) => srv.handle(new Request('http://x/api/game', { method: 'POST', headers: { authorization: 'Bearer tok-guest' }, body: JSON.stringify({ action }) }));
    assert.equal((await post('sync')).status, 200);
    const before = { ...base.calls };
    assert.equal((await post('tick')).status, 200);
    assert.equal(base.calls.load - before.load, 1);
    assert.equal(base.calls.save - before.save, 1);
  });
});
