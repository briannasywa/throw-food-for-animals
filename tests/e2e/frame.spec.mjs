// Champion Frame (since 0.31.0): a minted Champion can be sent to an ESP32 frame from the Champions menu, over
// Web Serial. Here the browser's serial port is replaced by a stand-in that answers like the frame's firmware.
import { test, expect, openGame, throwUntilCatch, teleportTo, ARENA } from './fixtures.mjs';

/** Runs in the page before the game: navigator.serial hands out a pretend frame that has no Wi-Fi yet. */
function installFakeFrame() {
  const enc = new TextEncoder(), dec = new TextDecoder();
  window.__frame = { sent: [], asked: 0, signals: 0 };
  function fakePort() {
    const cfg = { ssid: '', pass: '', wallet: '', token: 0 };
    let ctrl, buf = '', restarted = false;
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
        return say('ZT BOOT fw=3');
      }
      if (line === 'ZT?') return say(`ZT INFO fw=3 ssid=${cfg.ssid || '-'} wallet=${cfg.wallet || '-'} token=${cfg.token} cards=0 wifi=off`);
      if (line.startsWith('ZT SET ')) {
        const eq = line.indexOf('=');
        cfg[line.slice(7, eq)] = line.slice(eq + 1);
        return say(`ZT OK ${line.slice(7, eq)}`);
      }
      if (line === 'ZT GO') {
        say('[frame] Joining Wi-Fi...');
        if (cfg.pass !== 'secret12') return say('ZT FAIL wifi-join');
        say('[chain] #1 Giant Moon Griffin (Mythic, Emerald), 10 wins');
        say('ZT CARD 1|Giant Moon Griffin|Mythic|Emerald|10|0x40a97dfada59f8a4099c5be00fdfd831a3809df2');
        return say('ZT DONE cards=1');
      }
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

test('champion frame: connect over USB, set Wi-Fi, send a minted Champion from the Champions menu', async ({ page }) => {
  await page.addInitScript(installFakeFrame);
  await openGame(page, { onboarded: true });
  await throwUntilCatch(page);
  await page.keyboard.press('Escape');
  // make the caught animal a minted Champion (in the real game: 10 ranked wins, then Mint NFT)
  const name = await page.evaluate(() => {
    const s = window.__zt.state, a = s.inventory[0];
    s.animalWins[a.uid] = 10;
    s.nftTokens[a.uid] = 1;
    return a.name;
  });
  await teleportTo(page, ARENA, 'battle');
  await page.keyboard.press('KeyV');
  await expect(page.locator('#modal-battle')).toBeVisible();
  await page.locator('[data-btsub="champs"]').first().click();
  await page.locator('#bt-champions [data-champ]').first().click(); // open the row to show its actions
  await expect(page.locator('#bt-champions [data-frame]')).toBeVisible();

  await page.locator('#bt-champions [data-frame]').click();
  await expect(page.locator('#modal-frame')).toBeVisible();
  await expect(page.locator('#frame-what')).toHaveText(`NFT #1 · ${name}`);
  await expect(page.locator('#frame-wifi')).toBeHidden();
  if (process.env.FRAME_SHOTS) await page.screenshot({ path: `${process.env.FRAME_SHOTS}/frame-1-start.png` });

  // connect: the frame answers and says it has no Wi-Fi yet
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toContainText('It has no Wi-Fi yet');
  await expect(page.locator('#frame-wifi')).toBeVisible();
  await expect(page.locator('#frame-go')).toHaveText('Send to frame');
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toHaveText('Fill in the Wi-Fi name first.');

  // a wrong password comes back as a clear message, and the fields stay
  await page.locator('#frame-ssid').fill('home wifi');
  await page.locator('#frame-pass').fill('wrong-pass');
  if (process.env.FRAME_SHOTS) await page.screenshot({ path: `${process.env.FRAME_SHOTS}/frame-2-wifi.png` });
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toContainText('could not join the Wi-Fi');
  await expect(page.locator('#frame-pass')).toHaveValue(''); // the password is not kept on the page

  await page.locator('#frame-pass').fill('secret12');
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toHaveText('On the frame now: #1 Giant Moon Griffin.');
  await expect(page.locator('#frame-wifi')).toBeHidden();
  if (process.env.FRAME_SHOTS) await page.screenshot({ path: `${process.env.FRAME_SHOTS}/frame-3-done.png` });

  const sent = await page.evaluate(() => window.__frame.sent);
  expect(sent).toContain('ZT SET token=1');
  expect(sent).toContain('ZT SET ssid=home wifi');
  expect(sent.at(-1)).toBe('ZT GO');
  expect(await page.evaluate(() => window.__frame.asked)).toBe(1); // the port is asked for once
  expect(sent.slice(0, 2)).toEqual(['ZT?', 'ZT?']); // the hello lost in the restart was asked again
  expect(await page.evaluate(() => window.__frame.signals)).toBe(0); // DTR / RTS are left alone (changing them restarts the board again)

  // "All my Champions" needs a signed-in wallet; without one the single token is sent again
  await page.locator('[data-scope="all"]').click();
  await page.locator('#frame-go').click();
  await expect(page.locator('#frame-status')).toHaveText('On the frame now: #1 Giant Moon Griffin.');

  // Escape closes the frame dialog first; the Battle menu stays
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-frame')).toBeHidden();
  await expect(page.locator('#modal-battle')).toBeVisible();
});

test('champion frame: no "To Frame" button where the browser has no Web Serial', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { configurable: true, value: undefined }));
  await openGame(page, { onboarded: true });
  await throwUntilCatch(page);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const s = window.__zt.state, a = s.inventory[0]; s.animalWins[a.uid] = 10; s.nftTokens[a.uid] = 1; });
  await teleportTo(page, ARENA, 'battle');
  await page.keyboard.press('KeyV');
  await page.locator('[data-btsub="champs"]').first().click();
  await page.locator('#bt-champions [data-champ]').first().click();
  await expect(page.locator('#bt-champions [data-copy]', { hasText: 'NFT #1' })).toBeVisible();
  await expect(page.locator('#bt-champions [data-frame]')).toHaveCount(0);
});
