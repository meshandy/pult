// Health watch: called by the cron every 5 minutes.
import { FAILS_BEFORE_ALERT, HEALTH_TARGETS } from './config.js';
import { addEvent } from './notify.js';
import { nowIso } from './util.js';

async function probe(target, fetcher) {
  const t0 = Date.now();
  try {
    const res = await fetcher(target.url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'user-agent': 'Pult-health/1.0 (+https://pult.kharcan.trade)' },
      signal: AbortSignal.timeout(10000),
    });
    await res.body?.cancel?.();
    return { code: res.status, ms: Date.now() - t0, up: target.ok.includes(res.status), error: null };
  } catch (e) {
    return { code: 0, ms: Date.now() - t0, up: false, error: e && e.name === 'TimeoutError' ? 'timeout' : 'no connection' };
  }
}

export async function runHealth(env, { fetcher = fetch, now = new Date(), targets = HEALTH_TARGETS } = {}) {
  const results = await Promise.all(targets.map((t) => probe(t, fetcher)));
  const stamp = nowIso(now);
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const r = results[i];
    const prev = (await env.DB.prepare('SELECT * FROM health WHERE id = ?').bind(t.id).first()) || {
      up: 1,
      fails: 0,
      alerted: 0,
      last_change: stamp,
    };
    let { fails, alerted, last_change: lastChange } = prev;
    const what = r.code ? `HTTP ${r.code}` : r.error;
    if (r.up) {
      if (alerted) {
        await addEvent(env, { app: t.app, kind: 'health', title: `${t.name} ponovo radi`, body: `Odgovara normalno (${what}).`, link: t.url }, { now });
      }
      if (!prev.up) lastChange = stamp;
      fails = 0;
      alerted = 0;
    } else {
      fails += 1;
      if (prev.up) lastChange = stamp;
      if (fails >= FAILS_BEFORE_ALERT && !alerted) {
        await addEvent(
          env,
          { app: t.app, kind: 'health', title: `${t.name} ne radi`, body: `${fails} provjere zaredom: ${what} (očekujem ${t.ok.join('/')}).`, link: t.url, urgent: true },
          { now },
        );
        alerted = 1;
      }
    }
    await env.DB.prepare(
      `INSERT INTO health (id, up, fails, alerted, last_code, last_error, last_ms, last_check, last_change)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET up = excluded.up, fails = excluded.fails, alerted = excluded.alerted,
         last_code = excluded.last_code, last_error = excluded.last_error, last_ms = excluded.last_ms,
         last_check = excluded.last_check, last_change = excluded.last_change`,
    )
      .bind(t.id, r.up ? 1 : 0, fails, alerted, r.code, r.error, r.ms, stamp, lastChange)
      .run();
  }
  return results;
}
