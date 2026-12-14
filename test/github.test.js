import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { ensureSchema } from '../src/db.js';
import { hmacHex } from '../src/util.js';
import { makeEnv, fakeFetch } from './helpers.js';

const realFetch = globalThis.fetch;
let env;
const SECRET = 'gh-secret';

async function hook(event, payload, { secret = SECRET, delivery = crypto.randomUUID() } = {}) {
  const raw = JSON.stringify(payload);
  const req = new Request('https://pult.kharcan.trade/in/github', {
    method: 'POST',
    headers: { 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': 'sha256=' + (await hmacHex(secret, raw)) },
    body: raw,
  });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json() };
}

const repo = { full_name: 'meshandy/kunaklub', html_url: 'https://github.com/meshandy/kunaklub' };
const pr = (extra = {}) => ({ number: 24, title: 'SP-00 posting model', html_url: 'https://github.com/meshandy/kunaklub/pull/24', user: { login: 'claude' }, draft: false, ...extra });
const titles = () => env.DB.prepare('SELECT app, title FROM events ORDER BY id').all().then((r) => r.results);

beforeEach(async () => {
  env = makeEnv();
  await ensureSchema(env.DB);
  await env.DB.prepare("INSERT INTO senders (app, secret, created) VALUES ('github', ?, 'x')").bind(SECRET).run();
  globalThis.fetch = fakeFetch();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('wrong signature is refused', async () => {
  assert.equal((await hook('ping', { repository: repo }, { secret: 'other' })).status, 401);
});

test('not set up → 503', async () => {
  await env.DB.prepare("DELETE FROM senders WHERE app = 'github'").run();
  assert.equal((await hook('ping', { repository: repo })).status, 503);
});

test('ping, PR opened, draft ignored, merged, CI failure, unknown repo ignored', async () => {
  await hook('ping', { repository: repo });
  await hook('pull_request', { action: 'opened', pull_request: pr(), repository: repo });
  await hook('pull_request', { action: 'opened', pull_request: pr({ draft: true, number: 25 }), repository: repo });
  await hook('pull_request', { action: 'closed', pull_request: pr({ merged: true, merge_commit_sha: 'abcdef1234' }), repository: repo });
  await hook('pull_request', { action: 'closed', pull_request: pr({ merged: false }), repository: repo });
  await hook('workflow_run', { action: 'completed', workflow_run: { name: 'CI', conclusion: 'failure', head_branch: 'sp-00', head_sha: '1234567890', html_url: 'https://github.com/x' }, repository: repo });
  await hook('workflow_run', { action: 'completed', workflow_run: { name: 'CI', conclusion: 'success' }, repository: repo });
  await hook('pull_request', { action: 'opened', pull_request: pr(), repository: { full_name: 'someone/else' } });
  assert.deepEqual(await titles(), [
    { app: 'spletica', title: 'GitHub spojen: kunaklub' },
    { app: 'spletica', title: 'Novi PR #24: SP-00 posting model' },
    { app: 'spletica', title: 'PR #24 spojen: SP-00 posting model' },
    { app: 'spletica', title: 'Provjera nije prošla: CI' },
  ]);
});

test('the same delivery twice is stored once', async () => {
  await hook('ping', { repository: repo }, { delivery: 'd-1' });
  await hook('ping', { repository: repo }, { delivery: 'd-1' });
  assert.equal((await titles()).length, 1);
});
