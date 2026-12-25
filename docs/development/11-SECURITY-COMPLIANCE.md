# 11 — Security, Privacy, Compliance

Not legal advice. the owner should confirm country rules with a qualified adviser before enabling any country beyond the defaults.

## 1. Threat model (single owner, public pages)

| Asset | Threat | Control |
|---|---|---|
| Mailbox app passwords | DB leak, log leak | AES-256-GCM at rest, key only in env, pino redaction, never returned by API |
| Dashboard | Password guessing, session theft | argon2id, lockout, TOTP, Secure/HttpOnly cookies, CSRF tokens, Caddy HTTPS + HSTS |
| Public booking/audit/unsubscribe | Enumeration, abuse, spam bookings | Signed JWTs with jti, rate limits, honeypot, timing check, no IDs in URLs |
| Lead data | Over-collection, retention | Minimal fields, retention jobs, deletion workflow |
| Sending reputation | Bug sends too much / to wrong people | Gates, caps, demo env cannot construct real adapters, kill switch |
| AI provider | Prompt injection via inbound email | Inbound text is data only; classifier output is a closed enum; reply drafts never auto-send for low confidence/price/legal; no tool use in AI calls |

## 2. Authentication

- Single owner row. Password set at first boot via `pnpm owner:init` (prompts in terminal; never via web before auth exists).
- argon2id (`memoryCost 19456, timeCost 2, parallelism 1`).
- Lockout: 5 failures / 15 min per IP and globally → 15 min lock + Telegram danger alert.
- TOTP (`otplib`), required before `live` env (preflight item).
- Sessions: random 32-byte id in Redis, 14-day sliding, rotated on login, invalidated on password change.
- Dashboard host `app.<domain>` separate from public host `go.example.com`; dashboard cookies scoped to the dashboard host only.

## 3. Encryption of secrets

```ts
// packages/shared/crypto.ts
// key: 32 bytes base64 in env CREDENTIALS_KEY_V1 (v2 for rotation)
encrypt(plaintext) → Buffer.concat([iv(12), tag(16), ciphertext]); store key_version
decrypt(buf, keyVersion)
```

Rotation: add `CREDENTIALS_KEY_V2`, run `pnpm secrets:rotate` (re-encrypts all rows, updates `key_version`), then remove V1.

## 4. Tokens

| Token | Secret env | Claims | Expiry |
|---|---|---|---|
| Unsubscribe | `UNSUB_TOKEN_SECRET` | `sub` lead, `em` email hash prefix, `jti` | none |
| Booking attribution | `BOOKING_TOKEN_SECRET` | `lid, cid, thid, vid, jti` | 30 d |
| Booking manage | `BOOKING_TOKEN_SECRET` | `bid, jti` (must equal `bookings.token_jti`) | start + 1 d |
| Audit page | `AUDIT_PAGE_TOKEN_SECRET` | `ap, jti` | 45 d |
| Calendar feed | `CALENDAR_FEED_KEY` (random string) | — | rotate manually |

All HS256 via `jose`, `alg` pinned on verify.

## 5. Web hardening

- Caddy: automatic TLS, HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` minimal.
- CSP per route group (dashboard allows self only; audit page allows Loom frame).
- Upload: CSV/XLSX only, ≤ 20 MB, parsed in worker with `papaparse` / `exceljs` (no macros, formulas read as values), stored outside web root.
- Dependency updates weekly (`pnpm outdated` in CI); `pnpm audit` in CI.
- Postgres and Redis bound to the Docker network only; Redis with password.

## 6. Data protection workflow

- Lawful basis recorded per list (`legal_basis_note`, default legitimate interest for B2B). A short legitimate-interest assessment template is stored in Settings and linked from each list.
- Data minimisation: store only business contact data + public store data.
- Access request: `pnpm lead:export <email>` → JSON of all rows for that person.
- Deletion request (`POST /api/leads/:id/forget`): in one transaction via `SECURITY DEFINER` function `forget_lead(uuid)`:
  1. insert `suppression_hashes(sha256(lower(email)||pepper))` and email suppression with reason `legal_request` (immutable),
  2. null PII columns in `leads`, `messages.body_text`, `bookings` personal fields, delete raw `.eml` files and audit page,
  3. keep IDs in `events` and `automation_actions` (no PII),
  4. log `automation_actions` `lead.forgotten`.
- Import checks every row against `suppression_hashes` so a forgotten person is never re-added.
- Retention per 02-DATABASE §6.

## 7. Country rules enforced in code

| Country | Default | Rule in code |
|---|---|---|
| GB | allowed | Only `legal_form ∈ {limited, llp}` auto-sends; `unknown` → review; `sole_trader/partnership` → reject. Sender identity + address + opt-out in every email |
| US | off until US wave | CAN-SPAM: truthful From/Subject, physical address, opt-out honoured within 10 business days (we do it instantly) |
| IE, EU (e.g. NL) | off | Enable only after advice; NL guidance indicates prior consent for commercial email |
| DE | blocked (hard) | Cannot be enabled from UI |
| CA | blocked (hard) | CASL consent model |
| AU | off | Spam Act consent/inferred-consent review needed |
| Others | off | |

Personal-looking free-mail addresses (`gmail.com`, `outlook.com`, `yahoo.*`, `icloud.com`) at UK stores → treated as likely sole trader → review.

## 8. Provider policy

- Never send cold email via Resend/SES/SendGrid/Mailgun/Postmark.
- Never use the main domain `example.com` for cold sends (`domains.is_main_domain=true` → gate block).
- Never use warmup networks or engagement pools.
- Never evade a suspension: a `burned` or provider-suspended mailbox cannot be replaced automatically; the owner decides.
