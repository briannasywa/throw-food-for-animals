// Champion Frame: a minted Champion can be sent to an ESP32 frame from the Champions menu, over Web Serial.
// Since 0.33.0 the frame has no Wi-Fi: the page reads the NFT from the chain and sends the data down the cable.
// Here the browser's serial port is a stand-in that answers like the frame's firmware, and the chain endpoints are
// answered locally with the real answers of the contract for Champion #1 and #2.
import { readFileSync } from 'node:fs';
import { test, expect, openGame, throwUntilCatch, teleportTo, ARENA } from './fixtures.mjs';

const OWNER = '0x40a97dfada59f8a4099c5be00fdfd831a3809df2';
const CHAMPION = {
  1: readFileSync(new URL('../unit/fixtures/champion1.hex', import.meta.url), 'utf8').trim(),
  2: readFileSync(new URL('../unit/fixtures/champion2.hex', import.meta.url), 'utf8').trim(),
};
const RPCS = /^https:\/\/(sepolia\.base\.org|base-sepolia\.gateway\.tenderly\.co)\//;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };

/**
 * Answer the chain endpoints locally. `chain.up = false` makes every endpoint answer with an RPC error (not a
 * network failure, which the browser would log as a console error and fail the test for the wrong reason).
 */
async function fakeChain(page, chain) {
  await page.route(RPCS, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const call = req.postDataJSON();
    const data = call?.params?.[0]?.data || '';
    chain.calls.push(data.slice(0, 10));
    const id = parseInt(data.slice(10), 16);
    let answer;
    if (!chain.up) answer = { error: { code: -32005, message: 'rate limit' } };
    else if (!CHAMPION[id]) answer = { error: { code: 3, message: 'execution reverted' } };
    else if (data.startsWith('0x6352211e')) answer = { result: `0x${'0'.repeat(24)}${OWNER.slice(2)}` };
    else answer = { result: CHAMPION[id] };
    return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: call?.id ?? 1, ...answer }) });
  });
}

/** Runs in the page before the game: navigator.serial hands out a pretend frame with firmware `fw`. */
function installFakeFrame({ fw }) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  window.__frame = { sent: [], asked: 0, signals: 0, shown: [] };
  function fakePort() {
    let ctrl, buf = '', restarted = false, incoming = [];
    const fresh = () => new ReadableStream({ start(c) { ctrl = c; } });
    let readable = fresh();
    const say = (line) => setTimeout(() => ctrl.enqueue(enc.encode(`${line}\r\n`)), 15);
    const handle = (line) => {
      window.__frame.sent.push(line);
      if (!restarted) {
        // Like the real board: opening the port restarts it. The first hello is lost, the line noise ends the
        // page's reader with an error that is not fatal (the port hands out a new stream), then the frame starts.
        restarted = true;
        const old = ctrl;
        readable = fresh();
        old.error(new DOMException('Framing error', 'FramingError'));
        return say(`ZT BOOT fw=${fw}`);
      }
      if (line === 'ZT?') {
        return say(fw >= 6 ? `ZT INFO fw=${fw} cards=${window.__frame.shown.length} max=20` : `ZT INFO fw=${fw} ssid=- wallet=- token=0 cards=0 wifi=off`);
      }
      if (fw < 6) return say('ZT ERR unknown command');
      if (line === 'ZT NEW') { incoming = []; return say('ZT OK new'); }
      if (line.startsWith('ZT ADD ')) { incoming.push(line.slice(7)); return say(`ZT OK add ${incoming.length}`); }
      if (line === 'ZT SHOW') { window.__frame.shown = incoming; incoming = []; return say(`ZT DONE cards=${window.__frame.shown.length}`); }
      return say('ZT ERR unknown command');
    };
    return {
      open: async () => {}, close: async () => {}, setSignals: async () => { window.__frame.signals++; },
      get readable() { return readable; },
      writable: new WritableStream({ write(chunk) {
        buf += dec.decode(chunk);
        let i;
        while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); handle(line); }
      } }),
    };
  }
  Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: async () => { window.__frame.asked++; return fakePort(); } } });
}

/** Catch an animal, make it minted Champion #1 (in the real game: 10 ranked wins, then Mint NFT), open the Champions list. */
async function openChampions(page, { secondToken = false } = {}) {
  await openGame(page, { onboarded: true });
  await throwUntilCatch(page);
  await page.keyboard.press('Escape');
  const name = await page.evaluate((second) => {
    const s = window.__zt.state, a = s.inventory[0];
    s.animalWins[a.uid] = 10;
    s.nftTokens[a.uid] = 1;
    if (second) s.nftTokens['an-animal-in-storage'] = 2;
    return a.name;
  }, secondToken);
  await teleportTo(page, ARENA, 'battle');
  await page.keyboard.press('KeyV');
  await expect(page.locator('#modal-battle')).toBeVisible();
  await page.locator('[data-btsub="champs"]').first().click();
  await page.locator('#bt-champions [data-champ]').first().click(); // open the row to show its actions
  return name;
}

test('champion frame: connect over USB and send the NFT data read from the chain; no Wi-Fi is asked', async ({ page }) => {
  const chain = { up: true, calls: [] };
  await fakeChain(page, chain);
  await page.addInitScript(installFakeFrame, { fw: 6 });
  const name = await openChampions(page, { secondToken: true });
  await expect(page.locator('#bt-champions [data-frame]')).toBeVisible();

  await page.locator('#bt-champions [data-frame]').click();
  await expect(page.locator('#modal-frame')).toBeVisible();
  await expect(page.locator('#frame-what')).toHaveText(`NFT #1 · ${name}`);
  await expect(page.locator('#modal-frame input')).toHaveCount(0); // no Wi-Fi name or password fields any more
  await expect(page.locator('#frame-note')).toContainText('needs no Wi-Fi');
  await expect(page.locator('#frame-scope')).toBeHidden();
  if (process.env.FRAME_SHOTS) await page.screenshot({ path: `${process.env.FRAME_SHOTS}/frame-1-start.png` });

  // connect: the frame answers (after its restart) and is empty
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toHaveText('Frame connected. It is empty.');
  await expect(page.locator('#frame-go')).toHaveText('Send to frame');
  await expect(page.locator('#frame-scope')).toBeVisible(); // two minted Champions in this save
  if (process.env.FRAME_SHOTS) await page.screenshot({ path: `${process.env.FRAME_SHOTS}/frame-2-connected.png` });

  // the chain cannot be read: nothing is sent, and the frame keeps what it had
  chain.up = false;
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toContainText('Could not read the NFT from the blockchain');
  expect((await page.evaluate(() => window.__frame.sent)).some((l) => l.startsWith('ZT ADD') || l === 'ZT NEW')).toBe(false);

  // send: what goes down the cable is the NFT as it is on chain (the name comes from the chain, not from the save)
  chain.up = true;
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toContainText('On the frame now: #1 Giant Moon Griffin.');
  if (process.env.FRAME_SHOTS) await page.screenshot({ path: `${process.env.FRAME_SHOTS}/frame-3-done.png` });
  let frame = await page.evaluate(() => window.__frame);
  expect(frame.shown).toHaveLength(1);
  const fields = frame.shown[0].split('|');
  expect(fields.slice(0, 8)).toEqual(['1', 'giant_moon_griffin', 'Giant Moon Griffin', 'Mythic', 'Emerald', '10', '1796562178', OWNER]);
  expect(Math.abs(Number(fields[8]) - Date.now() / 1000)).toBeLessThan(120); // when it was sent
  expect(frame.sent.slice(-3)).toEqual(['ZT NEW', `ZT ADD ${frame.shown[0]}`, 'ZT SHOW']);
  expect(frame.sent.some((l) => /ZT SET|ZT GO|ssid|pass=/.test(l))).toBe(false);
  expect(frame.asked).toBe(1); // the port is asked for once
  expect(frame.sent.slice(0, 2)).toEqual(['ZT?', 'ZT?']); // the hello lost in the restart was asked again
  expect(frame.signals).toBe(0); // DTR / RTS are left alone (changing them restarts the board again)
  expect(chain.calls).toContain('0x6352211e'); // ownerOf
  expect(chain.calls).toContain('0x6080d841'); // champion

  // "All my Champions": every minted Champion of this save, in one list
  await page.locator('[data-scope="all"]').click();
  await expect(page.locator('#frame-go')).toHaveText('Send again');
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toContainText('On the frame now: #1 Giant Moon Griffin, #2 Cosmic Dragon.');
  frame = await page.evaluate(() => window.__frame);
  expect(frame.shown.map((c) => c.split('|').slice(0, 5).join('|'))).toEqual(['1|giant_moon_griffin|Giant Moon Griffin|Mythic|Emerald', '2|cosmic_dragon|Cosmic Dragon|Mythic|Rainbow']);

  // Escape closes the frame dialog first; the Battle menu stays
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-frame')).toBeHidden();
  await expect(page.locator('#modal-battle')).toBeVisible();
});

test('champion frame: a frame with the older (Wi-Fi) firmware is told to update, and nothing is sent', async ({ page }) => {
  const chain = { up: true, calls: [] };
  await fakeChain(page, chain);
  await page.addInitScript(installFakeFrame, { fw: 5 });
  await openChampions(page);
  await page.locator('#bt-champions [data-frame]').click();
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toContainText('This frame has older firmware');
  await expect(page.locator('#frame-go')).toHaveText('Connect frame');
  expect((await page.evaluate(() => window.__frame.sent)).every((l) => l === 'ZT?')).toBe(true);
  expect(chain.calls).toEqual([]);
});

test('champion frame: no "To Frame" button where the browser has no Web Serial', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { configurable: true, value: undefined }));
  await openChampions(page);
  await expect(page.locator('#bt-champions [data-copy]', { hasText: 'NFT #1' })).toBeVisible();
  await expect(page.locator('#bt-champions [data-frame]')).toHaveCount(0);
});
