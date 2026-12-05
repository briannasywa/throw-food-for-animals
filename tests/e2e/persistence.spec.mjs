// Progress survives a reload (localStorage save).
import { test, expect, openGame, waitForGame, SAVE_KEY } from './fixtures.mjs';

test('reload keeps progress', async ({ page }) => {
  await openGame(page, { onboarded: true });
  await page.evaluate(() => {
    const s = window.__zt.state;
    s.money = 12345;
    s.power = 77;
    s.unlockedFoods = [0, 1];
    s.addAnimal({ id: 'cat', name: 'Cat', rarity: 'Rare', baseCps: 15, color: 0xf59e0b, zoneName: 'Lobby', mutation: 'Gold' });
    s.save();
  });
  const before = await page.evaluate(() => window.__zt.state.toSaveData());

  await page.reload();
  await waitForGame(page);

  const after = await page.evaluate(() => window.__zt.state.toSaveData());
  expect(after.money).toBe(12345);
  expect(after.power).toBe(77);
  expect(after.unlockedFoods).toEqual([0, 1]);
  expect(after.totalCatches).toBe(before.totalCatches);
  expect(after.inventory.map((a) => [a.id, a.mutation, a.uid])).toEqual(before.inventory.map((a) => [a.id, a.mutation, a.uid]));
  expect(after.indexProgress).toEqual(before.indexProgress);

  // HUD shows the loaded save
  await expect(page.locator('#hud-money')).toContainText('12.3K');
  await expect(page.locator('#hud-power')).toContainText('77');
  // and localStorage still has it (saving on reload did not wipe anything)
  const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), SAVE_KEY);
  expect(stored.money).toBe(12345);
  expect(stored.totalCatches).toBe(before.totalCatches);
});
