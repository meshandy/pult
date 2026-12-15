// Apps Pult knows. `id` is used in events, secrets and filters.
export const APPS = [
  { id: 'uplatnice', name: 'Uplatnice' },
  { id: 'ladica', name: 'Ladica' },
  { id: 'tezga', name: 'Tezga' },
  { id: 'spletica', name: 'Spletica' },
  { id: 'picassist', name: 'PicAssist' },
  { id: 'pult', name: 'Pult' },
];

// Senders that may get a signing secret: every app + GitHub (webhook secret).
export const SENDERS = [...APPS.filter((a) => a.id !== 'pult').map((a) => a.id), 'github'];

// Health watch: every 5 minutes. `ok` = HTTP codes that mean "up"
// (401 = up for sites behind a password: Spletica pilot, PicAssist demo).
export const HEALTH_TARGETS = [
  { id: 'uplatnice', app: 'uplatnice', name: 'Uplatnice', url: 'https://pay.kharcan.trade/', ok: [200] },
  { id: 'ladica', app: 'ladica', name: 'Ladica', url: 'https://ladica.com.hr/', ok: [200] },
  { id: 'tezga', app: 'tezga', name: 'Tezga (stranice)', url: 'https://tezga.com.hr/', ok: [200] },
  { id: 'tezga-ads', app: 'tezga', name: 'Tezga (oglasi)', url: 'https://s.tezga.com.hr/api/health', ok: [200] },
  { id: 'spletica', app: 'spletica', name: 'Spletica', url: 'https://spletica.com.hr/', ok: [401] },
  { id: 'picassist', app: 'picassist', name: 'PicAssist', url: 'https://picassist.eu/', ok: [401] },
];

// GitHub repo → app.
export const REPO_APP = {
  'meshandy/uplatnice': 'uplatnice',
  'meshandy/uplatito': 'ladica',
  'meshandy/tezga': 'tezga',
  'meshandy/kunaklub': 'spletica',
  'meshandy/participant-validation-chatbot': 'picassist',
  'meshandy/picassist-knowledge': 'picassist',
  'meshandy/pult': 'pult',
};

// Question cards: besides the repo owner (Andy), only these GitHub logins may ask (lower case).
export const QUESTION_ASKERS = [
  'meshandy',
  'claude[bot]',
  'github-actions[bot]',
  'chatgpt-codex-connector[bot]',
  'copilot-swe-agent[bot]',
];

export const FAILS_BEFORE_ALERT = 2; // health checks in a row
export const EMAIL_AFTER_MIN = 15; // urgent + unread this long → email
export const QUIET_FROM = 22; // local hour, inclusive
export const QUIET_TO = 7; // local hour, exclusive
export const KEEP_DAYS = 180; // read events older than this are deleted

export function appName(id) {
  return APPS.find((a) => a.id === id)?.name || id;
}
