// Battle Arena (0.22.0) in online mode: the server picks the opponent and computes the fight; the browser plays it.
import { test, expect, waitForGame, ONBOARDED_KEY, throwUntilCatch } from './fixtures.mjs';

test('battle: pick a team, fight, get trophies and use a battle', async ({ page }) => {
  await page.addInitScript((key) => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } }, ONBOARDED_KEY);
  await page.goto('/?mode=hard');
  await waitForGame(page);
  await expect(page.locator('#modal-net')).toBeHidden({ timeout: 60_000 });
  await throwUntilCatch(page);

  await page.keyboard.press('KeyV');
  await expect(page.locator('#modal-battle')).toBeVisible();
  await expect(page.locator('#bt-energy')).toHaveText('10/10');
  await expect(page.locator('#bt-team .zt-fighter')).toHaveCount(1); // automatic team: the one animal in the Pen

  await page.locator('#bt-fight').click();
  await expect(page.locator('#bt-arena')).toBeVisible();
  await expect(page.locator('#bt-opp-name')).not.toHaveText('Opponent');
  await page.locator('#bt-skip').click();
  await expect(page.locator('#bt-result')).toBeVisible();
  await expect(page.locator('#bt-result')).toContainText(/Victory|Defeat/);

  const b = await page.evaluate(() => window.__zt.state.battle);
  expect(b.energy).toBe(9);
  expect(b.wins + b.losses).toBe(1);
  expect(b.team.length).toBe(1);

  await page.locator('#bt-back').click();
  await expect(page.locator('#bt-setup')).toBeVisible();
  await expect(page.locator('#bt-energy')).toHaveText('9/10');
});
