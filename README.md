# Pult

Owner's desk for Andy's apps: one phone app (iPhone Home Screen) with
**notifications, a health watch, question cards and (later) tap-to-deploy**.
Plan and decisions: project doc `pult/PLAN.md`; operations: `pult/RUNBOOK.md`.

- Runs as one **Cloudflare Worker** (+ D1 database, cron every 5 min) at `https://pult.kharcan.trade`.
- The whole site sits behind **Cloudflare Access** (Andy's Google login). `/api/*` checks the Access token again.
- `/in/*` is open to the internet but every call must be **signed**: apps with their Pult secret, GitHub with its webhook secret.
- Secrets are made in Pult (Settings → Pošiljatelji), shown once and stored only in D1. VAPID keys are made by Pult itself.
- No visitor data: Pult only checks status codes of the sites.

## Batch 1 (this version)
- Inbox with filters, read/unread, links; status tiles for Uplatnice, Ladica, Tezga (pages + ads), Spletica, PicAssist.
- Health watch every 5 min → urgent alert after 2 failures in a row, "ponovo radi" when back.
- Web Push to the phone; quiet hours 22–07 (only urgent rings, one summary after 7:00).
- Email backup: urgent + unread for 15 min → one email (Cloudflare Email Routing on kharcan.trade).
- GitHub webhook: new / ready / merged PRs, failed workflow runs.

## Batch 2 (question cards)
- A GitHub issue/PR comment with a `pult-question` block (format: `AGENTS.md`) becomes a card in Pult
  with one button per option and, if allowed, a text box. Only Andy's account and known bots may ask (`src/config.js`).
- Andy's answer is posted back as a comment on the same issue/PR with the Worker secret `GITHUB_TOKEN`
  (fine-grained token: Issues + Pull requests read/write on the connected repos). Open cards stay on top until answered or closed.
- Normal push (quiet hours apply); `urgent: yes` in the block makes it ring like an urgent event.

## Send an event (from a server)
```
PULT_APP=tezga PULT_SECRET_FILE=/etc/pult.secret scripts/send-event.sh deploy "Deploy 62f2ef2 gotov" "Zdravlje OK" "https://tezga.com.hr"
```
Protocol: `POST /in/event` with JSON `{kind, title, text, link, urgent}` and headers
`X-Pult-App`, `X-Pult-Time` (unix seconds, ±5 min) and
`X-Pult-Signature` = hex HMAC-SHA256(secret, `time + "." + body`). The same signed message twice is stored once.

## GitHub webhook
Payload URL `https://pult.kharcan.trade/in/github`, content type `application/json`,
secret = the "GitHub (webhook)" secret from Pult, events: Pull requests + Workflow runs + Issue comments.

## Develop
```
npm ci
bash scripts/check.sh        # code, tests, config dry-run, live ping
python3 test/ui_check.py     # screenshot of the app with fake data
```
Deploy = push to `main` (Cloudflare Workers Builds runs `npx wrangler deploy`).
Tables are created by the Worker on first use (no migration step).
