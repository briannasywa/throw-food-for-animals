// api/game.js → supabaseStore: the calls the game server makes to Supabase, with a fake client and a fake fetch.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

const PUBLIC_KEY = `sb_publishable_${'y'.repeat(30)}`;
process.env.SUPABASE_URL = 'https://proj.supabase.co';
process.env.SUPABASE_SECRET_KEY = `sb_secret_${'x'.repeat(30)}`;
process.env.VITE_PUBLIC_SUPABASE_PUBLISHABLE_KEY = PUBLIC_KEY;
delete process.env.SUPABASE_PUBLISHABLE_KEY;
delete process.env.GAME_STORE;
// a module instance of its own: the other tests import api/game.js without these settings
const { supabaseStore, ROOM_POKE_EVENT } = await import(`${new URL('../../api/game.js', import.meta.url).href}?store-test`);

/** A stand-in for the supabase-js query builder: records the chained calls, answers with `answer(call)`. */
function fakeAdmin(answer) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, ops: [] };
      calls.push(call);
      const b = new Proxy({}, {
        get(_, prop) {
          if (prop === 'then') return (ok, bad) => Promise.resolve(answer(call)).then(ok, bad);
          return (...args) => { call.ops.push([prop, ...args]); return b; };
        },
      });
      return b;
    },
  };
}
const has = (call, ...op) => call.ops.some((o) => JSON.stringify(o) === JSON.stringify(op));

describe('saves: one write that also reports the new row version', () => {
  test('update: only if the row still has the version that was loaded; answers with the new version', async () => {
    const admin = fakeAdmin(() => ({ data: [{ updated_at: '2026-12-06T10:00:01.5+00:00' }], error: null }));
    const out = await supabaseStore(admin).save('u1', 'hard', { money: 5 }, '2026-12-06T10:00:00.25+00:00');
    assert.deepEqual(out, { version: '2026-12-06T10:00:01.5+00:00' });
    const [call] = admin.calls;
    assert.equal(call.table, 'saves');
    assert.ok(has(call, 'update', { data: { money: 5 } }));
    assert.ok(has(call, 'eq', 'user_id', 'u1') && has(call, 'eq', 'mode', 'hard'));
    assert.ok(has(call, 'eq', 'updated_at', '2026-12-06T10:00:00.25+00:00'), 'guarded by the loaded version');
    assert.ok(has(call, 'select', 'updated_at'), 'asks for the new version in the same call');
  });

  test('update: no row matched = somebody else wrote first', async () => {
    const admin = fakeAdmin(() => ({ data: [], error: null }));
    assert.equal(await supabaseStore(admin).save('u1', 'hard', {}, 'v1'), 'conflict');
  });

  test('insert: a new player gets a row and its version; an existing row is a conflict', async () => {
    const fresh = fakeAdmin(() => ({ data: { updated_at: 'v1' }, error: null }));
    assert.deepEqual(await supabaseStore(fresh).save('u1', 'hard', { a: 1 }, null), { version: 'v1' });
    assert.ok(has(fresh.calls[0], 'insert', { user_id: 'u1', mode: 'hard', data: { a: 1 } }));
    assert.ok(has(fresh.calls[0], 'select', 'updated_at'));
    const taken = fakeAdmin(() => ({ data: null, error: { code: '23505' } }));
    assert.equal(await supabaseStore(taken).save('u1', 'hard', {}, null), 'conflict');
  });

  test('a database error is thrown, not swallowed', async () => {
    const admin = fakeAdmin(() => ({ data: null, error: new Error('db down') }));
    await assert.rejects(() => supabaseStore(admin).save('u1', 'hard', {}, 'v1'), /db down/);
  });
});

describe('room pokes go out as a Realtime broadcast over REST', () => {
  const realFetch = globalThis.fetch;
  test('one POST with the public key; no room content beyond the given payload', async (t) => {
    const seen = [];
    globalThis.fetch = async (url, init) => { seen.push({ url, init }); return new Response(null, { status: 202 }); };
    t.after(() => { globalThis.fetch = realFetch; });
    await supabaseStore(fakeAdmin(() => ({}))).roomNotify('zt-room-abc', { seq: 3, n: 1, s: 'playing', by: 0 });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, 'https://proj.supabase.co/realtime/v1/api/broadcast');
    assert.equal(seen[0].init.method, 'POST');
    assert.equal(seen[0].init.headers.apikey, PUBLIC_KEY, 'the public key is enough for a public channel');
    assert.equal(seen[0].init.headers.authorization, `Bearer ${PUBLIC_KEY}`);
    assert.deepEqual(JSON.parse(seen[0].init.body), {
      messages: [{ topic: 'zt-room-abc', event: ROOM_POKE_EVENT, payload: { seq: 3, n: 1, s: 'playing', by: 0 } }],
    });
    assert.ok(seen[0].init.signal, 'time-limited');
  });

  test('a refused broadcast is an error (the room server then tells browsers not to rely on pokes)', async (t) => {
    globalThis.fetch = async () => new Response('{}', { status: 401 });
    t.after(() => { globalThis.fetch = realFetch; });
    await assert.rejects(() => supabaseStore(fakeAdmin(() => ({}))).roomNotify('t', {}), /realtime broadcast 401/);
  });
});
