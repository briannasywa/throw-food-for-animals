// Animal cards (since 0.29.0): every animal opens its collectible card from the Pen, the card can be saved as a PNG,
// and closing it keeps the Pen open.
import fs from 'node:fs';
import { test, expect, openGame, throwUntilCatch, teleportTo } from './fixtures.mjs';

const PEN = { x: 0, z: -50 }; // inside the Pen station (src/robloxSeamlessWorld.js → worldStations 'plot')

test('animal card: open from the Pen, save as PNG, close with Escape', async ({ page }) => {
  await openGame(page, { onboarded: true });
  await throwUntilCatch(page);
  await page.keyboard.press('Escape'); // leave throw mode
  await teleportTo(page, PEN, 'plot');
  await page.keyboard.press('KeyP');
  await expect(page.locator('#modal-plot')).toBeVisible();

  await page.locator('#plot-animals-list [data-cardview]').first().click();
  await expect(page.locator('#modal-card')).toBeVisible();
  await expect(page.locator('#card-img')).toHaveAttribute('src', /^blob:/, { timeout: 60_000 });
  await expect(page.locator('#card-save')).toBeEnabled();
  const size = await page.locator('#card-img').evaluate((img) => [img.naturalWidth, img.naturalHeight]);
  expect(size).toEqual([750, 1050]);

  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#card-save').click()]);
  expect(download.suggestedFilename()).toMatch(/^zoo-toss-[a-z0-9-]+-zt-[0-9a-z]{3}-[0-9a-z]{4}\.png$/);
  const file = await download.path();
  expect(fs.readFileSync(file).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a'); // PNG signature

  // Escape closes the card first; the Pen stays open behind it
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-card')).toBeHidden();
  await expect(page.locator('#modal-plot')).toBeVisible();
});
