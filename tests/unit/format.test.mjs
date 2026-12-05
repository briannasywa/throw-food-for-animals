// formatNum: short money / Power labels used across the HUD.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGame } from './helpers/env.mjs';

const { formatNum } = await loadGame('hard');

test('below 1000: whole number, rounded down', () => {
  assert.equal(formatNum(0), '0');
  assert.equal(formatNum(7), '7');
  assert.equal(formatNum(0.6), '0');
  assert.equal(formatNum(999), '999');
  assert.equal(formatNum(999.99), '999');
});

test('missing / invalid values show 0', () => {
  assert.equal(formatNum(undefined), '0');
  assert.equal(formatNum(null), '0');
  assert.equal(formatNum(NaN), '0');
  assert.equal(formatNum('abc'), '0');
});

test('one decimal with a unit', () => {
  assert.equal(formatNum(1000), '1.0K');
  assert.equal(formatNum(1500), '1.5K');
  assert.equal(formatNum(12345), '12.3K');
  assert.equal(formatNum(2.5e6), '2.5M');
  assert.equal(formatNum(7.25e9), '7.3B');
  assert.equal(formatNum(1e12), '1.0T');
  assert.equal(formatNum(1e15), '1.0Qa');
  assert.equal(formatNum(1e18), '1.0Qi');
  assert.equal(formatNum(1e21), '1.0Sx');
});

test('rounding up to 1000 moves to the next unit (no "1000.0K")', () => {
  assert.equal(formatNum(999949), '999.9K');
  assert.equal(formatNum(999950), '1.0M');
  assert.equal(formatNum(999999), '1.0M');
  assert.equal(formatNum(999949999), '999.9M');
  assert.equal(formatNum(999999999), '1.0B');
  assert.equal(formatNum(999.96e9), '1.0T');
  assert.equal(formatNum(999.96e12), '1.0Qa');
});

test('every unit boundary is labelled with that unit', () => {
  const units = ['K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx'];
  units.forEach((u, i) => {
    const n = 10 ** (3 * (i + 1));
    assert.equal(formatNum(n), `1.0${u}`, `10^${3 * (i + 1)}`);
    assert.equal(formatNum(n - 1), i === 0 ? '999' : `1.0${u}`, `10^${3 * (i + 1)} - 1`);
    assert.equal(formatNum(n * 999.9), `999.9${u}`);
  });
});

test('beyond the last unit it keeps using Sx (no crash, no undefined)', () => {
  assert.equal(formatNum(1e24), '1000.0Sx');
  assert.doesNotMatch(formatNum(1e30), /undefined|NaN/);
});
