// D1 schema (created on first use – no manual migration step) and small helpers.
import { generateVapidKeys } from './push.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',
    urgent INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL,
    read_at TEXT,
    pushed INTEGER NOT NULL DEFAULT 0,
    emailed_at TEXT,
    dedupe TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS events_created ON events(created)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS events_dedupe ON events(dedupe) WHERE dedupe IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    last_ok TEXT,
    last_status INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS health (
    id TEXT PRIMARY KEY,
    up INTEGER NOT NULL DEFAULT 1,
    fails INTEGER NOT NULL DEFAULT 0,
    alerted INTEGER NOT NULL DEFAULT 0,
    last_code INTEGER,
    last_error TEXT,
    last_ms INTEGER,
    last_check TEXT,
    last_change TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS senders (
    app TEXT PRIMARY KEY,
    secret TEXT NOT NULL,
    created TEXT NOT NULL,
    last_used TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL UNIQUE,
    app TEXT NOT NULL,
    repo TEXT NOT NULL,
    number INTEGER NOT NULL,
    comment_id INTEGER NOT NULL,
    comment_url TEXT NOT NULL DEFAULT '',
    issue_title TEXT NOT NULL DEFAULT '',
    asker TEXT NOT NULL DEFAULT '',
    question TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '[]',
    own INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open',
    answer TEXT,
    answered_at TEXT,
    answer_url TEXT,
    post_error TEXT,
    created TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS questions_status ON questions(status)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

let ready = null;

export function ensureSchema(db) {
  if (!ready) {
    ready = db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

export function _resetSchemaFlag() {
  ready = null;
}

export async function getSetting(db, key) {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}

export async function setSetting(db, key, value) {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value).run();
}

// VAPID keys: made once, on first need, and kept in settings (never leave Cloudflare).
export async function getVapid(db) {
  const stored = await getSetting(db, 'vapid');
  if (stored) return JSON.parse(stored);
  const keys = await generateVapidKeys();
  await db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind('vapid', JSON.stringify(keys)).run();
  return JSON.parse(await getSetting(db, 'vapid')); // whoever wrote first wins
}

export async function unreadCount(db) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM events WHERE read_at IS NULL').first();
  return row ? row.n : 0;
}
