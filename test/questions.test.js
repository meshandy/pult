import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { ensureSchema } from '../src/db.js';
import { hmacHex } from '../src/util.js';
import { parseQuestions, mayAsk, answerQuestion, closeQuestion, openQuestions, answerComment } from '../src/questions.js';
import { makeEnv, fakeFetch } from './helpers.js';

const realFetch = globalThis.fetch;
let env;
let net;
const SECRET = 'gh-secret';
const repo = { full_name: 'meshandy/kunaklub', html_url: 'https://github.com/meshandy/kunaklub' };
const BLOCK = '```pult-question\nPitanje: Which database for the pilot?\n- Postgres\n- SQLite\nown: yes\n```';

async function hook(event, payload, { delivery = crypto.randomUUID() } = {}) {
  const raw = JSON.stringify(payload);
  const req = new Request('https://pult.kharcan.trade/in/github', {
    method: 'POST',
    headers: { 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': 'sha256=' + (await hmacHex(SECRET, raw)) },
    body: raw,
  });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json() };
}

let commentId = 100;
function comment(body, { login = 'meshandy', assoc = 'OWNER', action = 'created', pr = true, id = ++commentId } = {}) {
  return {
    action,
    repository: repo,
    issue: { number: 24, title: 'SP-00 posting model', ...(pr ? { pull_request: {} } : {}) },
    comment: { id, body, html_url: `https://github.com/meshandy/kunaklub/pull/24#issuecomment-${id}`, user: { login }, author_association: assoc },
  };
}

const questions = () => env.DB.prepare('SELECT * FROM questions ORDER BY id').all().then((r) => r.results);
const events = () => env.DB.prepare('SELECT * FROM events ORDER BY id').all().then((r) => r.results);

beforeEach(async () => {
  env = makeEnv({ GITHUB_TOKEN: 'tok' });
  await ensureSchema(env.DB);
  await env.DB.prepare("INSERT INTO senders (app, secret, created) VALUES ('github', ?, 'x')").bind(SECRET).run();
  net = fakeFetch((url) =>
    url.startsWith('https://api.github.com/') ? Response.json({ html_url: 'https://github.com/meshandy/kunaklub/pull/24#issuecomment-999' }, { status: 201 }) : new Response('', { status: 201 }),
  );
  globalThis.fetch = net;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('parse: question, options, own, urgent, several blocks, ~~~ fences', () => {
  const [q] = parseQuestions(`Intro text\n\n${BLOCK}\n\nmore`);
  assert.deepEqual(q, { question: 'Which database for the pilot?', options: ['Postgres', 'SQLite'], own: true, urgent: false });
  const two = parseQuestions('~~~pult-question\nKeep the old API?\n1. Yes\n2) No\nurgent: da\n~~~\n```pult-question\nWhat name?\n```');
  assert.equal(two.length, 2);
  assert.deepEqual(two[0], { question: 'Keep the old API?', options: ['Yes', 'No'], own: false, urgent: true });
  assert.deepEqual(two[1], { question: 'What name?', options: [], own: true, urgent: false }, 'no options → text box');
  assert.deepEqual(parseQuestions('```js\nnot a question\n```'), []);
  assert.deepEqual(parseQuestions('```pult-question\n- only options\n```'), [], 'no question text → ignored');
});

test('only Andy and known bots may ask', () => {
  assert.equal(mayAsk({ user: { login: 'meshandy' }, author_association: 'OWNER' }), true);
  assert.equal(mayAsk({ user: { login: 'claude[bot]' }, author_association: 'NONE' }), true);
  assert.equal(mayAsk({ user: { login: 'chatgpt-codex-connector[bot]' }, author_association: 'NONE' }), true);
  assert.equal(mayAsk({ user: { login: 'stranger' }, author_association: 'CONTRIBUTOR' }), false);
});

test('comment with a block → card + push; stranger, edits, plain comments and Pult answers ignored', async () => {
  await hook('issue_comment', comment(`Need a decision:\n${BLOCK}`, { id: 1 }));
  await hook('issue_comment', comment(BLOCK, { login: 'stranger', assoc: 'CONTRIBUTOR' }));
  await hook('issue_comment', comment(BLOCK, { action: 'edited' }));
  await hook('issue_comment', comment('just a comment'));
  await hook('issue_comment', comment(`${BLOCK}\n<!-- pult-answer q=1 -->`));
  const ev = await events();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].kind, 'question');
  assert.equal(ev[0].app, 'spletica');
  assert.equal(ev[0].title, 'Pitanje: Which database for the pilot?');
  assert.match(ev[0].body, /kunaklub PR #24 · meshandy\n• Postgres\n• SQLite/);
  const [q] = await questions();
  assert.equal(q.status, 'open');
  assert.deepEqual(JSON.parse(q.options), ['Postgres', 'SQLite']);
  assert.equal(q.own, 1);
  assert.equal(net.calls.filter((c) => !c.url.startsWith('https://api.github.com/')).length, 0, 'no phones yet → no push calls');
});

test('same comment delivered twice → one card; urgent: yes → urgent event', async () => {
  const p = comment('```pult-question\nDeploy now?\n- Yes\n- No\nurgent: yes\n```', { id: 7 });
  await hook('issue_comment', p);
  await hook('issue_comment', p);
  const ev = await events();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].urgent, 1);
});

test('answer → comment on GitHub with the token, card answered, event read', async () => {
  await hook('issue_comment', comment(BLOCK, { id: 55 }));
  const [q] = await questions();
  const res = await answerQuestion(env, q.id, { choice: 'SQLite', text: 'Keep it simple.' }, { fetcher: net });
  assert.equal(res.status, 200);
  const call = net.calls.find((c) => c.url.startsWith('https://api.github.com/'));
  assert.equal(call.url, 'https://api.github.com/repos/meshandy/kunaklub/issues/24/comments');
  assert.equal(call.init.headers.authorization, 'Bearer tok');
  const body = JSON.parse(call.init.body).body;
  assert.match(body, /^> Which database for the pilot\?/);
  assert.match(body, /\*\*Odgovor \(Pult\):\*\* SQLite\n\nKeep it simple\./);
  assert.match(body, /<!-- pult-answer q=\d+ -->/);
  const [after] = await questions();
  assert.equal(after.status, 'answered');
  assert.deepEqual(JSON.parse(after.answer), { choice: 'SQLite', text: 'Keep it simple.' });
  assert.ok((await events())[0].read_at);
  assert.equal((await answerQuestion(env, q.id, { choice: 'SQLite' }, { fetcher: net })).status, 409, 'second answer refused');
  assert.equal(JSON.parse(await (await openQuestions(env)).text()).events.length, 0);
});

test('bad answers, no token, GitHub error keep the card open', async () => {
  await hook('issue_comment', comment('```pult-question\nPick one\n- A\n- B\n```', { id: 66 }));
  const [q] = await questions();
  assert.equal((await answerQuestion(env, q.id, { choice: 'C' }, { fetcher: net })).status, 400);
  assert.equal((await answerQuestion(env, q.id, { text: 'own text not allowed here' }, { fetcher: net })).status, 400);
  env.GITHUB_TOKEN = '';
  assert.equal((await answerQuestion(env, q.id, { choice: 'A' }, { fetcher: net })).status, 503);
  env.GITHUB_TOKEN = 'tok';
  const failing = fakeFetch(() => Response.json({ message: 'Bad credentials' }, { status: 401 }));
  const res = await answerQuestion(env, q.id, { choice: 'A' }, { fetcher: failing });
  assert.equal(res.status, 502);
  const [after] = await questions();
  assert.equal(after.status, 'open');
  assert.equal(after.post_error, 'HTTP 401');
  const open = JSON.parse(await (await openQuestions(env)).text()).events;
  assert.equal(open.length, 1);
  assert.deepEqual(open[0].question.options, ['A', 'B']);
});

test('close without answering', async () => {
  await hook('issue_comment', comment(BLOCK, { id: 77 }));
  const [q] = await questions();
  assert.equal((await closeQuestion(env, q.id)).status, 200);
  assert.equal((await questions())[0].status, 'closed');
  assert.equal((await closeQuestion(env, 9999)).status, 404);
});

test('answer text: own text only', () => {
  const body = answerComment({ id: 3, question: 'Name?', comment_url: 'https://github.com/x' }, { choice: '', text: 'Pult' });
  assert.match(body, /\*\*Odgovor \(Pult\):\*\*\n\nPult/);
});
