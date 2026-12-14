// New events → inbox + push to every subscribed phone (respecting quiet hours).
import { appName, QUIET_FROM, QUIET_TO } from './config.js';
import { getVapid, unreadCount } from './db.js';
import { sendPush } from './push.js';
import { isQuiet, nowIso } from './util.js';

export async function pushAll(env, message, { urgent = false } = {}) {
  const { results: subs } = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM subscriptions').all();
  if (!subs.length) return { sent: 0, failed: 0 };
  const keys = await getVapid(env.DB);
  const subject = env.PUBLIC_URL || 'https://pult.kharcan.trade';
  const outcomes = await Promise.allSettled(subs.map((s) => sendPush(s, message, keys, subject, { urgent })));
  let sent = 0;
  let failed = 0;
  const now = nowIso();
  for (let i = 0; i < subs.length; i++) {
    const o = outcomes[i];
    const r = o.status === 'fulfilled' ? o.value : { ok: false, status: 0, gone: false };
    if (r.ok) sent++;
    else failed++;
    if (r.gone) {
      await env.DB.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(subs[i].endpoint).run();
    } else {
      await env.DB.prepare('UPDATE subscriptions SET last_status = ?, last_ok = CASE WHEN ? THEN ? ELSE last_ok END WHERE endpoint = ?')
        .bind(r.status, r.ok ? 1 : 0, now, subs[i].endpoint)
        .run();
    }
  }
  return { sent, failed };
}

// ev: { app, kind, title, body, link, urgent, dedupe }. force = push even in quiet hours.
// Returns the new id, or null when it was a duplicate.
export async function addEvent(env, ev, { now = new Date(), force = false } = {}) {
  const urgent = ev.urgent ? 1 : 0;
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO events (app, kind, title, body, link, urgent, created, dedupe)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(ev.app, ev.kind, ev.title, ev.body || '', ev.link || '', urgent, nowIso(now), ev.dedupe || null)
    .run();
  if (!res.meta || !res.meta.changes) return null;
  const id = res.meta.last_row_id;
  const quiet = isQuiet(now, env.TIMEZONE || 'Europe/Zagreb', QUIET_FROM, QUIET_TO);
  if (urgent || force || !quiet) {
    await env.DB.prepare('UPDATE events SET pushed = 1 WHERE id = ?').bind(id).run();
    const badge = await unreadCount(env.DB);
    await pushAll(
      env,
      { id, title: `${appName(ev.app)}: ${ev.title}`, body: ev.body || '', url: `/?e=${id}`, urgent: !!urgent, badge },
      { urgent: !!urgent },
    );
  }
  return id;
}

// After quiet hours: one summary push for everything that waited silently.
export async function morningSummary(env, now = new Date()) {
  if (isQuiet(now, env.TIMEZONE || 'Europe/Zagreb', QUIET_FROM, QUIET_TO)) return 0;
  const row = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(id) AS last FROM events WHERE pushed = 0').first();
  if (!row || !row.n) return 0;
  await env.DB.prepare('UPDATE events SET pushed = 1 WHERE pushed = 0 AND id <= ?').bind(row.last).run();
  const badge = await unreadCount(env.DB);
  const word = row.n === 1 ? 'nova obavijest' : row.n < 5 ? 'nove obavijesti' : 'novih obavijesti';
  await pushAll(env, { id: 0, title: 'Pult', body: `${row.n} ${word} tijekom noći`, url: '/', urgent: false, badge });
  return row.n;
}
