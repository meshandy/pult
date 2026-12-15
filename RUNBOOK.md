# Pult – runbook

How Pult was set up and the steps that worked. Dashboard and GitHub website only (no local installs needed).
Undo steps are plain text on purpose.

## Live setup (done 14–15 Dec 2026)

| # | What | Where | Undo |
|---|------|-------|------|
| 1 | Worker `pult` connected to GitHub `meshandy/pult`; push to `main` = deploy (Workers Builds, deploy `npx wrangler deploy`) | Workers & Pages → pult | Settings → Delete |
| 2 | Access app **pult**: `pult.kharcan.trade`, policy **Andy only** (Allow, Emails = Andy's Gmail), session 1 month | Zero Trust → Access controls → Applications | Delete the app |
| 3 | Access app **Pult – signed inbox**: `pult.kharcan.trade/in`, policy **Signed inbox** (Bypass, Everyone) | same | Delete the app |
| 4 | Worker variable `ACCESS_AUD` (Text) = AUD tag of the "pult" Access app | pult → Settings → Variables and secrets | Delete it → Deploy (API then stays closed) |
| 5 | Custom domain `pult.kharcan.trade` (also in `wrangler.toml` → `routes`) | pult → Settings → Domains & Routes | Remove the domain and the `routes` line |
| 6 | Email Routing on for kharcan.trade (MX route1–3.mx.cloudflare.net, SPF, DKIM), Andy's Gmail verified; Worker secret `NOTIFY_EMAIL` = that Gmail | kharcan.trade → Email → Email Routing; pult → Settings | Delete the secret; Email Routing → Settings → Disable |
| 7 | iPhone: Safari → pult.kharcan.trade → Share → Add to Home Screen → open from Home Screen → ⚙︎ → Uključi obavijesti → Pošalji probnu | iPhone | Delete the app icon |
| 8 | GitHub webhooks on uplatnice, uplatito, tezga, kunaklub, participant-validation-chatbot, picassist-knowledge, pult: URL `https://pult.kharcan.trade/in/github`, `application/json`, the one **GitHub (webhook)** secret, events Pull requests + Workflow runs | each repo → Settings → Webhooks | Delete the webhook |

## Checks

- Public ping (no login): `https://pult.kharcan.trade/in/ping` → `{"ok":true,…}`
- Login: private window → `https://pult.kharcan.trade/` → Cloudflare login page.
- Who am I through Access: `https://pult.kharcan.trade/cdn-cgi/access/get-identity`
- workers.dev is off: `https://pult.zabily.workers.dev/in/ping` → "There is nothing here yet".
- Phone subscriptions and Apple's last answer (D1 → pult → Console, read-only):
  `SELECT label, last_status, last_ok, created FROM subscriptions;` (201 = accepted)
- Claude's workspace: `git clone https://github.com/meshandy/pult && cd pult && npm ci && bash scripts/check.sh`

## Lessons

- No push at night? Sleep/Focus mode hides it – look in Notification Center first.
- GitHub webhook 401 = wrong secret. Use the **GitHub (webhook)** row in Pult (not an app row), copy with the copy button.
  "Redeliver" may resend the old signature – delete and re-add the webhook for a fresh ping.
- One GitHub secret for all repos; "Nova tajna" breaks every webhook until they all get the new one.
- The "Update your Wrangler configuration" banner after adding a dashboard variable can be ignored (`keep_vars = true`).

## Open

- Email backup is untested end to end (it sends only when an urgent event stays unread 15 min).
- An Uplatnice sender secret was made by mistake on 15 Dec – press **Nova tajna** for Uplatnice when connecting it.
- Check on the first live day that every health tile shows the expected code (the Tezga ads URL is a best guess).
