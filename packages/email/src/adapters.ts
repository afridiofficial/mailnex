// Real mailbox adapters (07-SENDING-DELIVERABILITY §1–2, 08-INBOX-REPLIES §1).
//
// SAFETY, by construction: createSmtpProvider REFUSES to exist unless
// SENDING_MODE is pilot|live AND EXTERNAL_SENDING_ENABLED=true. There is no config
// option, argument or test flag that overrides that. In demo the only sender that can
// be constructed is the local Mailpit one in ./index.ts, and every send still has to
// pass packages/core/src/gates.ts first — this file is transport, never permission.
//
// Provider is still the owner's open choice (PRD), so presets cover Google, Microsoft and
// generic SMTP/IMAP rather than assuming Google Workspace.

import crypto from "node:crypto";
import nodemailer from "nodemailer";
import type { Outgoing, SenderProvider } from "./index.ts";

export interface MailboxPreset {
  id: string; label: string;
  smtpHost: string; smtpPort: number; smtpSecure: boolean;
  imapHost: string; imapPort: number;
  dkimSelector?: string; spfInclude?: string; note: string;
}

export const MAILBOX_PRESETS: Record<string, MailboxPreset> = {
  google: {
    id: "google", label: "Google Workspace / Gmail",
    smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecure: true, imapHost: "imap.gmail.com", imapPort: 993,
    dkimSelector: "google", spfInclude: "_spf.google.com",
    note: "Needs 2-Step Verification on the mailbox, then a 16-character app password. Turn DKIM on in the Admin console and publish the 2048-bit key.",
  },
  microsoft: {
    id: "microsoft", label: "Microsoft 365 / Outlook",
    smtpHost: "smtp.office365.com", smtpPort: 587, smtpSecure: false, imapHost: "outlook.office365.com", imapPort: 993,
    dkimSelector: "selector1", spfInclude: "spf.protection.outlook.com",
    note: "Port 587 with STARTTLS. Microsoft has been retiring basic SMTP/IMAP auth tenant by tenant — if login is refused, this mailbox needs OAuth, not a different password.",
  },
  zoho: {
    id: "zoho", label: "Zoho Mail",
    smtpHost: "smtp.zoho.com", smtpPort: 465, smtpSecure: true, imapHost: "imap.zoho.com", imapPort: 993,
    dkimSelector: "zoho", spfInclude: "zoho.com",
    note: "Use an application-specific password, and check the regional host (.com / .eu / .in) matches the account.",
  },
  generic: {
    id: "generic", label: "Any other SMTP + IMAP mailbox",
    smtpHost: "", smtpPort: 465, smtpSecure: true, imapHost: "", imapPort: 993,
    note: "Fill in the hosts from your provider. 465 = implicit TLS, 587 = STARTTLS. Never port 25, never plain text.",
  },
};

/**
 * Decrypt a mailbox secret stored by apps/api/src/extra.ts encryptSecret():
 * AES-256-GCM, key = sha256(MAILBOX_ENCRYPTION_KEY), format base64(iv).base64(authTag).base64(ciphertext).
 * The plaintext is returned to the caller and never logged, cached or put in an error.
 */
export function decryptSecret(stored: string, keyMaterial = process.env.MAILBOX_ENCRYPTION_KEY || process.env.APP_SECRET): string {
  if (!keyMaterial || keyMaterial.length < 32)
    throw new Error("MAILBOX_ENCRYPTION_KEY (32+ characters) is missing from the private .env, so stored mailbox credentials cannot be opened.");
  const [iv, tag, data] = (stored ?? "").split(".");
  if (!iv || !tag || !data) throw new Error("Stored mailbox credential is not in the expected encrypted format. Reconnect the mailbox.");
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", crypto.createHash("sha256").update(keyMaterial).digest(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Mailbox credential would not decrypt — MAILBOX_ENCRYPTION_KEY has probably changed since it was saved. Reconnect the mailbox with a fresh app password.");
  }
}
export const decryptMailboxSecret = decryptSecret;

const addressOf = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

export interface BuildMessageInput {
  from: string; to: string; subject: string; text: string;
  /** Only when the campaign tracks opens/clicks; plain text always goes too. */
  html?: string;
  idempotencyKey: string;
  unsubscribeUrl?: string;
  inReplyTo?: string;
  references?: string[] | string;
  date?: Date;
  replyTo?: string;
}

/**
 * RFC-shaped plain-text message (07 §2): stable Message-ID derived from the idempotency
 * key (so a crash-retry is recognisably the same message, and Sent-folder recovery can
 * find it), one-click List-Unsubscribe, real threading on follow-ups.
 * Plain text by default: no pixel, no HTML, no Precedence: bulk, no fake
 * identity. The one exception is a campaign the owner switched tracking ON for,
 * where the sender passes a simple HTML alternative alongside the text.
 */
export function buildMessage(m: BuildMessageInput) {
  const domain = addressOf(m.from).split("@")[1] || "localhost";
  const local = crypto.createHash("sha256").update(m.idempotencyKey).digest("hex").slice(0, 32);
  const messageId = `<${local}@${domain}>`;
  const angle = (s: string) => (s.trim().startsWith("<") ? s.trim() : `<${s.trim()}>`);
  const refs = (Array.isArray(m.references) ? m.references : m.references ? m.references.split(/\s+/) : []).filter(Boolean).map(angle);
  const headers: Record<string, string> = {
    "Message-ID": messageId,
    "X-Idempotency-Key": m.idempotencyKey,
    "MIME-Version": "1.0",
  };
  if (m.unsubscribeUrl) {
    headers["List-Unsubscribe"] = `<${m.unsubscribeUrl}>, <mailto:${addressOf(m.from)}?subject=unsubscribe>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  if (m.inReplyTo) {
    headers["In-Reply-To"] = angle(m.inReplyTo);
    if (!refs.includes(angle(m.inReplyTo))) refs.push(angle(m.inReplyTo));
  }
  if (refs.length) headers["References"] = refs.join(" ");
  return {
    from: m.from, to: m.to, subject: m.subject, text: m.text, html: m.html,
    replyTo: m.replyTo, date: m.date ?? new Date(),
    messageId, idempotencyKey: m.idempotencyKey, headers,
  };
}

export interface SmtpConfig {
  preset?: string;
  host?: string; port?: number; secure?: boolean;
  username: string;
  /** Plain app password (env/secret store only) … */
  password?: string;
  /** … or the encrypted value from the mailboxes table, decrypted here and nowhere else. */
  encryptedCredentials?: string;
  from?: string;
  name?: string;
}

export function externalSendingAllowed(env: NodeJS.ProcessEnv = process.env): { ok: boolean; reason: string } {
  const mode = (env.SENDING_MODE ?? "demo").toLowerCase();
  if (!["pilot", "live"].includes(mode))
    return { ok: false, reason: `SENDING_MODE is "${mode}". Real mailbox adapters cannot even be constructed in demo — local Mailpit is the only sender.` };
  if (env.EXTERNAL_SENDING_ENABLED !== "true")
    return { ok: false, reason: `SENDING_MODE is ${mode} but EXTERNAL_SENDING_ENABLED is not "true". Both switches, plus passing DNS in the send gate, are required.` };
  return { ok: true, reason: `${mode} mode with external sending enabled. The per-message gate still checks DNS, caps, window and suppression.` };
}

/** SMTP sender for the owner's own mailbox. Throws unless pilot/live + external sending on. */
export function createSmtpProvider(config: SmtpConfig): SenderProvider & { verifyConnection(): Promise<{ ok: boolean; detail: string }> } {
  const allowed = externalSendingAllowed();
  if (!allowed.ok) throw new Error(`Refusing to build a real SMTP sender. ${allowed.reason}`);
  const preset = MAILBOX_PRESETS[config.preset ?? "generic"] ?? MAILBOX_PRESETS.generic;
  const host = config.host || preset.smtpHost;
  const port = config.port ?? preset.smtpPort;
  if (!host) throw new Error("This mailbox has no SMTP host. Pick a provider preset or fill in the host.");
  if (["127.0.0.1", "localhost", "mailpit"].includes(host))
    throw new Error("That is the local Mailpit host — use LocalMailpitProvider, not the real SMTP adapter.");
  const pass = config.password ?? (config.encryptedCredentials ? decryptSecret(config.encryptedCredentials) : undefined);
  if (!config.username || !pass) throw new Error("Mailbox is missing its username or app password. Reconnect it in Settings.");

  const transport = nodemailer.createTransport({
    host, port,
    secure: config.secure ?? (port === 465 ? true : preset.smtpSecure && port !== 587),
    requireTLS: true,
    auth: { user: config.username, pass },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
    // No connection pool: one message at a time per mailbox, bursts look like a bot.
  });
  const name = config.name ?? `smtp-${preset.id}`;

  return {
    name,
    async verifyConnection() {
      try {
        await transport.verify();
        return { ok: true, detail: `Logged in to ${host}:${port} as ${config.username}. SMTP is ready; DNS and the send gate still decide whether anything goes out.` };
      } catch (e) {
        const msg = (e as Error).message ?? "";
        const detail = /535|534|auth|credentials|password/i.test(msg)
          ? `${host} rejected the login. Usually the app password was revoked, 2-Step Verification is off, or the provider now wants OAuth. Generate a fresh app password and reconnect.`
          : /ETIMEDOUT|ECONNREFUSED|ENOTFOUND|getaddrinfo/i.test(msg)
            ? `Could not reach ${host}:${port}. Check the host and port, and whether this network blocks outbound SMTP.`
            : `SMTP check failed: ${msg.slice(0, 240)}`;
        return { ok: false, detail };
      }
    },
    async send(m: Outgoing) {
      const built = buildMessage({
        from: m.from, to: m.to, subject: m.subject, text: m.text, html: m.html, idempotencyKey: m.idempotencyKey,
        unsubscribeUrl: m.headers?.["X-Unsubscribe-Url"],
        inReplyTo: m.headers?.["In-Reply-To"],
        references: m.headers?.["References"],
      });
      const { "X-Unsubscribe-Url": _drop, ...extra } = m.headers ?? {};
      const result = await transport.sendMail({
        from: built.from, to: built.to, subject: built.subject, text: built.text,
        ...(built.html ? { html: built.html } : {}),
        date: built.date, messageId: built.messageId,
        headers: { ...built.headers, ...extra },
        ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      });
      return { providerMessageId: result.messageId || built.messageId, provider: name };
    },
  };
}

// ---------------------------------------------------------------------------
// IMAP reply sync: shape defined, transport deliberately not faked.
// ---------------------------------------------------------------------------
export interface ImapFolderState { uidValidity?: number; lastUid?: number }
export interface ImapSyncConfig {
  preset?: string; host?: string; port?: number; username: string;
  password?: string; encryptedCredentials?: string;
  folders?: string[];
  state?: Record<string, ImapFolderState>;
}
export interface InboundRaw {
  folder: string; uid: number; rfcMessageId?: string; inReplyTo?: string; references?: string[];
  from: string; to: string[]; subject: string; bodyText: string; date: Date;
  headers: Record<string, string>; attachments: { filename?: string; size?: number }[];
}

/**
 * Reply sync (08 §1). Implemented in ./imap.ts with imapflow; original design note kept:
 *
 * imapflow installed (no mailparser: ./imap.ts parses text parts itself,
 * fixture-tested, attachments names/sizes only). Sweep, not IDLE, by choice:
 * 2-minute sweep (IDLE deferred) of INBOX and [Gmail]/Spam, per-folder
 * { uidValidity, lastUid } in mailboxes.imap_state, UIDVALIDITY change → resync 7 days
 * and dedupe on (mailbox_id, rfc_message_id), quoted text stripped (raw .eml NOT kept yet),
 * attachment names/sizes only (never downloaded), own messages skipped. Threading:
 * In-Reply-To/References → lead address within 60 days → DSN Final-Recipient →
 * colleague domain → "Other". Classification is already real and tested in
 * packages/core/src/classify.ts, and the fixture pipeline exercises it today.
 *
 * UNTESTED LIVE: no mailbox/credentials exist yet. Demo refuses to connect.
 */
export async function syncImap(config: ImapSyncConfig): Promise<InboundRaw[]> {
  const allowed = externalSendingAllowed();
  if (!allowed.ok)
    throw new Error(`IMAP reply sync is off. ${allowed.reason} Demo replies come from fixtures through packages/core/src/classify.ts.`);
  // imapflow transport lives in ./imap.ts (code-complete, untested live,
  // fixture-tested parsing/state). Dynamic import avoids a cycle.
  const { syncImapMailbox } = await import("./imap.ts");
  return (await syncImapMailbox(config)).messages;
}
