// Daily quests (per local date) and quest claiming.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame, localTime } from './helpers/env.mjs';

const G = await loadGame('hard');
const { D, ZONES, freshState, reload } = G;

const DAY1 = localTime(2026, 12, 5);
const DAY2 = localTime(2026, 12, 6);
const KINDS = ['catch', 'pullup', 'zoneCatch', 'mutation', 'rarity'];

/** Complete a quest the way the game does (main.js calls checkQuest after catches / pull-ups / throws). */
function complete(s, q) {
  const value = { catch: q.target, pullup: q.target, zoneCatch: q.zoneId, mutation: 'Gold', rarity: 'Mythic' }[q.kind];
  assert.ok(value !== undefined, `unknown daily kind ${q.kind}`);
  s.checkQuest(q.kind, value);
  assert.equal(q.completed, true, `${q.id} should be completed`);
}

const signature = (s) => s.daily.list.map(q => `${q.id}:${q.target}:${q.rewardCash}`).join('|');

describe('daily quests', () => {
  test('3 different quests per day, the same for everyone on that date', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const a = freshState();
    a.ensureDaily();
    const b = freshState();
    b.ensureDaily();
    assert.equal(a.daily.date, '2026-12-05');
    assert.equal(a.daily.list.length, 3);
    assert.equal(new Set(a.daily.list.map(q => q.kind)).size, 3);
    assert.equal(signature(a), signature(b));
    for (const q of a.daily.list) {
      assert.ok(KINDS.includes(q.kind), q.kind);
      assert.equal(q.id, `d_${q.kind}`);
      assert.equal(q.current, 0);
      assert.equal(q.completed, false);
      assert.equal(q.claimed, false);
      assert.equal(q.rewardCash, a.dailyQuestReward());
      assert.ok(q.target >= 1);
    }
  });

  test('reward follows the farthest zone (lowest animal × dailyQuestSeconds)', () => {
    const s = freshState();
    assert.equal(s.dailyQuestReward(), Math.max(10, Math.round(ZONES[0].animals[0].baseCps * D.incomeMul * D.dailyQuestSeconds)));
    s.maxReachedZoneIndex = 4;
    assert.equal(s.dailyQuestReward(), Math.round(ZONES[4].animals[0].baseCps * D.incomeMul * D.dailyQuestSeconds));
  });

  test('the pick changes from day to day and every kind shows up', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const seen = new Set();
    const kinds = new Set();
    for (let d = 0; d < 60; d++) {
      t.mock.timers.setTime(localTime(2027, 1, 1 + d));
      const s = freshState();
      s.ensureDaily();
      seen.add(s.daily.list.map(q => q.kind).join(','));
      s.daily.list.forEach(q => kinds.add(q.kind));
    }
    assert.ok(seen.size > 3, `only ${seen.size} different daily sets in 60 days`);
    assert.deepEqual([...kinds].sort(), [...KINDS].sort());
  });

  test('same day: ensureDaily keeps the list and its progress', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const s = freshState();
    assert.equal(s.ensureDaily(), true);
    const list = s.daily.list;
    s.checkQuest('catch', 1);
    t.mock.timers.setTime(DAY1 + 6 * 3600e3); // later that day
    assert.equal(s.ensureDaily(), false);
    assert.equal(s.daily.list, list);
    assert.equal(reload().daily.date, '2026-12-05');
  });

  test('day rollover auto-pays completed-but-unclaimed rewards exactly once', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const s = freshState();
    s.ensureDaily();
    const [q0, q1] = s.daily.list;
    complete(s, q0);              // completed, not claimed → paid at rollover
    complete(s, q1);
    assert.equal(s.claimQuest(q1.id), q1.rewardCash); // claimed today → not paid again
    const money = s.money;
    const earned = s.totalEarned;

    t.mock.timers.setTime(DAY2);
    assert.equal(s.ensureDaily(), true);
    assert.equal(s.money, money + q0.rewardCash);
    assert.equal(s.totalEarned, earned + q0.rewardCash);
    assert.equal(s.dailyAutoClaimed, q0.rewardCash);
    assert.equal(s.daily.date, '2026-12-06');
    assert.ok(s.daily.list.every(q => !q.completed && !q.claimed && q.current === 0));

    assert.equal(s.ensureDaily(), false, 'no second rollover the same day');
    assert.equal(s.money, money + q0.rewardCash);
  });

  test('a plain rollover (nothing to pay) does not bump savedAt; a paid one does', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const s = freshState();
    s.money = 1; s.save();
    s.ensureDaily();
    const v1 = s.savedAt;

    t.mock.timers.setTime(DAY2);
    s.ensureDaily(); // nothing completed yesterday
    assert.equal(s.savedAt, v1, 'new dailies alone are not progress (no false "Two saves found")');

    complete(s, s.daily.list[0]);
    const v2 = s.savedAt;
    t.mock.timers.setTime(localTime(2026, 12, 7));
    s.ensureDaily();
    assert.ok(s.savedAt > v2, 'auto-paid reward is progress');
  });

  test('clock moved back: no new dailies, progress kept', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY2 });
    const s = freshState();
    s.ensureDaily();
    s.checkQuest('catch', 1);
    const before = JSON.stringify(s.daily);
    t.mock.timers.setTime(DAY1);
    assert.equal(s.ensureDaily(), false);
    assert.equal(JSON.stringify(s.daily), before);
    t.mock.timers.setTime(DAY2);
    assert.equal(s.ensureDaily(), false, 'back to the real date: still the same list');
    assert.equal(JSON.stringify(s.daily), before);
  });

  test('changing the clock back and forth cannot farm rewards', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY2 });
    const s = freshState();
    s.ensureDaily();
    complete(s, s.daily.list[0]);
    s.claimQuest(s.daily.list[0].id);
    const money = s.money;
    for (const day of [DAY1, DAY2, DAY1, DAY2]) {
      t.mock.timers.setTime(day);
      s.ensureDaily();
      assert.equal(s.claimQuest(s.daily.list[0].id), 0);
    }
    assert.equal(s.money, money);
  });
});

describe('claimQuest', () => {
  test('a daily quest pays once', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const s = freshState();
    s.ensureDaily();
    const q = s.daily.list[2];
    assert.equal(s.claimQuest(q.id), 0, 'not completed yet');
    complete(s, q);
    assert.equal(s.hasClaimableQuest(), true);
    assert.equal(s.claimQuest(q.id), q.rewardCash);
    assert.equal(s.claimQuest(q.id), 0);
    assert.equal(s.money, q.rewardCash);
    // still claimed after a reload
    const again = reload();
    assert.equal(again.claimQuest(q.id), 0);
    assert.equal(again.money, q.rewardCash);
  });

  test('a starter quest pays once, even after a reload', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const s = freshState();
    s.checkQuest('catch', 2);
    assert.equal(s.claimQuest('q_catches'), 0);
    s.checkQuest('catch', 10);
    const q = s.quests.find(x => x.id === 'q_catches');
    assert.equal(q.current, q.target, 'progress is capped at the target');
    assert.equal(s.claimQuest('q_catches'), Math.round(1200 * D.questRewardMul));
    assert.equal(s.claimQuest('q_catches'), 0);
    assert.equal(reload().claimQuest('q_catches'), 0);
    assert.equal(s.claimQuest('nope'), 0);
  });

  test('quest progress by type', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: DAY1 });
    const s = freshState();
    const q = (id) => s.quests.find(x => x.id === id);
    s.checkQuest('distance', 169);
    assert.equal(q('q_distance').completed, false);
    s.checkQuest('distance', 170);
    assert.equal(q('q_distance').completed, true);
    s.checkQuest('mutation', 'Normal');
    assert.equal(q('q_mutation').completed, false);
    s.checkQuest('mutation', 'Rainbow');
    assert.equal(q('q_mutation').completed, true);
    s.checkQuest('pullup', 49);
    assert.equal(q('q_pullup').completed, false);
    s.checkQuest('pullup', 1);
    assert.equal(q('q_pullup').completed, true);
  });
});
