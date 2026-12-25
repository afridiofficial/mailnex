// Shared secret handling: ONE app secret for HMAC tracking tokens + IP
// hashing, AES-256-GCM for stored credentials (same wire format the mailbox
// code already used: base64(iv).base64(tag).base64(ciphertext), key =
// sha256(material)), and redaction for anything a human might paste into
// chat. No secret is ever returned by an API, logged, or put in git.
import crypto from "node:crypto";

/** APP_SECRET first, then the older MAILBOX_ENCRYPTION_KEY so an existing
 *  .env keeps working. Missing = a clear refusal, never a baked-in default
 *  (a default secret in source code is not a secret). */
export function appSecret(env: NodeJS.ProcessEnv = process.env): string {
  const s = env.APP_SECRET?.trim() || env.MAILBOX_ENCRYPTION_KEY?.trim() || "";
  if (s.length < 32)
    throw new Error("Set APP_SECRET (32+ random characters) in the private .env — tracking tokens and stored AI/mailbox keys are signed and encrypted with it. Generate one locally: openssl rand -hex 32. Never put it in chat or git.");
  return s;
}
export const hasAppSecret = (env: NodeJS.ProcessEnv = process.env) =>
  (env.APP_SECRET?.trim() || env.MAILBOX_ENCRYPTION_KEY?.trim() || "").length >= 32;

export function encryptValue(plain: string, material = appSecret()): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", crypto.createHash("sha256").update(material).digest(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
export function decryptValue(stored: string, material = appSecret()): string {
  const [iv, tag, data] = String(stored ?? "").split(".");
  if (!iv || !tag || !data) throw new Error("Stored credential is not in the expected encrypted format. Save it again in Settings.");
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", crypto.createHash("sha256").update(material).digest(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
  } catch {
    throw new Error("Stored credential would not decrypt — APP_SECRET has probably changed since it was saved. Save the key again in Settings.");
  }
}

/** Redact key-like strings BEFORE text is stored or sent to a model.
 *  Chat is not a credential store: AI keys belong in Settings (encrypted),
 *  passwords in the private .env. Returns the cleaned text + what was hit. */
const SECRET_PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: "api_key", re: /\bsk-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{16,}\b/g },
  { kind: "api_key", re: /\b(?:ghp|gho|github_pat|xox[baprs]|AKIA|AIza)[A-Za-z0-9_-]{12,}\b/g },
  { kind: "bearer", re: /\bBearer\s+[A-Za-z0-9._-]{16,}/gi },
  { kind: "assignment", re: /\b(password|passwd|api[_-]?key|secret|token|app[_-]?password)\s*[:=]\s*[^\s&;,]+/gi },
  { kind: "long_token", re: /\b[A-Za-z0-9_-]{48,}\b/g },
];
export function redactSecrets(text: string): { text: string; redacted: string[] } {
  let out = String(text ?? ""); const hit: string[] = [];
  for (const { kind, re } of SECRET_PATTERNS)
    out = out.replace(re, (m, g1) => {
      // A 48+ char run that is all lowercase words/uuid-ish is left alone:
      // only treat mixed-case/digit runs as token-like.
      if (kind === "long_token" && !(/[A-Z]/.test(m) && /[0-9]/.test(m))) return m;
      if (!hit.includes(kind)) hit.push(kind);
      return kind === "assignment" && g1 ? `${g1}=[redacted]` : "[redacted-secret]";
    });
  return { text: out, redacted: hit };
}
/** Same redaction walked over tool arguments before they are stored. */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redactSecrets(value).text as T;
  if (Array.isArray(value)) return value.map(redactDeep) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value as any).map(([k, v]) =>
      [k, /key|secret|password|token/i.test(k) && typeof v === "string" ? "[redacted]" : redactDeep(v)])) as T;
  return value;
}
