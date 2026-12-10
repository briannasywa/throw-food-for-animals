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

  // not an NFT yet: the card is a preview, it cannot be saved
  await page.locator('#plot-animals-list [data-cardview]').first().click();
  await expect(page.locator('#modal-card')).toBeVisible();
  await expect(page.locator('#card-img')).toHaveAttribute('src', /^blob:/, { timeout: 60_000 });
  await expect(page.locator('#card-note')).toBeVisible();
  await expect(page.locator('#card-save')).toBeHidden();
  await expect(page.locator('#card-mode')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-card')).toBeHidden();

  // a minted NFT: save the card, then switch to the 1:1 profile picture and save that too
  await page.evaluate(() => { const s = window.__zt.state; s.nftTokens[s.inventory[0].uid] = 7; });
  await page.locator('#plot-animals-list [data-cardview]').first().click();
  await expect(page.locator('#card-img')).toHaveAttribute('src', /^blob:/, { timeout: 60_000 });
  await expect(page.locator('#card-save')).toBeEnabled();
  const size = await page.locator('#card-img').evaluate((img) => [img.naturalWidth, img.naturalHeight]);
  expect(size).toEqual([750, 1050]);

  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#card-save').click()]);
  expect(download.suggestedFilename()).toMatch(/^zoo-toss-[a-z0-9-]+-zt-[0-9a-z]{3}-[0-9a-z]{4}\.png$/);
  const file = await download.path();
  expect(fs.readFileSync(file).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a'); // PNG signature

  await page.locator('[data-cardmode="pfp"]').click();
  await expect(page.locator('#card-save')).toHaveText('Save image', { timeout: 60_000 });
  await expect(page.locator('#card-save')).toBeEnabled();
  expect(await page.locator('#card-img').evaluate((img) => [img.naturalWidth, img.naturalHeight])).toEqual([1080, 1080]);
  const [pfp] = await Promise.all([page.waitForEvent('download'), page.locator('#card-save').click()]);
  expect(pfp.suggestedFilename()).toMatch(/-pfp\.png$/);

  // Escape closes the card first; the Pen stays open behind it
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-card')).toBeHidden();
  await expect(page.locator('#modal-plot')).toBeVisible();
});

// The picture of a Champion NFT (since 0.35.0) is the animal's card as a file of the game's site: the NFT contract
// builds its address as <site>/nft/<animalId>-<Mutation>.webp. Wallets and block explorers load it from there.
test('Champion NFT picture: the card file is served, and it is the card the game draws', async ({ page, request }) => {
  const res = await request.get('/nft/giant_moon_griffin-Emerald.webp');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('image/webp');
  expect((await request.get('/nft/not_an_animal-Emerald.webp')).headers()['content-type']).not.toBe('image/webp');

  await openGame(page, { onboarded: true });
  // How far the file is from the card drawn now, and from another animal's card. Only the picture window is
  // compared (the animal on its backdrop): the tests have no Google Fonts, so the text around it is in another font.
  // Both pictures are made 10 times smaller (each cell the average of 10 x 10 pixels); the distance is the average
  // difference per colour value (0-255). The same card is about 1 apart (WebP), another animal more than 20.
  const seen = await page.evaluate(async () => {
    const card = await import('/src/animalCard.js');
    const W = 750, H = 1050, CELL = 10;
    const WINDOW = { x0: 70, y0: 180, x1: 680, y1: 580 }; // inside the picture window of src/animalCard.js, above the rarity ribbon
    const small = (source) => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(source, 0, 0, W, H);
      const { data } = ctx.getImageData(0, 0, W, H);
      const cols = (WINDOW.x1 - WINDOW.x0) / CELL, rows = (WINDOW.y1 - WINDOW.y0) / CELL;
      const out = new Float32Array(cols * rows * 3);
      for (let y = WINDOW.y0; y < WINDOW.y1; y++) for (let x = WINDOW.x0; x < WINDOW.x1; x++) {
        const from = (y * W + x) * 4, to = (Math.floor((y - WINDOW.y0) / CELL) * cols + Math.floor((x - WINDOW.x0) / CELL)) * 3;
        out[to] += data[from]; out[to + 1] += data[from + 1]; out[to + 2] += data[from + 2];
      }
      return out.map((v) => v / (CELL * CELL));
    };
    const apart = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
    const file = new Image();
    file.src = '/nft/giant_moon_griffin-Emerald.webp';
    await file.decode();
    const drawn = await card.drawAnimalCard({ id: 'giant_moon_griffin', mutation: 'Emerald' }, { collection: true });
    const other = await card.drawAnimalCard({ id: 'rabbit', mutation: 'Normal' }, { collection: true });
    const cells = small(file);
    return { size: [file.naturalWidth, file.naturalHeight], same: apart(cells, small(drawn)), other: apart(cells, small(other)) };
  });
  expect(seen.size).toEqual([750, 1050]);
  expect(seen.same, 'the NFT picture is not the card the game draws now: run "npm run nft:cards -- --all"').toBeLessThan(4);
  expect(seen.other).toBeGreaterThan(15);
});
