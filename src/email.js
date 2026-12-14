// Email backup: urgent items still unread after EMAIL_AFTER_MIN minutes → one email.
import { appName, EMAIL_AFTER_MIN } from './config.js';
import { minutesAgo, nowIso } from './util.js';

function b64utf8(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function buildMime({ from, to, subject, text, now = new Date() }) {
  const id = `${now.getTime()}.${Math.random().toString(36).slice(2)}@${from.split('@')[1]}`;
  const body = b64utf8(text).replace(/.{1,76}/g, '$&\r\n');
  return [
    `From: Pult <${from}>`,
    `To: <${to}>`,
    `Subject: =?UTF-8?B?${b64utf8(subject)}?=`,
    `Message-ID: <${id}>`,
    `Date: ${now.toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

export function emailConfigured(env) {
  return !!(env.EMAIL && env.NOTIFY_EMAIL && env.MAIL_FROM);
}

export async function emailBackup(env, { now = new Date(), EmailMessage } = {}) {
  if (!emailConfigured(env)) return 0;
  const { results } = await env.DB.prepare(
    `SELECT id, app, title, body, link, created FROM events
     WHERE urgent = 1 AND read_at IS NULL AND emailed_at IS NULL AND created <= ? ORDER BY id`,
  )
    .bind(minutesAgo(EMAIL_AFTER_MIN, now))
    .all();
  if (!results.length) return 0;
  const lines = results.map((e) => `• ${appName(e.app)}: ${e.title}\n  ${e.body}${e.link ? `\n  ${e.link}` : ''}`);
  const text = `Hitno i nepročitano više od ${EMAIL_AFTER_MIN} minuta:\n\n${lines.join('\n\n')}\n\nOtvori Pult: ${env.PUBLIC_URL || 'https://pult.kharcan.trade'}\n`;
  const subject = results.length === 1 ? `Pult – hitno: ${appName(results[0].app)}: ${results[0].title}` : `Pult – ${results.length} hitne obavijesti`;
  const raw = buildMime({ from: env.MAIL_FROM, to: env.NOTIFY_EMAIL, subject, text, now });
  const Ctor = EmailMessage || (await import('cloudflare:email')).EmailMessage;
  await env.EMAIL.send(new Ctor(env.MAIL_FROM, env.NOTIFY_EMAIL, raw));
  const ids = results.map((e) => e.id);
  await env.DB.prepare(`UPDATE events SET emailed_at = ? WHERE id IN (${ids.map(() => '?').join(',')})`).bind(nowIso(now), ...ids).run();
  return results.length;
}
