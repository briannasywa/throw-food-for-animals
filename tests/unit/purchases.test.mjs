// Cash & Power purchases, food, upgrades, selling, catches and miss rewards (hard mode = the mode players get).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame } from './helpers/env.mjs';

const G = await loadGame('hard');
const { D, FOOD_TIERS, ZONES, foodCost, foodZoneOf, freshState, reload, animal, zone } = G;

describe('Boost Power (buyPowerPercent)', () => {
  test('quote at 10 Power: +5 Power for $30K (hard ×500)', () => {
    const s = freshState();
    assert.deepEqual(s.powerBuyQuote(5), { gained: 5, cost: 60 * D.powerBuyCostMul });
    assert.equal(D.powerBuyCostMul, 500);
  });

  test('not enough cash: nothing changes and the shortfall is reported', () => {
    const s = freshState();
    const { cost } = s.powerBuyQuote(5);
    s.money = cost - 1;
    assert.deepEqual(s.buyPowerPercent(5), { success: false, cost, needed: 1 });
    assert.equal(s.money, cost - 1);
    assert.equal(s.power, 10);
  });

  test('success spends exactly the quote and adds exactly the quoted Power, then saves', () => {
    const s = freshState();
    s.power = 1000;
    const q = s.powerBuyQuote(10);
    assert.equal(q.gained, 100);
    s.money = q.cost + 5;
    const r = s.buyPowerPercent(10);
    assert.deepEqual(r, { success: true, gained: q.gained, cost: q.cost });
    assert.equal(s.money, 5);
    assert.equal(s.power, 1100);
    assert.equal(reload().power, 1100, 'purchase is saved');
  });
});

describe('Instant Cash (buyCashWithPowerPercent)', () => {
  test('trades Power for the quoted cash and counts it as earned', () => {
    const s = freshState();
    s.power = 100;
    const q = s.cashFromPowerQuote(10);
    assert.deepEqual(q, { powerSpent: 10, cashGain: Math.round(350 * D.powerSellCashMul) });
    const r = s.buyCashWithPowerPercent(10);
    assert.equal(r.success, true);
    assert.equal(s.power, 90);
    assert.equal(s.money, q.cashGain);
    assert.equal(s.totalEarned, q.cashGain);
  });

  test('refuses at starting Power and never sells the last few points', () => {
    const s = freshState();
    assert.equal(s.buyCashWithPowerPercent(10).success, false);
    assert.equal(s.power, 10);
    s.power = 60;
    let sales = 0;
    while (s.buyCashWithPowerPercent(10).success) {
      sales++;
      assert.ok(s.power > 5, `power dropped to ${s.power}`);
      assert.ok(sales < 100, 'selling never stops');
    }
    assert.ok(sales > 0);
    assert.ok(s.power > 5);
  });

  test('cash per Power scales with the Rebirth multiplier', () => {
    const s = freshState();
    s.power = 10000;
    const base = s.cashFromPowerQuote(10).cashGain;
    s.rebirthCount = 1;
    assert.equal(s.cashFromPowerQuote(10).cashGain, Math.round(Math.round(1000 * 35 * (1 + D.rebirthBonus)) * D.powerSellCashMul));
    assert.ok(s.cashFromPowerQuote(10).cashGain > base);
  });
});

describe('no buy/sell profit loop in hard mode', () => {
  const POWERS = [10, 11, 15, 20, 37, 100, 1234, 1e5, 1e8];
  const REBIRTHS = [0, 1, 3, 10, 50];

  test('buying Power always costs more per point than selling it pays', () => {
    const s = freshState();
    for (const power of POWERS) {
      for (const rebirthCount of REBIRTHS) {
        s.power = power;
        s.rebirthCount = rebirthCount;
        const buyPerPoint = Math.min(...[5, 10].map(p => { const q = s.powerBuyQuote(p); return q.cost / q.gained; }));
        const sellPerPoint = Math.max(...[5, 10].map(p => { const q = s.cashFromPowerQuote(p); return q.cashGain / q.powerSpent; }));
        assert.ok(buyPerPoint > sellPerPoint,
          `power ${power}, rebirths ${rebirthCount}: buy $${buyPerPoint}/pt <= sell $${sellPerPoint}/pt`);
      }
    }
  });

  test('repeated buy → sell cycles only lose money', () => {
    for (const rebirthCount of REBIRTHS) {
      const s = freshState();
      s.rebirthCount = rebirthCount;
      s.power = 500;
      s.money = 1e15;
      const start = s.money;
      for (let i = 0; i < 40; i++) {
        const pct = i % 2 ? 10 : 5;
        assert.equal(s.buyPowerPercent(pct).success, true);
        s.buyCashWithPowerPercent(pct);
        assert.ok(s.money < start, `cycle ${i} (rebirths ${rebirthCount}) made a profit`);
      }
    }
  });
});

describe('food', () => {
  test('Carrot is free; every other food has a positive whole price', () => {
    assert.equal(foodCost(FOOD_TIERS[0]), 0);
    for (const f of FOOD_TIERS.slice(1)) {
      const c = foodCost(f);
      assert.ok(Number.isInteger(c) && c > 0, `${f.name}: ${c}`);
    }
  });

  test('enhanced food costs more than basic, and farther zones cost more', () => {
    let prevBasic = -1, prevEnhanced = -1;
    for (const z of ZONES) {
      const basic = FOOD_TIERS.find(f => f.zone === z.id && f.tier === 'basic');
      const enhanced = FOOD_TIERS.find(f => f.zone === z.id && f.tier === 'enhanced');
      assert.ok(foodCost(enhanced) > foodCost(basic), `${z.name}: enhanced ${foodCost(enhanced)} <= basic ${foodCost(basic)}`);
      assert.ok(foodCost(basic) > prevBasic, `${z.name} basic not more expensive than previous zone`);
      assert.ok(foodCost(enhanced) > prevEnhanced, `${z.name} enhanced not more expensive than previous zone`);
      prevBasic = foodCost(basic);
      prevEnhanced = foodCost(enhanced);
    }
  });

  test('buyFood: pay once, then selecting it again is free', () => {
    const s = freshState();
    const apple = FOOD_TIERS.findIndex(f => f.id === 'apple');
    const price = foodCost(FOOD_TIERS[apple]);
    s.money = price - 1;
    assert.equal(s.buyFood(apple), false);
    assert.deepEqual(s.unlockedFoods, [0]);
    s.money = price + 10;
    assert.equal(s.buyFood(apple), true);
    assert.equal(s.money, 10);
    assert.deepEqual(s.unlockedFoods, [0, apple]);
    assert.equal(s.selectedFoodIndex, apple);
    assert.equal(s.buyFood(0), true);
    assert.equal(s.buyFood(apple), true);
    assert.equal(s.money, 10, 'already unlocked food is not charged again');
    assert.equal(s.buyFood(999), false);
    assert.deepEqual(reload().unlockedFoods, [0, apple]);
  });
});

describe('upgrades', () => {
  test('pull-up: price grows ×pullUpCostGrowth and every level is faster', () => {
    const s = freshState();
    assert.equal(s.pullUpCost, D.pullUpCostStart);
    s.money = D.pullUpCostStart - 1;
    assert.equal(s.upgradePullUp(), false);
    s.money = 1e12;
    let rate = s.getPullUpRate();
    for (let lv = 2; lv <= 12; lv++) {
      const cost = s.pullUpCost;
      const money = s.money;
      assert.equal(s.upgradePullUp(), true);
      assert.equal(s.pullUpLevel, lv);
      assert.equal(s.money, money - cost);
      assert.equal(s.pullUpCost, Math.floor(cost * D.pullUpCostGrowth));
      const next = s.getPullUpRate();
      assert.ok(next > rate, `level ${lv} rate ${next} is not above ${rate}`);
      rate = next;
    }
  });

  test('Expand Pen: +2 slots, price grows', () => {
    const s = freshState();
    s.money = D.slotCostStart;
    assert.equal(s.upgradeBaseSlot(), true);
    assert.equal(s.maxBaseSlots, 6);
    assert.equal(s.money, 0);
    assert.equal(s.baseSlotCost, Math.floor(D.slotCostStart * D.slotCostGrowth));
    assert.equal(s.upgradeBaseSlot(), false);
  });

  test('Expand Inventory: 5 → 10 → 15 → 20, then no more upgrades', () => {
    const s = freshState();
    s.money = 1e9;
    for (const [i, cost] of D.storageUpgradeCosts.entries()) {
      assert.equal(s.storageUpgradeCost(), cost);
      const m = s.money;
      assert.equal(s.upgradeStorage(), true);
      assert.equal(s.storageSlots, 10 + i * 5);
      assert.equal(s.money, m - cost);
    }
    assert.equal(s.storageSlots, 20);
    assert.equal(s.storageUpgradeCost(), null);
    assert.equal(s.upgradeStorage(), false);
  });
});

describe('catching & selling', () => {
  test('addAnimal fills the Pen, then the Inventory, then auto-sells', () => {
    const s = freshState();
    const results = [];
    for (let i = 0; i < 10; i++) results.push(s.addAnimal(animal('rabbit')));
    assert.deepEqual(results.slice(0, 4).map(r => r.where), ['pen', 'pen', 'pen', 'pen']);
    assert.deepEqual(results.slice(4, 9).map(r => r.where), Array(5).fill('inventory'));
    assert.equal(results[9].autoSold, true);
    assert.equal(results[9].sellPrice, s.sellPriceOf(animal('rabbit')));
    assert.equal(s.money, results[9].sellPrice);
    assert.equal(s.inventory.length, 4);
    assert.equal(s.storage.length, 5);
    assert.equal(s.totalCatches, 10);
    assert.deepEqual(s.indexProgress.rabbit, ['Normal']);
    const uids = [...s.inventory, ...s.storage].map(a => a.uid);
    assert.equal(new Set(uids).size, uids.length, 'every caught animal has a unique uid');
  });

  test('sell price: at least $10, Christmas animals +50%', () => {
    const s = freshState();
    assert.equal(s.sellPriceOf(animal('rabbit')), 10);
    const xmas = animal('giant_yeti');
    const base = Math.max(10, Math.floor(xmas.baseCps * D.incomeMul * D.sellSeconds));
    assert.equal(s.sellPriceOf(xmas), Math.floor(base * 1.5));
    const gold = animal('golden_retriever', { mutation: 'Gold' });
    assert.ok(s.sellPriceOf(gold) > s.sellPriceOf(animal('golden_retriever')));
  });

  test('sellAllStorage(uids) sells only the listed animals', () => {
    const s = freshState();
    s.storage = [
      animal('cat', { uid: 1 }), animal('golden_retriever', { uid: 2, mutation: 'Diamond' }),
      animal('farm_llama', { uid: 3 }), animal('rabbit', { uid: 4 }),
    ];
    s.money = 100;
    const expected = s.sellPriceOf(s.storage[1]) + s.sellPriceOf(s.storage[2]);
    const r = s.sellAllStorage([2, 3, 999]); // 999 = an animal that is no longer there
    assert.deepEqual(r, { count: 2, total: expected });
    assert.deepEqual(s.storage.map(a => a.uid), [1, 4]);
    assert.equal(s.money, 100 + expected);
    assert.equal(s.totalEarned, expected);
    assert.deepEqual(reload().storage.map(a => a.uid), [1, 4], 'sale is saved');
  });

  test('sellAllStorage([]) sells nothing; sellAllStorage() sells everything', () => {
    const s = freshState();
    s.storage = [animal('cat', { uid: 1 }), animal('rabbit', { uid: 2 })];
    assert.deepEqual(s.sellAllStorage([]), { count: 0, total: 0 });
    assert.equal(s.storage.length, 2);
    const all = s.sellAllStorage();
    assert.equal(all.count, 2);
    assert.equal(s.storage.length, 0);
    assert.equal(s.money, all.total);
  });

  test('Pen ↔ Inventory moves respect capacity and unequip pets', () => {
    const s = freshState();
    s.inventory = [animal('cat', { uid: 1 })];
    s.equippedPets = [1];
    assert.equal(s.discardFromPen(1), true);
    assert.deepEqual(s.equippedPets, []);
    assert.equal(s.moveToPen(1), true);
    s.maxBaseSlots = 1;
    s.storage = [animal('rabbit', { uid: 2 })];
    assert.equal(s.moveToPen(2), false, 'Pen full');
    s.storageSlots = 1;
    assert.equal(s.discardFromPen(1), false, 'Inventory full');
  });
});

describe('missReward (food landed in the wrong zone)', () => {
  const low = (z) => z.animals[0].baseCps * D.incomeMul;
  const cap = (z) => Math.max(1, Math.round(low(z) * D.missRewardSeconds));

  test('never exceeds the reward of the cheaper of the two zones', () => {
    const s = freshState();
    for (const food of FOOD_TIERS) {
      for (const landed of ZONES) {
        if (food.zone === landed.id) continue;
        const r = s.missReward(food, landed);
        const fz = foodZoneOf(food);
        assert.ok(Number.isInteger(r) && r >= 1, `${food.name} → ${landed.name}: ${r}`);
        assert.ok(r <= cap(landed), `${food.name} → ${landed.name}: ${r} > landed-zone cap ${cap(landed)}`);
        assert.ok(r <= cap(fz), `${food.name} → ${landed.name}: ${r} > food-zone cap ${cap(fz)}`);
        assert.equal(r, Math.min(cap(landed), cap(fz)));
      }
    }
  });

  test('throwing cheap Carrots far does not farm far-zone money (and vice versa)', () => {
    const s = freshState();
    const carrot = FOOD_TIERS[0];
    const galaxyCake = FOOD_TIERS.find(f => f.id === 'nebula_cake');
    assert.equal(s.missReward(carrot, zone('galaxy')), cap(zone('lobby')));
    assert.equal(s.missReward(galaxyCake, zone('farm')), cap(zone('farm')));
  });

  test('Legendary Bait (no zone) gets the landed zone reward', () => {
    const s = freshState();
    const bait = { id: 'web3_legendary', isLegendaryBait: true };
    assert.equal(s.missReward(bait, zone('jungle')), cap(zone('jungle')));
  });
});
