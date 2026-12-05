// First visit: tutorial → walk to the Throw Pad → throw (Space) → catch → "Nice catch!" → Got it.
import { test, expect, openGame, teleportTo, throwUntilCatch, PAD, ONBOARDED_KEY } from './fixtures.mjs';

test('first visit onboarding: walk to the pad, throw, catch, Got it', async ({ page }) => {
  await openGame(page);

  const card = page.locator('#onboarding');
  const title = page.locator('#onboard-title');
  await expect(card).toBeVisible();
  await expect(title).toHaveText('Welcome to Zoo Toss!');
  await expect(page.locator('#onboard-text')).toContainText('WASD');
  await expect(page.locator('#onboard-next')).toBeHidden();
  await expect(page.locator('#throw-control-floating')).toBeHidden();

  // Walk (teleport) onto the pink pad: step 2 and the throw panel appear
  await teleportTo(page, PAD, 'throw');
  await expect(title).toHaveText('Time your throw');
  await expect(page.locator('#throw-control-floating')).toBeVisible();

  const throws = await throwUntilCatch(page);
  test.info().annotations.push({ type: 'throws until catch', description: String(throws) });

  await expect(title).toHaveText('Nice catch!');
  await expect(page.locator('#onboard-next')).toBeVisible();
  const state = await page.evaluate(() => ({
    catches: window.__zt.state.totalCatches,
    pen: window.__zt.state.inventory.length,
    index: Object.keys(window.__zt.state.indexProgress).length,
  }));
  expect(state.catches).toBeGreaterThanOrEqual(1);
  expect(state.pen).toBeGreaterThanOrEqual(1);
  expect(state.index).toBeGreaterThanOrEqual(1);

  await page.locator('#onboard-next').click();
  await expect(card).toBeHidden();
  expect(await page.evaluate((k) => localStorage.getItem(k), ONBOARDED_KEY)).toBe('1');

  // The tutorial does not come back after a reload, and the catch is still there
  await page.reload();
  await page.waitForFunction(() => Boolean(window.__zt?.state), null, { timeout: 120_000 });
  await expect(card).toBeHidden();
  expect(await page.evaluate(() => window.__zt.state.totalCatches)).toBe(state.catches);
});
