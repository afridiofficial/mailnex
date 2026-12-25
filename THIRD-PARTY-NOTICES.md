# Third-Party Notices

MailNex is the owner's private system. It uses the open-source
components below; each remains under its own licence. Full licence texts
ship inside `node_modules/<package>/LICENSE` (or equivalent) in a source
checkout. Versions are pinned in `package-lock.json`.

## Runtime

- **ipaddr.js** 2.2.0 — MIT — https://github.com/whitequark/ipaddr.js
  (IPv4/IPv6 parsing and range classification for SSRF defence)
- **qrcode-generator** — MIT — local TOTP QR generation
- **read-excel-file** — MIT — XLSX parsing (behind MailNex's zip pre-scan)
- **Inter** font — SIL Open Font License 1.1 — bundled with licence file
- Frameworks and libraries (Fastify, Next.js, React, Drizzle ORM, BullMQ,
  ioredis, pg, nodemailer, imapflow, zod, TypeScript and their transitive
  dependencies) — MIT / Apache-2.0 / BSD / ISC, except sharp/libvips
  image components under LGPL. See `package-lock.json` for the exact set.

## Development / testing only (not in the production runtime)

- **fast-check** 4.11.0 — MIT — https://github.com/dubzzz/fast-check
- **axe-core** 4.14.1 — MPL-2.0 — https://github.com/dequelabs/axe-core
  (used unmodified as a dev tool; no axe-core source is copied into
  MailNex)
- **puppeteer-core** 26.1.0 — Apache-2.0 —
  https://github.com/puppeteer/puppeteer

## Design guidance

- **Unslop** — CC BY 4.0 — https://github.com/heydamir/unslop by
  Damir Sokolovsky (@heydamir). Design guidance used in Stages 2–3;
  attribution given here per the licence.

No Efferd Pro or other proprietary code is included. No fake-warmup,
scraping, or lead-data components are used.
