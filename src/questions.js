// Question cards (Batch 2): a GitHub issue/PR comment with a `pult-question` block
// becomes a card in Pult; Andy's answer goes back to the same issue/PR as a comment.
//
//   ```pult-question
//   Pitanje: Which database for the pilot?
//   - Postgres
//   - SQLite
//   own: yes        (optional – text box for Andy's own answer; default no)
//   urgent: yes     (optional – rings like an urgent event; default no)
//   ```
import { QUESTION_ASKERS, REPO_APP } from './config.js';
import { addEvent } from './notify.js';
import { clip, httpsLinkOrEmpty, json, nowIso } from './util.js';

export const MAX_OPTIONS = 12;
export const MAX_BLOCKS = 5; // cards from one comment
const YES = new Set(['yes', 'da', 'true', '1']);
const ANSWER_MARK = '<!-- pult-answer';

// All `pult-question` blocks in a comment (``` or ~~~ fences).
export function parseQuestions(body) {
  const out = [];
  const re = /^[ \t]*(```|~~~)[ \t]*pult-question[ \t]*\r?\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm;
  let m;
  while ((m = re.exec(String(body || ''))) && out.length < MAX_BLOCKS) {
    const q = parseBlock(m[2]);
    if (q) out.push(q);
  }
  return out;
}

export function parseBlock(text) {
  const lines = [];
  const options = [];
  let own = false;
  let urgent = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let m;
    if ((m = line.match(/^[-*•]\s+(.+)$/)) || (m = line.match(/^\d+[.)]\s+(.+)$/))) {
      if (options.length < MAX_OPTIONS) options.push(clip(m[1], 100));
    } else if ((m = line.match(/^(own|vlastiti|tekst|text)\s*:\s*(\S+)/i))) {
      own = YES.has(m[2].toLowerCase());
    } else if ((m = line.match(/^(urgent|hitno)\s*:\s*(\S+)/i))) {
      urgent = YES.has(m[2].toLowerCase());
    } else if ((m = line.match(/^(pitanje|question)\s*:\s*(.*)$/i))) {
      if (m[2]) lines.push(m[2]);
    } else {
      lines.push(line);
    }
  }
  const question = clip(lines.join('\n'), 1000);
  if (!question) return null;
  const opts = [...new Set(options.filter(Boolean))];
  return { question, options: opts, own: own || opts.length === 0, urgent };
}

// Only Andy (repo owner) and the known bots may ask.
export function mayAsk(comment) {
  const login = String(comment?.user?.login || '').toLowerCase();
  if (comment?.author_association === 'OWNER') return true;
  return QUESTION_ASKERS.includes(login);
}

// GitHub `issue_comment` webhook → question cards. Returns the new card ids.
export async function questionsFromComment(env, p) {
  if (p.action !== 'created') return [];
  const repo = p.repository?.full_name || '';
  const app = REPO_APP[repo];
  const c = p.comment || {};
  const body = String(c.body || '');
  if (!app || body.includes(ANSWER_MARK) || !mayAsk(c)) return [];
  const qs = parseQuestions(body);
  const issue = p.issue || {};
  const where = `${repo.split('/')[1]} ${issue.pull_request ? 'PR' : 'issue'} #${issue.number}`;
  const ids = [];
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i];
    const eventId = await addEvent(env, {
      app,
      kind: 'question',
      title: `Pitanje: ${clip(q.question.split('\n')[0], 120)}`,
      body: `${where} · ${c.user?.login || ''}${q.options.length ? '\n' + q.options.map((o) => '• ' + o).join('\n') : ''}`,
      link: httpsLinkOrEmpty(c.html_url),
      urgent: q.urgent,
      dedupe: `ghq:${c.id}:${i}`,
    });
    if (eventId === null) continue; // same comment delivered twice
    await env.DB.prepare(
      `INSERT INTO questions (event_id, app, repo, number, comment_id, comment_url, issue_title, asker, question, options, own, status, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
    )
      .bind(eventId, app, repo, Number(issue.number), Number(c.id), httpsLinkOrEmpty(c.html_url), clip(issue.title, 200), clip(c.user?.login, 60), q.question, JSON.stringify(q.options), q.own ? 1 : 0, nowIso())
      .run();
    ids.push(eventId);
  }
  return ids;
}

export function answerComment(q, { choice, text }) {
  const quote = q.question
    .split('\n')
    .map((l) => '> ' + l)
    .join('\n');
  const parts = [`${quote}\n> — [pitanje](${q.comment_url})`, ''];
  if (choice) parts.push(`**Odgovor (Pult):** ${choice}`);
  if (text) parts.push(choice ? `\n${text}` : `**Odgovor (Pult):**\n\n${text}`);
  parts.push('', `${ANSWER_MARK} q=${q.id} -->`);
  return parts.join('\n');
}

async function postComment(env, repo, number, body, fetcher) {
  const res = await fetcher(`https://api.github.com/repos/${repo}/issues/${number}/comments`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'pult',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ body }),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  return { ok: res.ok, status: res.status, url: data.html_url || '' };
}

// POST /api/questions/:id/answer  { choice?, text? }
export async function answerQuestion(env, id, b, { fetcher = fetch } = {}) {
  const q = await env.DB.prepare('SELECT * FROM questions WHERE id = ?').bind(id).first();
  if (!q) return json({ error: 'not found' }, 404);
  if (q.status !== 'open') return json({ error: 'already closed', status: q.status }, 409);
  const options = JSON.parse(q.options || '[]');
  const choice = b.choice === undefined || b.choice === null || b.choice === '' ? '' : String(b.choice);
  if (choice && !options.includes(choice)) return json({ error: 'unknown option' }, 400);
  const text = q.own ? clip(b.text, 4000) : '';
  if (!choice && !text) return json({ error: 'empty answer' }, 400);
  if (!env.GITHUB_TOKEN) return json({ error: 'no token' }, 503);
  const r = await postComment(env, q.repo, q.number, answerComment(q, { choice, text }), fetcher);
  if (!r.ok) {
    await env.DB.prepare('UPDATE questions SET post_error = ? WHERE id = ?').bind(`HTTP ${r.status}`, id).run();
    return json({ error: 'github', status: r.status }, 502);
  }
  const now = nowIso();
  await env.DB.prepare(
    `UPDATE questions SET status = 'answered', answer = ?, answered_at = ?, answer_url = ?, post_error = NULL WHERE id = ? AND status = 'open'`,
  )
    .bind(JSON.stringify({ choice, text }), now, r.url, id)
    .run();
  await env.DB.prepare('UPDATE events SET read_at = ? WHERE id = ? AND read_at IS NULL').bind(now, q.event_id).run();
  return json({ ok: true, url: r.url });
}

// POST /api/questions/:id/close – answered elsewhere (e.g. on GitHub) or no longer needed.
export async function closeQuestion(env, id) {
  const now = nowIso();
  const q = await env.DB.prepare('SELECT event_id FROM questions WHERE id = ?').bind(id).first();
  if (!q) return json({ error: 'not found' }, 404);
  await env.DB.prepare(`UPDATE questions SET status = 'closed', answered_at = ? WHERE id = ? AND status = 'open'`).bind(now, id).run();
  await env.DB.prepare('UPDATE events SET read_at = ? WHERE id = ? AND read_at IS NULL').bind(now, q.event_id).run();
  return json({ ok: true });
}

// Card data for a list of events (question events only).
export async function cardsFor(env, events) {
  const ids = events.filter((e) => e.kind === 'question').map((e) => e.id);
  if (!ids.length) return {};
  const { results } = await env.DB.prepare(
    `SELECT id, event_id, repo, number, issue_title, asker, question, options, own, status, answer, answered_at, answer_url, post_error
     FROM questions WHERE event_id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(...ids)
    .all();
  return Object.fromEntries(
    results.map((q) => [q.event_id, { ...q, options: JSON.parse(q.options || '[]'), own: !!q.own, answer: q.answer ? JSON.parse(q.answer) : null }]),
  );
}

// GET /api/questions – open cards (shown on top of the inbox until answered or closed).
export async function openQuestions(env) {
  const { results } = await env.DB.prepare(
    `SELECT e.id, e.app, e.kind, e.title, e.body, e.link, e.urgent, e.created, e.read_at FROM questions q
     JOIN events e ON e.id = q.event_id WHERE q.status = 'open' ORDER BY e.id DESC LIMIT 50`,
  ).all();
  const cards = await cardsFor(env, results);
  return json({ events: results.map((e) => ({ ...e, question: cards[e.id] })) });
}
