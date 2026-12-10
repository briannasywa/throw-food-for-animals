// Guided Demo Mode (?mode=demo, since 0.37.0): 5 steps for pitching, in the style of the new-player tutorial.
// Each step first says where to go (a 3D arrow marks the place, the player walks there), then what to press (the game is
// dimmed and the button spotlighted). A step finishes only when the action really happens (validated).
// near throw → 3 s training → far throw → 1v1 battle → Champion card.
import { test, expect, openGame, teleportTo, PAD, ARENA } from './fixtures.mjs';

const GYM = { x: -32, z: -28 }; // LAYOUT.gym
const coach = (page) => page.locator('#demo-coach');
const title = (page) => page.locator('#demo-title');
const ok = (page) => page.locator('#demo-ok');
/** A panel: the game is dimmed and clicks go nowhere until Got it. */
async function gotIt(page, name) {
  await expect(coach(page)).toBeVisible({ timeout: 120_000 });
  await expect(title(page)).toHaveText(name);
  await page.locator('#demo-coach [data-act="gotit"]').click();
  await expect(coach(page)).toBeHidden();
}
const marker = (page) => page.evaluate(() => {
  const m = window.__zt.world.padMarker;
  return m.visible ? [Math.round(m.position.x) + 0, Math.round(m.position.z * 10) / 10 + 0] : null; // + 0: −0 → 0
});
/** Walk (teleport) to a place; the "what to press" panel opens once there. */
async function goTo(page, where, place, station) {
  await gotIt(page, where);
  expect(await marker(page)).toEqual([place.x, place.z]);
  await teleportTo(page, place, station);
}

test('demo mode: the guided pitch runs from the first throw to the Champion card', async ({ page }) => {
  await openGame(page, { query: '?mode=demo' });
  expect(await page.evaluate(() => window.__zt.state.inventory.length)).toBe(0); // the demo always starts fresh

  // 0. first panel says where to go; the game is dimmed and keys do nothing while it is open
  await expect(coach(page)).toBeVisible({ timeout: 60_000 });
  await expect(title(page)).toHaveText('Go to the Throwing Zone');
  await expect(page.locator('#demo-coach [data-act="gotit"]')).toHaveText('Got it');
  await expect(page.locator('#demo-coach [data-act="back"]')).toHaveCount(0);
  await goTo(page, 'Go to the Throwing Zone', PAD, 'throw');

  // 1. near throw: stepping on the zone opens throw mode; the Throw button is spotlighted
  await gotIt(page, 'Throw food');
  await expect(page.locator('#btn-throw')).toHaveClass(/zt-demo-glow/);
  await page.locator('#btn-throw').click();

  // 2. training: the next panel confirms the catch; walk to the gym, Go, three seconds, Power jumps
  await expect(coach(page)).toBeVisible({ timeout: 60_000 });
  await expect(ok(page)).toHaveText("✓ Caught! It's in your Pen now.");
  expect(await page.evaluate(() => window.__zt.state.inventory.map((a) => a.id))).toEqual(['puppy']);
  await goTo(page, 'Go to the Gym', GYM, 'gym');
  await gotIt(page, 'Train');
  await page.locator('#btn-context-trigger').click();
  await expect.poll(() => page.evaluate(() => window.__zt.state.isTraining)).toBe(true);

  // 3. far throw: a Mythic from the Galaxy
  await expect(coach(page)).toBeVisible({ timeout: 30_000 });
  await expect(ok(page)).toHaveText('✓ Power up! You throw farther now.');
  expect(await page.evaluate(() => ({ p: window.__zt.state.power, t: window.__zt.state.isTraining }))).toEqual({ p: 5000, t: false });
  await goTo(page, 'Back to the Throwing Zone', PAD, 'throw');
  await gotIt(page, 'Throw again');
  await page.locator('#btn-throw').click();

  // 4. battle: one Mythic against one wild Rabbit; the win is the 10th, so it becomes a Champion
  await expect(coach(page)).toBeVisible({ timeout: 60_000 });
  await expect(ok(page)).toHaveText('✓ Mythic! Farther zones, rarer animals.');
  expect(await page.evaluate(() => window.__zt.state.inventory.map((a) => a.rarity))).toEqual(['Common', 'Mythic']);
  await goTo(page, 'Go to the Battle Arena', ARENA, 'battle');
  await gotIt(page, 'Battle');
  await page.locator('#btn-context-trigger').click();
  await expect(page.locator('#bt-fight')).toHaveClass(/zt-demo-glow/);
  await page.locator('#bt-fight').click();
  await expect(page.locator('#battle-hud')).toBeVisible();
  const live = await page.evaluate(() => window.__zt.state.battleLive);
  expect(live.sides.map((s) => s.team.map((u) => u.id))).toEqual([['cosmic_dragon'], ['rabbit']]);
  await page.locator('.zt-cin__skip').click();
  await expect(page.locator('[data-bmove="strike"]')).toBeEnabled({ timeout: 60_000 });
  await page.locator('#bh-auto').click();
  await page.locator('#bh-skip').click({ timeout: 60_000 }).catch(() => {});
  await expect(page.locator('#bh-result-title')).toHaveText('Victory!', { timeout: 90_000 });
  await page.locator('#bh-continue').click();

  // 5. the Champion's card (still at the arena), then the closing panel
  await gotIt(page, 'Your card');
  await expect(ok(page)).toHaveText("✓ You won! It's a Champion now.");
  for (const sel of ['#btn-context-trigger', '#modal-battle [data-btsub="champs"]', '#bt-champions [data-champ]', '#bt-champions [data-cardview]']) {
    const el = page.locator(sel).first();
    if (await el.isVisible()) await el.click();
    await page.waitForTimeout(300);
  }
  await expect(page.locator('#modal-card')).toBeVisible();
  await expect(page.locator('#card-img')).toHaveAttribute('src', /^blob:/, { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-card')).toBeHidden();
  await expect(coach(page)).toBeVisible();
  await expect(title(page)).toHaveText("That's Zoo Toss");
  await expect(ok(page)).toHaveText('✓ Every Champion gets a card.');

  // Play again starts over from step 0 with an empty Pen
  await page.locator('#demo-coach [data-act="restart"]').click();
  await expect(title(page)).toHaveText('Go to the Throwing Zone', { timeout: 60_000 });
  expect(await page.evaluate(() => window.__zt.state.inventory.length)).toBe(0);
});

test('demo mode: Back returns to the previous step and undoes its result', async ({ page }) => {
  await openGame(page, { query: '?mode=demo' });
  await goTo(page, 'Go to the Throwing Zone', PAD, 'throw');
  await gotIt(page, 'Throw food');
  await page.locator('#btn-throw').click();
  await expect(title(page)).toHaveText('Go to the Gym', { timeout: 60_000 });
  expect(await page.evaluate(() => window.__zt.state.inventory.length)).toBe(1);

  await page.locator('#demo-coach [data-act="back"]').click();
  await expect(title(page)).toHaveText('Go to the Throwing Zone');
  expect(await page.evaluate(() => window.__zt.state.inventory.length)).toBe(0);
  expect(await marker(page)).toBeNull();
});
