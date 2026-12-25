# Contributing to MailNex

Thanks for helping improve MailNex.

## Ground rules

- Never commit real prospect data, mailbox credentials, API keys, `.env`
  files, backups, or screenshots containing real people. Use fictional
  `.test` fixtures.
- Keep demo mode safe: external sending must stay off by default, and safety
  gates (suppression, caps, kill switch, unsubscribe) must fail closed.
- Do not add scraping, fake-warmup, or lead-data harvesting features.

## Development

```bash
npm install
cp .env.example .env
npm run db:migrate
npm run db:seed
npm run dev
npm run typecheck
npm test
```

## Pull requests

Describe the problem, the change, and how you verified it. Add or update tests
for behavior changes, update docs/changelog when user-facing behavior changes,
and keep diffs focused. Security fixes: see [SECURITY.md](SECURITY.md) —
please do not open a public issue with exploit details or secrets.
