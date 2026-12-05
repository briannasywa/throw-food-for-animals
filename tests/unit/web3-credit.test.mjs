// USDC shop credit (applyWeb3Inventory): on-chain totals are credited once per shop+wallet, never twice.
// Pre-0.16 saves credited purchases directly, so their FIRST sync against a LEGACY shop address only records a
// baseline. The live shop (SHOP_CONTRACT_ADDRESS) never credited directly, so its purchases are always credited.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame } from './helpers/env.mjs';

const G = await loadGame('hard');
const { D, web3, freshState, reload } = G;

const WALLET = '0xAbCdEf0000000000000000000000000000001234';
// Same format as web3Manager.inventoryKey(): `${shop}:${wallet}` lower-cased
const keyOf = (shop, wallet = WALLET) => `${shop}:${wallet}`.toLowerCase();
const LIVE = keyOf(web3.SHOP_CONTRACT_ADDRESS);
const LEGACY = web3.LEGACY_SHOP_ADDRESSES.map(a => keyOf(a));

const legacySave = () => freshState({ money: 500, power: 40, totalCatches: 12 }); // pre-0.16: no web3Synced
const modernSave = () => freshState({ money: 500, power: 40, totalCatches: 12, web3Synced: {} });

test('fixtures: live shop is not a legacy address, and there are legacy addresses', () => {
  assert.ok(LEGACY.length >= 1);
  assert.ok(!web3.LEGACY_SHOP_ADDRESSES.map(a => a.toLowerCase()).includes(web3.SHOP_CONTRACT_ADDRESS.toLowerCase()));
  assert.equal(legacySave().web3Legacy, true);
  assert.equal(modernSave().web3Legacy, false);
  assert.equal(freshState().web3Legacy, false, 'a brand new player is not legacy');
});

describe('web3PowerGain', () => {
  test('+25% of current Power, at least +10', () => {
    const s = freshState();
    for (const [power, gain] of [[10, 10], [41, 10], [42, 11], [100, 25], [1000, 250]]) {
      s.power = power;
      assert.equal(s.web3PowerGain(), gain, `power ${power}`);
    }
  });
});

describe('credit rules', () => {
  test('modern save: purchases are credited once, re-syncing credits nothing', () => {
    const s = modernSave();
    const r = s.applyWeb3Inventory(LIVE, 200, 10);
    assert.deepEqual(r, { buys: 2, powerGained: 10 + 13, baits: 10 }); // 40 → 50 (+10) → 63 (+12.5 → 13)
    assert.equal(s.power, 63);
    assert.equal(s.legendaryBaits, 10);
    assert.equal(s.web3PowerBuys, 2);
    assert.deepEqual(s.applyWeb3Inventory(LIVE, 200, 10), { buys: 0, powerGained: 0, baits: 0 });
    assert.equal(s.power, 63);
    assert.equal(s.legendaryBaits, 10);
  });

  test('only the new part of the on-chain total is credited', () => {
    const s = modernSave();
    s.applyWeb3Inventory(LIVE, 100, 5);
    const r = s.applyWeb3Inventory(LIVE, 300, 15);
    assert.equal(r.buys, 2);
    assert.equal(r.baits, 10);
    assert.equal(s.web3PowerBuys, 3);
    assert.equal(s.legendaryBaits, 15);
  });

  test('no double credit after a reload (credits are saved with the purchase record)', () => {
    const s = modernSave();
    s.applyWeb3Inventory(LIVE, 100, 5);
    const again = reload();
    assert.deepEqual(again.web3Synced[LIVE], { power: 100, bait: 5 });
    assert.deepEqual(again.applyWeb3Inventory(LIVE, 100, 5), { buys: 0, powerGained: 0, baits: 0 });
    assert.equal(again.web3PowerBuys, 1);
    assert.equal(again.legendaryBaits, 5);
  });

  test('a lower on-chain total (other chain / reset contract) never takes items away', () => {
    const s = modernSave();
    s.applyWeb3Inventory(LIVE, 300, 15);
    const power = s.power;
    assert.deepEqual(s.applyWeb3Inventory(LIVE, 100, 0), { buys: 0, powerGained: 0, baits: 0 });
    assert.equal(s.power, power);
    assert.equal(s.legendaryBaits, 15);
  });

  test('partial Power units only credit whole purchases (custom units per buy)', () => {
    const s = modernSave();
    assert.equal(s.applyWeb3Inventory(LIVE, 150, 0).buys, 1);
    assert.equal(s.applyWeb3Inventory(LIVE, 200, 0).buys, 1);
    const t = modernSave();
    assert.equal(t.applyWeb3Inventory(LIVE, 150, 0, 50).buys, 3);
  });

  test('each wallet is tracked separately on the same shop', () => {
    const s = modernSave();
    s.applyWeb3Inventory(LIVE, 100, 5);
    const r = s.applyWeb3Inventory(keyOf(web3.SHOP_CONTRACT_ADDRESS, '0x9999999999999999999999999999999999999999'), 100, 5);
    assert.equal(r.buys, 1);
    assert.equal(r.baits, 5);
    assert.equal(s.legendaryBaits, 10);
  });
});

describe('legacy (pre-0.16) saves', () => {
  test('legacy shop address: first sync only records a baseline, later purchases are credited', () => {
    for (const key of LEGACY) {
      const s = legacySave();
      assert.deepEqual(s.applyWeb3Inventory(key, 300, 10), { buys: 0, powerGained: 0, baits: 0 }, key);
      assert.equal(s.power, 40);
      assert.equal(s.legendaryBaits, 0);
      assert.equal(s.web3PowerBuys, 0);
      assert.deepEqual(s.web3Synced[key], { power: 300, bait: 10 });
      const r = s.applyWeb3Inventory(key, 400, 15);
      assert.equal(r.buys, 1);
      assert.equal(r.baits, 5);
    }
  });

  test('live shop on a legacy save: every purchase is credited (nothing is swallowed)', () => {
    const s = legacySave();
    const r = s.applyWeb3Inventory(LIVE, 100, 5);
    assert.equal(r.buys, 1);
    assert.equal(r.baits, 5);
    assert.equal(s.power, 50); // 40 + max(10, 10)
    assert.equal(s.web3PowerBuys, 1);
  });

  test('the legacy baseline is not used by modern saves, even on a legacy address', () => {
    const s = modernSave();
    const r = s.applyWeb3Inventory(LEGACY[0], 200, 5);
    assert.equal(r.buys, 2);
    assert.equal(r.baits, 5);
  });

  test('the legacy flag is saved: after the first save the baseline rule still applies on new legacy keys', () => {
    const s = legacySave();
    s.applyWeb3Inventory(LIVE, 100, 0); // saves the game (now with web3Synced)
    const again = reload();
    assert.equal(again.web3Legacy, true);
    assert.equal(again.applyWeb3Inventory(LEGACY[0], 500, 5).buys, 0);
  });
});

describe('web3PowerBuys bookkeeping', () => {
  test('counts live-shop buys only', () => {
    const s = legacySave();
    s.applyWeb3Inventory(LEGACY[0], 300, 10); // baseline, nothing credited
    s.applyWeb3Inventory(LIVE, 200, 0);
    assert.equal(s.web3PowerBuys, 2);
  });

  test('0.18.2 saves without web3PowerBuys: derived from live-shop records, legacy records ignored', () => {
    const s = freshState({ power: 99, web3Synced: { [LIVE]: { power: 200, bait: 5 }, [LEGACY[0]]: { power: 900, bait: 0 } } });
    assert.equal(s.web3PowerBuys, 2);
    assert.equal(s.power, 99, 'deriving the count does not credit Power again');
  });

  test('saved count wins over the derived one', () => {
    const s = freshState({ web3PowerBuys: 5, web3Synced: { [LIVE]: { power: 200, bait: 0 } } });
    assert.equal(s.web3PowerBuys, 5);
  });

  test('boost gain uses the hard-mode preset values', () => {
    assert.equal(D.web3PowerPct, 0.25);
    assert.equal(D.web3PowerMin, 10);
  });
});
