// Friend battles in online mode (since 0.26.0): one player creates a room and gets a PIN, a second player (a second
// browser context = another test account) joins with it, and the two play a turn-based battle in real time, with
// chat and stickers. The server keeps the room (server/rooms.js); neither save changes.
import { test, expect, waitForGame, ONBOARDED_KEY, throwUntilCatch, teleportTo, guardContext, ARENA } from './fixtures.mjs';

// Each test drives two browsers with software WebGL: run them one after the other (not side by side) and give them
// time. On CI two of these in parallel were slow enough to miss the game's own clocks and the default timeout.
test.describe.configure({ mode: 'default', timeout: 420_000 });

/** News about the room arrives through the event stream (the local stand-in for Supabase Realtime). */
const pushLive = (page) => page.evaluate(() => Boolean(window.__zt.room?.push?.live));
/** Count this page's "what is new in the room?" requests. */
function countRoomStates(page) {
  const seen = [];
  page.on('request', (r) => {
    if (!r.url().endsWith('/api/game') || r.method() !== 'POST') return;
    try { if (JSON.parse(r.postData() || '{}').action === 'roomState') seen.push(Date.now()); } catch { /* not ours */ }
  });
  return seen;
}

async function openWithAnimal(page) {
  await page.addInitScript((key) => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } }, ONBOARDED_KEY);
  await page.goto('/?mode=hard');
  await waitForGame(page);
  await expect(page.locator('#modal-net')).toBeHidden({ timeout: 60_000 });
  await throwUntilCatch(page);
}
async function openBattleAtArena(page) {
  await page.keyboard.press('Escape'); // leave throw mode, if any
  await teleportTo(page, ARENA, 'battle');
  await page.keyboard.press('KeyV');
  await expect(page.locator('#modal-battle')).toBeVisible();
}
/** A second player: its own browser context (own test account), watched like the first one. */
async function secondPlayer(browser, baseURL, pageErrors, { noPush = false } = {}) {
  const context = await browser.newContext({ baseURL });
  await guardContext(context, pageErrors);
  const page = await context.newPage();
  if (noPush) await page.addInitScript(() => { window.__ztNoPush = true; });
  await openWithAnimal(page);
  return { context, page };
}
const pinOf = async (page) => (await page.locator('#fr-pin-show').textContent()).replace(/[^0-9]/g, '');
const inRoomBattle = (page) => expect(page.locator('#battle-hud.is-room')).toBeVisible({ timeout: 30_000 });
const moveReady = (page) => expect(page.locator('[data-bmove="strike"]')).toBeEnabled({ timeout: 60_000 });
/** After the bubble drifted up: still fine, or already gone (it lives 3.6 s). */
const driftedOk = /^(|no bubble)$/;
/** What is wrong with the chat bubble on that side (0 = mine, 1 = the friend's): '' when it is fine. */
const bubbleProblem = (page, side) => page.evaluate((sd) => {
  const el = document.querySelector(`.zt-bbubble[data-side="${sd}"]`);
  if (!el) return 'no bubble';
  const r = el.getBoundingClientRect();
  const box = (q) => [q.left, q.top, q.right, q.bottom].map(Math.round).join(',');
  const card = [...document.querySelectorAll('#battle-hud .zt-bcard')].map((c) => c.getBoundingClientRect())
    .find((c) => r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top);
  if (card) return `bubble ${box(r)} covers the name card ${box(card)}`;
  if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return `bubble ${box(r)} leaves the ${innerWidth}×${innerHeight} screen`;
  return '';
}, side);
/** Everything a ranked battle would change (cash is left out: the Pen pays income every minute anyway). */
const battleRecord = (page) => page.evaluate(() => {
  const { battle, battleLive, animalWins } = window.__zt.state;
  return { trophies: battle.trophies, energy: battle.energy, wins: battle.wins, losses: battle.losses, live: battleLive, animalWins };
});

/** Host creates a room, guest joins with the PIN; both end up in the arena. */
async function startFriendBattle(host, guest) {
  await openBattleAtArena(host);
  await host.locator('#fr-create').click();
  const pin = await pinOf(host);
  expect(pin).toMatch(/^[0-9]{6}$/);
  await openBattleAtArena(guest);
  await guest.locator('#fr-pin').fill(pin);
  await guest.locator('#fr-join').click();
  await inRoomBattle(guest);
  await inRoomBattle(host);
  return pin;
}

test('friend battle: create a room, join with the PIN, play, chat, rematch and leave', async ({ page: host, browser, baseURL, pageErrors }) => {
  await openWithAnimal(host);
  const { context, page: guest } = await secondPlayer(browser, baseURL, pageErrors);
  const before = [await battleRecord(host), await battleRecord(guest)];
  const guestAsks = countRoomStates(guest);
  const hostAsks = countRoomStates(host);

  // a cancelled room is gone; a new one gets its own PIN
  await openBattleAtArena(host);
  await host.locator('#fr-create').click();
  await expect(host.locator('#fr-pin-show')).toBeVisible();
  await host.locator('#fr-cancel').click();
  await expect(host.locator('#fr-create')).toBeVisible();
  await host.keyboard.press('Escape');

  await startFriendBattle(host, guest);
  for (const p of [host, guest]) {
    await expect(p.locator('#modal-battle')).toBeHidden();
    await expect(p.locator('#bh-foe-owner')).toContainText('Friend match');
    await expect(p.locator('#bh-auto')).toBeHidden(); // no Auto / Skip against a real player
    expect(await p.evaluate(() => window.__zt.world.inBattle)).toBe(true);
  }

  // Instant news (since 0.27.0): both players listen to the room's event stream, so the game no longer has to ask
  // the server every second. While nothing happens it asks only every few seconds.
  await expect.poll(() => pushLive(host), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => pushLive(guest), { timeout: 20_000 }).toBe(true);
  await moveReady(host);
  await moveReady(guest);
  const quietFrom = Date.now();
  await host.waitForTimeout(6000);
  const asked = guestAsks.filter((t) => t >= quietFrom).length;
  expect(asked, 'requests in 6 quiet seconds (it was about 6 with one request per second)').toBeLessThanOrEqual(3);

  // one turn: the host picks first and waits; the guest is told, picks, and the turn plays on both screens
  // The game asks the server for news about once a second. The move buttons must stay the same elements through
  // that (before 0.26.2 they were rebuilt every time, so a tap in progress could be lost and slow machines
  // could not click them at all).
  const strikeButton = await host.locator('[data-bmove="strike"]').elementHandle();
  await host.waitForTimeout(2500);
  expect(await strikeButton.evaluate((el) => el.isConnected && !el.disabled)).toBe(true);
  const foeHp = await host.locator('#bh-foe-hptext').textContent();
  const pickFrom = Date.now();
  await host.locator('[data-bmove="strike"]').click();
  const pickUntil = Date.now();
  await expect(host.locator('#bh-msg')).toContainText('Waiting for');
  await expect(host.locator('[data-bmove="strike"]')).toBeDisabled();
  await expect(guest.locator('#bh-msg')).toContainText('is ready', { timeout: 15_000 });
  // the guest was poked: it asked the server right after the pick, without waiting for its next periodic request (4 s)
  expect(guestAsks.some((t) => t >= pickFrom && t <= pickUntil + 2500), 'guest asked within 2.5 s of the pick').toBe(true);
  await guest.keyboard.press('Digit1'); // keyboard 1 = Strike
  await expect(host.locator('#bh-foe-hptext')).not.toHaveText(foeHp, { timeout: 30_000 }); // Strike never misses
  await expect(guest.locator('#bh-foe-hptext')).not.toHaveText(foeHp, { timeout: 30_000 });

  // chat: text is shown as text (never as HTML), above the sender's animal and in the chat panel.
  // The guest reads it on a phone-sized screen, where the friend's card sits right above both animals:
  // a bubble must never cover a name / HP card (since 0.26.1), neither when it appears nor after it drifts up.
  await guest.setViewportSize({ width: 390, height: 844 });
  await host.keyboard.press('KeyC');
  await expect(host.locator('#bh-chat')).toBeVisible();
  await host.locator('#bh-chat-input').fill('gl <b>hf</b>');
  await host.locator('#bh-chat-input').press('Enter');
  await expect(guest.locator('.zt-bbubble')).toHaveText('gl <b>hf</b>', { timeout: 15_000 });
  await expect(guest.locator('.zt-bbubble b')).toHaveCount(0);
  expect(await bubbleProblem(guest, 1)).toBe('');
  await guest.waitForTimeout(1500);
  expect(await bubbleProblem(guest, 1)).toMatch(driftedOk); // a bubble lives 3.6 s: on a slow machine it may be gone
  await expect(guest.locator('#bh-chat-dot')).toBeVisible(); // unread mark while the panel is closed
  await guest.locator('#bh-chat-btn').click();
  await expect(guest.locator('#bh-chat-dot')).toBeHidden();
  await expect(guest.locator('#bh-chat-log .zt-bchat__line')).toHaveText(/gl <b>hf<\/b>/);
  await guest.locator('[data-sticker="gg"]').click();
  await expect(guest.locator('.zt-bbubble[data-side="0"]')).toBeVisible({ timeout: 15_000 });
  expect(await bubbleProblem(guest, 0)).toBe('');
  await guest.waitForTimeout(1500);
  expect(await bubbleProblem(guest, 0)).toMatch(driftedOk);
  await expect(host.locator('.zt-bbubble.is-sticker')).toBeVisible({ timeout: 15_000 });
  await expect(host.locator('#bh-chat-log .zt-bchat__line.is-sticker')).toHaveCount(1);
  // Esc in the chat box closes the chat, it does not open the "leave" dialog
  await host.locator('#bh-chat-input').press('Escape');
  await expect(host.locator('#bh-chat')).toBeHidden();
  await expect(host.locator('#modal-confirm')).toBeHidden();
  await guest.locator('#bh-chat-close').click();
  await guest.setViewportSize({ width: 1280, height: 720 });

  // After a player's own move or chat the game must stay on the slow safety-net rhythm. 0.27.0 fell back to one
  // request per second there: its check "did the poke for my own action arrive?" started counting after the answer,
  // when that poke had usually already arrived.
  await host.waitForTimeout(3500); // past the 2.5 s check
  const calmFrom = Date.now();
  await host.waitForTimeout(6000);
  for (const [name, asks] of [['host', hostAsks], ['guest', guestAsks]]) {
    expect(asks.filter((t) => t >= calmFrom).length, `${name}: requests in 6 quiet seconds after its own move and chat`).toBeLessThanOrEqual(3);
  }

  // play to the end
  for (let i = 0; i < 80 && (await host.locator('#bh-result').isHidden()); i++) {
    for (const p of [host, guest]) {
      const strike = p.locator('[data-bmove="strike"]');
      if (await strike.isEnabled().catch(() => false)) await strike.click().catch(() => {});
    }
    await host.waitForTimeout(500);
  }
  await expect(host.locator('#bh-result')).toBeVisible({ timeout: 60_000 });
  await expect(guest.locator('#bh-result')).toBeVisible({ timeout: 60_000 });
  const titles = [await host.locator('#bh-result-title').textContent(), await guest.locator('#bh-result-title').textContent()];
  expect(titles.sort()).toEqual(['Defeat', 'Victory!']);
  await expect(host.locator('#bh-result-body')).toContainText('Friendly match');
  // friendly: nothing changed in either save
  expect([await battleRecord(host), await battleRecord(guest)]).toEqual(before);

  // rematch needs both players
  await host.locator('#bh-rematch').click();
  await expect(host.locator('#bh-rematch')).toBeDisabled();
  await expect(guest.locator('#bh-rematch')).toContainText('wants a rematch', { timeout: 15_000 });
  await guest.locator('#bh-rematch').click();
  for (const p of [host, guest]) {
    await expect(p.locator('#bh-result')).toBeHidden({ timeout: 15_000 });
    await moveReady(p);
  }

  // the guest leaves mid-battle: the host wins, and cannot rematch
  await guest.locator('#bh-forfeit').click();
  await expect(guest.locator('#confirm-body')).toContainText('gives this match');
  await guest.locator('#confirm-ok').click();
  await expect(guest.locator('#battle-hud')).toBeHidden();
  await expect(guest.locator('#modal-battle')).toBeVisible();
  await expect(host.locator('#bh-result-title')).toHaveText('Victory!', { timeout: 20_000 });
  await expect(host.locator('#bh-result-body')).toContainText('gave up');
  await expect(host.locator('#bh-rematch')).toHaveText('Friend left', { timeout: 15_000 });
  await host.locator('#bh-continue').click();
  await expect(host.locator('#battle-hud')).toBeHidden();
  await expect(host.locator('#fr-create')).toBeVisible(); // back in the Battle menu, no room left
  expect(await host.evaluate(() => window.__zt.world.inBattle)).toBe(false);
  expect([await battleRecord(host), await battleRecord(guest)]).toEqual(before);
  await context.close();
});

test('friend battle: a wrong PIN is refused; a reload returns to the same battle', async ({ page: host, browser, baseURL, pageErrors }) => {
  // This test plays without the event stream (as when Realtime is not connected): the game asks every second instead.
  await host.addInitScript(() => { window.__ztNoPush = true; });
  await openWithAnimal(host);
  const { context, page: guest } = await secondPlayer(browser, baseURL, pageErrors, { noPush: true });

  await openBattleAtArena(host);
  await host.locator('#fr-create').click();
  const pin = await pinOf(host);
  await openBattleAtArena(guest);
  // incomplete PIN: nothing is sent
  await guest.locator('#fr-pin').fill('12 ab');
  await expect(guest.locator('#fr-pin')).toHaveValue('12'); // digits only
  await guest.locator('#fr-join').click();
  await expect(guest.locator('#zt-notice')).toHaveText('ENTER THE 6-DIGIT PIN');
  // a PIN nobody has
  const wrong = String((Number(pin) + 1) % 1_000_000).padStart(6, '0');
  await guest.locator('#fr-pin').fill(wrong);
  await guest.locator('#fr-join').click();
  await expect(guest.locator('#zt-notice')).toContainText('NO ROOM WITH THAT PIN');
  await expect(guest.locator('#battle-hud')).toBeHidden();
  // the right one, typed with a space as shown on the host's screen
  await guest.locator('#fr-pin').fill(`${pin.slice(0, 3)} ${pin.slice(3)}`);
  await guest.locator('#fr-pin').press('Enter');
  await inRoomBattle(guest);
  await inRoomBattle(host);

  // the guest picks a move, then reloads: the game comes back in the same battle, with the pick kept
  await moveReady(guest);
  await guest.locator('[data-bmove="strike"]').click();
  await expect(host.locator('#bh-msg')).toContainText('is ready', { timeout: 15_000 });
  await guest.reload();
  await waitForGame(guest);
  await inRoomBattle(guest);
  await expect(guest.locator('#bh-foe-owner')).toContainText('Friend match');
  await expect(guest.locator('#bh-msg')).toContainText('Waiting for', { timeout: 15_000 });
  await expect(guest.locator('[data-bmove="strike"]')).toBeDisabled();
  // the host answers: the turn is played for both
  const foeHp = await host.locator('#bh-foe-hptext').textContent();
  await host.locator('[data-bmove="strike"]').click();
  await expect(host.locator('#bh-foe-hptext')).not.toHaveText(foeHp, { timeout: 30_000 });
  await moveReady(guest);
  expect(await pushLive(host)).toBe(false);
  expect(await pushLive(guest)).toBe(false);
  await context.close();
});
