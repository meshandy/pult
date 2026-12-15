// GitHub webhook → inbox. Secret = the "github" sender secret made in Pult.
import { REPO_APP } from './config.js';
import { addEvent } from './notify.js';
import { questionsFromComment } from './questions.js';
import { clip, hmacHex, json, nowIso, safeEqual } from './util.js';

export function eventFromGithub(name, p) {
  const repo = p.repository?.full_name || '';
  const app = REPO_APP[repo];
  if (!app) return null;
  const short = repo.split('/')[1];
  if (name === 'ping') {
    return { app, kind: 'github', title: `GitHub spojen: ${short}`, body: 'Webhook radi.', link: p.repository?.html_url };
  }
  if (name === 'pull_request') {
    const pr = p.pull_request || {};
    const head = `PR #${pr.number}`;
    if ((p.action === 'opened' || p.action === 'reopened') && !pr.draft) {
      return { app, kind: 'pr', title: `Novi ${head}: ${clip(pr.title, 100)}`, body: `${short} · ${pr.user?.login || ''}`, link: pr.html_url };
    }
    if (p.action === 'ready_for_review') {
      return { app, kind: 'pr', title: `${head} spreman: ${clip(pr.title, 100)}`, body: short, link: pr.html_url };
    }
    if (p.action === 'closed' && pr.merged) {
      return { app, kind: 'pr', title: `${head} spojen: ${clip(pr.title, 100)}`, body: `${short} · commit ${(pr.merge_commit_sha || '').slice(0, 7)}`, link: pr.html_url };
    }
    return null;
  }
  if (name === 'workflow_run' && p.action === 'completed') {
    const run = p.workflow_run || {};
    if (run.conclusion !== 'failure' && run.conclusion !== 'timed_out') return null;
    return { app, kind: 'ci', title: `Provjera nije prošla: ${clip(run.name, 60)}`, body: `${short} · ${run.head_branch || ''} · ${(run.head_sha || '').slice(0, 7)}`, link: run.html_url };
  }
  return null;
}

export async function handleGithub(request, env) {
  const row = await env.DB.prepare("SELECT secret FROM senders WHERE app = 'github'").first();
  if (!row) return json({ error: 'not set up' }, 503);
  const raw = await request.text();
  if (raw.length > 1_000_000) return json({ error: 'too large' }, 413);
  const expected = 'sha256=' + (await hmacHex(row.secret, raw));
  if (!safeEqual(request.headers.get('x-hub-signature-256') || '', expected)) return json({ error: 'bad signature' }, 401);
  await env.DB.prepare("UPDATE senders SET last_used = ? WHERE app = 'github'").bind(nowIso()).run();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  const name = request.headers.get('x-github-event') || '';
  if (name === 'issue_comment') {
    const ids = await questionsFromComment(env, payload);
    return json({ ok: true, questions: ids.length });
  }
  const ev = eventFromGithub(name, payload);
  if (!ev) return json({ ok: true, ignored: true });
  const delivery = request.headers.get('x-github-delivery');
  const id = await addEvent(env, { ...ev, dedupe: delivery ? `gh:${delivery}` : null });
  return json({ ok: true, id });
}
