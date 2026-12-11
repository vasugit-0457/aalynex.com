import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const utils = readFileSync(new URL('../js/utils.js', import.meta.url), 'utf8');
const freelancer = readFileSync(new URL('../js/freelancer.js', import.meta.url), 'utf8');
const section = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i); return s.slice(i, j); };
const source = section(utils, '// Resume locators', '// Public freelancer leaderboard metrics') + section(freelancer, '// Resume mutations', 'async function addSkill(s)');
const owner = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', creator = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const base = 'https://example.supabase.co', path = owner + '/123.pdf', legacy = base + '/storage/v1/object/public/resumes/' + path;
function fixture(actor = owner, role = 'freelancer', shared = false) {
  const CU = { id: actor, role, resume_url: legacy, resume_shared_with_creators: shared };
  const profile = { id: owner, role: 'freelancer', resume_url: legacy, resume_shared_with_creators: shared };
  const state = { signed: [], opened: [], closed: 0, updates: [], uploads: [], saves: 0, toasts: [], failSave: false, failSign: false, sessionId: actor, signHook() {} };
  const window = { _accountSessionEpoch: 1, open: () => ({ opener: {}, location: { replace: url => state.opened.push(url) }, close: () => state.closed++ }) };
  const supaClient = { auth: { getSession: async () => ({ data: { session: { user: { id: state.sessionId } } } }) }, from() {
    let payload, filters = {};
    return { select() { return this; }, eq(k, v) { filters[k] = v; return this; }, update(v) { payload = v; state.updates.push({ payload, filters }); return this; }, async single() { return payload ? state.failSave ? { error: new Error('failed') } : { data: { id: actor, ...payload } } : { data: profile }; } };
  }, storage: { from(bucket) { assert.equal(bucket, 'resumes'); return { async createSignedUrl(p, seconds) { state.signed.push({ p, seconds }); state.signHook(); return state.failSign ? { error: new Error('denied') } : { data: { signedUrl: base + '/storage/v1/object/sign/resumes/' + p + '?token=test' } }; }, async upload(p, file, options) { state.uploads.push({ p, options }); return {}; } }; } } };
  const context = { URL, SUPABASE_URL: base, CU, window, supaClient, crypto: { randomUUID: () => 'cccccccc-cccc-cccc-cccc-cccccccccccc' }, DB: { setCurrentUser: () => state.saves++ }, showToast: msg => state.toasts.push(msg), renderF() {} };
  runInNewContext(source, context);
  return { ...context, profile, state };
}
const pdf = (header = '%PDF-', name = 'resume.pdf') => ({ files: [{ name, type: 'application/pdf', slice: () => ({ text: async () => header }) }] });
test('accepts legacy and raw same-owner locators', () => { const f = fixture(); assert.equal(f.axResumeObjectPath(legacy, owner), path); assert.equal(f.axResumeObjectPath(path, owner), path); });
test('rejects external, wrong-owner, traversal and signed/query locators', () => { const f = fixture(); for (const value of ['https://evil.example/storage/v1/object/public/resumes/' + path, owner + '/../123.pdf', legacy + '?token=x', base + '/storage/v1/object/sign/resumes/' + path, owner + '/abc%2fdef.pdf']) assert.equal(f.axResumeObjectPath(value, owner), null); assert.equal(f.axResumeObjectPath(path, creator), null); });
test('owner can view own unshared resume through short-lived signer', async () => { const f = fixture(); await f.axOpenResume(owner); assert.equal(f.state.signed.length, 1); assert.equal(f.state.signed[0].seconds, 60); assert.equal(f.state.signed[0].p, path); assert.equal(f.state.opened.length, 1); });
test('creator denied before consent', async () => { const f = fixture(creator, 'creator'); await f.axOpenResume(owner); assert.equal(f.state.signed.length, 0); assert.equal(f.state.closed, 1); });
test('creator can view opted-in resume', async () => { const f = fixture(creator, 'creator', true); await f.axOpenResume(owner); assert.equal(f.state.opened.length, 1); });
test('other freelancer denied even when sharing enabled', async () => { const f = fixture(creator, 'freelancer', true); await f.axOpenResume(owner); assert.equal(f.state.signed.length, 0); });
test('signer rejection and account change fail closed', async () => { for (const mode of ['reject', 'switch']) { const f = fixture(); if (mode === 'reject') f.state.failSign = true; else f.state.signHook = () => f.window._accountSessionEpoch++; await f.axOpenResume(owner); assert.equal(f.state.opened.length, 0); assert.equal(f.state.closed, 1); } });
test('sharing saved only for current owner and file', async () => { const f = fixture(); await f.axSaveResumeSharing(true); assert.equal(f.state.updates[0].filters.id, owner); assert.equal(f.state.updates[0].filters.resume_url, legacy); assert.equal(f.CU.resume_shared_with_creators, true); assert.equal(f.state.saves, 1); });
test('failed sharing save does not change local consent', async () => { const f = fixture(); f.state.failSave = true; await f.axSaveResumeSharing(true); assert.equal(f.CU.resume_shared_with_creators, false); assert.equal(f.state.saves, 0); });
test('replacement uploads unique PDF and resets sharing', async () => { const f = fixture(owner, 'freelancer', true); await f.uploadResume(pdf()); assert.equal(f.state.uploads.length, 1); assert.equal(f.state.uploads[0].options.upsert, false); assert.equal(f.CU.resume_shared_with_creators, false); assert.equal(f.CU.resume_url, f.state.uploads[0].p); });
test('invalid PDF or failed profile save does not report success', async () => { const f = fixture(); await f.uploadResume(pdf('wrong')); assert.equal(f.state.uploads.length, 0); f.state.failSave = true; await f.uploadResume(pdf()); assert.equal(f.CU.resume_url, legacy); assert.equal(f.state.saves, 0); });
