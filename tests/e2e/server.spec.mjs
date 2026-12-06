// Online mode (since 0.21.0): every change goes through the game server (api/game.js), here served by the Vite dev
// server with an in-memory store and test accounts (VITE_GAME_TEST_AUTH=1, see playwright.config.mjs → "server").
import { test, expect, waitForGame, ONBOARDED_KEY, SAVE_KEY, throwUntilCatch, teleportTo, PAD } from './fixtures.mjs';

/** Open the game and wait until the first sync with the server is done. */
async function openOnline(page) {
  await page.addInitScript((key) => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } }, ONBOARDED_KEY);
  await page.goto('/?mode=hard');
  await waitForGame(page);
  await expect(page.locator('#modal-net')).toBeHidden({ timeout: 60_000 });
  await page.waitForFunction(() => window.__zt.state.serverAuth === 1, null, { timeout: 60_000 });
}

/** This test sends bad requests on purpose: the browser logs those responses as console errors. */
const allowApiErrors = (pageErrors) => {
  const keep = pageErrors.filter((e) => !(e.includes('Failed to load resource') && e.includes('/api/game')));
  pageErrors.splice(0, pageErrors.length, ...keep);
};

/** POST /api/game as the signed-in test player (same token the game uses). */
const callApi = (page, action, params = {}) => page.evaluate(async ([a, p]) => {
  const token = await window.__zt.cloud.getAccessToken();
  const r = await fetch('/api/game', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: a, params: p }),
  });
  return { status: r.status, body: await r.json() };
}, [action, params]);

test('progress lives on the server: editing the browser save changes nothing', async ({ page }) => {
  await openOnline(page);
  await throwUntilCatch(page);
  const server = await callApi(page, 'sync');
  expect(server.status).toBe(200);
  expect(server.body.state.totalCatches).toBeGreaterThan(0);

  // Cheat attempts from the browser: edit memory and localStorage, then reload
  await page.evaluate((key) => {
    window.__zt.state.money = 1e12;
    window.__zt.state.power = 1e9;
    localStorage.setItem(key, JSON.stringify({ money: 1e12, power: 1e9, totalCatches: 999 }));
  }, SAVE_KEY);
  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#modal-net')).toBeHidden({ timeout: 60_000 });
  await page.waitForFunction(() => window.__zt.state.serverAuth === 1, null, { timeout: 60_000 });
  const after = await page.evaluate(() => window.__zt.state.toSaveData());
  expect(after.money).toBeLessThan(1e12);
  expect(after.power).toBeLessThan(1e9);
  expect(after.totalCatches).toBe(server.body.state.totalCatches);
  await expect(page.locator('#hud-money')).not.toContainText('T');
});

test('the server rejects made-up actions and results', async ({ page, pageErrors }) => {
  await openOnline(page);
  expect((await callApi(page, 'giveMoney', { amount: 1e9 })).status).toBe(400);
  expect((await callApi(page, 'throw', { meter: 25 })).status).toBe(400);
  const r = await callApi(page, 'throw', { meter: 10, distance: 5000, caught: { id: 'dragon', mutation: 'Rainbow' } });
  expect(r.status).toBe(200);
  expect(r.body.result.distance).toBeLessThan(5000);
  // Shop purchase without the cash
  expect((await callApi(page, 'upgradeSlots')).body.error).toBe('no_cash');
  // No sign-in token → refused
  const anon = await page.evaluate(async () => (await fetch('/api/game', { method: 'POST', body: '{"action":"sync"}' })).status);
  expect(anon).toBe(401);
  allowApiErrors(pageErrors);
});

test('connection lost: the game waits and reconnects', async ({ page, pageErrors }) => {
  await openOnline(page);
  await page.route('**/api/game', (route) => route.abort());
  await page.evaluate(() => { window.__zt.state.money = 1e9; }); // so the client-side cash check passes
  await page.evaluate(() => document.querySelector('#btn-shop-upgrade-pullup').click()); // any action
  await expect(page.locator('#modal-net')).toBeVisible();
  await expect(page.locator('#net-title')).toHaveText('Connection Lost');
  await page.unroute('**/api/game');
  await page.locator('#btn-net-retry').click();
  await expect(page.locator('#modal-net')).toBeHidden({ timeout: 30_000 });
  // the local edit above was replaced by the server's numbers
  expect(await page.evaluate(() => window.__zt.state.money)).toBeLessThan(1e9);
  allowApiErrors(pageErrors);
});

test('slow answer: the zookeeper winds up at once and the food flies when the server answers', async ({ page }) => {
  await openOnline(page);
  await teleportTo(page, PAD, 'throw');
  // hold the server's answer to the throw until the test lets it through
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/game', async (route) => {
    if (JSON.parse(route.request().postData() || '{}').action === 'throw') await held;
    await route.continue();
  });
  // Throw mode starts a moment after the player enters the zone; a press before that is ignored. Press until the
  // throw request has left the browser (a slow machine may need a second press).
  const sentThrow = page.waitForRequest((r) => r.url().endsWith('/api/game') && (r.postData() || '').includes('"throw"'), { timeout: 60_000 });
  await expect(page.locator('#meter-container')).toBeVisible();
  // at once: the arm is up (since 0.26.2), but nothing flies before the server has decided the throw
  let armUp = false;
  for (let i = 0; i < 20 && !armUp; i++) {
    await page.keyboard.press('Space');
    armUp = await page.waitForFunction(() => window.__zt.world.throwPoseTimer > 0 && !window.__zt.world.isThrowing, null, { timeout: 1500 })
      .then(() => true, () => false);
  }
  expect(armUp, 'arm raised while the answer is still on its way').toBe(true);
  await sentThrow;
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__zt.world.isThrowing)).toBe(false);
  release();
  await page.waitForFunction(() => window.__zt.world.isThrowing, null, { timeout: 15_000 });
  await page.evaluate(() => window.__zt.world.fastForward());
  await page.waitForFunction(() => !window.__zt.world.isThrowing, null, { timeout: 120_000 });
  await page.unroute('**/api/game');
});
