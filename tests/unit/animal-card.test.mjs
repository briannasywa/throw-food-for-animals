// Kartu hewan (src/cardData.js): data yang dicetak di kartu. Gambarnya sendiri diuji di browser (tests/e2e/cards.spec.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, importSrc } from './helpers/env.mjs';

installBrowserStubs({ search: '?mode=hard' });
const { cardData, cardSerial, cardFileName, RARITY_STYLE } = await importSrc('cardData.js');
const { fighterOf, CHAMPION_WINS } = await importSrc('battleRules.js');

test('a card shows the same numbers as the battle', () => {
  const animal = { id: 'golden_retriever', mutation: 'Gold', uid: 77 };
  const d = cardData(animal, { wins: 3, owner: 'Budi' });
  const f = fighterOf(animal);
  assert.equal(d.name, 'Golden Retriever');
  assert.equal(d.mutation, 'Gold');
  assert.deepEqual([d.hp, d.atk, d.spd], [f.maxHp, f.atk, f.spd]);
  assert.equal(d.element, f.element);
  assert.equal(d.moves.length, 2);
  assert.ok(RARITY_STYLE[d.rarity]);
  assert.equal(d.owner, 'Budi');
  assert.equal(d.champion, false);
});

test('champion from the battle threshold; NFT number only when minted', () => {
  const a = { id: 'rabbit', mutation: 'Normal', uid: 5 };
  assert.equal(cardData(a, { wins: CHAMPION_WINS - 1 }).champion, false);
  assert.equal(cardData(a, { wins: CHAMPION_WINS }).champion, true);
  assert.equal(cardData(a, {}).nftToken, null);
  assert.equal(cardData(a, { nftToken: 4 }).nftToken, 4);
});

test('a missing name falls back to "Zookeeper"; bad input is safe', () => {
  assert.equal(cardData({ id: 'rabbit', uid: 1 }, { owner: '   ' }).owner, 'Zookeeper');
  assert.equal(cardData({ id: 'rabbit', uid: 1 }, { wins: -3 }).wins, 0);
  assert.equal(cardData({ id: 'rabbit', uid: 1, mutation: 'Hacked' }).mutation, 'Normal');
  assert.equal(cardData({ id: 'not_an_animal', uid: 1 }), null);
});

test('every animal gets its own fixed serial number and a safe file name', () => {
  assert.match(cardSerial(12345), /^ZT-[0-9A-Z]{3}-[0-9A-Z]{4}$/);
  assert.equal(cardSerial(12345), cardSerial(12345));
  assert.notEqual(cardSerial(12345), cardSerial(12346));
  const d = cardData({ id: 'giant_farm_turkey', mutation: 'Emerald', uid: 9 });
  assert.match(cardFileName(d), /^zoo-toss-giant-farm-turkey-zt-[0-9a-z]{3}-[0-9a-z]{4}\.png$/);
});
