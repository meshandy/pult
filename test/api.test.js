import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const ece = createRequire(import.meta.url)('http_ece');
import worker from '../src/index.js';
import { _resetCache } from '../src/access.js';
import { hmacHex, b64url } from '../src/util.js';
import { makeEnv, fakeFetch } from './helpers.js';

const realFetch = globalThis.fetch;
let env;
let net;
let rsa;

async function accessToken({ aud = 'aud123', iss = 'https://team.example.com', exp = Math.floor(Date.now() / 1000) + 600, kid = 'k1' } = {}) {
  const head = b64url(Buffer.from(JSON.stringify({ alg: 'RS256', kid })));
  const body = b64url(Buffer.from(JSON.stringify({ aud: [aud], iss, exp, email: 'andy@example.com' })));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), rsa.privateKey);
  return `${head}.${body}.${b64url(sig)}`;
}

async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h['cf-access-jwt-assertion'] = token;
  if (method !== 'GET') h['x-pult'] = h['x-pult'] ?? '1';
  const req = new Request('https://pult.kharcan.trade' + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json() };
}

async function signed(app, secret, payload, time = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(payload);
  const sig = await hmacHex(secret, `${time}.${raw}`);
  const req = new Request('https://pult.kharcan.trade/in/event', {
    method: 'POST',
    headers: { 'x-pult-app': app, 'x-pult-time': String(time), 'x-pult-signature': sig },
    body: raw,
  });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json() };
}

beforeEach(() => {
  rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...rsa.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  _resetCache();
  net = fakeFetch((url) => (url.includes('/cdn-cgi/access/certs') ? Response.json({ keys: [jwk] }) : new Response('', { status: 201 })));
  globalThis.fetch = net;
  env = makeEnv();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('/api needs a valid Access token', async () => {
  assert.equal((await call('/api/status')).status, 401);
  assert.equal((await call('/api/status', { token: await accessToken({ aud: 'other' }) })).status, 401);
  assert.equal((await call('/api/status', { token: await accessToken({ exp: 1 }) })).status, 401);
  assert.equal((await call('/api/status', { token: await accessToken({ iss: 'https://evil.example.com' }) })).status, 401);
  const forged = (await accessToken()).replace(/\.[^.]+$/, '.' + b64url(Buffer.alloc(256, 1)));
  assert.equal((await call('/api/status', { token: forged })).status, 401);
  const ok = await call('/api/me', { token: await accessToken() });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.email, 'andy@example.com');
});

test('/api is closed when ACCESS_AUD is not set', async () => {
  delete env.ACCESS_AUD;
  assert.equal((await call('/api/me', { token: await accessToken() })).status, 401);
});

test('changes need the x-pult header', async () => {
  const r = await call('/api/test-push', { method: 'POST', token: await accessToken(), headers: { 'x-pult': '' } });
  assert.equal(r.status, 403);
});

test('sender secret → signed event lands in the inbox; bad, old and repeated ones do not', async () => {
  const token = await accessToken();
  const { data } = await call('/api/senders/tezga/secret', { method: 'POST', token });
  assert.match(data.secret, /^[0-9a-f]{64}$/);

  const ev = { kind: 'booking', title: 'Nova rezervacija čeka odobrenje', text: 'Pekara Mlinar, 300x250', link: 'https://app.tezga.com.hr/admin', urgent: false };
  const ok = await signed('tezga', data.secret, ev);
  assert.equal(ok.status, 200);
  assert.ok(ok.data.id > 0);

  assert.equal((await signed('tezga', 'wrong', ev)).status, 401);
  assert.equal((await signed('tezga', data.secret, ev, Math.floor(Date.now() / 1000) - 3600)).status, 401);
  assert.equal((await signed('spletica', data.secret, ev)).status, 401); // no secret yet
  assert.equal((await signed('github', data.secret, ev)).status, 401); // github is not an event sender

  const t = Math.floor(Date.now() / 1000);
  const first = await signed('tezga', data.secret, { title: 'Isto' }, t);
  const again = await signed('tezga', data.secret, { title: 'Isto' }, t);
  assert.equal(again.data.duplicate, true);
  assert.ok(first.data.id);

  const list = await call('/api/events', { token });
  assert.equal(list.data.events.length, 2);
  const booking = list.data.events.find((e) => e.kind === 'booking');
  assert.equal(booking.body, 'Pekara Mlinar, 300x250');
  assert.equal(booking.link, 'https://app.tezga.com.hr/admin');
});

test('only https links are kept, long text is cut', async () => {
  const token = await accessToken();
  const { data } = await call('/api/senders/ladica/secret', { method: 'POST', token });
  await signed('ladica', data.secret, { title: 'x'.repeat(500), text: 'y', link: 'javascript:alert(1)' });
  const [e] = (await call('/api/events', { token })).data.events;
  assert.equal(e.link, '');
  assert.equal(e.title.length, 140);
});

test('rotating a secret stops the old one', async () => {
  const token = await accessToken();
  const old = (await call('/api/senders/tezga/secret', { method: 'POST', token })).data.secret;
  await call('/api/senders/tezga/secret', { method: 'POST', token });
  assert.equal((await signed('tezga', old, { title: 'a' })).status, 401);
  assert.equal((await call('/api/senders/nope/secret', { method: 'POST', token })).status, 404);
});

test('subscribe → test push is encrypted for that phone; read + read-all work', async () => {
  const token = await accessToken();
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = 'https://web.push.apple.com/QWERTY';
  let r = await call('/api/subscribe', { method: 'POST', token, body: { endpoint, keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth) }, label: 'iPhone' } });
  assert.equal(r.status, 200);
  assert.equal((await call('/api/subscribe', { method: 'POST', token, body: { endpoint: 'http://x', keys: { p256dh: 'a', auth: 'b' } } })).status, 400);

  r = await call('/api/test-push', { method: 'POST', token });
  const push = net.calls.find((c) => c.url === endpoint);
  assert.ok(push, 'push sent');
  assert.match(push.init.headers.authorization, /^vapid t=/);
  const msg = JSON.parse(ece.decrypt(Buffer.from(push.init.body), { version: 'aes128gcm', privateKey: ecdh, authSecret: auth }).toString());
  assert.equal(msg.title, 'Pult: Probna obavijest');
  assert.equal(msg.url, `/?e=${r.data.id}`);
  assert.equal(msg.badge, 1);

  await call(`/api/events/${r.data.id}/read`, { method: 'POST', token });
  assert.equal((await call('/api/events?unread=1', { token })).data.events.length, 0);

  const status = await call('/api/status', { token });
  assert.equal(status.data.phones, 1);
  assert.equal(status.data.email, true);
  assert.equal(status.data.targets.length, 6);
  assert.equal((await call('/api/vapid', { token })).data.publicKey.length, 87);
});

test('a phone that is gone (410) is removed', async () => {
  const token = await accessToken();
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  await call('/api/subscribe', { method: 'POST', token, body: { endpoint: 'https://fcm.googleapis.com/gone', keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(crypto.randomBytes(16)) } } });
  globalThis.fetch = fakeFetch((url) => (url.includes('certs') ? net(url) : new Response('', { status: 410 })));
  await call('/api/test-push', { method: 'POST', token });
  globalThis.fetch = net;
  assert.equal((await call('/api/status', { token })).data.phones, 0);
});

test('/in/ping is public and tells nothing but the version', async () => {
  const res = await worker.fetch(new Request('https://pult.kharcan.trade/in/ping'), env);
  assert.deepEqual(await res.json(), { ok: true, version: { id: 'dev' } });
});

test('question cards over the API: list, filter, status, answer needs login + header', async () => {
  const { questionsFromComment } = await import('../src/questions.js');
  const { ensureSchema } = await import('../src/db.js');
  await ensureSchema(env.DB);
  await questionsFromComment(env, {
    action: 'created',
    repository: { full_name: 'meshandy/tezga' },
    issue: { number: 3, title: 'Ads' },
    comment: { id: 9, body: '```pult-question\nShow ads on Sunday?\n- Da\n- Ne\n```', html_url: 'https://github.com/meshandy/tezga/issues/3#issuecomment-9', user: { login: 'claude[bot]' }, author_association: 'NONE' },
  });
  const token = await accessToken();
  assert.equal((await call('/api/questions')).status, 401);
  const open = await call('/api/questions', { token });
  assert.equal(open.data.events.length, 1);
  assert.deepEqual(open.data.events[0].question.options, ['Da', 'Ne']);
  const list = await call('/api/events?kind=question', { token });
  assert.equal(list.data.events[0].question.status, 'open');
  const st = await call('/api/status', { token });
  assert.deepEqual(st.data.questions, { open: 1, token: false });
  const id = open.data.events[0].question.id;
  assert.equal((await call(`/api/questions/${id}/answer`, { method: 'POST', token, body: { choice: 'Da' }, headers: { 'x-pult': '' } })).status, 403);
  const noToken = await call(`/api/questions/${id}/answer`, { method: 'POST', token, body: { choice: 'Da' } });
  assert.equal(noToken.status, 503);
  assert.equal(noToken.data.error, 'no token');
});
