# Notes for AI agents (Claude Code, GPT/Codex, chats)

## Asking Andy a question (Pult question cards)

When you need a decision from Andy, write a GitHub comment on the issue or PR you are working on,
with this block. Pult shows it on Andy's phone as a card with buttons, and his answer comes back as a
comment on the same issue/PR (it starts with `**Odgovor (Pult):**`). Wait for that comment
before you go on with anything that depends on the answer.

````
```pult-question
Pitanje: Which database should the pilot use?
- Postgres
- SQLite
own: yes
```
````

- `Pitanje:` (or `Question:`) – one short question; more lines are allowed.
- `- option` – one line per button (up to 12). Keep each option short and self-explanatory.
- `own: yes` – adds a text box for Andy's own answer. Without options there is always a text box.
- `urgent: yes` – only for real blockers: it rings even at night and is emailed after 15 minutes.
- One comment may hold up to 5 blocks; each becomes its own card.
- Only comments by Andy's account and known bots (`claude[bot]`, `github-actions[bot]`,
  `chatgpt-codex-connector[bot]`, `copilot-swe-agent[bot]`) become cards. Edited comments are ignored,
  so post a new comment instead of editing.
- Never put secrets in a question.
