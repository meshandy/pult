import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cron } from '../src/index.js';
import { ensureSchema } from '../src/db.js';
import { addEvent } from '../src/notify.js';
import { makeEnv, fakeFetch, DAY, NIGHT } from './helpers.js';
import nodeCrypto from 'node:crypto';
import { b64url } from '../src/util.js';

const realFetch = globalThis.fetch;
let env;
let pushes;

class FakeEmailMessage {
  constructor(from, to, raw) {
    Object.assign(this, { from, to, raw });
  }
}

async function addPhone() {
  const ecdh = nodeCrypto.createECDH('prime256v1');
  ecdh.generateKeys();
  await env.DB.prepare("INSERT INTO subscriptions (endpoint, p256dh, auth, created) VALUES ('https://push.example/1', ?, ?, 'x')")
    .bind(b64url(ecdh.getPublicKey()), b64url(nodeCrypto.randomBytes(16)))
    .run();
}

function events() {
  return env.DB.prepare('SELECT * FROM events ORDER BY id').all().then((r) => r.results);
}

// health targets answer with this code (0 = network error)
function sites(code) {
  return fakeFetch((url) => {
    if (code === 0) throw new TypeError('fetch failed');
    return new Response('', { status: url.includes('spletica') || url.includes('picassist') ? (code === 200 ? 401 : code) : code });
  });
}

beforeEach(async () => {
  env = makeEnv();
  await ensureSchema(env.DB);
  pushes = fakeFetch(() => new Response('', { status: 201 }));
  globalThis.fetch = pushes;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('all sites up: no events, six status rows (401 counts as up for password sites)', async () => {
  await cron(env, DAY, { fetcher: sites(200), EmailMessage: FakeEmailMessage });
  assert.equal((await events()).length, 0);
  const { results } = await env.DB.prepare('SELECT * FROM health').all();
  assert.equal(results.length, 6);
  assert.ok(results.every((r) => r.up === 1));
});

test('a site down twice → one urgent alert (also at night); back up → one "radi" event', async () => {
  await addPhone();
  await cron(env, NIGHT, { fetcher: sites(502) });
  assert.equal((await events()).length, 0, 'one failure is not enough');
  await cron(env, NIGHT, { fetcher: sites(502) });
  let ev = await events();
  assert.equal(ev.length, 6);
  assert.ok(ev.every((e) => e.urgent === 1 && e.pushed === 1 && /ne radi$/.test(e.title)));
  assert.equal(pushes.calls.length, 6, 'urgent rings even in quiet hours');
  await cron(env, NIGHT, { fetcher: sites(502) });
  assert.equal((await events()).length, 6, 'no repeat while still down');
  await cron(env, DAY, { fetcher: sites(200) });
  ev = await events();
  assert.equal(ev.filter((e) => /ponovo radi$/.test(e.title)).length, 6);
  assert.match(ev[0].body, /HTTP 502/);
});

test('network error counts as down', async () => {
  await cron(env, DAY, { fetcher: sites(0) });
  await cron(env, DAY, { fetcher: sites(0) });
  const ev = await events();
  assert.equal(ev.length, 6);
  assert.match(ev[0].body, /no connection/);
});

test('quiet hours: normal events wait, one summary push after 07:00', async () => {
  await addPhone();
  await addEvent(env, { app: 'tezga', kind: 'message', title: 'Nova poruka' }, { now: NIGHT });
  await addEvent(env, { app: 'tezga', kind: 'message', title: 'Još jedna' }, { now: NIGHT });
  assert.equal(pushes.calls.length, 0);
  await cron(env, NIGHT, { fetcher: sites(200) });
  assert.equal(pushes.calls.length, 0, 'still night');
  await cron(env, DAY, { fetcher: sites(200) });
  assert.equal(pushes.calls.length, 1, 'one summary');
  await cron(env, DAY, { fetcher: sites(200) });
  assert.equal(pushes.calls.length, 1, 'only once');
  assert.ok((await events()).every((e) => e.pushed === 1));
});

test('daytime normal event pushes at once', async () => {
  await addPhone();
  await addEvent(env, { app: 'spletica', kind: 'deploy', title: 'Deploy 837d17e gotov' }, { now: DAY });
  assert.equal(pushes.calls.length, 1);
});

test('email backup: urgent + unread after 15 min → one email, once; read items are skipped', async () => {
  const t0 = new Date('2026-12-14T10:00:00Z');
  await addEvent(env, { app: 'tezga', kind: 'health', title: 'Tezga ne radi', urgent: true }, { now: t0 });
  const readId = await addEvent(env, { app: 'ladica', kind: 'health', title: 'Ladica ne radi', urgent: true }, { now: t0 });
  await env.DB.prepare("UPDATE events SET read_at = 'x' WHERE id = ?").bind(readId).run();
  await addEvent(env, { app: 'tezga', kind: 'message', title: 'Obična poruka' }, { now: t0 });

  await cron(env, new Date('2026-12-14T10:10:00Z'), { fetcher: sites(200), EmailMessage: FakeEmailMessage });
  assert.equal(env._sent.length, 0, 'not yet 15 minutes');
  await cron(env, new Date('2026-12-14T10:16:00Z'), { fetcher: sites(200), EmailMessage: FakeEmailMessage });
  assert.equal(env._sent.length, 1);
  const m = env._sent[0];
  assert.equal(m.to, 'owner@example.com');
  assert.match(m.raw, /^From: Pult <pult@kharcan\.trade>/);
  assert.match(m.raw, /Message-ID: </);
  const text = Buffer.from(m.raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString();
  assert.match(text, /Tezga ne radi/);
  assert.doesNotMatch(text, /Ladica|Obična/);
  await cron(env, new Date('2026-12-14T10:30:00Z'), { fetcher: sites(200), EmailMessage: FakeEmailMessage });
  assert.equal(env._sent.length, 1, 'only once');
});

test('no email setup → no email, no error', async () => {
  delete env.NOTIFY_EMAIL;
  await addEvent(env, { app: 'tezga', kind: 'health', title: 'x', urgent: true }, { now: new Date('2026-12-14T09:00:00Z') });
  await cron(env, DAY, { fetcher: sites(200), EmailMessage: FakeEmailMessage });
  assert.equal(env._sent.length, 0);
});

test('old read events are cleaned up, unread kept', async () => {
  await env.DB.prepare("INSERT INTO events (app, kind, title, created, read_at) VALUES ('tezga','info','old','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z')").run();
  await env.DB.prepare("INSERT INTO events (app, kind, title, created) VALUES ('tezga','info','old unread','2026-01-01T00:00:00Z')").run();
  await cron(env, DAY, { fetcher: sites(200) });
  const ev = await events();
  assert.deepEqual(ev.map((e) => e.title), ['old unread']);
});
