// Rebirth: what resets, what stays, cost growth, multiplier, USDC Power Boosts re-applied.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame, json } from './helpers/env.mjs';

const G = await loadGame('hard');
const { D, web3, freshState, reload, animal } = G;
const LIVE = `${web3.SHOP_CONTRACT_ADDRESS}:0xPlayer`.toLowerCase();

/** Power after a rebirth with n USDC Power Boosts: start at 10, each boost +25% of current (min +10). */
const expectedPowerWithBoosts = (n) => {
  let p = 10;
  for (let i = 0; i < n; i++) p += Math.max(D.web3PowerMin, Math.round(p * D.web3PowerPct));
  return p;
};

function progressedState() {
  const s = freshState();
  const pet = animal('cat', { uid: 11, mutation: 'Gold' });
  s.money = D.rebirthCostStart + 12345;
  s.totalEarned = 9e6;
  s.power = 777;
  s.pullUpLevel = 6;
  s.pullUpCost = 60750;
  s.incomePending = 3.3; s.incomeTick = 40; s.powerPending = 2.2; s.powerTick = 50;
  s.inventory = [pet, animal('pastel_chick', { uid: 12 })];
  s.storage = [animal('rabbit', { uid: 13 })];
  s.equippedPets = [11];
  s.maxBaseSlots = 8; s.baseSlotCost = 24500; s.storageSlots = 10;
  s.unlockedFoods = [0, 1, 9]; s.selectedFoodIndex = 1;
  s.indexProgress = { cat: ['Gold'], pastel_chick: ['Normal'], rabbit: ['Normal'] };
  s.indexClaimed = ['lobby'];
  s.totalCatches = 99;
  s.legendaryBaits = 4; s.magicFoodBuff = 2;
  s.maxReachedZoneIndex = 2;
  return s;
}

describe('rebirth', () => {
  test('cannot rebirth without enough cash: nothing changes', () => {
    const s = freshState();
    s.money = D.rebirthCostStart - 1;
    const before = json(s.toSaveData());
    assert.equal(s.canRebirth(), false);
    assert.equal(s.doRebirth(), false);
    assert.deepEqual(json(s.toSaveData()), before);
  });

  test('resets cash, Power and pull-up; keeps animals, food, Index, upgrades and items', () => {
    const s = progressedState();
    const keep = json(s.toSaveData());
    assert.equal(s.doRebirth(), true);
    const after = json(s.toSaveData());

    // reset
    assert.equal(s.money, 0);
    assert.equal(s.power, 10);
    assert.equal(s.pullUpLevel, 1);
    assert.equal(s.pullUpCost, D.pullUpCostStart);
    assert.deepEqual([s.incomePending, s.incomeTick, s.powerPending, s.powerTick], [0, 0, 0, 0]);
    assert.equal(s.rebirthCount, 1);

    // kept
    for (const k of ['inventory', 'storage', 'equippedPets', 'maxBaseSlots', 'baseSlotCost', 'storageSlots',
      'unlockedFoods', 'selectedFoodIndex', 'indexProgress', 'indexClaimed', 'totalCatches', 'totalEarned',
      'legendaryBaits', 'magicFoodBuff', 'maxReachedZoneIndex', 'quests', 'web3Synced', 'web3PowerBuys']) {
      assert.deepEqual(after[k], keep[k], `rebirth must keep "${k}"`);
    }

    // persisted
    assert.deepEqual(json(reload().toSaveData()), after);
  });

  test('cost grows ×rebirthCostGrowth and the bonus stacks per rebirth', () => {
    const s = freshState();
    s.inventory = [animal('cat', { uid: 1 })];
    const cps0 = s.getCurrentCps();
    const pull0 = s.getPullUpRate();
    let cost = D.rebirthCostStart;
    for (let n = 1; n <= 4; n++) {
      assert.equal(s.rebirthCost, cost);
      s.money = cost;
      assert.equal(s.doRebirth(), true);
      cost = Math.floor(cost * D.rebirthCostGrowth);
      assert.equal(s.rebirthCost, cost);
      const mult = 1 + n * D.rebirthBonus;
      assert.equal(s.getRebirthMultiplier(), mult);
      assert.ok(Math.abs(s.getCurrentCps() - cps0 * mult) < 1e-9, `income ×${mult}`);
      assert.ok(Math.abs(s.getPullUpRate() - pull0 * mult) < 1e-9, `pull-up ×${mult}`);
    }
    assert.equal(s.rebirthCost, D.rebirthCostStart * 6 ** 4);
  });

  test('USDC Power Boosts are re-applied on top of the starting Power', () => {
    for (const buys of [0, 1, 3, 5, 12]) {
      const s = freshState();
      s.web3PowerBuys = buys;
      s.power = 123456;
      s.money = s.rebirthCost;
      s.doRebirth();
      assert.equal(s.power, expectedPowerWithBoosts(buys), `${buys} boosts`);
    }
    assert.equal(expectedPowerWithBoosts(3), 40); // 10 → 20 → 30 → 40 (+25% of 30 = 7.5 → min 10)
  });

  test('boosts bought on-chain count, and a second rebirth does not stack them twice', () => {
    const s = freshState({ web3Synced: {} });
    s.applyWeb3Inventory(LIVE, 300, 0); // 3 Power Boosts
    assert.equal(s.web3PowerBuys, 3);
    s.money = s.rebirthCost;
    s.doRebirth();
    assert.equal(s.power, 40);
    s.money = s.rebirthCost;
    s.doRebirth();
    assert.equal(s.power, 40, 'second rebirth: still 3 boosts');
    assert.equal(s.web3PowerBuys, 3);
    // re-sync after the rebirth does not credit the same purchases again
    assert.deepEqual(s.applyWeb3Inventory(LIVE, 300, 0), { buys: 0, powerGained: 0, baits: 0 });
    assert.equal(s.power, 40);
  });
});
