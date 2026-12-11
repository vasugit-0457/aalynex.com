import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../js/config.js', import.meta.url), 'utf8');
const key = 'users/example/legacy/file.mp4';
const session = (id, token = id + '-token') => ({ user: { id }, access_token: token });
const reply = (downloadUrl = 'https://example.test/signed') => ({ ok: true, json: async () => ({ downloadUrl }) });
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(initial = session('A')) {
  let current = initial, authError = null, listener;
  const calls = [];
  const state = { respond: async () => reply() };
  const window = { _accountSessionEpoch: 1, supabaseClient: { auth: {
    getSession: async () => ({ data: { session: current }, error: authError }),
    onAuthStateChange: cb => { listener = cb; cb('INITIAL_SESSION', current); }
  } } };
  const context = { window, location: { search: '' }, URLSearchParams,
    console: { log() {}, warn() {}, error() {} },
    fetch: async (url, options) => { calls.push(options); return state.respond(url, options); } };
  runInNewContext(source, context);
  return { calls, state, window, get: context.s3GetUrl,
    change(next, event = 'SIGNED_IN') { current = next; listener(event, next); },
    silent(next) { current = next; }, setError(error) { authError = error; } };
}
function delayed(f) {
  let resolve;
  f.state.respond = () => new Promise(r => { resolve = r; });
  return async () => { await tick(); assert.equal(f.calls.length, 1); return resolve; };
}
test('authenticated download uses current token and no-store; never reuses a cached URL', async () => {
  const f = fixture();
  assert.equal(await f.get(key), 'https://example.test/signed');
  f.state.respond = async () => reply('https://example.test/new');
  assert.equal(await f.get(key), 'https://example.test/new');
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].headers.Authorization, 'Bearer A-token');
  assert.equal(f.calls[0].cache, 'no-store');
});
test('logout cannot reuse a previous URL', async () => {
  const f = fixture(); await f.get(key); f.change(null, 'SIGNED_OUT');
  assert.equal(await f.get(key), null); assert.equal(f.calls.length, 1);
});
test('different account requests a new authorization even for the same key', async () => {
  const f = fixture(); await f.get(key); f.change(session('B'));
  f.state.respond = async () => ({ ok: false, status: 403 });
  assert.equal(await f.get(key), null); assert.equal(f.calls[1].headers.Authorization, 'Bearer B-token');
});
test('late response is discarded on logout', async () => {
  const f = fixture(), finish = delayed(f), pending = f.get(key), resolve = await finish();
  f.change(null, 'SIGNED_OUT'); resolve(reply()); assert.equal(await pending, null);
});
test('late response is discarded on account switch', async () => {
  const f = fixture(), finish = delayed(f), pending = f.get(key), resolve = await finish();
  f.change(session('B')); resolve(reply()); assert.equal(await pending, null);
});
test('same-account logout and relogin invalidates old requests', async () => {
  const f = fixture(), finish = delayed(f), pending = f.get(key), resolve = await finish();
  f.change(null, 'SIGNED_OUT'); f.change(session('A')); resolve(reply()); assert.equal(await pending, null);
});
test('application account epoch invalidates before auth signout finishes', async () => {
  const f = fixture(), finish = delayed(f), pending = f.get(key), resolve = await finish();
  ++f.window._accountSessionEpoch; resolve(reply()); assert.equal(await pending, null);
});
test('silent session or token changes are rejected at final session check', async () => {
  for (const next of [session('B'), session('A', 'new-token'), null]) {
    const f = fixture(), finish = delayed(f), pending = f.get(key), resolve = await finish();
    f.silent(next); resolve(reply()); assert.equal(await pending, null);
  }
});
test('account change during response JSON parsing is rejected', async () => {
  const f = fixture(); let resolve; f.state.respond = async () => ({ ok: true, json: () => new Promise(r => { resolve = r; }) });
  const pending = f.get(key); await tick(); f.change(session('B')); resolve({ downloadUrl: 'https://example.test/old' });
  assert.equal(await pending, null);
});
test('missing session, auth error, malformed signer reply and scoped media fail closed', async () => {
  const f = fixture(null); assert.equal(await f.get(key), null);
  f.change(session('A')); f.setError(new Error('auth error')); assert.equal(await f.get(key), null);
  assert.equal(f.calls.length, 0); f.setError(null);
  await assert.rejects(f.get('users/a/projects/p1/final/file.mp4'), /project-scoped verified signer/);
  assert.equal(f.calls.length, 0); f.state.respond = async () => reply(123); assert.equal(await f.get(key), null);
});
