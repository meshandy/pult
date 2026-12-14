// Test helpers: a D1 look-alike on Node's built-in SQLite, and an env.
import { DatabaseSync } from 'node:sqlite';
import { _resetSchemaFlag } from '../src/db.js';

class Stmt {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }
  bind(...args) {
    return new Stmt(this.db, this.sql, args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a)));
  }
  async first(col) {
    const row = this.db.prepare(this.sql).get(...this.args);
    if (!row) return null;
    const plain = { ...row };
    return col ? plain[col] : plain;
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r })), success: true };
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  return {
    _db: db,
    prepare: (sql) => new Stmt(db, sql),
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

export function makeEnv(extra = {}) {
  _resetSchemaFlag();
  const sent = [];
  return {
    DB: fakeD1(),
    PUBLIC_URL: 'https://pult.kharcan.trade',
    ACCESS_TEAM: 'team.example.com',
    ACCESS_AUD: 'aud123',
    MAIL_FROM: 'pult@kharcan.trade',
    TIMEZONE: 'Europe/Zagreb',
    EMAIL: { send: async (m) => sent.push(m) },
    NOTIFY_EMAIL: 'owner@example.com',
    _sent: sent,
    ...extra,
  };
}

// Records outgoing fetches (push services, health targets) and answers them.
export function fakeFetch(answer = () => new Response('', { status: 201 })) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return answer(String(url), init);
  };
  fn.calls = calls;
  return fn;
}

// A day-time and a night-time moment in Zagreb (UTC+1 in December).
export const DAY = new Date('2026-12-14T10:00:00Z'); // 11:00 Zagreb
export const NIGHT = new Date('2026-12-14T23:30:00Z'); // 00:30 Zagreb
