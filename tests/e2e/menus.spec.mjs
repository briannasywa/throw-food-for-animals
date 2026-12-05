// Every menu opens with its hotkey and closes with Escape (src/main.js MENU_KEYS).
import { test, expect, openGame } from './fixtures.mjs';

const MENUS = [
  { key: 'f', modal: '#modal-food', name: 'Food Bag' },
  { key: 'q', modal: '#modal-quests', name: 'Quests' },
  { key: 'i', modal: '#modal-index', name: 'Index' },
  { key: 'r', modal: '#modal-rank', name: 'Records' },
  { key: 'c', modal: '#modal-changelog', name: 'Changelog' },
  { key: 'b', modal: '#modal-storage', name: 'Inventory' },
  { key: 'Tab', modal: '#modal-menu', name: 'Menu' },
];

test('each menu opens with its hotkey and closes with Escape', async ({ page }) => {
  await openGame(page, { onboarded: true });
  for (const { key, modal, name } of MENUS) {
    await test.step(`${key} → ${name}`, async () => {
      await expect(page.locator(modal)).toBeHidden();
      await page.keyboard.press(key);
      await expect(page.locator(modal), `${key} opens ${name}`).toBeVisible();
      // Movement is blocked while a menu is open
      expect(await page.evaluate(() => window.__zt.world.inputBlocked)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(page.locator(modal), `Escape closes ${name}`).toBeHidden();
      expect(await page.evaluate(() => window.__zt.world.inputBlocked)).toBe(false);
    });
  }
});

test('menus have content and only one is open at a time', async ({ page }) => {
  await openGame(page, { onboarded: true });
  await page.keyboard.press('q');
  await expect(page.locator('#quests-list > *').first()).toBeVisible();
  await page.keyboard.press('i'); // switching menus closes the previous one
  await expect(page.locator('#modal-index')).toBeVisible();
  await expect(page.locator('#modal-quests')).toBeHidden();
  await expect(page.locator('#index-list > *').first()).toBeVisible();
  await page.keyboard.press('c');
  await expect(page.locator('#changelog-list')).not.toBeEmpty();
  await page.keyboard.press('c'); // same hotkey again toggles it closed
  await expect(page.locator('#modal-changelog')).toBeHidden();
  await page.keyboard.press('f');
  await expect(page.locator('#food-bag-list')).toContainText('Carrot');
  await page.locator('#btn-close-food').click();
  await expect(page.locator('#modal-food')).toBeHidden();
});
