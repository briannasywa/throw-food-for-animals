// Battle async (src/battleRules.js, aksi battle di src/gameActions.js, matchmaking & NFT di server/gameServer.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { installBrowserStubs, importSrc } from './helpers/env.mjs';

installBrowserStubs({ search: '?mode=hard' });
const { GameState } = await importSrc('gameState.js');
const { runAction, ActionError, battleEnergy, sanitizeSaveData } = await importSrc('gameActions.js');
const B = await importSrc('battleRules.js');
const { animalById } = await importSrc('gameRules.js');
const { createGameServer, memoryStore, MODE } = await import(new URL('../../server/gameServer.js', import.meta.url).href);
const { animalKey, addressOf } = await import(new URL('../../server/nft.js', import.meta.url).href);

const T0 = 1_800_000_000_000;
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
const pet = (id, uid, mutation = 'Normal') => ({ ...animalById(id), uid, mutation, zoneName: 'x' });
const newState = (data = {}) => new GameState({ data, persist: false });
const ctx = (extra = {}) => ({ now: T0, rng: Math.random, timeZone: 'Asia/Jakarta', ...extra });
const rejects = (fn, code) => assert.throws(fn, (e) => e instanceof ActionError && e.code === code);

describe('battle rules', () => {
  test('stats come from game data; mutation makes an animal stronger', () => {
    const n = B.fighterOf({ id: 'farm_llama', mutation: 'Normal' });
    const r = B.fighterOf({ id: 'farm_llama', mutation: 'Rainbow' });
    assert.ok(r.maxHp > n.maxHp && r.atk > n.atk);
    assert.equal(B.fighterOf({ id: 'not_real' }), null);
    assert.equal(B.fighterOf({ id: 'farm_llama', mutation: 'Fake' }).mutation, 'Normal');
  });

  test('element wheel: Water > Fire > Ice > Nature > Toxic > Water; Cosmic neutral', () => {
    assert.equal(B.elementMultiplier('water', 'fire'), 1.5);
    assert.equal(B.elementMultiplier('fire', 'water'), 0.75);
    assert.equal(B.elementMultiplier('toxic', 'water'), 1.5);
    assert.equal(B.elementMultiplier('cosmic', 'fire'), 1);
    assert.equal(B.elementMultiplier('fire', 'cosmic'), 1);
  });

  test('same rng → same battle; much stronger team wins; log ends with a KO', () => {
    const strong = ['cosmic_dragon', 'star_phoenix', 'astral_whale'].map(id => B.fighterOf({ id }));
    const weak = ['rabbit', 'puppy', 'cat'].map(id => B.fighterOf({ id }));
    const a = B.simulateBattle(strong, weak, seq(0.3, 0.7, 0.5));
    const b = B.simulateBattle(strong, weak, seq(0.3, 0.7, 0.5));
    assert.deepEqual(a, b);
    assert.equal(a.winner, 0);
    assert.ok(a.log.at(-1).ko);
    assert.equal(B.simulateBattle(weak, strong).winner, 1);
  });

  test('trophies: beating a stronger player pays more; never below the minimums', () => {
    assert.ok(B.trophyChange(true, 100, 500) > B.trophyChange(true, 500, 100));
    assert.ok(B.trophyChange(false, 500, 100) < B.trophyChange(false, 100, 500));
    assert.equal(B.trophyChange(true, 0, 99999), 40);
    assert.equal(B.trophyChange(false, 0, 99999), -5);
  });
});

describe('battle action', () => {
  const zooState = () => newState({ inventory: [pet('farm_llama', 1), pet('pastel_donkey', 2), pet('farm_duck', 3), pet('rabbit', 4)] });

  test('uses energy, pays trophies & cash on a win, counts animal wins', () => {
    const s = zooState();
    const r = runAction(s, 'battle', { uids: [1, 2, 3] }, ctx({ opponent: { id: 'x', name: 'Weak', trophies: 0, team: [{ id: 'rabbit' }] } }));
    assert.equal(r.win, true);
    assert.ok(r.trophyDelta > 0 && s.battle.trophies === r.trophyDelta);
    assert.ok(r.cash >= 50 && s.money === r.cash);
    assert.equal(s.battle.energy, B.ENERGY_PER_DAY - 1);
    assert.deepEqual([1, 2, 3].map(u => s.animalWins[u]), [1, 1, 1]);
    assert.equal(s.animalWins[4], undefined);
    assert.deepEqual(s.battle.team, [1, 2, 3]);
    assert.ok(r.log.length > 0 && r.opponent.name === 'Weak');
  });

  test('no opponent → wild team; losing costs trophies but never below 0', () => {
    const s = newState({ inventory: [pet('rabbit', 1)] });
    const r = runAction(s, 'battle', {}, ctx({ opponent: { id: 'y', name: 'Boss', trophies: 0, team: [{ id: 'cosmic_dragon', mutation: 'Rainbow' }] } }));
    assert.equal(r.win, false);
    assert.equal(s.battle.trophies, 0);
    assert.equal(s.battle.losses, 1);
    const w = runAction(newState({ inventory: [pet('rabbit', 1)] }), 'battle', {}, ctx());
    assert.match(w.opponent.name, /^Wild /);
    assert.equal(w.opponent.bot, true);
  });

  test('team must be your own Pen animals (max 3); energy runs out; refills next day', () => {
    const s = zooState();
    rejects(() => runAction(s, 'battle', { uids: [99] }, ctx()), 'bad_team');
    rejects(() => runAction(s, 'battle', { uids: [1, 1] }, ctx()), 'bad_team');
    rejects(() => runAction(s, 'battle', { uids: [1, 2, 3, 4] }, ctx()), 'bad_params');
    rejects(() => runAction(newState(), 'battle', {}, ctx()), 'no_team');
    for (let i = 0; i < B.ENERGY_PER_DAY; i++) runAction(s, 'battle', {}, ctx());
    rejects(() => runAction(s, 'battle', {}, ctx()), 'no_energy');
    s.battle.day = '2000-01-01';
    assert.equal(battleEnergy(s), B.ENERGY_PER_DAY);
    runAction(s, 'battle', {}, ctx());
  });

  test('an animal becomes a Champion at exactly CHAMPION_WINS wins', () => {
    const s = zooState();
    s.animalWins[1] = B.CHAMPION_WINS - 1;
    const r = runAction(s, 'battle', { uids: [1] }, ctx({ opponent: { id: 'z', name: 'W', trophies: 0, team: [{ id: 'rabbit' }] } }));
    assert.deepEqual(r.champions, [1]);
  });

  test('sanitize keeps battle data within limits and only for owned animals', () => {
    const out = sanitizeSaveData({
      inventory: [pet('rabbit', 1)],
      battle: { trophies: 1e9, energy: 999, wins: 3, team: [1, 77], recent: ['a', 5], day: 'bad' },
      animalWins: { 1: 2, 77: 5, 2: 'x' }, nftTokens: { 1: 4, 9: 1 },
    }, T0);
    assert.equal(out.battle.trophies, 100_000);
    assert.equal(out.battle.energy, B.ENERGY_PER_DAY);
    assert.deepEqual(out.battle.team, [1]);
    assert.deepEqual(out.battle.recent, ['a']);
    assert.equal(out.battle.day, '');
    assert.deepEqual(out.animalWins, { 1: 2 });
    assert.deepEqual(out.nftTokens, { 1: 4 });
  });
});

describe('battle on the game server', () => {
  const users = {
    'tok-a': { id: 'user-a', web3Address: null },
    'tok-b': { id: 'user-b', web3Address: null },
    'tok-w': { id: 'user-w', web3Address: '0x00000000000000000000000000000000000000aa' },
  };
  const signerKey = `0x${'5'.repeat(64)}`;
  function setup({ minted = 0 } = {}) {
    const store = memoryStore();
    const reads = [];
    const srv = createGameServer({
      store, secret: 's', log: { warn() {}, error() {} },
      verifyUser: async (t) => users[t] || null,
      chain: { inventory: async () => null, tokenOfAnimal: async (c, k) => { reads.push([c, k]); return minted; } },
      nft: { privateKey: signerKey, contract: '0x000000000000000000000000000000000000c0de', chainId: 84532 },
    });
    const call = async (tok, action, params = {}) => (await srv.handle(new Request('http://x', {
      method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify({ action, params, timeZone: 'Asia/Jakarta' }),
    }))).json();
    return { store, call, reads };
  }
  const give = (store, uid, inv, extra = {}) => store.rows.set(`${uid}:${MODE}`, { inventory: inv, ...extra });

  test('loading saves a defense team; battles are fought against other players, never yourself', async () => {
    const { store, call } = setup();
    give(store, 'user-a', [pet('farm_llama', 1), pet('pastel_donkey', 2)]);
    give(store, 'user-b', [pet('rabbit', 5)]);
    await call('tok-a', 'sync');
    await call('tok-b', 'sync');
    assert.deepEqual(store.teams.get('user-b').team, [{ id: 'rabbit', mutation: 'Normal' }]);
    const r = await call('tok-a', 'battle', { uids: [1, 2] });
    assert.equal(r.result.opponent.bot, false);
    assert.equal(r.result.opponent.team[0].id, 'rabbit');
    assert.ok(!JSON.stringify(r.state).includes('user-b'), 'other players\' ids are not sent to the browser');
    assert.equal(store.teams.get('user-a').trophies, r.state.battle.trophies);
    // the same opponent is not picked again right away → wild team
    const again = await call('tok-a', 'battle', {});
    assert.equal(again.result.opponent.bot, true);
  });

  test('defender trophies never change (no win-trading through your own losses)', async () => {
    const { store, call } = setup();
    give(store, 'user-a', [pet('rabbit', 1)]);
    give(store, 'user-b', [pet('cosmic_dragon', 5, 'Rainbow')]);
    await call('tok-b', 'sync');
    const before = store.teams.get('user-b').trophies;
    await call('tok-a', 'battle', {});
    assert.equal(store.teams.get('user-b').trophies, before);
  });

  test('NFT voucher: only Champions, only to the signed-in wallet, signed for the contract', async () => {
    const { store, call, reads } = setup();
    give(store, 'user-w', [pet('cosmic_dragon', 7, 'Rainbow')], { animalWins: { 7: B.CHAMPION_WINS }, battle: { wins: B.CHAMPION_WINS } });
    give(store, 'user-a', [pet('cosmic_dragon', 7)], { animalWins: { 7: B.CHAMPION_WINS }, battle: { wins: B.CHAMPION_WINS } });
    assert.equal((await call('tok-a', 'nftVoucher', { uid: 7 })).error, 'wallet_required');
    assert.equal((await call('tok-w', 'nftVoucher', { uid: 99 })).error, 'not_found');
    const r = await call('tok-w', 'nftVoucher', { uid: 7 });
    const v = r.result.voucher;
    assert.equal(v.to, users['tok-w'].web3Address);
    assert.equal(v.animalKey, animalKey('user-w', 7));
    assert.deepEqual([v.animalId, v.mutation, v.wins], ['cosmic_dragon', 'Rainbow', B.CHAMPION_WINS]);
    assert.equal(reads[0][1], v.animalKey);
    const domain = { name: 'ZooTossChampions', version: '1', chainId: 84532, verifyingContract: r.result.contract };
    const types = { Champion: [
      { name: 'to', type: 'address' }, { name: 'animalKey', type: 'bytes32' }, { name: 'animalId', type: 'string' },
      { name: 'name', type: 'string' }, { name: 'rarity', type: 'string' }, { name: 'mutation', type: 'string' },
      { name: 'wins', type: 'uint32' }, { name: 'deadline', type: 'uint64' }] };
    assert.equal(ethers.utils.verifyTypedData(domain, types, v, r.result.signature).toLowerCase(), addressOf(signerKey));
  });

  test('NFT: not yet a Champion → refused; already minted → recorded from the chain', async () => {
    const { store, call } = setup({ minted: 42 });
    give(store, 'user-w', [pet('rabbit', 3)], { animalWins: { 3: B.CHAMPION_WINS - 1 }, battle: { wins: B.CHAMPION_WINS } });
    assert.equal((await call('tok-w', 'nftVoucher', { uid: 3 })).error, 'not_champion');
    // kemenangan ke-10 (baris diubah langsung: tanpa tanda tangan → dirapikan server, battle.wins mencukupi)
    const row = store.rows.get(`user-w:${MODE}`);
    store.rows.set(`user-w:${MODE}`, { ...row, animalWins: { 3: B.CHAMPION_WINS }, sig: undefined });
    assert.equal((await call('tok-w', 'nftVoucher', { uid: 3 })).error, 'already_minted');
    const s = await call('tok-w', 'nftSync', { uid: 3 });
    assert.equal(s.state.nftTokens[3], 42);
  });
});
