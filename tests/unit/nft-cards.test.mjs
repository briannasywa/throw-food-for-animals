// The pictures of the Champion NFTs (public/nft, made by scripts/make-nft-cards.mjs): one card for every animal and
// mutation, named the way the NFT contract builds the address (imageBaseURI + animalId + "-" + mutation + imageSuffix).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { installBrowserStubs, importSrc } from './helpers/env.mjs';

installBrowserStubs({ search: '?mode=hard' });
const { ZONES, MUTATION_DATA } = await importSrc('gameData.js');
const { cardData, nftImageName, NFT_IMAGE_EXT } = await importSrc('cardData.js');
const { CHAMPION_WINS } = await importSrc('battleRules.js');

const DIR = new URL('../../public/nft/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('../../scripts/nft-cards.json', import.meta.url), 'utf8'));
const all = ZONES.flatMap((z) => z.animals.flatMap((a) => Object.keys(MUTATION_DATA).map((mutation) => ({ id: a.id, mutation }))));
const AGAIN = 'run "npm run nft:cards" and commit public/nft and scripts/nft-cards.json';

test('every animal and mutation has its NFT picture, a 750 x 1050 WebP', () => {
  assert.equal(all.length, 340);
  for (const { id, mutation } of all) {
    const name = nftImageName(id, mutation);
    assert.ok(fs.existsSync(new URL(name, DIR)), `public/nft/${name} is missing: ${AGAIN}`);
    const file = fs.readFileSync(new URL(name, DIR));
    assert.equal(file.subarray(0, 4).toString('latin1'), 'RIFF', name);
    assert.equal(file.subarray(8, 12).toString('latin1'), 'WEBP', name);
    assert.ok(file.length > 15_000 && file.length < 200_000, `${name} is ${file.length} bytes`);
    // lossy WebP with transparency (the card's round corners): "VP8X" header with the canvas size minus one
    assert.equal(file.subarray(12, 16).toString('latin1'), 'VP8X', name);
    assert.deepEqual([file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1], [750, 1050], name);
  }
});

test('the folder holds nothing else', () => {
  const wanted = new Set(all.map((c) => nftImageName(c.id, c.mutation)));
  const extra = fs.readdirSync(DIR).filter((f) => !wanted.has(f));
  assert.deepEqual(extra, []);
});

test('the pictures are not older than the game: what each card prints is what was drawn', () => {
  assert.deepEqual(Object.keys(manifest.cards).sort(), all.map((c) => nftImageName(c.id, c.mutation)).sort(), AGAIN);
  const stale = all.filter(({ id, mutation }) => {
    const hash = createHash('sha256').update(JSON.stringify(cardData({ id, mutation }, { collection: true }))).digest('hex');
    return manifest.cards[nftImageName(id, mutation)] !== hash;
  }).map((c) => nftImageName(c.id, c.mutation));
  assert.deepEqual(stale, [], `${stale.length} NFT picture(s) show old numbers or text: ${AGAIN}`);
});

test('file names are what the contract builds, and safe in a link', () => {
  assert.equal(NFT_IMAGE_EXT, '.webp');
  assert.equal(nftImageName('giant_moon_griffin', 'Emerald'), 'giant_moon_griffin-Emerald.webp');
  for (const { id, mutation } of all) {
    // the contract accepts [A-Za-z0-9 _.-] in these two; a space or a second "-" would break the address
    assert.match(id, /^[a-z0-9_]{1,40}$/);
    assert.match(mutation, /^[A-Za-z]{1,12}$/);
  }
});

test('the NFT picture is the same for every token of an animal: no owner, token number or serial on it', () => {
  const a = cardData({ id: 'cosmic_dragon', mutation: 'Rainbow', uid: 11 }, { collection: true, owner: 'Budi', nftToken: 2, wins: 37 });
  const b = cardData({ id: 'cosmic_dragon', mutation: 'Rainbow', uid: 99 }, { collection: true });
  assert.deepEqual(a, b);
  assert.equal(a.collection, true);
  assert.equal(a.champion, true);
  assert.equal(a.wins, CHAMPION_WINS);
  assert.deepEqual(a.footer, ['Zoo Toss Champion', 'Champion NFT · Base Sepolia']);
  assert.ok(!a.footer.join(' ').includes(a.serial));
  // the card in the game is unchanged: owner, and the token number with the animal's serial
  const own = cardData({ id: 'cosmic_dragon', mutation: 'Rainbow', uid: 11 }, { owner: 'Budi', nftToken: 2, wins: 37 });
  assert.deepEqual(own.footer, ['Owner: Budi', `NFT #2 · Base Sepolia · ${own.serial}`]);
  assert.equal(own.collection, false);
  assert.match(cardData({ id: 'rabbit', uid: 5 }).footer[1], /^Preview · not an NFT · No\. ZT-/);
});
