// Index page bonus: a completed zone page can be claimed once for a permanent income bonus.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame } from './helpers/env.mjs';

const G = await loadGame('hard');
const { D, ZONES, freshState, reload, animal, zone } = G;

const catchAll = (s, z) => z.animals.forEach(a => s.addAnimal(animal(a.id)));

describe('Index page bonus', () => {
  test('cannot claim an incomplete page', () => {
    const s = freshState();
    const lobby = zone('lobby');
    assert.equal(s.zonePageComplete(lobby), false);
    assert.equal(s.claimIndexPage(lobby), false);
    lobby.animals.slice(0, -1).forEach(a => s.addAnimal(animal(a.id)));
    assert.equal(s.canClaimIndexPage(lobby), false);
    assert.equal(s.hasClaimableIndexPage(), false);
    assert.deepEqual(s.indexClaimed, []);
  });

  test('a complete page is claimed exactly once', () => {
    const s = freshState();
    const lobby = zone('lobby');
    catchAll(s, lobby);
    assert.equal(s.zonePageComplete(lobby), true);
    assert.equal(s.hasClaimableIndexPage(), true);
    assert.equal(s.claimIndexPage(lobby), true);
    assert.equal(s.claimIndexPage(lobby), false);
    assert.deepEqual(s.indexClaimed, ['lobby']);
    assert.equal(s.hasClaimableIndexPage(), false);
    assert.equal(s.getIndexBonusMultiplier(), 1 + D.indexPageBonus);
  });

  test('the claim is saved: no second claim after a reload', () => {
    const s = freshState();
    catchAll(s, zone('lobby'));
    s.claimIndexPage(zone('lobby'));
    const again = reload();
    assert.deepEqual(again.indexClaimed, ['lobby']);
    assert.equal(again.claimIndexPage(zone('lobby')), false);
    assert.equal(again.getIndexBonusMultiplier(), 1 + D.indexPageBonus);
  });

  test('mutations do not matter: any catch of each animal completes the page', () => {
    const s = freshState();
    zone('farm').animals.forEach((a, i) => s.addAnimal(animal(a.id, { mutation: i % 2 ? 'Gold' : 'Rainbow' })));
    assert.equal(s.canClaimIndexPage(zone('farm')), true);
  });

  test('the bonus raises income and stacks per zone', () => {
    const s = freshState();
    s.inventory = [animal('cat', { uid: 1 })];
    s.indexProgress = {};
    const base = s.getCurrentCps();
    ZONES.forEach(z => z.animals.forEach(a => { s.indexProgress[a.id] = ['Normal']; }));
    ZONES.forEach(z => assert.equal(s.claimIndexPage(z), true, z.name));
    assert.equal(s.indexClaimed.length, ZONES.length);
    const mult = 1 + ZONES.length * D.indexPageBonus;
    assert.equal(s.getIndexBonusMultiplier(), mult);
    assert.ok(Math.abs(s.getCurrentCps() - base * mult) < 1e-9);
    ZONES.forEach(z => assert.equal(s.claimIndexPage(z), false, `${z.name} second claim`));
  });

  test('the bonus survives a rebirth', () => {
    const s = freshState();
    catchAll(s, zone('lobby'));
    s.claimIndexPage(zone('lobby'));
    s.money = s.rebirthCost;
    s.doRebirth();
    assert.deepEqual(s.indexClaimed, ['lobby']);
    assert.equal(s.claimIndexPage(zone('lobby')), false);
  });
});

describe('reachableZoneIndex (Far Feeder daily target)', () => {
  test('limited by both current Power and the farthest zone reached', () => {
    const s = freshState();
    s.maxReachedZoneIndex = 8;
    // Power yang membuat lemparan MAX (×2) tepat mencapai awal zona, apa pun skala jaraknya (D.distPerPower)
    const powerFor = (id) => Math.ceil(zone(id).minDist / (D.distPerPower * 2));
    s.power = powerFor('farm') - 1; // MAX belum sampai Farm → Lobby
    assert.equal(s.reachableZoneIndex(), 0);
    s.power = powerFor('jungle'); // MAX sampai Jungle, belum Toxic
    assert.equal(s.reachableZoneIndex(), ZONES.findIndex(z => z.id === 'jungle'));
    s.maxReachedZoneIndex = 1;
    assert.equal(s.reachableZoneIndex(), 1);
    s.power = 1e9;
    s.maxReachedZoneIndex = 8;
    assert.equal(s.reachableZoneIndex(), 8);
  });
});
