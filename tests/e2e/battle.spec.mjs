// Battle Arena in online mode (turn-based in the 3D arena since 0.25.0): the server picks the opponent, keeps the
// battle and resolves every turn; the browser sends the chosen move and plays the events.
import { test, expect, waitForGame, ONBOARDED_KEY, throwUntilCatch, teleportTo, ARENA } from './fixtures.mjs';

async function openWithAnimal(page) {
  await page.addInitScript((key) => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } }, ONBOARDED_KEY);
  await page.goto('/?mode=hard');
  await waitForGame(page);
  await expect(page.locator('#modal-net')).toBeHidden({ timeout: 60_000 });
  await throwUntilCatch(page);
}
/** Battle opens only at the arena station: walk (teleport) there and press V. */
async function openBattleAtArena(page) {
  await page.keyboard.press('Escape'); // leave throw mode, if any
  await teleportTo(page, ARENA, 'battle');
  await expect(page.locator('#context-action')).toHaveText('BATTLE');
  await page.keyboard.press('KeyV');
  await expect(page.locator('#modal-battle')).toBeVisible();
}
const moveReady = (page) => expect(page.locator('[data-bmove="strike"]')).toBeEnabled({ timeout: 60_000 });

test('battle: start in the 3D arena, play turns, finish and get the result', async ({ page }) => {
  await openWithAnimal(page);
  // away from the arena, V does nothing and the Menu has no Battle button any more
  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyV');
  await expect(page.locator('#modal-battle')).toBeHidden();
  await expect(page.locator('[data-mm="battle"]')).toHaveCount(0);
  await openBattleAtArena(page);
  await expect(page.locator('#bt-energy')).toHaveText('10/10');
  await expect(page.locator('#bt-team .zt-slot:not(.is-empty)')).toHaveCount(1); // automatic team: the one animal in the Pen

  await page.locator('#bt-fight').click();
  await expect(page.locator('#battle-hud')).toBeVisible();
  await expect(page.locator('#modal-battle')).toBeHidden();
  // intro (VS + line up, since 0.28.0): the moves stay locked until it ends; Skip jumps straight to the first turn
  await expect(page.locator('.zt-cin.is-intro')).toBeVisible();
  await expect(page.locator('[data-bmove="strike"]')).toBeDisabled();
  await page.locator('.zt-cin__skip').click();
  await expect(page.locator('.zt-cin')).toBeHidden();
  expect(await page.evaluate(() => window.__zt.world.inBattle)).toBe(true);
  // the live battle is in the server state and uses one battle
  const live = await page.evaluate(() => window.__zt.state.battleLive);
  expect(live.sides[0].team.length).toBe(1);
  expect(await page.evaluate(() => window.__zt.state.battle.energy)).toBe(9);

  // one turn by hand (keyboard 1 = Strike): the turn counter moves on the server
  await moveReady(page);
  await page.keyboard.press('Digit1');
  await expect.poll(() => page.evaluate(() => window.__zt.state.battleLive?.turn ?? 99), { timeout: 60_000 }).toBeGreaterThan(0);

  // then let Auto play and skip to the end
  if (await page.locator('#bh-result').isHidden()) {
    await moveReady(page);
    await page.locator('#bh-auto').click();
    await page.locator('#bh-skip').click({ timeout: 60_000 }).catch(() => {}); // the battle may already be over
  }
  await expect(page.locator('#bh-result')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('#bh-result-title')).toHaveText(/Victory!|Defeat/);
  const b = await page.evaluate(() => ({ ...window.__zt.state.battle, live: window.__zt.state.battleLive }));
  expect(b.live).toBeNull();
  expect(b.wins + b.losses).toBe(1);

  await page.locator('#bh-continue').click();
  await expect(page.locator('#battle-hud')).toBeHidden();
  await expect(page.locator('#modal-battle')).toBeVisible();
  await expect(page.locator('#bt-energy')).toHaveText('9/10');
  expect(await page.evaluate(() => window.__zt.world.inBattle)).toBe(false);
});

test('battle: a reload resumes the same fight (the server keeps it)', async ({ page }) => {
  await openWithAnimal(page);
  await openBattleAtArena(page);
  await page.locator('#bt-fight').click();
  await moveReady(page);
  const before = await page.evaluate(() => window.__zt.state.battleLive.opp.name);

  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#modal-net')).toBeHidden({ timeout: 60_000 });
  await page.waitForFunction(() => window.__zt.state.serverAuth === 1 && window.__zt.state.battleLive, null, { timeout: 60_000 });
  await openBattleAtArena(page);
  await expect(page.locator('#bt-fight')).toHaveText('Resume your battle');
  await page.locator('#bt-fight').click();
  await expect(page.locator('#battle-hud')).toBeVisible();
  expect(await page.evaluate(() => window.__zt.state.battleLive.opp.name)).toBe(before);
  expect(await page.evaluate(() => window.__zt.state.battle.energy)).toBe(9); // resuming did not use another battle

  // Every battle control stays on screen on a phone held sideways (short screen) and on a small upright phone.
  // Before 0.26.1 the bottom row (Auto / Forfeit, Chat / Leave in a friend battle) was below the screen edge sideways.
  for (const size of [{ width: 750, height: 342 }, { width: 568, height: 320 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(size);
    await moveReady(page);
    for (const sel of ['#bh-auto', '#bh-forfeit', '#bh-hub-img', '.zt-bcard--foe', '.zt-bcard--me']) {
      await expect(page.locator(sel), `${sel} at ${size.width}×${size.height}`).toBeInViewport({ ratio: 1 });
    }
    const moves = page.locator('#bh-moves .zt-bmove');
    await expect(moves).toHaveCount(4);
    for (let i = 0; i < 4; i++) await expect(moves.nth(i), `move ${i + 1} at ${size.width}×${size.height}`).toBeInViewport({ ratio: 1 });
  }
});
