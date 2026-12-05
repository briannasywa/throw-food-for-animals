// Vercel Function api/game.js: identitas wallet & konfigurasi.
import { test } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.VITE_PUBLIC_SUPABASE_URL;
delete process.env.GAME_STORE;
const { web3AddressOf, POST, GET } = await import(new URL('../../api/game.js', import.meta.url).href);

const ADDR = '0xAbC0000000000000000000000000000000000001';

test('wallet address comes only from the Web3 identity, never from user_metadata', () => {
  // user_metadata can be changed by the player (auth.updateUser)
  assert.equal(web3AddressOf({ user_metadata: { address: ADDR }, identities: [] }), null);
  assert.equal(web3AddressOf({ user_metadata: { address: ADDR }, identities: [{ provider: 'google', identity_data: { sub: ADDR } }] }), null);
  assert.equal(web3AddressOf({ identities: [{ provider: 'web3', identity_data: { sub: `web3:ethereum:${ADDR}` } }] }), ADDR.toLowerCase());
  assert.equal(web3AddressOf({ identities: [{ provider: 'web3', provider_id: `web3:ethereum:${ADDR}`, identity_data: {} }] }), ADDR.toLowerCase());
  assert.equal(web3AddressOf(null), null);
});

test('without server settings the function answers 503 (never runs unprotected)', async () => {
  const req = () => new Request('http://x/api/game', { method: 'POST', headers: { authorization: 'Bearer x' }, body: '{"action":"sync"}' });
  assert.equal((await POST(req())).status, 503);
  assert.equal((await GET(new Request('http://x/api/game'))).status, 503);
});
