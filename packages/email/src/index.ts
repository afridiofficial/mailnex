import nodemailer from "nodemailer";
export interface Outgoing { from:string; to:string; subject:string; text:string; html?:string; idempotencyKey:string; headers?:Record<string,string>; attachments?:{filename:string;content:string;contentType?:string}[] }
export interface SendResult { providerMessageId:string; provider:string; /** Set when the provider owns the From (transactional), so the message row records what the inbox saw. */ from?:string }
export interface SenderProvider { name:string; send(m:Outgoing):Promise<SendResult> }
/** Local Mailpit only. Refuses non-local SMTP hosts. */
export class LocalMailpitProvider implements SenderProvider {
  name="mailpit-local"; private t; private where:string;
  constructor(host=process.env.SMTP_HOST??"127.0.0.1", port=Number(process.env.SMTP_PORT??51025)){
    if(!["127.0.0.1","localhost","mailpit"].includes(host)) throw new Error("LocalMailpitProvider only allows a local SMTP host");
    this.where=`${host}:${port}`; this.t=nodemailer.createTransport({host,port,secure:false,connectionTimeout:10_000,greetingTimeout:10_000,socketTimeout:20_000});
  }
  async send(m:Outgoing){ try{ const r=await this.t.sendMail({from:m.from,to:m.to,subject:m.subject,text:m.text,...(m.html?{html:m.html}:{}),...(m.attachments?.length?{attachments:m.attachments}:{}),headers:{...(m.headers??{}),"X-Idempotency-Key":m.idempotencyKey}}); return {providerMessageId:r.messageId,provider:this.name}; }
    catch(e:any){ throw new Error(`Mailpit is not reachable (${this.where}): ${e?.code??e?.message??e}. Nothing was sent anywhere else — demo mail has no fallback route, on purpose. On a VPS this usually means the compose demo profile is not running (--profile demo), or TRANSACTIONAL_PROVIDER should be smtp/none instead.`); } }
}
const notConfigured=(name:string):SenderProvider=>({name,async send(){throw new Error(`${name} is not configured. Connect the owner's own mailbox/account first — see docs/configuration.md`);}});
export const gmailProvider=()=>notConfigured("gmail");
export const microsoftProvider=()=>notConfigured("microsoft-graph");
export const instantlyProvider=()=>notConfigured("instantly");
export const smartleadProvider=()=>notConfigured("smartlead");
// --- Transactional mail: booking confirmations and reminders --------------
//
// The gap this closes: getSender() picked Mailpit whenever external sending
// was off, and threw "no real provider" when it was on. On the production
// stack (no Mailpit outside --profile demo) that meant a person who booked a
// call got a connection error in a dead-letter queue instead of a
// confirmation, and nothing in the UI said so beforehand.
//
// TRANSACTIONAL_PROVIDER names the route explicitly:
//   mailpit  demo sink. Default in demo. REFUSED in pilot/live: silently
//            swallowing a real booker's confirmation into a local sink is
//            worse than failing loudly.
//   smtp     the owner's own transactional SMTP account (any provider that
//            speaks SMTP submission). Requires pilot/live AND
//            EXTERNAL_SENDING_ENABLED=true — the same switches as everything
//            else, so "external sending off" keeps meaning nothing leaves.
//   none     default in pilot/live until the owner configures one. Sends fail
//            closed with the reason and the fix, in the job error, the dead
//            letter and the dashboard/ops status — never a silent drop and
//            never a quiet reroute through a cold mailbox.
//
// Walls, in code rather than in this comment: only getSender({transactional:
// true}) can return the SMTP provider; it refuses any message carrying a
// List-Unsubscribe header (cold mail has one, booking mail never does); the
// From is TRANSACTIONAL_FROM, never the cold mailbox that happened to be
// chosen for caps; and the worker still runs canSend + finalCheck first, so
// the demo-recipient guard, duplicate detection and mailbox state all apply.
// Known limit, deliberately not papered over: the gate's DNS check still
// reads the chosen mailbox's domain, so pilot booking mail waits for green
// outreach DNS too. That is the safe direction; separating it belongs with
// the real mailbox wiring, when there is a real domain to check.
//
// Env (private .env only, password never in chat/git/logs):
//   TRANSACTIONAL_PROVIDER=mailpit|smtp|none
//   TRANSACTIONAL_FROM="MailNex Owner <hello@mail.your-domain.com>"  (required for smtp)
//   TRANSACTIONAL_REPLY_TO=            optional
//   TRANSACTIONAL_SMTP_HOST=           required for smtp
//   TRANSACTIONAL_SMTP_PORT=587        465 = implicit TLS, else STARTTLS required
//   TRANSACTIONAL_SMTP_USER= / TRANSACTIONAL_SMTP_PASSWORD=   both, or neither (IP-allowlisted relay)
//   TRANSACTIONAL_SMTP_SECURE=         optional override of the port rule
// Prefer a subdomain with its own SPF/DKIM (mail.…) over the main domain and
// never the cold outreach domain: booking mail must keep landing even if an
// outreach domain has a bad week, and vice versa.

export type TransactionalProviderId = "mailpit" | "smtp" | "none";
export interface TransactionalStatus {
  provider: TransactionalProviderId;
  source: "TRANSACTIONAL_PROVIDER" | "default";
  mode: string;
  /** True only when a booking confirmation would actually be attempted. */
  ready: boolean;
  problem: string | null;
  /** Public facts only: host and From are printed in every email anyway. */
  host: string | null; port: number | null; from: string | null;
  authConfigured: boolean;
  note: string;
}

const modeOf = (env: Record<string, string | undefined>) =>
  ["demo","pilot","live"].includes((env.SENDING_MODE ?? "").toLowerCase()) ? (env.SENDING_MODE as string).toLowerCase() : "demo";
const addressIn = (v: string) => (v.match(/<([^>]+)>/)?.[1] ?? v).trim().toLowerCase();

export function transactionalStatus(env: Record<string,string|undefined> = process.env): TransactionalStatus {
  const mode = modeOf(env);
  const raw = env.TRANSACTIONAL_PROVIDER?.trim().toLowerCase();
  const base = { mode, host: null as string|null, port: null as number|null,
    from: env.TRANSACTIONAL_FROM?.trim() || null,
    authConfigured: !!(env.TRANSACTIONAL_SMTP_USER?.trim() && env.TRANSACTIONAL_SMTP_PASSWORD) };
  if (raw && !["mailpit","smtp","none"].includes(raw))
    return { ...base, provider: "none", source: "TRANSACTIONAL_PROVIDER", ready: false,
      problem: `TRANSACTIONAL_PROVIDER="${raw}" is not one of mailpit, smtp or none. Booking mail is refused rather than guessed at.`,
      note: "Fix the value in the private .env and restart the worker." };
  const provider = (raw ?? (mode === "demo" ? "mailpit" : "none")) as TransactionalProviderId;
  const source = raw ? "TRANSACTIONAL_PROVIDER" as const : "default" as const;
  if (provider === "mailpit") {
    if (mode !== "demo") return { ...base, provider, source, ready: false,
      problem: `TRANSACTIONAL_PROVIDER=mailpit in ${mode} mode would swallow real booking confirmations into a local sink nobody reads. Refused.`,
      note: "Set TRANSACTIONAL_PROVIDER=smtp with your own transactional account, or none to fail loudly until you have one." };
    return { ...base, provider, source, ready: true, problem: null,
      host: env.SMTP_HOST ?? "127.0.0.1", port: Number(env.SMTP_PORT ?? 51025),
      note: "Demo: confirmations and reminders land in local Mailpit, like everything else. No real address can be reached." };
  }
  if (provider === "none") return { ...base, provider, source, ready: false,
    problem: mode === "demo"
      ? "TRANSACTIONAL_PROVIDER=none, so booking confirmations and reminders are refused even in demo."
      : `No transactional mail provider is configured for ${mode}, so booking confirmations and reminders cannot be sent. The booking itself is still saved and visible in MailNex.`,
    note: "Set TRANSACTIONAL_PROVIDER=smtp plus TRANSACTIONAL_FROM and TRANSACTIONAL_SMTP_HOST (and user/password) in the private .env, then restart the worker. Cold mail is unaffected either way — it never uses this route." };
  // smtp
  const host = env.TRANSACTIONAL_SMTP_HOST?.trim() || null;
  const port = Number(env.TRANSACTIONAL_SMTP_PORT ?? 587);
  const st = { ...base, provider, source, host, port: Number.isFinite(port) ? port : null };
  const fail = (problem: string, note: string): TransactionalStatus => ({ ...st, ready: false, problem, note });
  if (mode === "demo")
    return fail("TRANSACTIONAL_PROVIDER=smtp in demo mode. Demo means nothing real leaves this machine, so the SMTP route cannot even be built.",
      "Leave it unset (Mailpit) for demo; it becomes usable in pilot with EXTERNAL_SENDING_ENABLED=true.");
  if (env.EXTERNAL_SENDING_ENABLED !== "true")
    return fail(`SENDING_MODE is ${mode} but EXTERNAL_SENDING_ENABLED is not "true", so booking mail cannot leave either.`,
      "One switch for all outbound mail, on purpose. Turn it on only when the pilot checklist is green.");
  if (!host) return fail("TRANSACTIONAL_SMTP_HOST is not set.", "Your provider's submission host, e.g. smtp.your-provider.com. Private .env only.");
  if (["127.0.0.1","localhost","mailpit","::1"].includes(host.toLowerCase()))
    return fail(`TRANSACTIONAL_SMTP_HOST=${host} is the local demo sink, not a real provider.`,
      "Use TRANSACTIONAL_PROVIDER=mailpit in demo, or a real submission host in pilot.");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    return fail(`TRANSACTIONAL_SMTP_PORT="${env.TRANSACTIONAL_SMTP_PORT}" is not a port.`, "587 for STARTTLS submission, 465 for implicit TLS.");
  if (!base.from || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addressIn(base.from)))
    return fail("TRANSACTIONAL_FROM is missing or not an email address. Booking mail must come from its own address, never from whichever cold mailbox the caps picked.",
      'e.g. TRANSACTIONAL_FROM="MailNex Owner <hello@mail.your-domain.com>", on a subdomain with its own SPF/DKIM.');
  const user = env.TRANSACTIONAL_SMTP_USER?.trim(), pass = env.TRANSACTIONAL_SMTP_PASSWORD;
  if (!!user !== !!pass)
    return fail("Only one of TRANSACTIONAL_SMTP_USER / TRANSACTIONAL_SMTP_PASSWORD is set.",
      "Both for a normal account; neither only for an IP-allowlisted relay.");
  return { ...st, ready: true, problem: null,
    note: `Booking confirmations and reminders go via ${host}:${port} as ${addressIn(base.from)}. Cold mail never uses this route. Untested live until the owner's own account exists — send himself a booking first.` };
}

class TransactionalSmtpProvider implements SenderProvider {
  name = "transactional-smtp"; private t; private from: string; private replyTo?: string;
  constructor(env: Record<string,string|undefined>, st: TransactionalStatus) {
    this.from = st.from as string; this.replyTo = env.TRANSACTIONAL_REPLY_TO?.trim() || undefined;
    const secure = env.TRANSACTIONAL_SMTP_SECURE === "true" ? true
      : env.TRANSACTIONAL_SMTP_SECURE === "false" ? false : st.port === 465;
    this.t = nodemailer.createTransport({ host: st.host as string, port: st.port as number, secure,
      requireTLS: !secure,                       // never a plaintext password or booking detail
      ...(st.authConfigured ? { auth: { user: env.TRANSACTIONAL_SMTP_USER?.trim(), pass: env.TRANSACTIONAL_SMTP_PASSWORD } } : {}),
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 });
  }
  async send(m: Outgoing) {
    // The wall between the two kinds of mail, checked on the message itself.
    if (m.headers?.["List-Unsubscribe"] || m.headers?.["List-Unsubscribe-Post"])
      throw new Error("Refusing: this message carries List-Unsubscribe, so it is outreach, and outreach never goes through the transactional account. Cold mail uses the owner's own mailboxes behind the full gate, or it does not go.");
    const r = await this.t.sendMail({ from: this.from, ...(this.replyTo ? { replyTo: this.replyTo } : {}),
      to: m.to, subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}),
      ...(m.attachments?.length ? { attachments: m.attachments } : {}),
      headers: { ...(m.headers ?? {}), "X-Idempotency-Key": m.idempotencyKey, "Auto-Submitted": "auto-generated" } });
    return { providerMessageId: r.messageId, provider: this.name, from: this.from };
  }
}

/**
 * The sender for ONE message. `transactional` is decided by the worker from
 * the job kind, never by a caller who wants a faster route.
 * Cold behaviour is unchanged: Mailpit while external sending is off, and a
 * plain throw when it is on but the owner's real mailbox is not wired yet.
 */
export function getSender(opts: { transactional?: boolean } = {},
  env: Record<string,string|undefined> = process.env): SenderProvider {
  if (!opts.transactional) {
    if (env.EXTERNAL_SENDING_ENABLED !== "true")
      return new LocalMailpitProvider(env.SMTP_HOST ?? "127.0.0.1", Number(env.SMTP_PORT ?? 51025));
    throw new Error("External sending requested but no real provider is configured yet. Connect the owner's own mailbox first — the transactional SMTP account is deliberately not a cold-mail route.");
  }
  const st = transactionalStatus(env);
  if (!st.ready) return { name: `transactional-${st.provider}`,
    async send() { throw new Error(`Booking/transactional mail NOT sent. ${st.problem} ${st.note}`); } };
  return st.provider === "mailpit"
    ? new LocalMailpitProvider(env.SMTP_HOST ?? "127.0.0.1", Number(env.SMTP_PORT ?? 51025))
    : new TransactionalSmtpProvider(env, st);
}

export * from "./adapters.ts";
export * from "./imap.ts";
