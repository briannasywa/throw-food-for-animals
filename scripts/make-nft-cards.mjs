// Makes the pictures of the Champion NFTs: public/nft/<animalId>-<Mutation>.webp, one for every animal and mutation.
//
// A Champion NFT's picture is the animal's card from the game. The NFT contract (ZooTossChampions, contracts repo)
// builds the picture's address from what a token stores: imageBaseURI + animalId + "-" + mutation + imageSuffix.
// So wallets and block explorers load these files straight from the game's site; nothing is drawn on a server.
//
// The cards are drawn by the game's own code (src/animalCard.js) in a headless browser, so they are the cards
// players see in the game. Run this again whenever the cards change (the unit test nft-cards.test.mjs says when):
//
//   npm run nft:cards            only the cards whose printed data changed, or whose file is missing
//   npm run nft:cards -- --all   every card (after a change to how cards are drawn, or to an animal's model)
//
// Options: --only <name,name>  just these (e.g. rabbit-Normal,cosmic_dragon-Rainbow)
//          --out <dir>         write somewhere else, and leave the manifest alone (for a look before committing)
//          --quality <0..1>    WebP quality (default 0.85)
// It needs the internet once (the game's fonts come from Google Fonts) and Chrome or Playwright's Chromium.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(root, 'scripts/nft-cards.json');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const outDir = path.resolve(root, value('--out', 'public/nft'));
const official = !args.includes('--out');
const quality = Number(value('--quality', '0.85'));
const only = value('--only', '').split(',').filter(Boolean);

// the same fonts the game page loads
const fontLinks = (fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<link[^>]+fonts\.g[^>]+>/g) || []).join('\n');
if (!/Luckiest\+Guy/.test(fontLinks)) throw new Error('index.html no longer links the game fonts: update this script');

const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 5196, strictPort: false } });
await server.listen();
const base = server.resolvedUrls.local[0];
const gpu = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']; // as in playwright.config.mjs
const browser = await chromium.launch({ channel: 'chrome', args: gpu }).catch(() => chromium.launch({ args: gpu }));

try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  // an empty page of the game's own site: only the fonts, then the card code is imported into it
  await page.route('**/__nft-cards.html*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head><meta charset="utf-8">${fontLinks}</head><body></body></html>`,
  }));

  /** Open the page and get the list of cards with the hash of what each one prints. */
  async function open() {
    await page.goto(`${base}__nft-cards.html?mode=hard`);
    return page.evaluate(async () => {
      const [{ ZONES, MUTATION_DATA }, { cardData, nftImageName }] = await Promise.all([import('/src/gameData.js'), import('/src/cardData.js')]);
      window.card = await import('/src/animalCard.js');
      await Promise.all(['40px "Luckiest Guy"', '500 19px "Fredoka"', '600 24px "Fredoka"'].map((f) => document.fonts.load(f)));
      const loaded = (family) => [...document.fonts].some((f) => f.family.replace(/["']/g, '') === family && f.status === 'loaded');
      if (!loaded('Luckiest Guy') || !loaded('Fredoka')) throw new Error('the game fonts did not load (no internet?)');
      const list = [];
      for (const zone of ZONES) for (const animal of zone.animals) for (const mutation of Object.keys(MUTATION_DATA)) {
        const text = JSON.stringify(cardData({ id: animal.id, mutation }, { collection: true }));
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
        list.push({ name: nftImageName(animal.id, mutation), id: animal.id, mutation, hash });
      }
      return list;
    });
  }
  // The first visit can make Vite prepare a dependency and reload the page: try again once.
  const cards = await open().catch(() => open());

  const before = official && fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).cards : {};
  const todo = cards.filter((c) => {
    if (only.length) return only.includes(c.name.replace(/\.[a-z]+$/, ''));
    return flag('--all') || before[c.name] !== c.hash || !fs.existsSync(path.join(outDir, c.name));
  });
  console.log(`${cards.length} cards, ${todo.length} to draw → ${path.relative(root, outDir)}`);

  fs.mkdirSync(outDir, { recursive: true });
  let bytes = 0;
  for (const [i, c] of todo.entries()) {
    const b64 = await page.evaluate(async ({ id, mutation, quality }) => {
      const canvas = await window.card.drawAnimalCard({ id, mutation }, { collection: true });
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (!blob || blob.type !== 'image/webp') throw new Error('this browser cannot write WebP');
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let k = 0; k < buf.length; k += 0x8000) s += String.fromCharCode(...buf.subarray(k, k + 0x8000));
      return btoa(s);
    }, { id: c.id, mutation: c.mutation, quality });
    const file = Buffer.from(b64, 'base64');
    fs.writeFileSync(path.join(outDir, c.name), file);
    bytes += file.length;
    if ((i + 1) % 20 === 0 || i + 1 === todo.length) console.log(`  ${i + 1}/${todo.length}  ${c.name}  (${(bytes / 1024 / 1024).toFixed(1)} MB so far)`);
  }

  if (official && !only.length) {
    // files of animals or mutations that no longer exist
    const names = new Set(cards.map((c) => c.name));
    for (const f of fs.readdirSync(outDir)) if (f.endsWith('.webp') && !names.has(f)) { fs.rmSync(path.join(outDir, f)); console.log(`  removed ${f}`); }
    const manifest = {
      about: 'Written by scripts/make-nft-cards.mjs: the hash of what each NFT card prints. tests/unit/nft-cards.test.mjs fails when a card in public/nft is older than the game.',
      cards: Object.fromEntries(cards.map((c) => [c.name, c.hash])),
    };
    fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 1)}\n`);
    console.log(`manifest → ${path.relative(root, MANIFEST)}`);
  }
} finally {
  await browser.close();
  await server.close();
}
