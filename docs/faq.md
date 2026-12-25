# FAQ & troubleshooting

**Is MailNex SaaS?** No. It is self-hosted, single-operator software. You run
it, you own the data, there is no public signup.

**Will it send real email after install?** No. Demo mode is the default,
external sending is disabled, and demo mail goes to local Mailpit.

**Do I need an AI key?** No. Mock providers run the demo. Add a provider key
in Settings (write-only, encrypted) when you want live AI features.

**Which database?** The 0.9.3 build targets MySQL/MariaDB (aaPanel-friendly);
earlier PostgreSQL migrations are retained in the repo. Do not mix `.env`
files or backups between database variants.

**Login redirects to localhost behind a proxy.** Set `WEB_BASE_URL` to your
real public origin and restart; the app prefers it over forwarded host headers.

**Dashboard loads but API calls fail.** Check `npm run health`, the API health
endpoint, Redis, and that `API_URL`/`NEXT_PUBLIC_API_URL` match your setup.

**Can I use the bundled offers/copy as-is?** Treat them as editable examples.
Replace prices, proof, and claims with your own verified information.

**Is cold email legal?** It depends on jurisdiction, consent, and how you
identify yourself and handle opt-outs. MailNex provides suppression and
unsubscribe tooling; legal compliance is your responsibility.
