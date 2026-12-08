// Deployment settings that the game depends on (vercel.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));

test('the game server runs in Singapore, next to the database', () => {
  // Every action calls the database two or three times. With the function in Vercel's default region (iad1,
  // Washington) and the Supabase project on the Singapore side, a throw took 0.9-2.0 s (measured 2026-12-06).
  // If the Supabase project moves, change this region with it (docs/operations.md, "Region").
  assert.deepEqual(vercel.regions, ['sin1']);
});

test('API answers are never cached', () => {
  const api = vercel.headers.find((h) => h.source === '/api/(.*)');
  assert.ok(api?.headers.some((h) => h.key === 'Cache-Control' && h.value === 'no-store'));
});

test('the page may use Web Serial (Champion Frame), and no other device access', () => {
  const all = vercel.headers.find((h) => h.source === '/(.*)');
  const policy = all.headers.find((h) => h.key === 'Permissions-Policy').value;
  assert.match(policy, /serial=\(self\)/, 'needed for sending a Champion to a frame over USB');
  for (const off of ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'hid', 'bluetooth']) assert.match(policy, new RegExp(`${off}=\\(\\)`), off);
});
