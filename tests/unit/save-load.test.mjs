// Save → load round trip, defaults for old saves, no NaN, per-mode save keys, save versioning (savedAt).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame, json, nonFiniteNumbers, memoryStorage, useStorage, localTime } from './helpers/env.mjs';

const G = await loadGame('hard');
const { GameState, SAVE_KEY, saveKeyOf, saveSummary, isFreshSave, ZONES, freshState, reload, stored, writeSave, animal } = G;

// Runtime-only fields that are intentionally NOT part of the save object.
const TRANSIENT = new Set(['onSaved', 'dailyAutoClaimed', '_lastContentKey', 'persist', 'timeZone']);

/** A state where every field known in 0.18.3 differs from its default. */
function richState() {
  const s = freshState();
  const pet = animal('golden_retriever', { mutation: 'Gold', uid: 1001.25 });
  s.money = 123456.5;
  s.totalEarned = 987654;
  s.power = 4321;
  s.pullUpLevel = 4;
  s.pullUpCost = 6750;
  s.maxBaseSlots = 8;
  s.baseSlotCost = 24500;
  s.storage = [animal('rabbit', { uid: 2002.5 }), animal('cat', { mutation: 'Diamond', uid: 2003.5 })];
  s.storageSlots = 15;
  s.incomePending = 12.34;
  s.incomeTick = 37;
  s.powerPending = 5.5;
  s.powerTick = 12;
  s.selectedFoodIndex = 9;
  s.unlockedFoods = [0, 1, 9];
  s.inventory = [pet, animal('pastel_chick', { uid: 1002.75 })];
  s.indexProgress = { golden_retriever: ['Gold'], rabbit: ['Normal'], cat: ['Diamond', 'Normal'], pastel_chick: ['Normal'] };
  s.totalCatches = 42;
  s.luckiestCatch = { name: 'Golden Retriever', rarity: 'Epic', mutation: 'Gold', id: 'golden_retriever', score: 63 };
  s.autoThrow = true;
  s.rebirthCount = 2;
  s.rebirthCost = 108000000;
  s.legendaryBaits = 3;
  s.magicFoodBuff = 7;
  s.maxReachedZoneIndex = 3;
  s.quests = s.quests.map(q => (q.id === 'q_catches' ? { ...q, current: 5, completed: true, claimed: true }
    : q.id === 'q_pullup' ? { ...q, current: 20 } : q));
  s.daily = { date: '2026-12-05', list: [{ id: 'd_catch', daily: true, kind: 'catch', title: 'Busy Keeper', desc: 'Catch 8 animals', target: 8, current: 3, completed: false, claimed: false, rewardCash: 77 }] };
  s.indexClaimed = ['lobby'];
  s.web3Synced = { '0xshop:0xwallet': { power: 200, bait: 5 } };
  s.web3Legacy = true;
  s.web3PowerBuys = 2;
  s.equippedPets = [pet.uid];
  s.autoSellRarity = 'Common';
  return s;
}

describe('save → load round trip', () => {
  test('every field survives save() + a fresh GameState (= page reload)', () => {
    const s = richState();
    s.save();
    const loaded = reload();
    assert.deepEqual(json(loaded.toSaveData()), json(s.toSaveData()));
    // and what is in localStorage is exactly toSaveData()
    assert.deepEqual(stored(), json(s.toSaveData()));
  });

  test('the rich fixture really changes every 0.18.3 field (so the round trip proves something)', () => {
    const defaults = json(freshState().toSaveData());
    const rich = json(richState().toSaveData());
    const KNOWN = ['money', 'totalEarned', 'power', 'pullUpLevel', 'pullUpCost', 'maxBaseSlots', 'baseSlotCost', 'storage',
      'storageSlots', 'incomePending', 'incomeTick', 'powerPending', 'powerTick', 'selectedFoodIndex', 'unlockedFoods',
      'inventory', 'indexProgress', 'totalCatches', 'luckiestCatch', 'autoThrow', 'rebirthCount', 'rebirthCost',
      'legendaryBaits', 'magicFoodBuff', 'maxReachedZoneIndex', 'quests', 'daily', 'indexClaimed', 'web3Synced',
      'web3Legacy', 'web3PowerBuys', 'equippedPets', 'autoSellRarity'];
    for (const k of KNOWN) {
      assert.ok(k in rich, `toSaveData() lost field "${k}"`);
      assert.notDeepEqual(rich[k], defaults[k], `fixture does not change "${k}"`);
    }
  });

  test('toSaveData() persists every non-transient instance field', () => {
    const s = freshState();
    const instanceKeys = Object.keys(s).filter(k => !TRANSIENT.has(k)).sort();
    const savedKeys = Object.keys(s.toSaveData()).sort();
    assert.deepEqual(savedKeys, instanceKeys,
      'a GameState field is missing from toSaveData() (or a transient one leaked in); update toSaveData/loadData or TRANSIENT');
  });

  test('applySaveData (cloud save) writes the same object to localStorage, keeping its savedAt', () => {
    const cloudSave = json(richState().toSaveData());
    cloudSave.savedAt = 1_700_000_000_000;
    const s = freshState();
    let uploads = 0;
    s.onSaved = () => { uploads++; };
    s.applySaveData(cloudSave);
    assert.deepEqual(json(s.toSaveData()), cloudSave);
    assert.deepEqual(stored(), cloudSave);
    assert.equal(uploads, 0, 'applying a cloud save must not trigger an upload back');
  });

  test('saves are per mode: hard uses its own key and ignores the easy save', () => {
    assert.equal(saveKeyOf('easy'), 'ZooToss_SaveData_v1');
    assert.equal(saveKeyOf('hard'), 'ZooToss_SaveData_v1_hard');
    assert.equal(SAVE_KEY, saveKeyOf('hard'));
    const s = freshState(null, { [saveKeyOf('easy')]: JSON.stringify({ money: 999999, power: 5000 }) });
    assert.equal(s.money, 0);
    assert.equal(s.power, 10);
    s.money = 5; s.save();
    assert.equal(JSON.parse(localStorage.getItem(saveKeyOf('easy'))).money, 999999, 'easy save untouched');
  });
});

describe('old / partial saves get sane defaults', () => {
  test('an empty save object loads as a brand new game (no NaN)', () => {
    const fresh = json(freshState().toSaveData());
    const s = freshState({});
    const got = json(s.toSaveData());
    // {} has no web3Synced → treated as a pre-0.16 save (legacy web3 baseline); everything else = defaults
    assert.equal(got.web3Legacy, true);
    for (const k of Object.keys(fresh)) {
      if (k === 'web3Legacy' || k === 'savedAt') continue;
      assert.deepEqual(got[k], fresh[k], `default for "${k}"`);
    }
  });

  test('a pre-0.16 save (no daily, no web3Synced, old names) loads without NaN anywhere', () => {
    const s = freshState({
      money: 500, power: 40, totalCatches: 12, unlockedFoods: [0, 1],
      inventory: [{ id: 'pastel_chick', name: 'Pastel Chick', rarity: 'Common', baseCps: 50, mutation: 'Normal', uid: 1 }],
      storage: [{ id: 'rabbit', name: 'Bunny', rarity: 'Common', baseCps: 3, mutation: 'Gold', uid: 2 }],
      luckiestCatch: { id: 'pastel_chick', name: 'Pastel Chick', rarity: 'Common', mutation: 'Normal', score: 50 },
      quests: [{ id: 'q_catches', current: 5, completed: true, claimed: false }],
    });
    assert.equal(s.money, 500);
    assert.equal(s.power, 40);
    assert.equal(s.web3Legacy, true);
    assert.equal(s.web3PowerBuys, 0);
    assert.equal(s.storageSlots, 5);
    assert.deepEqual(s.indexClaimed, []);
    // display names and income always follow gameData (hard mode compresses income per zone)
    assert.equal(s.inventory[0].name, 'Farm Chick');
    assert.equal(s.inventory[0].baseCps, animal('pastel_chick').baseCps);
    assert.equal(s.storage[0].name, 'Rabbit');
    assert.equal(s.luckiestCatch.name, 'Farm Chick');
    // starter quest keeps progress, text/reward come from the current definition
    const q = s.quests.find(x => x.id === 'q_catches');
    assert.equal(q.completed, true);
    assert.equal(q.claimed, false);
    assert.equal(q.title, 'Jungle Hunter');
    assert.ok(q.rewardCash > 0);

    const quests = s.allQuests(); // creates today's dailies for an old save
    assert.equal(quests.length, s.quests.length + 3);
    const derived = {
      save: s.toSaveData(),
      cps: s.getCurrentCps(),
      pullUp: s.getPullUpRate(),
      egg: s.eggCost(),
      magic: s.magicFoodCost(10),
      powerBuy: s.powerBuyQuote(5),
      cashSell: s.cashFromPowerQuote(10),
      daily: s.dailyQuestReward(),
      reach: s.reachableZoneIndex(),
      sell: s.storage.map(a => s.sellPriceOf(a)),
      income: s.inventory.map(a => s.incomeOf(a)),
      rewards: quests.map(x => [x.rewardCash, x.target, x.current]),
    };
    assert.deepEqual(nonFiniteNumbers(derived), []);
  });

  test('null values (what JSON makes of NaN) fall back to defaults instead of poisoning the save', () => {
    const s = freshState({ money: null, power: null, totalEarned: null, pullUpLevel: null, rebirthCost: null, web3Synced: {} });
    assert.equal(s.money, 0);
    assert.equal(s.power, 10);
    assert.equal(s.totalEarned, 0);
    assert.equal(s.pullUpLevel, 1);
    assert.equal(s.rebirthCost, G.D.rebirthCostStart);
    assert.equal(s.web3Legacy, false, 'a save that has web3Synced is not legacy');
    assert.deepEqual(nonFiniteNumbers([s.toSaveData(), s.getPullUpRate(), s.getCurrentCps()]), []);
  });

  test('equipped pets that are no longer in the Pen are dropped on load', () => {
    const s = freshState({ inventory: [animal('cat', { uid: 7 })], equippedPets: [7, 8, 9], web3Synced: {} });
    assert.deepEqual(s.equippedPets, [7]);
  });

  test('a corrupt save does not crash the game', (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const s = freshState('{"money": 12, oops');
    assert.equal(s.money, 0);
    assert.equal(s.power, 10);
    assert.equal(warn.mock.callCount(), 1);
  });

  test('blocked localStorage: constructing and saving does not throw', (t) => {
    t.mock.method(console, 'warn', () => {});
    useStorage({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() {} });
    const s = new GameState();
    assert.doesNotThrow(() => { s.money = 5; s.save(); });
    useStorage(memoryStorage());
  });
});

describe('savedAt (save version used by cloud sync)', () => {
  test('only advances when the content changes, not for per-second payout counters', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: localTime(2026, 12, 5, 10) });
    const s = freshState();
    s.money = 50; s.save();
    const v1 = s.savedAt;
    assert.equal(v1, localTime(2026, 12, 5, 10));

    t.mock.timers.setTime(localTime(2026, 12, 5, 11));
    s.save(); // nothing changed (e.g. save on tab close)
    assert.equal(s.savedAt, v1);
    s.incomeTick = 30; s.incomePending = 4.2; s.powerTick = 9; s.save(); // running payout counters only
    assert.equal(s.savedAt, v1);

    s.money = 51; s.save();
    assert.equal(s.savedAt, localTime(2026, 12, 5, 11));
  });

  test('loading a save does not count as a change', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: localTime(2026, 12, 5, 10) });
    freshState({ money: 10, savedAt: 1234, web3Synced: {} });
    t.mock.timers.setTime(localTime(2026, 12, 6, 10));
    const s = reload();
    s.save();
    assert.equal(s.savedAt, 1234);
  });
});

describe('saveSummary / isFreshSave (login "which save?" dialog)', () => {
  test('saveSummary has defaults and a valid zone name', () => {
    assert.deepEqual(saveSummary(null), { power: 10, money: 0, catches: 0, rebirths: 0, zone: 'Lobby' });
    assert.deepEqual(saveSummary({ power: 50, money: 7, totalCatches: 3, rebirthCount: 1, maxReachedZoneIndex: 2 }),
      { power: 50, money: 7, catches: 3, rebirths: 1, zone: ZONES[2].name });
    assert.equal(saveSummary({ maxReachedZoneIndex: 999 }).zone, 'Lobby');
  });

  test('isFreshSave only for saves without real progress', () => {
    assert.equal(isFreshSave(null), true);
    assert.equal(isFreshSave({}), true);
    assert.equal(isFreshSave({ money: 1000, power: 10 }), true);
    assert.equal(isFreshSave({ totalCatches: 1 }), false);
    assert.equal(isFreshSave({ rebirthCount: 1 }), false);
    assert.equal(isFreshSave({ power: 11 }), false);
    assert.equal(isFreshSave({ legendaryBaits: 2 }), false);
    writeSave({ totalCatches: 0 }); // sanity: helper writes to the active storage
    assert.equal(stored().totalCatches, 0);
  });
});
