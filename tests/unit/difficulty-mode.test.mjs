// difficulty.js picks the preset from ?mode= (remembered in localStorage). Only real preset names are accepted:
// ?mode=constructor / __proto__ used to be stored and broke the game for good in that browser (D = Object → NaN).
// difficulty.js has no imports, so a cache-busting query re-evaluates it with fresh stubs for every case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, memoryStorage, throwingStorage, importSrc } from './helpers/env.mjs';

const STORE_KEY = 'zootoss-mode';
let n = 0;

/** Evaluate difficulty.js with this query string and storage. */
async function resolve(search, stored = undefined) {
  const storage = memoryStorage(stored === undefined ? {} : { [STORE_KEY]: stored });
  installBrowserStubs({ search, storage });
  const mod = await importSrc('difficulty.js', `case-${n++}`);
  return { ...mod, storage };
}

test('default (nothing chosen) is hard', async () => {
  const { MODE, D, PRESETS, storage } = await resolve('');
  assert.equal(MODE, 'hard');
  assert.equal(D, PRESETS.hard);
  assert.equal(storage.getItem(STORE_KEY), null);
});

test('?mode=easy / ?mode=hard / ?mode=dev / ?mode=demo are used and remembered', async () => {
  const easy = await resolve('?mode=easy');
  assert.equal(easy.MODE, 'easy');
  assert.equal(easy.D, easy.PRESETS.easy);
  assert.equal(easy.storage.getItem(STORE_KEY), 'easy');

  const dev = await resolve('?mode=dev');
  assert.equal(dev.MODE, 'dev');
  assert.equal(dev.D, dev.PRESETS.dev);
  assert.equal(dev.storage.getItem(STORE_KEY), 'dev');

  const demo = await resolve('?mode=demo');
  assert.equal(demo.MODE, 'demo');
  assert.equal(demo.D, demo.PRESETS.demo);
  assert.equal(demo.storage.getItem(STORE_KEY), 'demo');

  const hard = await resolve('?mode=hard', 'easy');
  assert.equal(hard.MODE, 'hard');
  assert.equal(hard.D, hard.PRESETS.hard);
  assert.equal(hard.storage.getItem(STORE_KEY), 'hard');
});

test('the remembered mode is used when the URL has none', async () => {
  const { MODE } = await resolve('?foo=1', 'easy');
  assert.equal(MODE, 'easy');
});

for (const bad of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'prototype', 'EASY', '', 'easy ']) {
  test(`?mode=${JSON.stringify(bad)} falls back to hard and is not stored`, async () => {
    const { MODE, D, PRESETS, storage } = await resolve(`?mode=${encodeURIComponent(bad)}`);
    assert.equal(MODE, 'hard');
    assert.equal(D, PRESETS.hard);
    assert.equal(storage.getItem(STORE_KEY), null);
  });
}

for (const bad of ['constructor', '__proto__', 'toString']) {
  test(`a poisoned stored mode ${JSON.stringify(bad)} (from an old build) recovers to hard`, async () => {
    const { MODE, D, PRESETS } = await resolve('', bad);
    assert.equal(MODE, 'hard');
    assert.equal(D, PRESETS.hard);
  });

  test(`?mode=${bad} does not override a valid remembered mode`, async () => {
    const { MODE } = await resolve(`?mode=${bad}`, 'easy');
    assert.equal(MODE, 'easy');
  });
}

test('blocked storage: still resolves (hard by default, easy from the URL)', async () => {
  installBrowserStubs({ search: '', storage: throwingStorage() });
  assert.equal((await importSrc('difficulty.js', `case-${n++}`)).MODE, 'hard');
  installBrowserStubs({ search: '?mode=constructor', storage: throwingStorage() });
  assert.equal((await importSrc('difficulty.js', `case-${n++}`)).MODE, 'hard');
  installBrowserStubs({ search: '?mode=easy', storage: throwingStorage() });
  assert.equal((await importSrc('difficulty.js', `case-${n++}`)).MODE, 'easy');
});

test('both presets define the same settings, all numbers valid', async () => {
  const { PRESETS } = await resolve('');
  const keys = (p) => Object.keys(p).sort();
  assert.deepEqual(keys(PRESETS.easy), keys(PRESETS.hard));
  for (const [mode, p] of Object.entries(PRESETS)) {
    for (const [k, v] of Object.entries(p)) {
      if (v === null || typeof v === 'string') continue;
      if (Array.isArray(v)) { v.forEach(x => assert.ok(Number.isFinite(x), `${mode}.${k}`)); continue; }
      if (typeof v === 'object') { Object.values(v).forEach(x => assert.ok(Number.isFinite(x) && x >= 0, `${mode}.${k}`)); continue; }
      assert.equal(typeof v, 'number', `${mode}.${k}`);
      assert.ok(!Number.isNaN(v) && v >= 0, `${mode}.${k} = ${v}`);
    }
  }
});
