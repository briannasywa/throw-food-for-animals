// Zookeeper skins: cash prices, buying, equipping and save/load (hard mode = the mode players get).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame } from './helpers/env.mjs';

const G = await loadGame('hard');
const { D, SKINS, freshState, reload, zone } = G;

describe('Zookeeper skins', () => {
  test('a new player owns and wears only Classic', () => {
    const s = freshState();
    assert.deepEqual(s.ownedSkins, ['classic']);
    assert.equal(s.equippedSkin, 'classic');
  });

  test('cash skins cost the cheapest animal of their zone × the set seconds; others have no cash price', () => {
    const s = freshState();
    for (const sk of SKINS) {
      const cost = s.skinCost(sk.id);
      if (sk.unlock !== 'cash') { assert.equal(cost, null, sk.id); continue; }
      const secs = D.skinCostSeconds[sk.id];
      const expect = Math.max(1000, Math.round(zone(sk.zone).animals[0].baseCps * D.incomeMul * secs));
      assert.equal(cost, expect, sk.id);
    }
    assert.ok(s.skinCost('jungle_ranger') > s.skinCost('farm_overalls'));
  });

  test('not enough cash: nothing is bought', () => {
    const s = freshState();
    s.money = s.skinCost('farm_overalls') - 1;
    assert.equal(s.buySkin('farm_overalls'), false);
    assert.deepEqual(s.ownedSkins, ['classic']);
    assert.equal(s.equippedSkin, 'classic');
  });

  test('buying spends the price, owns and wears the skin; USDC skins cannot be bought with cash', () => {
    const s = freshState();
    const cost = s.skinCost('farm_overalls');
    s.money = cost + 7;
    assert.equal(s.buySkin('farm_overalls'), true);
    assert.equal(s.money, 7);
    assert.ok(s.ownedSkins.includes('farm_overalls'));
    assert.equal(s.equippedSkin, 'farm_overalls');
    assert.equal(s.buySkin('farm_overalls'), false, 'cannot buy twice');
    s.money = 1e15;
    assert.equal(s.buySkin('toxic_hazmat'), false);
  });

  test('equip only works for owned skins', () => {
    const s = freshState();
    assert.equal(s.equipSkin('galaxy_astronaut'), false);
    assert.equal(s.equippedSkin, 'classic');
  });

  test('owned and worn skins survive a reload; bad save data falls back to Classic', () => {
    const s = freshState();
    s.money = 1e12;
    s.buySkin('jungle_ranger');
    s.equipSkin('classic');
    s.equipSkin('jungle_ranger');
    const r = reload();
    assert.deepEqual([...r.ownedSkins].sort(), ['classic', 'jungle_ranger']);
    assert.equal(r.equippedSkin, 'jungle_ranger');

    const bad = freshState({ ownedSkins: ['nope'], equippedSkin: 'galaxy_astronaut' });
    assert.ok(bad.ownedSkins.includes('classic'));
    assert.ok(!bad.ownedSkins.includes('nope'));
    assert.equal(bad.equippedSkin, 'classic');
  });
});
