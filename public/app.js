'use strict';
// Pult phone app. All text from the server is shown with textContent (never as HTML).

const $ = (id) => document.getElementById(id);
const state = { status: null, events: [], questions: [], filter: 'all', oldest: 0, more: false };

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids) if (kid) n.append(kid);
  return n;
}

function banner(text, withLogin) {
  const b = $('banner');
  if (!text) {
    b.hidden = true;
    return;
  }
  b.replaceChildren(document.createTextNode(text));
  if (withLogin) b.append(el('button', { type: 'button', text: 'Prijavi se', onclick: () => location.reload() }));
  b.hidden = false;
}

async function api(path, { method = 'GET', body } = {}) {
  const init = { method, credentials: 'same-origin', redirect: 'manual', headers: {} };
  if (method !== 'GET') {
    init.headers['x-pult'] = '1';
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body || {});
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    banner('Nema veze s Pultom. Provjeri internet pa osvježi.');
    throw new Error('network');
  }
  const type = res.headers.get('content-type') || '';
  if (res.type === 'opaqueredirect' || res.status === 401 || !type.includes('application/json')) {
    banner('Prijava je istekla.', true);
    throw new Error('login');
  }
  if (!res.ok) {
    let err = {};
    try {
      err = await res.json();
    } catch {}
    const msg = {
      'no token': 'GitHub token nije postavljen (Cloudflare → pult → GITHUB_TOKEN), pa odgovor nije poslan.',
      github: `GitHub nije primio odgovor (HTTP ${err.status}). Provjeri token pa pokušaj ponovo.`,
      'already closed': 'To pitanje je već zatvoreno.',
    }[err.error];
    banner(msg || `Greška (${res.status}). Pokušaj ponovo.`);
    throw new Error(String(res.status));
  }
  banner('');
  return res.json();
}

function ago(iso) {
  if (!iso) return '';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'upravo';
  if (s < 3600) return `prije ${Math.round(s / 60)} min`;
  if (s < 86400) return `prije ${Math.round(s / 3600)} h`;
  const d = new Date(iso);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function appName(id) {
  return state.status?.apps.find((a) => a.id === id)?.name || id;
}

// ---- status tiles + filters ----

function renderStatus() {
  const s = state.status;
  if (!s) return;
  $('tiles').replaceChildren(
    ...s.targets.map((t) => {
      const st = t.state;
      const cls = !st ? '' : st.up ? 'up' : 'down';
      const what = !st ? 'još nije provjereno' : st.up ? `radi · ${st.last_ms} ms` : `ne radi · ${st.last_code ? 'HTTP ' + st.last_code : st.last_error}`;
      return el(
        'div',
        { class: 'tile' },
        el('div', { class: 'name' }, el('span', { class: `dot ${cls}` }), document.createTextNode(t.name)),
        el('div', { class: 'meta', text: what }),
        el('div', { class: 'meta', text: st ? ago(st.last_check) : '' }),
      );
    }),
  );
  const total = Object.values(s.unread).reduce((a, b) => a + b, 0);
  $('unread').textContent = total;
  $('unread').hidden = total === 0;
  if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});

  const openQ = s.questions ? s.questions.open : 0;
  const chips = [['all', 'Sve'], ['unread', `Nepročitano${total ? ' ' + total : ''}`], ['question', `Pitanja${openQ ? ' ' + openQ : ''}`]];
  for (const a of s.apps) chips.push([a.id, `${a.name}${s.unread[a.id] ? ' ' + s.unread[a.id] : ''}`]);
  $('filters').replaceChildren(
    ...chips.map(([id, label]) =>
      el('button', {
        type: 'button',
        text: label,
        'aria-pressed': String(state.filter === id),
        onclick: () => {
          state.filter = id;
          loadEvents();
        },
      }),
    ),
  );
}

// ---- events ----

function renderEvents(flashId) {
  const list = $('list');
  list.replaceChildren(
    ...state.events.map((e) => {
      const li = el(
        'li',
        { class: `item${e.urgent ? ' urgent' : ''}${e.read_at ? '' : ' unread'}`, id: `e${e.id}` },
        el('div', { class: 'head' }, el('span', { text: appName(e.app) + (e.urgent ? ' · hitno' : '') }), el('span', { text: ago(e.created) })),
        el('div', { class: 'title', text: e.title }),
        e.body ? el('div', { class: 'body', text: e.body }) : null,
        e.question ? answerLine(e.question) : null,
        e.link ? el('a', { href: e.link, target: '_blank', rel: 'noopener noreferrer', text: 'Otvori ↗' }) : null,
      );
      li.addEventListener('click', (ev) => {
        if (ev.target.tagName !== 'A') markRead(e);
      });
      if (e.link) li.querySelector('a').addEventListener('click', () => markRead(e));
      return li;
    }),
  );
  $('empty').hidden = state.events.length > 0;
  $('more').hidden = !state.more;
  if (flashId) {
    const n = $(`q${flashId}`) || $(`e${flashId}`);
    if (n) {
      n.classList.add('flash');
      n.scrollIntoView({ block: 'center' });
    }
  }
}

function query(before) {
  const p = new URLSearchParams({ limit: '50' });
  if (state.filter === 'unread') p.set('unread', '1');
  else if (state.filter === 'question') p.set('kind', 'question');
  else if (state.filter !== 'all') p.set('app', state.filter);
  if (before) p.set('before', String(before));
  return `/api/events?${p}`;
}

async function loadEvents(flashId) {
  const { events } = await api(query());
  state.events = events;
  state.more = events.length === 50;
  renderEvents(flashId);
  renderStatus();
}

async function loadMore() {
  const last = state.events[state.events.length - 1];
  if (!last) return;
  const { events } = await api(query(last.id));
  state.events.push(...events);
  state.more = events.length === 50;
  renderEvents();
}

async function markRead(e) {
  if (e.read_at) return;
  e.read_at = new Date().toISOString();
  if (state.status && state.status.unread[e.app]) state.status.unread[e.app]--;
  renderEvents();
  renderStatus();
  await api(`/api/events/${e.id}/read`, { method: 'POST' });
}

async function refresh(flashId) {
  state.status = await api('/api/status');
  await loadQuestions();
  await loadEvents(flashId);
}

// ---- question cards ----

function answerLine(q) {
  if (q.status === 'open') return el('div', { class: 'answer closed', text: 'Čeka tvoj odgovor (gore).' });
  if (q.status === 'closed') return el('div', { class: 'answer closed', text: 'Zatvoreno bez odgovora u Pultu.' });
  const a = q.answer || {};
  return el('div', { class: 'answer', text: `Odgovoreno: ${[a.choice, a.text].filter(Boolean).join(' – ')}` });
}

async function loadQuestions() {
  const { events } = await api('/api/questions');
  state.questions = events;
  renderQuestions();
}

function renderQuestions() {
  const box = $('questions-box');
  box.hidden = state.questions.length === 0;
  $('no-token').hidden = !(state.status && state.status.questions && !state.status.questions.token);
  $('questions').replaceChildren(...state.questions.map(questionCard));
}

function questionCard(e) {
  const q = e.question;
  const buttons = [];
  const textBox = q.own ? el('textarea', { placeholder: q.options.length ? 'Tvoj tekst (nije obavezno)' : 'Tvoj odgovor', maxlength: '4000' }) : null;
  const send = async (choice) => {
    const text = textBox ? textBox.value.trim() : '';
    if (!choice && !text) {
      textBox && textBox.focus();
      return;
    }
    for (const b of buttons) b.disabled = true;
    try {
      await api(`/api/questions/${q.id}/answer`, { method: 'POST', body: { choice, text } });
      await refresh();
    } catch {
      for (const b of buttons) b.disabled = false;
    }
  };
  for (const o of q.options) buttons.push(el('button', { type: 'button', text: o, onclick: () => send(o) }));
  const sendText = q.own ? el('button', { type: 'button', class: 'primary', text: q.options.length ? 'Pošalji samo tekst' : 'Pošalji', onclick: () => send('') }) : null;
  if (sendText) buttons.push(sendText);
  const close = el('button', {
    type: 'button',
    class: 'quiet',
    text: 'Zatvori',
    onclick: async () => {
      if (!confirm('Zatvoriti pitanje bez odgovora iz Pulta? (npr. već si odgovorio na GitHubu)')) return;
      await api(`/api/questions/${q.id}/close`, { method: 'POST' });
      await refresh();
    },
  });
  buttons.push(close);
  return el(
    'li',
    { class: `qcard${e.urgent ? ' urgent' : ''}`, id: `q${e.id}` },
    el('div', { class: 'head' }, el('span', { text: appName(e.app) + (e.urgent ? ' · hitno' : '') }), el('span', { text: ago(e.created) })),
    el('div', { class: 'q', text: q.question }),
    el('div', { class: 'where', text: `${q.repo.split('/')[1]} #${q.number}${q.issue_title ? ' · ' + q.issue_title : ''} · pita ${q.asker}` }),
    q.options.length ? el('div', { class: 'options' }, ...buttons.slice(0, q.options.length)) : null,
    textBox,
    q.post_error ? el('div', { class: 'err', text: `Zadnje slanje nije uspjelo (${q.post_error}).` }) : null,
    el(
      'div',
      { class: 'foot' },
      e.link ? el('a', { href: e.link, target: '_blank', rel: 'noopener noreferrer', text: 'Otvori na GitHubu ↗' }) : el('span'),
      el('span', {}, sendText, close),
    ),
  );
}

// ---- push on this device ----

function isIos() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
}
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}
function keyBytes(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pushState() {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  $('ios-help').hidden = !(isIos() && !isStandalone());
  if (!supported) {
    $('push-state').textContent = isIos() && !isStandalone() ? 'Najprije dodaj Pult na početni zaslon.' : 'Ovaj preglednik ne podržava obavijesti.';
    $('push-on').disabled = true;
    return;
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const phones = state.status ? state.status.phones : 0;
  if (Notification.permission === 'denied') {
    $('push-state').textContent = 'Obavijesti su blokirane u postavkama uređaja (Postavke → Obavijesti → Pult).';
  } else if (sub) {
    $('push-state').textContent = `Uključeno na ovom uređaju. Uređaja s obavijestima: ${phones}.`;
  } else {
    $('push-state').textContent = `Isključeno na ovom uređaju. Uređaja s obavijestima: ${phones}.`;
  }
  $('push-on').textContent = sub ? 'Ponovo poveži obavijesti' : 'Uključi obavijesti';
}

function turnOnPush() {
  // iOS: permission must be asked straight from the tap.
  Notification.requestPermission().then(async (perm) => {
    if (perm !== 'granted') {
      await pushState();
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api('/api/vapid');
    let sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    const label = isIos() ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Računalo';
    await api('/api/subscribe', { method: 'POST', body: { ...sub.toJSON(), label } });
    state.status = await api('/api/status');
    await pushState();
  });
}

// ---- settings: senders + secrets ----

function renderSettings() {
  const s = state.status;
  if (!s) return;
  $('email-state').textContent = s.email ? 'E-pošta za hitno: postavljena.' : 'E-pošta za hitno: još nije postavljena.';
  $('token-state').textContent = s.questions && s.questions.token ? 'GitHub token za odgovore: postavljen.' : 'GitHub token za odgovore: još nije postavljen.';
  $('version').textContent = `Verzija: ${s.version.tag || s.version.id || ''}`;
  $('senders').replaceChildren(
    ...s.senders.map((x) =>
      el(
        'li',
        {},
        el(
          'div',
          {},
          el('div', { text: x.app === 'github' ? 'GitHub (webhook)' : appName(x.app) }),
          el('div', { class: 'info', text: x.set ? `tajna postoji · ${x.last_used ? 'zadnja poruka ' + ago(x.last_used) : 'još bez poruka'}` : 'nema tajne' }),
        ),
        el('button', { type: 'button', text: x.set ? 'Nova tajna' : 'Napravi tajnu', onclick: () => newSecret(x.app, x.set) }),
      ),
    ),
  );
}

async function newSecret(app, exists) {
  if (exists && !confirm('Nova tajna odmah poništava staru – ta aplikacija više neće moći slati dok ne upišeš novu. Nastaviti?')) return;
  const { secret } = await api(`/api/senders/${app}/secret`, { method: 'POST' });
  $('secret-for').textContent = app === 'github' ? 'GitHub webhook' : appName(app);
  $('secret-value').textContent = secret;
  $('secret-box').hidden = false;
  state.status = await api('/api/status');
  renderSettings();
}

function hideSecret() {
  $('secret-value').textContent = '';
  $('secret-box').hidden = true;
}

// ---- start ----

async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  $('refresh').addEventListener('click', () => refresh().catch(() => {}));
  $('more').addEventListener('click', () => loadMore().catch(() => {}));
  $('read-all').addEventListener('click', async () => {
    const app = state.filter !== 'all' && state.filter !== 'unread' ? state.filter : undefined;
    await api('/api/events/read-all', { method: 'POST', body: { app } });
    await refresh();
  });
  $('open-settings').addEventListener('click', () => {
    renderSettings();
    pushState().catch(() => {});
    $('settings').showModal();
  });
  $('settings').addEventListener('close', hideSecret);
  $('push-on').addEventListener('click', turnOnPush);
  $('push-test').addEventListener('click', async () => {
    await api('/api/test-push', { method: 'POST' });
    await refresh();
  });
  $('secret-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('secret-value').textContent);
      $('secret-copy').textContent = 'Kopirano';
    } catch {
      $('secret-copy').textContent = 'Označi i kopiraj ručno';
    }
  });
  $('secret-hide').addEventListener('click', hideSecret);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh().catch(() => {});
  });

  const flash = Number(new URLSearchParams(location.search).get('e') || 0) || undefined;
  if (flash) history.replaceState(null, '', '/');
  await refresh(flash).catch(() => {});
  if (flash) {
    const e = state.events.find((x) => x.id === flash);
    if (e) markRead(e).catch(() => {});
  }
}

start();
