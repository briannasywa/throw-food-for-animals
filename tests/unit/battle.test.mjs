// Battle bergiliran (src/battleRules.js, aksi battleStart / battleTurn di src/gameActions.js, matchmaking & NFT di
// server/gameServer.js).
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

  const team = (...ids) => ids.map((id, i) => ({ id, mutation: 'Normal', uid: i + 1 }));
  const fresh = (mine, theirs) => B.createBattle(mine, theirs, { id: 'opp', name: 'Opp', trophies: 0 });

  test('a turn: both sides act once, faster animal first; same rng → same result', () => {
    const run = () => { const live = fresh(team('jungle_tiger'), team('giant_pastel_pig')); return { ev: B.resolveTurn(live, 'strike', seq(0.9, 0.5, 0.2)), live }; };
    const a = run(), b = run();
    assert.deepEqual(a.ev, b.ev);
    const movers = a.ev.filter(e => e.t === 'move').map(e => e.s);
    assert.equal(movers.length, 2);
    // jungle_tiger (SPD 18) lebih cepat dari giant_pastel_pig (SPD 14)
    assert.equal(movers[0], 0);
    assert.equal(a.live.turn, 1);
  });

  test('moves: element uses run out, Guard halves damage, Dash goes first, Breather heals', () => {
    // serangan elemen: 6× per hewan
    const live = fresh(team('giant_yeti'), team('giant_pastel_pig', 'giant_farm_turkey', 'farm_llama'));
    live.sides[0].team[0].el = 1;
    B.resolveTurn(live, 'element', Math.random);
    assert.equal(live.sides[0].team[0].el, 0);
    assert.throws(() => B.resolveTurn(live, 'element', Math.random), (e) => e.code === 'no_uses');
    // Guard (tank): damage yang masuk di giliran itu separuh
    const g = fresh(team('giant_pastel_pig'), team('jungle_tiger'));
    const hit = B.resolveTurn(g, 'skill', seq(0.99, 0.5, 0.5)).find(e => e.t === 'hit' && e.ts === 0);
    assert.equal(hit.guard, true);
    assert.equal(g.sides[0].team[0].sk, B.SKILLS.tank.uses - 1);
    // Dash (swift): menyerang duluan walau lebih lambat
    const swift = ['cosmic_dragon'].find(id => B.fighterOf({ id }).role === 'swift');
    const d = fresh(team(swift), team('star_phoenix'));
    d.sides[0].team[0].hp = 5; // hampir tumbang: kalau lawan duluan, tidak sempat menyerang
    const first = B.resolveTurn(d, 'skill', seq(0.99, 0.5, 0.5)).find(e => e.t === 'move');
    assert.equal(first.s, 0);
    // Breather (balanced): pulih 30% HP
    const h = fresh(team('jungle_tiger'), team('rabbit'));
    const max = B.fighterOf({ id: 'jungle_tiger' }).maxHp;
    h.sides[0].team[0].hp = 10;
    const heal = B.resolveTurn(h, 'skill', seq(0.99, 0.5, 0.5)).find(e => e.t === 'heal');
    assert.equal(heal.amount, Math.round(max * 0.3));
  });

  test('switching uses the turn; a fainted animal is replaced; the battle ends when a team is out', () => {
    const live = fresh(team('rabbit', 'cosmic_dragon'), team('puppy'));
    const ev = B.resolveTurn(live, { switch: 1 }, Math.random);
    assert.deepEqual(ev[0], { t: 'switch', s: 0, to: 1 });
    assert.equal(ev.filter(e => e.t === 'move' && e.s === 0).length, 0, 'the switching side does not attack');
    assert.throws(() => B.resolveTurn(live, { switch: 1 }, Math.random), (e) => e.code === 'bad_switch');
    assert.throws(() => B.resolveTurn(live, { switch: 9 }, Math.random), (e) => e.code === 'bad_switch');
    assert.throws(() => B.resolveTurn(live, 'cheat', Math.random), (e) => e.code === 'bad_move');
    const all = B.autoPlay(live, Math.random);
    assert.equal(live.over, true);
    assert.equal(live.winner, 0);
    assert.equal(all.at(-1).t, 'end');
    assert.deepEqual(B.resolveTurn(live, 'strike'), [], 'no more turns after the end');
    // tim lemah: hewan yang tumbang digantikan hewan berikutnya
    const weak = fresh(team('rabbit', 'puppy'), team('cosmic_dragon'));
    const evs = B.autoPlay(weak, Math.random);
    assert.ok(evs.some(e => e.t === 'send' && e.s === 0 && e.to === 1));
    assert.equal(weak.winner, 1);
  });

  test('AI only picks legal moves and battles always finish', () => {
    for (let i = 0; i < 200; i++) {
      const live = fresh(team('farm_llama', 'pastel_donkey', 'slime_frog'), team('lava_trike', 'glow_squid', 'farm_duck'));
      B.autoPlay(live, Math.random);
      assert.ok(live.over && live.turn <= B.MAX_TURNS);
      assert.ok(live.sides.every(sd => sd.team.every(u => u.el >= 0 && u.sk >= 0 && u.hp >= 0)));
    }
  });

  test('trophies: beating a stronger player pays more; never below the minimums', () => {
    assert.ok(B.trophyChange(true, 100, 500) > B.trophyChange(true, 500, 100));
    assert.ok(B.trophyChange(false, 500, 100) < B.trophyChange(false, 100, 500));
    assert.equal(B.trophyChange(true, 0, 99999), 40);
    assert.equal(B.trophyChange(false, 0, 99999), -5);
  });
});

describe('battle actions', () => {
  const zooState = () => newState({ inventory: [pet('farm_llama', 1), pet('pastel_donkey', 2), pet('farm_duck', 3), pet('rabbit', 4)] });
  const weakOpp = { id: 'x', name: 'Weak', trophies: 0, team: [{ id: 'rabbit' }] };
  const finish = (s, c = ctx()) => { let r; do { r = runAction(s, 'battleTurn', { move: 'auto' }, c); } while (!r.over); return r; };

  test('start uses one battle and saves the fight; turns are played from the saved state', () => {
    const s = zooState();
    const st = runAction(s, 'battleStart', { uids: [1, 2, 3] }, ctx({ opponent: weakOpp }));
    assert.equal(s.battle.energy, B.ENERGY_PER_DAY - 1);
    assert.equal(st.live.sides[0].team.length, 3);
    assert.equal(st.live.opp.name, 'Weak');
    assert.ok(s.toSaveData().battleLive, 'the live battle is part of the save');
    // battle dilanjutkan dari save (reload tidak mengulang / mengganti lawan)
    const again = newState(JSON.parse(JSON.stringify(s.toSaveData())));
    const resumed = runAction(again, 'battleStart', {}, ctx({ opponent: { id: 'other', name: 'Other', trophies: 0, team: [{ id: 'cat' }] } }));
    assert.equal(resumed.resumed, true);
    assert.equal(resumed.live.opp.name, 'Weak');
    assert.equal(again.battle.energy, B.ENERGY_PER_DAY - 1, 'resuming is free');
    const t = runAction(again, 'battleTurn', { move: 'strike' }, ctx());
    assert.ok(t.events.length > 0);
  });

  test('winning pays trophies & cash and counts a win for each animal in the team', () => {
    const s = zooState();
    runAction(s, 'battleStart', { uids: [1, 2, 3] }, ctx({ opponent: weakOpp }));
    const r = finish(s);
    assert.equal(r.final.win, true);
    assert.ok(r.final.trophyDelta > 0 && s.battle.trophies === r.final.trophyDelta);
    assert.ok(r.final.cash >= 50 && s.money === r.final.cash);
    assert.deepEqual([1, 2, 3].map(u => s.animalWins[u]), [1, 1, 1]);
    assert.equal(s.animalWins[4], undefined);
    assert.equal(s.battleLive, null);
    assert.equal(s.battle.wins, 1);
    rejects(() => runAction(s, 'battleTurn', { move: 'strike' }, ctx()), 'no_battle');
  });

  test('losing or forfeiting costs trophies (never below 0); no opponent → wild team', () => {
    const s = newState({ inventory: [pet('rabbit', 1)] });
    runAction(s, 'battleStart', {}, ctx({ opponent: { id: 'y', name: 'Boss', trophies: 0, team: [{ id: 'cosmic_dragon', mutation: 'Rainbow' }] } }));
    const r = finish(s);
    assert.equal(r.final.win, false);
    assert.equal(s.battle.trophies, 0);
    assert.equal(s.battle.losses, 1);
    const w = newState({ inventory: [pet('rabbit', 1)], battle: { trophies: 100 } });
    const st = runAction(w, 'battleStart', {}, ctx());
    assert.match(st.live.opp.name, /^Wild /);
    assert.equal(st.live.opp.bot, true);
    const f = runAction(w, 'battleForfeit', {}, ctx());
    assert.equal(f.final.forfeit, true);
    assert.ok(w.battle.trophies < 100 && w.battle.losses === 1 && w.battleLive === null);
    rejects(() => runAction(w, 'battleForfeit', {}, ctx()), 'no_battle');
  });

  test('team must be your own Pen animals (max 3); moves must be legal; battles run out; refill next day', () => {
    const s = zooState();
    rejects(() => runAction(s, 'battleStart', { uids: [99] }, ctx()), 'bad_team');
    rejects(() => runAction(s, 'battleStart', { uids: [1, 1] }, ctx()), 'bad_team');
    rejects(() => runAction(s, 'battleStart', { uids: [1, 2, 3, 4] }, ctx()), 'bad_params');
    rejects(() => runAction(newState(), 'battleStart', {}, ctx()), 'no_team');
    runAction(s, 'battleStart', {}, ctx());
    rejects(() => runAction(s, 'battleTurn', { move: 'win_now' }, ctx()), 'bad_move');
    rejects(() => runAction(s, 'battleTurn', { move: { switch: 7 } }, ctx()), 'bad_move');
    finish(s);
    for (let i = 1; i < B.ENERGY_PER_DAY; i++) { runAction(s, 'battleStart', {}, ctx()); runAction(s, 'battleTurn', { move: 'auto', all: true }, ctx()); }
    rejects(() => runAction(s, 'battleStart', {}, ctx()), 'no_energy');
    s.battle.day = '2000-01-01';
    assert.equal(battleEnergy(s), B.ENERGY_PER_DAY);
    runAction(s, 'battleStart', {}, ctx());
  });

  test('an animal becomes a Champion at exactly CHAMPION_WINS wins', () => {
    const s = zooState();
    s.animalWins[1] = B.CHAMPION_WINS - 1;
    runAction(s, 'battleStart', { uids: [1] }, ctx({ opponent: weakOpp }));
    assert.deepEqual(finish(s).final.champions, [1]);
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
    const st = await call('tok-a', 'battleStart', { uids: [1, 2] });
    assert.equal(st.result.live.opp.bot, false);
    assert.equal(st.result.live.sides[1].team[0].id, 'rabbit');
    assert.ok(!JSON.stringify(st.state).includes('user-b'), 'other players\' ids are not sent to the browser');
    // battle tersimpan di server: permintaan berikutnya melanjutkannya, tidak mencari lawan baru
    const resumed = await call('tok-a', 'battleStart', {});
    assert.equal(resumed.result.resumed, true);
    const end = await call('tok-a', 'battleTurn', { move: 'auto', all: true });
    assert.equal(end.result.over, true);
    assert.equal(end.state.battleLive, null);
    assert.equal(store.teams.get('user-a').trophies, end.state.battle.trophies);
    // lawan yang sama tidak langsung dipilih lagi → tim liar
    const again = await call('tok-a', 'battleStart', {});
    assert.equal(again.result.live.opp.bot, true);
  });

  test('defender trophies never change; made-up moves are refused', async () => {
    const { store, call } = setup();
    give(store, 'user-a', [pet('rabbit', 1)]);
    give(store, 'user-b', [pet('cosmic_dragon', 5, 'Rainbow')]);
    await call('tok-b', 'sync');
    const before = store.teams.get('user-b').trophies;
    await call('tok-a', 'battleStart', {});
    assert.equal((await call('tok-a', 'battleTurn', { move: 'instant_win' })).error, 'bad_move');
    assert.equal((await call('tok-a', 'battleTurn', { move: 'strike', hp: 9999, winner: 0 })).error, undefined);
    await call('tok-a', 'battleTurn', { move: 'auto', all: true });
    assert.equal(store.teams.get('user-b').trophies, before);
    assert.equal((await call('tok-a', 'sync')).state.battle.losses, 1);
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
