# 07 — Sending, Deliverability, Capacity

## 1. Mail adapter interface

```ts
// packages/providers/mail/types.ts
export interface MailSender {
  send(mime: OutboundMime): Promise<SendResult>;
  verifyConnection(): Promise<ConnectionReport>;     // SMTP EHLO+AUTH, plain-language steps
}
export interface MailReader {
  sync(state: ImapState): AsyncIterable<InboundRaw>;  // yields new messages since state
  findInSent(rfcMessageId: string): Promise<{ date: Date } | null>;
  folders(): Promise<string[]>;
}
export type SendResult =
  | { kind: 'accepted'; providerResponse: string; acceptedAt: Date }
  | { kind: 'hard_bounce'; code: string; text: string }
  | { kind: 'temp_fail'; code: string; text: string; retryAfter?: number }
  | { kind: 'rate_limited'; code: string; text: string }
  | { kind: 'auth_error'; code: string; text: string }
  | { kind: 'content_rejected'; code: string; text: string };
```

Registered adapters by env:

| Adapter | `demo` | `pilot`/`live` |
|---|---|---|
| `MailpitSender/Reader` | ✅ | ❌ (not registered) |
| `GoogleSmtpSender` + `GoogleImapReader` (app password) | ❌ | ✅ first build |
| `GmailApiSender/Reader` (OAuth, Internal app) | — | Phase 2 |
| `MicrosoftOAuth…` | — | typed stub |

In `demo`, the registry **cannot** construct a real adapter — external sending is impossible by construction, not by flag.

Google SMTP: `smtp.gmail.com:465` TLS, user = mailbox email, pass = 16-char app password (requires 2-Step Verification on that user). IMAP: `imap.gmail.com:993`.

## 2. Message construction

```text
From: MailNex Owner <owner@<sending-domain>>
To: <prospect>
Subject: <subject>                         (follow-ups: "Re: <step-1 subject>")
Date: <RFC 2822>
Message-ID: <{uuidv7}@{sending-domain}>
In-Reply-To: <previous Message-ID>        (follow-ups only)
References: <root> <...previous>          (follow-ups only)
List-Unsubscribe: <https://go.example.com/u/{token}>, <mailto:owner@<sending-domain>?subject=unsubscribe>
List-Unsubscribe-Post: List-Unsubscribe=One-Click
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: quoted-printable
```

- No `Precedence: bulk`, no tracking pixel, no HTML (minimal HTML only if `html_enabled` setting, Phase 2).
- Body footer (every step):

```text
MailNex Owner
E-commerce developer · example.com
<business address>

Not relevant? Reply "stop" and I won't email you again.
```

The visible opt-out is reply-based, so step 1 stays link-free; one-click unsubscribe is in the header. `example.com` in the signature is plain text (not hyperlinked by us; some clients auto-link it — acceptable, and it is the honest identity).

- Token for unsubscribe: JWT HS256 `{ sub: leadId, em: sha256(email)[:16], jti }`, no expiry. Secret `UNSUB_TOKEN_SECRET`.
- After SMTP accept, Gmail keeps the supplied Message-ID in practice; the sender still verifies via `findInSent` during crash recovery and stores whatever ID the Sent copy has.

## 3. Bounce and error taxonomy

### At SMTP time (send response)

| Response pattern | Kind | Action |
|---|---|---|
| `5.1.1`, `5.1.10`, `550 ... does not exist`, `5.2.1 disabled` | hard_bounce | Suppress email (`hard_bounce`), stop enrollment, health −5 |
| `5.4.5 Daily user sending limit exceeded` | rate_limited | Rest mailbox 24 h, notify danger |
| `421 4.7.0`, `4.7.28`, `450 4.2.1` rate | rate_limited / temp | Rest 6 h (4.7.x) or retry 15 min |
| `5.7.1 ... unsolicited`, `5.7.1 ... spam`, `5.7.26` DMARC | content_rejected | Pause campaign; if `5.7.26` → run DNS check, pause all campaigns on that domain |
| `535 5.7.8`, `534`, login failed | auth_error | Mailbox → `disconnected`, notify danger |
| Other `4xx` | temp_fail | Retry: 15 m, 1 h, 4 h, then dead-letter |
| Other `5xx` | hard_bounce if recipient-specific text, else content_rejected | |

### Asynchronous bounces (DSN in inbox)

Parsed by `reply-sync` (08). `Status: 5.x.x` → hard bounce actions above for the `Final-Recipient`. `5.2.2 mailbox full` → soft: suppress after 3 occurrences in 30 days. `4.x.x` delayed DSN → ignore (wait for final).

## 4. DNS checks (`health-check` job, daily + on connect)

Using Node `dns/promises` with a 5 s timeout and public resolver fallback (1.1.1.1).

| Check | Pass condition |
|---|---|
| MX | ≥ 1 record |
| SPF | Exactly one `v=spf1` TXT; includes `_spf.google.com` for Google; recursive DNS-lookup count ≤ 10; ends `~all` or `-all` |
| DKIM | `google._domainkey.<domain>` TXT has `p=`; key length ≥ 1024 (2048 preferred → warning if 1024) |
| DMARC | `_dmarc.<domain>` TXT `v=DMARC1`; `p=none` acceptable while ramping, recommend `quarantine` after 30 clean days; `adkim/aspf` relaxed OK |
| Website | `https://<domain>` returns 200 or 301/302 to `example.com` |
| Blocklist (Phase 2) | Spamhaus DBL lookup for domain |

Any of MX/SPF/DKIM/DMARC failing → mailbox ineligible for campaigns (gate `DNS_FAILING`), notify danger once per day.

## 5. Mailbox health score (0–100)

| Factor | Max | Scoring |
|---|---|---|
| DNS | 35 | SPF 10, DKIM 15, DMARC 10 |
| Bounce rate, last 7 d (min 20 sends, else full points) | 20 | < 1%: 20 · < 2%: 15 · < 3%: 8 · else 0 |
| Complaint signals, last 30 d | 15 | none: 15 · any: 0 |
| Human reply rate, last 14 d (min 50 sends, else 6) | 10 | ≥ 3%: 10 · ≥ 1%: 6 · else 2 |
| Provider errors, last 7 d (auth, rate limit, content) | 10 | 0: 10 · 1: 5 · more: 0 |
| Ramp progress | 10 | `min(1, rampDay / 21) × 10` |

State rules (also in 10-AUTOMATION-RULES): `< 60 → resting 7 d`, `< 30 → burned`, `≥ 70 and ramp done → healthy`.

## 6. Caps and ramp

```ts
// packages/core/capacity.ts
export function dailyCap(mb: Mailbox, today: Date): number {
  if (mb.dailyCapOverride) return Math.min(mb.dailyCapOverride, 30);
  const d = daysSince(mb.rampStartedOn, today) + 1;
  if (d <= 7) return 5;
  if (d <= 14) return 10;
  if (d <= 21) return 15;
  return 20;
}
export const SENDS_PER_PROSPECT = 3.3;       // recalibrated monthly from actual data
export const RESERVE_RATIO = 0.8;

export function newProspectsPerDay(mailboxes: Mailbox[], followUpsDueNext14d: number, today: Date) {
  const eligible = mailboxes.filter(m => m.state === 'healthy' || m.state === 'warming');
  const sendsPerDay = eligible.reduce((s, m) => s + dailyCap(m, today), 0);
  const usable = Math.floor(sendsPerDay * RESERVE_RATIO);
  const reservedForFollowUps = Math.ceil(followUpsDueNext14d / 10);   // 10 send-days in 14 calendar days (Mon–Thu ≈ 8; use campaign weekdays)
  const forNew = Math.max(0, usable - reservedForFollowUps);
  return { sendsPerDay, usable, reservedForFollowUps, newPerDay: forNew };
}
```

- Caps are rolling 24 h (Redis ZSET, see 04 §4), not calendar day.
- `pilot` env forces cap ≤ 10 per mailbox.
- If > 1 in 5 mailboxes is resting → `newPerDay = 0` for the day; follow-ups continue.
- Campaign `daily_new_cap`, if set, is `min(set, planner)`.

## 7. Mailbox assignment

At enrollment: choose eligible mailbox with the most free capacity over the next 14 days, tie-break by health; never assign a lead to a mailbox on the same domain as a previous enrollment of that lead's company (avoid same domain hitting one company twice in a cycle). Sticky for the whole sequence.

## 8. Seed test (pre-pilot gate)

`POST /api/mailboxes/:id/seed-test` sends a real step-1-style message to each address in `SEED_INBOXES` (the owner's own Gmail/Outlook/Yahoo). the owner marks for each: inbox / promotions / spam, and the system checks via the received headers he pastes (or via IMAP if the seed inbox is connected read-only): SPF=pass, DKIM=pass, DMARC=pass, List-Unsubscribe present, threading of a follow-up. All pass → setting `seed_test_passed_at`.

## 9. Domains plan (operational)

- 1 domain per 3 inboxes. Names close to the brand, e.g. `ownerhassan.co`, `example.com`, `owner-studio.com` (the owner chooses).
- Each domain: Google Workspace users, DKIM 2048, SPF, DMARC `p=none` + `rua` to a monitored address, website redirect to `example.com`.
- Use each new inbox for real low-volume correspondence in week 0–1; no warmup network.
