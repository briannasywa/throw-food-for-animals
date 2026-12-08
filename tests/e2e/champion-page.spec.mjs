// Champion page (since 0.30.0): the game opened with ?champion=N shows that Champion NFT's card, read from the chain
// by the server. Here the server's answer is replaced, so the test needs no network.
import { test, expect, waitForGame, ONBOARDED_KEY } from './fixtures.mjs';

const OWNER = '0x40a97dfada59f8a4099c5be00fdfd831a3809df2';

async function open(page, query, answer) {
  await page.route('**/api/champion?**', (route) => route.fulfill(answer));
  await page.addInitScript((key) => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } }, ONBOARDED_KEY);
  await page.goto(`/${query}`);
  await waitForGame(page);
}

test('champion page: the link opens the card of that NFT, with its owner and a BaseScan link', async ({ page }) => {
  await open(page, '?champion=1', { status: 200, contentType: 'application/json', body: JSON.stringify({ champion: { id: 1, animalId: 'giant_moon_griffin', name: 'Giant Moon Griffin', rarity: 'Mythic', mutation: 'Emerald', wins: 10, mintedAt: 1796562178, owner: OWNER } }) });
  await expect(page.locator('#modal-card')).toBeVisible();
  await expect(page.locator('#card-img')).toHaveAttribute('src', /^blob:/, { timeout: 60_000 });
  await expect(page.locator('#card-caption-text')).toHaveText('Champion NFT #1 · owned by 0x40a9…9df2 · minted 6 Dec 2026');
  for (const sel of ['#card-link', '#card-save', '#card-close']) await expect(page.locator(sel), `${sel} is on screen`).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#card-link')).toHaveAttribute('href', /sepolia\.basescan\.org\/nft\/0x[0-9a-fA-F]{40}\/1$/);
  await expect(page.locator('#card-save')).toBeEnabled();
  expect(new URL(page.url()).searchParams.has('champion'), 'the address is tidied, so a reload does not reopen it').toBe(false);
  // closing it leaves the normal game; the player's own cards carry no NFT caption
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-card')).toBeHidden();
});

test('champion page: an NFT that does not exist says so; a made-up number is ignored', async ({ page, pageErrors }) => {
  await open(page, '?champion=7', { status: 404, contentType: 'application/json', body: '{"error":"not_found"}' });
  await expect(page.locator('#zt-notice')).toContainText('THERE IS NO CHAMPION NFT #7');
  await expect(page.locator('#modal-card')).toBeHidden();
  // the browser logs the 404 as a failed resource: expected here
  const keep = pageErrors.filter((e) => !(e.includes('Failed to load resource') && e.includes('404')));
  pageErrors.splice(0, pageErrors.length, ...keep);

  let asked = 0;
  await page.route('**/api/champion?**', (route) => { asked++; return route.fulfill({ status: 200, body: '{}' }); });
  await page.goto('/?champion=abc');
  await waitForGame(page);
  await expect(page.locator('#modal-card')).toBeHidden();
  expect(asked).toBe(0);
});
