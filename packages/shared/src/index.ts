import { z } from "zod";

// ---- Fail-closed environment parsing (v0.10.0) ----
// A typo must never silently weaken safety: AUTH_REQUIRED=True/1/yes used to
// disable auth (exact "true" check), an invalid SENDING_MODE produced
// sendingMode "demo" with demoMode false, and SMTP_PORT/API_PORT could be
// NaN. parseConfig is pure (env in, config out) so it is unit-testable;
// the exported `config` singleton is parseConfig(process.env), so importing
// this package with a bad environment throws before the API/worker start.

export class ConfigError extends Error {
  constructor(message: string) { super(message); this.name = "ConfigError"; }
}

export type SendingMode = "demo" | "pilot" | "live";
export type MailNexConfig = {
  databaseUrl: string;
  redisUrl: string;
  sendingMode: SendingMode;
  demoMode: boolean;
  externalSendingEnabled: boolean;
  authRequired: boolean;
  smtpHost: string;
  smtpPort: number;
  apiPort: number;
};

const TRUE_WORDS = new Set(["true", "1", "yes", "on"]);
const FALSE_WORDS = new Set(["false", "0", "no", "off"]);

/** Strict boolean: common spellings accepted, anything else throws naming
 *  the variable. Unset/empty returns the default. Never guesses. */
export function parseBooleanEnv(name: string, value: string | undefined, fallback: boolean): boolean {
  const v = value?.trim().toLowerCase();
  if (!v) return fallback;
  if (TRUE_WORDS.has(v)) return true;
  if (FALSE_WORDS.has(v)) return false;
  throw new ConfigError(
    `${name}="${value}" is not a boolean. Use true/false (1/0, yes/no, on/off also work). ` +
    `Refusing to guess — a typo here must not silently change a safety switch.`);
}

function parsePortEnv(name: string, value: string | undefined, fallback: number): number {
  const v = value?.trim();
  if (!v) return fallback;
  const n = /^\d+$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 65535)
    throw new ConfigError(`${name}="${value}" is not a valid port. Use an integer from 1 to 65535.`);
  return n;
}

// Demo-only local default. In pilot/live it is refused even if set
// explicitly: a known credential is not a credential.
const DEMO_DATABASE_URL = "mysql://mailnex:mailnex_local_only@127.0.0.1:3306/mailnex";

export function parseConfig(env: Record<string, string | undefined>): MailNexConfig {
  const rawMode = env.SENDING_MODE?.trim().toLowerCase();
  if (rawMode && !["demo", "pilot", "live"].includes(rawMode))
    throw new ConfigError(
      `SENDING_MODE="${env.SENDING_MODE}" is not a sending mode. Use demo, pilot, or live. ` +
      `Refusing to fall back — an unrecognised mode must not run as anything.`);
  const sendingMode = (rawMode || "demo") as SendingMode;

  const databaseUrl = env.DATABASE_URL?.trim() || undefined;
  if (sendingMode !== "demo") {
    if (!databaseUrl)
      throw new ConfigError(
        `DATABASE_URL must be set when SENDING_MODE=${sendingMode}. ` +
        `The known local demo credential is never used outside demo.`);
    if (databaseUrl.includes("mailnex_local_only") || databaseUrl.includes("CHANGE_ME"))
      throw new ConfigError(
        `DATABASE_URL still contains a known demo/placeholder credential, which is refused ` +
        `when SENDING_MODE=${sendingMode}. Set a real private DATABASE_URL in your .env.`);
  }

  const mailboxKey = env.MAILBOX_ENCRYPTION_KEY?.trim();
  if (mailboxKey && mailboxKey.length < 32)
    throw new ConfigError(
      `MAILBOX_ENCRYPTION_KEY is set but only ${mailboxKey.length} characters; it must be 32+ ` +
      `random characters (it encrypts stored mailbox credentials). Generate one locally, ` +
      `e.g. openssl rand -hex 32, and keep it only in your private .env.`);

  return {
    databaseUrl: databaseUrl ?? DEMO_DATABASE_URL,
    redisUrl: env.REDIS_URL?.trim() || "redis://127.0.0.1:56379",
    sendingMode,
    // Derived from sendingMode only. DEMO_MODE is not read anywhere; an old
    // .env that still sets it has no effect (remove it — see .env.example).
    demoMode: sendingMode === "demo",
    externalSendingEnabled: parseBooleanEnv("EXTERNAL_SENDING_ENABLED", env.EXTERNAL_SENDING_ENABLED, false),
    authRequired: parseBooleanEnv("AUTH_REQUIRED", env.AUTH_REQUIRED, false),
    smtpHost: env.SMTP_HOST?.trim() || "127.0.0.1",
    smtpPort: parsePortEnv("SMTP_PORT", env.SMTP_PORT, 51025),
    apiPort: parsePortEnv("API_PORT", env.API_PORT, 54000),
  };
}

/** Startup gate for the API and worker: parse or throw a ConfigError whose
 *  message names the offending variable. Returns the parsed config. */
export function validateConfig(env: Record<string, string | undefined> = process.env): MailNexConfig {
  return parseConfig(env);
}

export const config: MailNexConfig = parseConfig(process.env);
export const QUEUES = { import:"lead-import", verify:"verify", audit:"store-audit", aiWrite:"ai-write", scheduler:"scheduler", sender:"sender", replySync:"reply-sync" } as const;
export const leadInput = z.object({
  email: z.string().email(), firstName: z.string().optional(), lastName: z.string().optional(),
  title: z.string().optional(), companyName: z.string().optional(), companyDomain: z.string().optional(),
  country: z.string().max(2).optional(), source: z.string().default("manual"),
  legalBasis: z.string().default("legitimate_interest_assessment_required"),
});
export type LeadInput = z.infer<typeof leadInput>;
export const campaignInput = z.object({
  name: z.string().min(2), offer: z.string().min(2), icp: z.string().optional(),
  dailyCap: z.number().int().min(1).max(5000).default(100), timezone: z.string().default("America/New_York"),
});
export const normalizeEmail = (e:string)=>e.trim().toLowerCase();
