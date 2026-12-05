// Aksi server (src/gameActions.js): validasi input, RNG & waktu dari server, batas kecepatan, pembersih save lama.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, importSrc } from './helpers/env.mjs';

installBrowserStubs({ search: '?mode=hard' });
const { GameState } = await importSrc('gameState.js');
const { runAction, sanitizeSaveData, ActionError, MIN_THROW_INTERVAL_MS, MAX_CATCHUP_SECONDS, SERVER_AUTH_VERSION } = await importSrc('gameActions.js');
const { ZONES, FOOD_TIERS } = await importSrc('gameData.js');
const { animalById } = await importSrc('gameRules.js');

const T0 = 1_800_000_000_000;
const seq = (...vals) => { let i = 0; return () => vals[i++ % vals.length]; };
const newState = (data = {}) => new GameState({ data, persist: false });
const ctx = (now = T0, rng = Math.random) => ({ now, rng, timeZone: 'Asia/Jakarta' });
const rejects = (fn, code) => assert.throws(fn, (e) => e instanceof ActionError && e.code === code);

describe('throw', () => {
  test('server decides distance & catch; meter is the only input', () => {
    const s = newState();
    const r = runAction(s, 'throw', { meter: 19.5 }, ctx(T0, seq(0.5, 0.1, 0.99)));
    assert.ok(r.distance > 0 && r.zoneId === 'lobby');
    assert.ok(r.isMax);
    assert.equal(typeof r.caught?.id, 'string');
    assert.equal(s.totalCatches, 1);
    // hewan yang tersimpan = data game, bukan input
    const a = animalById(r.caught.id);
    assert.equal(s.inventory[0].baseCps, a.baseCps);
  });

  test('client cannot pick the result: unknown params are ignored, bad meter rejected', () => {
    const s = newState();
    rejects(() => runAction(s, 'throw', { meter: 25 }, ctx()), 'bad_params');
    rejects(() => runAction(s, 'throw', { meter: 'x' }, ctx()), 'bad_params');
    const r = runAction(s, 'throw', { meter: 10, caught: { id: 'dragon', mutation: 'Rainbow' }, distance: 5000 }, ctx(T0));
    assert.notEqual(r.distance, 5000);
    assert.notEqual(r.caught?.mutation === 'Rainbow' && r.caught?.id === 'dragon', true);
  });

  test('rate limit: throws faster than the minimum interval are rejected', () => {
    const s = newState();
    runAction(s, 'throw', { meter: 10 }, ctx(T0));
    rejects(() => runAction(s, 'throw', { meter: 10 }, ctx(T0 + MIN_THROW_INTERVAL_MS - 1)), 'too_fast');
    runAction(s, 'throw', { meter: 10 }, ctx(T0 + MIN_THROW_INTERVAL_MS));
    assert.equal(s.totalCatches + (s.money > 0 ? 0 : 0) >= 1, true);
  });

  test('locked food falls back to Carrot; bait needs baits', () => {
    const s = newState({ selectedFoodIndex: 3, unlockedFoods: [0] });
    const r = runAction(s, 'throw', { meter: 10 }, ctx());
    assert.equal(r.foodIndex, 0);
    const b = newState({ selectedFoodIndex: 'web3_legendary', legendaryBaits: 0 });
    rejects(() => runAction(b, 'throw', { meter: 10 }, ctx()), 'no_bait');
    assert.equal(b.selectedFoodIndex, 0);
  });

  test('Legendary Bait is consumed by the server', () => {
    const s = newState({ selectedFoodIndex: 'web3_legendary', legendaryBaits: 1 });
    const r = runAction(s, 'throw', { meter: 5 }, ctx());
    assert.equal(s.legendaryBaits, 0);
    assert.equal(s.selectedFoodIndex, 0);
    assert.ok(r.caught, 'bait always catches');
  });
});

describe('time-based payouts use server time', () => {
  test('income is paid per minute from server time, capped while away', () => {
    const a = animalById(ZONES[0].animals[0].id);
    const s = newState({ inventory: [{ ...a, uid: 1, mutation: 'Normal', zoneName: 'Lobby' }], lastSettledAt: T0 });
    runAction(s, 'tick', {}, ctx(T0 + 59_000));
    const before = s.money;
    const r = runAction(s, 'tick', {}, ctx(T0 + 61_000));
    assert.ok(r.payouts.income > 0 && s.money > before);
    // 1 jam pergi = paling banyak MAX_CATCHUP_SECONDS dibayar
    const t = newState({ inventory: [{ ...a, uid: 1, mutation: 'Normal', zoneName: 'Lobby' }], lastSettledAt: T0 });
    runAction(t, 'tick', {}, ctx(T0 + 3_600_000));
    const perSec = t.getCurrentCps();
    assert.ok(t.money <= perSec * MAX_CATCHUP_SECONDS + 1, `${t.money} vs ${perSec * MAX_CATCHUP_SECONDS}`);
  });

  test('clock going backwards pays nothing', () => {
    const s = newState({ lastSettledAt: T0 });
    const r = runAction(s, 'tick', {}, ctx(T0 - 100_000));
    assert.equal(r.payouts.income, 0);
  });

  test('training pays Power only while training', () => {
    const s = newState({ lastSettledAt: T0 });
    runAction(s, 'train', { on: true }, ctx(T0));
    runAction(s, 'tick', {}, ctx(T0 + 60_000));
    assert.ok(s.power > 10);
    const p = s.power;
    runAction(s, 'train', { on: false }, ctx(T0 + 61_000));
    runAction(s, 'tick', {}, ctx(T0 + 121_000));
    assert.equal(s.power, p);
  });
});

describe('purchases validate on the server', () => {
  test('cannot buy without cash, prices come from the server', () => {
    const s = newState();
    rejects(() => runAction(s, 'upgradeSlots', {}, ctx()), 'no_cash');
    rejects(() => runAction(s, 'egg', {}, ctx()), 'no_cash');
    rejects(() => runAction(s, 'buyMagicFood', { qty: 1, cost: 0 }, ctx()), 'no_cash');
    rejects(() => runAction(s, 'buyMagicFood', { qty: 3 }, ctx()), 'bad_params');
    rejects(() => runAction(s, 'buyFood', { index: 999 }, ctx()), 'bad_params');
  });

  test('egg: outcome rolled by the server and added with the payment', () => {
    const s = newState({ money: 1e12 });
    const before = s.money;
    const r = runAction(s, 'egg', {}, ctx());
    assert.ok(r.outcome?.id && animalById(r.outcome.id));
    assert.equal(s.money, before - r.cost);
    assert.equal(s.inventory.length + s.storage.length, 1);
  });

  test('unknown actions and pets that are not in the pen are rejected', () => {
    const s = newState();
    rejects(() => runAction(s, 'giveMoney', {}, ctx()), 'unknown_action');
    rejects(() => runAction(s, '__proto__', {}, ctx()), 'unknown_action');
    rejects(() => runAction(s, 'togglePet', { uid: 123 }, ctx()), 'not_found');
    rejects(() => runAction(s, 'setName', { name: '<script>' }, ctx()), 'bad_name');
  });
});

describe('sanitizeSaveData (old browser-written saves)', () => {
  const forged = {
    money: 5e9, power: -50, totalCatches: 3, rebirthCount: 2, rebirthCost: 1, pullUpLevel: 3, pullUpCost: 1,
    maxBaseSlots: 6, baseSlotCost: 1, storageSlots: 999, legendaryBaits: 500, magicFoodBuff: 1e9,
    inventory: [
      { id: 'rabbit', uid: 1, mutation: 'Rainbow', baseCps: 1e12, name: 'Hacked', rarity: 'Mythic' },
      { id: 'not_an_animal', uid: 2, mutation: 'Normal', baseCps: 9e9 },
      { id: 'rabbit', uid: 3, mutation: 'Ultra', baseCps: 5 },
    ],
    storage: [{ id: 'rabbit', uid: 1, mutation: 'Normal' }],
    indexProgress: { rabbit: ['Normal', 'Fake'], dragon_x: ['Normal'] },
    achievements: ['catch_10000', 'catch_10'],
    unlockedFoods: [0, 1, 99],
    selectedFoodIndex: 99,
    web3Synced: { 'shop:wallet': { power: 100, bait: 5 } },
    equippedPets: [1, 2, 999],
    quests: [{ id: 'q_catches', current: 999, completed: true, claimed: false }],
    nickname: '<img onerror=x>',
  };
  const out = sanitizeSaveData(forged, T0);
  const s = newState(out);

  test('animals rebuilt from game data; unknown ids dropped; fake mutations reset', () => {
    assert.equal(s.inventory.length, 2);
    const rabbit = animalById('rabbit');
    assert.ok(s.inventory.every(a => a.id === 'rabbit' && a.baseCps === rabbit.baseCps && a.name === rabbit.name));
    assert.deepEqual(s.inventory.map(a => a.mutation).sort(), ['Normal', 'Rainbow']);
    assert.equal(new Set([...s.inventory, ...s.storage].map(a => a.uid)).size, s.inventory.length + s.storage.length);
  });

  test('impossible numbers clamped, costs recomputed from levels', () => {
    assert.equal(s.power, 10);
    assert.equal(s.storageSlots, 5);
    assert.ok(s.rebirthCost > 1 && s.pullUpCost > 1 && s.baseSlotCost > 1);
    assert.ok(s.magicFoodBuff <= 1000);
    assert.equal(s.legendaryBaits, 5, 'baits capped by recorded USDC purchases');
  });

  test('index, foods, pets, quests, achievements and name cleaned', () => {
    assert.deepEqual(s.indexProgress, { rabbit: ['Normal'] });
    assert.ok(!s.unlockedFoods.includes(99) && s.selectedFoodIndex === 0);
    assert.ok(s.equippedPets.every(uid => s.inventory.some(a => a.uid === uid)));
    const q = s.quests.find(x => x.id === 'q_catches');
    assert.ok(q.current <= q.target);
    assert.ok(!s.achievements.includes('catch_10000'), 'achievement without its condition removed');
    assert.equal(s.nickname, '');
    assert.equal(s.serverAuth, SERVER_AUTH_VERSION);
    assert.equal(s.lastSettledAt, T0);
  });

  test('money is kept (old progress stays)', () => {
    assert.equal(s.money, 5e9);
    assert.ok(FOOD_TIERS.length > 1);
  });
});

describe('skins', () => {
  test('buySkin: cash skins only, price from the game, owned and worn afterwards', () => {
    const s = newState();
    const cost = s.skinCost('farm_overalls');
    s.money = cost - 1;
    rejects(() => runAction(s, 'buySkin', { id: 'farm_overalls' }, ctx()), 'no_cash');
    s.money = cost + 3;
    const r = runAction(s, 'buySkin', { id: 'farm_overalls', cost: 1 }, ctx());
    assert.equal(r.cost, cost);
    assert.equal(s.money, 3);
    assert.equal(s.equippedSkin, 'farm_overalls');
    rejects(() => runAction(s, 'buySkin', { id: 'farm_overalls' }, ctx()), 'max');
    s.money = 1e15;
    rejects(() => runAction(s, 'buySkin', { id: 'galaxy_astronaut' }, ctx()), 'skin_locked');
    rejects(() => runAction(s, 'buySkin', { id: 'dragon_suit' }, ctx()), 'bad_params');
    rejects(() => runAction(s, 'buySkin', { id: { toString: () => 'farm_overalls' } }, ctx()), 'bad_params');
  });

  test('equipSkin: only owned skins', () => {
    const s = newState();
    rejects(() => runAction(s, 'equipSkin', { id: 'jungle_ranger' }, ctx()), 'skin_locked');
    rejects(() => runAction(s, 'equipSkin', { id: 'nope' }, ctx()), 'bad_params');
    s.ownedSkins.push('jungle_ranger');
    runAction(s, 'equipSkin', { id: 'jungle_ranger' }, ctx());
    assert.equal(s.equippedSkin, 'jungle_ranger');
  });

  test('old saves keep free and cash skins; USDC skins (not sold yet) and junk are dropped', () => {
    const out = sanitizeSaveData({ ownedSkins: ['farm_overalls', 'galaxy_astronaut', 'nope'], equippedSkin: 'galaxy_astronaut' }, T0);
    assert.deepEqual(out.ownedSkins, ['classic', 'farm_overalls']);
    assert.equal(out.equippedSkin, 'classic');
    const bad = sanitizeSaveData({ ownedSkins: 'farm_overalls', equippedSkin: 5 }, T0);
    assert.deepEqual(bad.ownedSkins, ['classic']);
    assert.equal(bad.equippedSkin, 'classic');
  });
});
