// Pult – Cloudflare Worker. Static app in public/ (served by Cloudflare), API here.
//   /in/*  – public, but every call is signed (apps: X-Pult-Signature, GitHub: X-Hub-Signature-256)
//   /api/* – only for Andy: Cloudflare Access in front + the Access token is checked again here
import { accessUser } from './access.js';
import { APPS, HEALTH_TARGETS, SENDERS, KEEP_DAYS } from './config.js';
import { ensureSchema, getVapid } from './db.js';
import { emailBackup, emailConfigured } from './email.js';
import { handleGithub } from './github.js';
import { runHealth } from './health.js';
import { addEvent, morningSummary } from './notify.js';
import { answerQuestion, cardsFor, closeQuestion, openQuestions } from './questions.js';
import { clip, hmacHex, httpsLinkOrEmpty, json, nowIso, randomSecret, safeEqual } from './util.js';

const KINDS = new Set(['info', 'deploy', 'booking', 'message', 'budget', 'backup', 'question', 'health', 'pr', 'ci', 'test']);

function version(env) {
  const m = env.CF_VERSION_METADATA;
  return m ? { id: m.id, tag: m.tag || '', at: m.timestamp || '' } : { id: 'dev' };
}

// POST /in/event  headers: X-Pult-App, X-Pult-Time (unix s), X-Pult-Signature = hex HMAC-SHA256(secret, time + "." + body)
async function inEvent(request, env) {
  const app = (request.headers.get('x-pult-app') || '').toLowerCase();
  const time = Number(request.headers.get('x-pult-time') || 0);
  const sig = (request.headers.get('x-pult-signature') || '').toLowerCase();
  const raw = await request.text();
  if (raw.length > 20000) return json({ error: 'too large' }, 413);
  const row = await env.DB.prepare('SELECT secret FROM senders WHERE app = ?').bind(app).first();
  if (!row || !APPS.some((a) => a.id === app)) return json({ error: 'unknown app' }, 401);
  if (!Number.isFinite(time) || Math.abs(Date.now() / 1000 - time) > 300) return json({ error: 'clock' }, 401);
  if (!safeEqual(sig, await hmacHex(row.secret, `${time}.${raw}`))) return json({ error: 'bad signature' }, 401);
  let ev;
  try {
    ev = JSON.parse(raw);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  const title = clip(ev.title, 140);
  if (!title) return json({ error: 'title missing' }, 400);
  const kind = KINDS.has(ev.kind) ? ev.kind : 'info';
  await env.DB.prepare('UPDATE senders SET last_used = ? WHERE app = ?').bind(nowIso(), app).run();
  const id = await addEvent(env, {
    app,
    kind,
    title,
    body: clip(ev.text ?? ev.body, 2000),
    link: httpsLinkOrEmpty(ev.link),
    urgent: ev.urgent === true,
    dedupe: `sig:${sig}`, // the same signed message twice is stored once
  });
  return json({ ok: true, id, duplicate: id === null });
}

async function apiStatus(env) {
  const { results: health } = await env.DB.prepare('SELECT * FROM health').all();
  const byId = Object.fromEntries(health.map((h) => [h.id, h]));
  const { results: unread } = await env.DB.prepare('SELECT app, COUNT(*) AS n FROM events WHERE read_at IS NULL GROUP BY app').all();
  const { results: senders } = await env.DB.prepare('SELECT app, created, last_used FROM senders').all();
  const subs = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscriptions').first();
  const openQ = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions WHERE status = 'open'").first();
  return json({
    apps: APPS,
    targets: HEALTH_TARGETS.map((t) => ({ ...t, state: byId[t.id] || null })),
    unread: Object.fromEntries(unread.map((u) => [u.app, u.n])),
    senders: SENDERS.map((s) => {
      const r = senders.find((x) => x.app === s);
      return { app: s, set: !!r, created: r?.created || null, last_used: r?.last_used || null };
    }),
    phones: subs ? subs.n : 0,
    email: emailConfigured(env),
    questions: { open: openQ ? openQ.n : 0, token: !!env.GITHUB_TOKEN },
    version: version(env),
  });
}

async function apiEvents(env, url) {
  const app = url.searchParams.get('app');
  const unread = url.searchParams.get('unread') === '1';
  const kind = url.searchParams.get('kind');
  const before = Number(url.searchParams.get('before') || 0);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50), 1), 200);
  const where = [];
  const args = [];
  if (app) {
    where.push('app = ?');
    args.push(app);
  }
  if (unread) where.push('read_at IS NULL');
  if (kind) {
    where.push('kind = ?');
    args.push(kind);
  }
  if (before > 0) {
    where.push('id < ?');
    args.push(before);
  }
  const sql = `SELECT id, app, kind, title, body, link, urgent, created, read_at FROM events
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
  const { results } = await env.DB.prepare(sql).bind(...args, limit).all();
  const cards = await cardsFor(env, results);
  return json({ events: results.map((e) => (cards[e.id] ? { ...e, question: cards[e.id] } : e)) });
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

async function api(request, env, url) {
  const user = await accessUser(request, env);
  if (!user) return json({ error: 'login' }, 401);
  const path = url.pathname;
  const method = request.method;
  // Every change needs a custom header: a page on another site cannot send it.
  if (method !== 'GET' && request.headers.get('x-pult') !== '1') return json({ error: 'header' }, 403);

  if (method === 'GET' && path === '/api/me') return json({ email: user });
  if (method === 'GET' && path === '/api/status') return apiStatus(env);
  if (method === 'GET' && path === '/api/events') return apiEvents(env, url);
  if (method === 'GET' && path === '/api/questions') return openQuestions(env);
  if (method === 'GET' && path === '/api/vapid') return json({ publicKey: (await getVapid(env.DB)).publicKey });

  let m;
  if (method === 'POST' && (m = path.match(/^\/api\/events\/(\d+)\/read$/))) {
    await env.DB.prepare('UPDATE events SET read_at = ? WHERE id = ? AND read_at IS NULL').bind(nowIso(), Number(m[1])).run();
    return json({ ok: true });
  }
  if (method === 'POST' && (m = path.match(/^\/api\/questions\/(\d+)\/answer$/))) {
    return answerQuestion(env, Number(m[1]), await readBody(request));
  }
  if (method === 'POST' && (m = path.match(/^\/api\/questions\/(\d+)\/close$/))) {
    return closeQuestion(env, Number(m[1]));
  }
  if (method === 'POST' && path === '/api/events/read-all') {
    const { app } = await readBody(request);
    if (app) await env.DB.prepare('UPDATE events SET read_at = ? WHERE read_at IS NULL AND app = ?').bind(nowIso(), String(app)).run();
    else await env.DB.prepare('UPDATE events SET read_at = ? WHERE read_at IS NULL').bind(nowIso()).run();
    return json({ ok: true });
  }
  if (method === 'POST' && path === '/api/subscribe') {
    const b = await readBody(request);
    const endpoint = httpsLinkOrEmpty(b.endpoint);
    if (!endpoint || !b.keys?.p256dh || !b.keys?.auth) return json({ error: 'bad subscription' }, 400);
    await env.DB.prepare(
      `INSERT INTO subscriptions (endpoint, p256dh, auth, label, created) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`,
    )
      .bind(endpoint, String(b.keys.p256dh), String(b.keys.auth), clip(b.label, 60), nowIso())
      .run();
    return json({ ok: true });
  }
  if (method === 'POST' && path === '/api/unsubscribe') {
    const b = await readBody(request);
    await env.DB.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(String(b.endpoint || '')).run();
    return json({ ok: true });
  }
  if (method === 'POST' && path === '/api/test-push') {
    const id = await addEvent(env, { app: 'pult', kind: 'test', title: 'Probna obavijest', body: 'Obavijesti rade.' }, { force: true });
    return json({ ok: true, id });
  }
  if (method === 'POST' && (m = path.match(/^\/api\/senders\/([a-z]+)\/secret$/))) {
    const app = m[1];
    if (!SENDERS.includes(app)) return json({ error: 'unknown sender' }, 404);
    const secret = randomSecret(32);
    await env.DB.prepare(
      `INSERT INTO senders (app, secret, created) VALUES (?, ?, ?)
       ON CONFLICT(app) DO UPDATE SET secret = excluded.secret, created = excluded.created, last_used = NULL`,
    )
      .bind(app, secret, nowIso())
      .run();
    return json({ app, secret }); // shown once in the app, never stored anywhere else by Pult
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/in/ping') return json({ ok: true, version: version(env) });
      await ensureSchema(env.DB);
      if (request.method === 'POST' && url.pathname === '/in/event') return await inEvent(request, env);
      if (request.method === 'POST' && url.pathname === '/in/github') return await handleGithub(request, env);
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      console.error('pult error', e && e.stack ? e.stack : e);
      return json({ error: 'server' }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron(env, new Date(event.scheduledTime || Date.now())));
  },
};

export async function cron(env, now = new Date(), { fetcher = fetch, EmailMessage } = {}) {
  await ensureSchema(env.DB);
  const steps = [
    ['health', () => runHealth(env, { fetcher, now })],
    ['morning', () => morningSummary(env, now)],
    ['email', () => emailBackup(env, { now, EmailMessage })],
    [
      'cleanup',
      () =>
        env.DB.prepare('DELETE FROM events WHERE read_at IS NOT NULL AND created < ?')
          .bind(nowIso(new Date(now.getTime() - KEEP_DAYS * 86400000)))
          .run(),
    ],
    ['cleanup-questions', () => env.DB.prepare('DELETE FROM questions WHERE event_id NOT IN (SELECT id FROM events)').run()],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (e) {
      console.error(`cron ${name} failed`, e && e.stack ? e.stack : e);
    }
  }
}
