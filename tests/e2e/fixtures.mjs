// Shared Playwright fixtures & helpers for the Zoo Toss smoke tests.
// - Every page opened in a test's browser context is watched: an uncaught page error or a console.error fails
//   the test (checked when the test ends).
// - Google Fonts are answered locally (empty CSS) so the tests do not depend on the network.
// - window.__zt = { world, state, cloud } is exposed by src/main.js on the dev server only.
import { test as base, expect } from '@playwright/test';

export { expect };

export const ONBOARDED_KEY = 'zootoss-onboarded-v1';
export const SAVE_KEY = 'ZooToss_SaveData_v1_hard';
/** Station positions from src/robloxSeamlessWorld.js (worldStations). */
export const PAD = { x: 0, z: -2.5 }; // Throwing Zone (LAYOUT.throwZone.spotZ)
export const SHOP = { x: 32, z: -28 }; // LAYOUT.shop
export const ARENA = { x: 0, z: -110 }; // battle arena station (src/battleStage.js → ARENA)

/**
 * Watch a browser context: page errors and console errors are collected in `errors`, Google Fonts and the Vite HMR
 * socket are answered locally. Used for the test's own context and for extra ones (a second player).
 */
export async function guardContext(context, errors) {
  const watch = (page) => {
    page.on('pageerror', (err) => errors.push(`pageerror @ ${page.url()}: ${err.stack || err.message}`));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const { url, lineNumber } = msg.location();
      errors.push(`console.error @ ${page.url()}: ${msg.text()}${url ? ` (${url}:${lineNumber})` : ''}`);
    });
  };
  context.pages().forEach(watch);
  context.on('page', watch);
  await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,
    (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  // Vite HMR socket: answered locally and never forwarded to the dev server, so a source file saved while the
  // tests run (other people working in src/) cannot full-reload a page mid-test. Dependency optimization is
  // settled before the tests by global-setup.mjs, which keeps the real socket.
  await context.routeWebSocket(/^wss?:\/\/localhost:\d+\//, () => {});
}

export const test = base.extend({
  pageErrors: [async ({ context }, use) => {
    const errors = [];
    await guardContext(context, errors);
    await use(errors);
    expect(errors, 'page errors / console errors during the test').toEqual([]);
  }, { auto: true }],
});

/** Wait until main.js has built the world and exposed window.__zt, then let a couple of frames render. */
export async function waitForGame(page) {
  await page.waitForFunction(() => Boolean(window.__zt?.world?.avatar && window.__zt.state), null, { timeout: 120_000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/**
 * Open the game (hard mode, the players' mode).
 * onboarded: mark the first-visit tutorial as done (it is shown until the first catch otherwise).
 */
export async function openGame(page, { query = '?mode=hard', onboarded = false } = {}) {
  if (onboarded) {
    await page.addInitScript((key) => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } }, ONBOARDED_KEY);
  }
  await page.goto(`/${query}`);
  await waitForGame(page);
}

/** Teleport the avatar and wait until the world detects the station there (detection runs every frame). */
export async function teleportTo(page, { x, z }, stationId) {
  await page.evaluate(([px, pz]) => window.__zt.world.avatar.position.set(px, 0, pz), [x, z]);
  if (stationId) {
    await page.waitForFunction((id) => window.__zt.world.currentStation?.id === id, stationId, { timeout: 30_000 });
  }
}

export const totalCatches = (page) => page.evaluate(() => window.__zt.state.totalCatches);

/**
 * Throw from the pad with Space and fast-forward the flight with Space again (plus world.fastForward()),
 * until a catch is added. Retries a few throws: a throw can land in the wrong zone or a key press can land
 * between frames. Returns the number of throws used.
 */
export async function throwUntilCatch(page, maxThrows = 12) {
  const start = await totalCatches(page);
  for (let i = 1; i <= maxThrows; i++) {
    await teleportTo(page, PAD, 'throw');
    await page.keyboard.press('Space');
    const started = await page
      .waitForFunction(() => window.__zt.world.isThrowing, null, { timeout: 10_000 })
      .then(() => true, () => false);
    if (!started) continue;
    await page.keyboard.press('Space'); // Space during a throw = fast-forward (main.js triggerThrow)
    await page.evaluate(() => window.__zt.world.fastForward());
    await page.waitForFunction(() => !window.__zt.world.isThrowing, null, { timeout: 120_000 });
    if ((await totalCatches(page)) > start) return i;
  }
  throw new Error(`no catch after ${maxThrows} throws`);
}

/** Visible = present and not display:none / .hidden (Playwright's toBeVisible). */
export const shown = (page, selector) => expect(page.locator(selector)).toBeVisible();
export const notShown = (page, selector) => expect(page.locator(selector)).toBeHidden();
