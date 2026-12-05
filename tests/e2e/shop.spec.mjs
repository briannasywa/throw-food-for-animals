// Shop: walk to the booth, open it with T, buy Magic Food with cash.
import { test, expect, openGame, teleportTo, SHOP } from './fixtures.mjs';

test('buying Magic Food spends cash and shows a notice', async ({ page }) => {
  await openGame(page, { onboarded: true });
  await page.evaluate(() => { window.__zt.state.money = 1e9; });

  await teleportTo(page, SHOP, 'shop');
  await expect(page.locator('#context-action')).toHaveText('OPEN SHOP');
  await page.keyboard.press('t');
  await expect(page.locator('#modal-shop')).toBeVisible();

  const cost = await page.evaluate(() => window.__zt.state.magicFoodCost(1));
  expect(cost).toBeGreaterThan(0);
  await page.locator('#shop-tab-items').click();
  await page.locator('#btn-buy-magic-1').click();

  const notice = page.locator('#zt-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('BOUGHT 1X MAGIC FOOD');
  const after = await page.evaluate(() => ({ money: window.__zt.state.money, magic: window.__zt.state.magicFoodBuff }));
  expect(after).toEqual({ money: 1e9 - cost, magic: 1 });
  await expect(page.locator('#shop-magic-food-owned')).toContainText('1');

  // The purchase is saved
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ZooToss_SaveData_v1_hard')));
  expect(saved.magicFoodBuff).toBe(1);
  expect(saved.money).toBe(1e9 - cost);
});

test('not enough cash: the notice says so and nothing is bought', async ({ page }) => {
  await openGame(page, { onboarded: true });
  await page.evaluate(() => { window.__zt.state.money = 0; });
  await teleportTo(page, SHOP, 'shop');
  await page.keyboard.press('t');
  await expect(page.locator('#modal-shop')).toBeVisible();
  await page.locator('#shop-tab-items').click();
  await page.locator('#btn-buy-magic-5').click();
  await expect(page.locator('#zt-notice')).toContainText('NOT ENOUGH CASH');
  expect(await page.evaluate(() => window.__zt.state.magicFoodBuff)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-shop')).toBeHidden();
});
