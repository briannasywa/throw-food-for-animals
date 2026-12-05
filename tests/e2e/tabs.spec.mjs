// Only one tab per mode may play/save (Web Locks, since 0.18.3). A second tab is paused until "Play here".
import { test, expect, openGame, waitForGame, SAVE_KEY } from './fixtures.mjs';

const savedMoney = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}').money, SAVE_KEY);

test('second tab is paused; "Play here" moves play to it', async ({ context }) => {
  const first = await context.newPage();
  const second = await context.newPage();

  await test.step('first tab plays', async () => {
    await openGame(first, { onboarded: true });
    await expect(first.locator('#modal-tab-blocked')).toBeHidden();
  });

  await test.step('second tab opens paused', async () => {
    await openGame(second, { onboarded: true });
    await expect(second.locator('#modal-tab-blocked')).toBeVisible();
    await expect(first.locator('#modal-tab-blocked')).toBeHidden();
  });

  await test.step('the paused tab ignores hotkeys and does not save', async () => {
    await second.keyboard.press('q');
    await expect(second.locator('#modal-quests')).toBeHidden();
    await second.evaluate(() => { window.__zt.state.money = 4242; window.__zt.state.save(); });
    expect(await savedMoney(second)).not.toBe(4242);
    // the active tab saves normally
    await first.evaluate(() => { window.__zt.state.money = 777; window.__zt.state.save(); });
    expect(await savedMoney(second)).toBe(777);
  });

  await test.step('"Play here" moves play to the second tab (reloaded with the latest save)', async () => {
    await Promise.all([
      second.waitForEvent('load', { timeout: 120_000 }),
      second.locator('#btn-tab-play-here').click(),
    ]);
    await waitForGame(second);
    await expect(first.locator('#modal-tab-blocked')).toBeVisible();
    await expect(second.locator('#modal-tab-blocked')).toBeHidden();
    expect(await second.evaluate(() => window.__zt.state.money)).toBe(777);
  });

  await test.step('now the first tab is the paused one', async () => {
    await first.evaluate(() => { window.__zt.state.money = 1; window.__zt.state.save(); });
    await second.evaluate(() => { window.__zt.state.money = 888; window.__zt.state.save(); });
    expect(await savedMoney(second)).toBe(888);
    await first.keyboard.press('q');
    await expect(first.locator('#modal-quests')).toBeHidden();
    await second.keyboard.press('q');
    await expect(second.locator('#modal-quests')).toBeVisible();
  });
});
