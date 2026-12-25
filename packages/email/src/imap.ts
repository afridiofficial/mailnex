// IMAP reply sync (S1-16, 08-INBOX-REPLIES §1) with imapflow.
// CODE-COMPLETE, UNTESTED LIVE: the owner's mailbox provider/credentials are
// still unknown, demo mode refuses to connect at all, and no mailbox was
// touched building this. What IS tested: raw-message parsing, folder state /
// UIDVALIDITY handling, dedupe, own-message skipping and quoted-text
// stripping, all on fixtures. First live run = one mailbox, watched, in pilot.
//
// Secrets: the app password is decrypted in memory here and nowhere else,
// never logged, never put in an error, logger disabled on the client.

import { MAILBOX_PRESETS, decryptSecret, externalSendingAllowed, type ImapFolderState, type ImapSyncConfig, type InboundRaw } from "./adapters.ts";

export type { ImapFolderState, ImapSyncConfig, InboundRaw };

// --- Raw RFC822 parsing (fixture-tested; attachments are names/sizes only) --
function decodePart(body: string, encoding = "", charset = "utf-8"): string {
  try {
    if (/base64/i.test(encoding)) return Buffer.from(body.replace(/\s+/g, ""), "base64").toString(charset as BufferEncoding);
    if (/quoted-printable/i.test(encoding)) {
      const bytes: number[] = [];
      const s = body.replace(/=\r?\n/g, "");
      for (let i = 0; i < s.length; i++) {
        if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
        else bytes.push(s.charCodeAt(i) & 0xff);
      }
      return Buffer.from(bytes).toString(charset as BufferEncoding);
    }
  } catch { /* fall through to the raw text rather than losing a reply */ }
  return body;
}
const decodeWords = (s: string) => s.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_m, cs, enc, txt) =>
  decodePart(enc.toUpperCase() === "Q" ? txt.replace(/_/g, " ") : txt, enc.toUpperCase() === "Q" ? "quoted-printable" : "base64", cs));

export function parseHeaders(raw: string): { headers: Record<string, string>; body: string } {
  const [head, ...rest] = raw.split(/\r?\n\r?\n/);
  const headers: Record<string, string> = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = decodeWords(line.slice(i + 1).trim());
  }
  return { headers, body: rest.join("\n\n") };
}

/** Strip quoted history so classification sees what THIS person wrote. */
export function stripQuoted(text: string): string {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*(On .+ wrote:|-----Original Message-----|From:\s.+@|_{10,}|Sent from my (iPhone|Android))/i.test(line)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function parseRawEmail(raw: string, meta: { folder: string; uid: number }): InboundRaw {
  const { headers, body } = parseHeaders(String(raw ?? ""));
  const attachments: { filename?: string; size?: number }[] = [];
  let text = "";
  const boundary = headers["content-type"]?.match(/boundary="?([^";]+)"?/i)?.[1];
  const parts = boundary ? body.split(new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?\\s*`)) : [null];
  for (const part of parts) {
    const p = part == null ? { headers, body } : parseHeaders(part.replace(/^\r?\n/, ""));
    const ct = p.headers["content-type"] ?? "text/plain";
    const filename = (p.headers["content-disposition"] ?? ct).match(/filename\*?="?([^";]+)"?/i)?.[1]
      ?? ct.match(/name="?([^";]+)"?/i)?.[1];
    if (/attachment/i.test(p.headers["content-disposition"] ?? "") || (filename && !/text\/(plain|html)/i.test(ct))) {
      attachments.push({ filename, size: Buffer.byteLength(p.body) }); continue; // never downloaded/stored
    }
    const charset = ct.match(/charset="?([^";]+)"?/i)?.[1] ?? "utf-8";
    const decoded = decodePart(p.body.trim(), p.headers["content-transfer-encoding"] ?? "", charset);
    if (/text\/plain/i.test(ct) && !text) text = decoded;
    else if (/text\/html/i.test(ct) && !text)
      text = decoded.replace(/<(br|\/p|\/div)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ");
  }
  const addr = (s = "") => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
  return {
    folder: meta.folder, uid: meta.uid,
    rfcMessageId: headers["message-id"]?.replace(/^<|>$/g, ""),
    inReplyTo: headers["in-reply-to"]?.replace(/^<|>$/g, ""),
    references: (headers["references"] ?? "").match(/<([^>]+)>/g)?.map((x) => x.slice(1, -1)) ?? [],
    from: addr(headers["from"]), to: (headers["to"] ?? "").split(",").map((x) => addr(x)).filter(Boolean),
    subject: headers["subject"] ?? "", bodyText: stripQuoted(text || body),
    date: headers["date"] && !isNaN(Date.parse(headers["date"])) ? new Date(headers["date"]) : new Date(),
    headers, attachments,
  };
}

// --- Folder state / batch processing (pure, fixture-tested) ----------------
export interface SyncBatchResult {
  fresh: InboundRaw[]; state: Record<string, ImapFolderState>;
  skipped: { uid: number; reason: string }[]; resyncFolders: string[];
}
/** UIDVALIDITY change = the folder was rebuilt: resync the last 7 days and
 *  lean on Message-ID dedupe. Own messages and already-seen Message-IDs are
 *  skipped, so a re-sync can never double-classify a reply. */
export function processSyncBatch(input: {
  folder: string; uidValidity?: number; messages: InboundRaw[];
  state?: Record<string, ImapFolderState>; ownEmails?: string[]; seenMessageIds?: Iterable<string>;
}): SyncBatchResult {
  const state = { ...(input.state ?? {}) };
  const prev = state[input.folder] ?? {};
  const resync = prev.uidValidity != null && input.uidValidity != null && prev.uidValidity !== input.uidValidity;
  const seen = new Set(input.seenMessageIds ?? []);
  const own = new Set((input.ownEmails ?? []).map((e) => e.toLowerCase()));
  const fresh: InboundRaw[] = []; const skipped: SyncBatchResult["skipped"] = [];
  let lastUid = resync ? 0 : (prev.lastUid ?? 0);
  for (const m of [...input.messages].sort((a, b) => a.uid - b.uid)) {
    lastUid = Math.max(lastUid, m.uid);
    if (own.has(m.from.toLowerCase())) { skipped.push({ uid: m.uid, reason: "own message" }); continue; }
    if (m.rfcMessageId && seen.has(m.rfcMessageId)) { skipped.push({ uid: m.uid, reason: "already synced (Message-ID)" }); continue; }
    if (!resync && prev.lastUid != null && m.uid <= prev.lastUid && !m.rfcMessageId) { skipped.push({ uid: m.uid, reason: "uid already covered" }); continue; }
    if (m.rfcMessageId) seen.add(m.rfcMessageId);
    fresh.push(m);
  }
  state[input.folder] = { uidValidity: input.uidValidity ?? prev.uidValidity, lastUid };
  return { fresh, state, skipped, resyncFolders: resync ? [input.folder] : [] };
}

/** Where a sync should start for a folder. */
export function syncRange(state: ImapFolderState | undefined, uidValidity?: number, now = new Date()):
  { kind: "uid"; fromUid: number } | { kind: "since"; since: Date; reason: string } {
  if (!state?.lastUid) return { kind: "since", since: new Date(+now - 7 * 86400e3), reason: "first sync: last 7 days only, not the whole mailbox" };
  if (state.uidValidity != null && uidValidity != null && state.uidValidity !== uidValidity)
    return { kind: "since", since: new Date(+now - 7 * 86400e3), reason: "UIDVALIDITY changed: folder rebuilt, resync 7 days with Message-ID dedupe" };
  return { kind: "uid", fromUid: state.lastUid + 1 };
}

// --- Live transport (refuses in demo, untested live) ------------------------
function resolveImap(config: ImapSyncConfig) {
  const allowed = externalSendingAllowed();
  if (!allowed.ok) throw new Error(`IMAP is off. ${allowed.reason} Demo replies come from fixtures; no mailbox is contacted in demo.`);
  const preset = MAILBOX_PRESETS[config.preset ?? "generic"] ?? MAILBOX_PRESETS.generic;
  const host = config.host || preset.imapHost;
  const pass = config.password ?? (config.encryptedCredentials ? decryptSecret(config.encryptedCredentials) : undefined);
  if (!host || !config.username || !pass)
    throw new Error("imapflow sync needs a host (or provider preset), username and the mailbox's encrypted app password. Reconnect the mailbox in Settings — nothing was contacted.");
  return { host, port: config.port ?? preset.imapPort ?? 993, user: config.username, pass, preset };
}

async function client(config: ImapSyncConfig) {
  const { host, port, user, pass } = resolveImap(config);
  const { ImapFlow } = await import("imapflow") as any;
  return { host, port, c: new ImapFlow({ host, port, secure: port === 993, auth: { user, pass },
    logger: false, socketTimeout: 60_000, greetingTimeout: 15_000, connectionTimeout: 15_000 }) };
}

/** Connection test for the Settings screen. Demo: refuses, plainly. */
export async function testImapConnection(config: ImapSyncConfig): Promise<{ ok: boolean; detail: string; untestedLive: boolean }> {
  let ctx: Awaited<ReturnType<typeof client>>;
  try { ctx = await client(config); }
  catch (e: any) { return { ok: false, detail: e.message, untestedLive: true }; }
  try {
    await ctx.c.connect();
    const boxes = await ctx.c.list();
    await ctx.c.logout().catch(() => {});
    return { ok: true, untestedLive: true, detail: `Logged in to ${ctx.host}:${ctx.port}; ${boxes.length} folder(s) visible. Reply sync can run.` };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    return { ok: false, untestedLive: true, detail: /auth|credentials|login|password/i.test(msg)
      ? `${ctx.host} rejected the login. Usually the app password was revoked, 2-Step Verification is off, IMAP is disabled, or the provider now wants OAuth (common on Microsoft 365).`
      : `Could not reach ${ctx.host}:${ctx.port} (${msg.slice(0, 160)}). Check host/port and outbound network.` };
  }
}

/**
 * Sweep INBOX (+ spam folder when listed): per-folder {uidValidity,lastUid},
 * fetch only what is new, parse, dedupe. IDLE push is deliberately NOT here —
 * a 2-minute sweep is simpler to keep alive on a PC and replies are not
 * second-critical; note it if pilot shows otherwise.
 */
export async function syncImapMailbox(config: ImapSyncConfig & { ownEmails?: string[]; seenMessageIds?: string[]; limitPerFolder?: number }):
  Promise<{ messages: InboundRaw[]; state: Record<string, ImapFolderState>; notes: string[]; untestedLive: true }> {
  const { c } = await client(config);
  const notes: string[] = []; const all: InboundRaw[] = [];
  let state = { ...(config.state ?? {}) };
  await c.connect();
  try {
    const listed: any[] = await c.list().catch(() => []);
    const spam = listed.find((b) => /spam|junk/i.test(b.path) || b.specialUse === "\\Junk")?.path;
    const folders = config.folders?.length ? config.folders : ["INBOX", ...(spam ? [spam] : [])];
    for (const folder of folders) {
      let lock: any;
      try { lock = await c.getMailboxLock(folder); }
      catch { notes.push(`Folder ${folder} could not be opened; skipped this sweep.`); continue; }
      try {
        const uidValidity = Number(c.mailbox?.uidValidity ?? 0) || undefined;
        const range = syncRange(state[folder], uidValidity);
        if (range.kind === "since") notes.push(`${folder}: ${range.reason}.`);
        const query = range.kind === "uid" ? { uid: `${range.fromUid}:*` } : { since: range.since };
        const raws: InboundRaw[] = [];
        for await (const msg of c.fetch(query, { uid: true, source: true, envelope: true }, { uid: range.kind === "uid" })) {
          if (range.kind === "uid" && msg.uid < range.fromUid) continue; // IMAP "n:*" can echo the last message
          raws.push(parseRawEmail(msg.source?.toString("utf8") ?? "", { folder, uid: msg.uid }));
          if (raws.length >= (config.limitPerFolder ?? 200)) { notes.push(`${folder}: capped at ${raws.length} this sweep; the rest come next sweep.`); break; }
        }
        const batch = processSyncBatch({ folder, uidValidity, messages: raws, state,
          ownEmails: config.ownEmails ?? [config.username], seenMessageIds: config.seenMessageIds });
        state = batch.state; all.push(...batch.fresh);
        if (batch.resyncFolders.length) notes.push(`${folder} was rebuilt by the provider; dedupe by Message-ID kept it clean.`);
      } finally { lock.release(); }
    }
  } finally { await c.logout().catch(() => {}); }
  return { messages: all, state, notes, untestedLive: true };
}
