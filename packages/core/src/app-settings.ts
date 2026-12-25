// Owner settings that do not deserve a column each: AI provider config,
// tracking defaults, and the owner's notes for the agent. Stored in
// owner_profile.settings (jsonb, migration 0003). API KEYS ARE NOT HERE —
// they live encrypted in the credentials table (kind 'ai:<provider>') and
// are never returned. Defaults are code, so a fresh seed works untouched.
import { eq } from "drizzle-orm";
import { credentials, db, ownerProfile } from "@ces/db";
import { decryptValue, encryptValue } from "./secrets.ts";

export type AiProviderId = "mock" | "deepseek" | "openai-compatible";
export const AI_TASKS = ["agent", "drafts", "classification", "audit", "report"] as const;
export type AiTask = typeof AI_TASKS[number];

export interface AiSettings {
  provider: AiProviderId;
  baseUrl: string;                       // deepseek default; custom for openai-compatible
  models: Record<AiTask, string>;
  temperature: number;
  maxTokens: number;
  monthlyBudgetUsd: number;              // hard stop BEFORE a call; 0 = no paid calls at all
  /** USD per 1M tokens, EDITABLE. Shipped numbers are a starting estimate
   *  and go stale whenever a provider reprices — the UI must say so. */
  prices: Record<string, { inPerM: number; outPerM: number }>;
}
export interface TrackingSettings {
  defaultTrackOpens: boolean;            // applied to NEW campaigns only
  defaultTrackClicks: boolean;
  trackingBaseUrl: string;               // e.g. https://t.outreach-domain.com (CNAME to the app)
  webBaseUrl: string;                    // where /a/<token> and /book live
  siteUrl: string;                       // the only external click destination
}
export interface PrefSettings { digestEnabled:boolean; digestTime:string; digestTimezone:string; notifyPositive:boolean; notifyComplaint:boolean; notifyReviewQueue:boolean; notifyMailboxHealth:boolean; quietHours:{start:string;end:string}|null }
export interface Wave6Settings {
  agentLanguage: "en" | "bn" | "mixed";
  reminderSequence: { kind: string; offsetHours: number; channel: "email" | "in_app" | "both"; enabled: boolean }[];
  backupSchedule: { enabled: boolean; time: string; timezone: string; keepDays: number };
  googleCalendar: { clientIdSet: boolean; calendarId: string; note: string };
  morningBrief: { enabled: boolean; time: string; emailDemo: boolean };
}
export interface Stage2Settings {
  trainingAttempts: { scenarioId: string; at: string; score: number; choiceId?: string | null }[];
  runbookChecked: string[];
  planner: { hoursPerClient: number; hoursAvailablePerMonth: number; clientsPerMonth: number;
    careAttachPct: number; upsellAttachPct: number; forecastMonths: number;
    goalClients: number; goalDate: string };
  signature: { role: string; site: string; line: string };
}
export interface AppSettings { ai: AiSettings; tracking: TrackingSettings; agentNotes: string; prefs: PrefSettings; wave6: Wave6Settings; stage2: Stage2Settings }

export const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_SETTINGS: AppSettings = {
  ai: {
    provider: "mock",                    // no key, no spending, until the owner chooses
    baseUrl: DEEPSEEK_BASE_URL,
    models: { agent: "deepseek-chat", drafts: "deepseek-chat", classification: "deepseek-chat",
      audit: "deepseek-chat", report: "deepseek-reasoner" },
    temperature: 0.4, maxTokens: 2000, monthlyBudgetUsd: 10,
    prices: { "deepseek-chat": { inPerM: 0.27, outPerM: 1.1 },
      "deepseek-reasoner": { inPerM: 0.55, outPerM: 2.19 } },
  },
  tracking: { defaultTrackOpens: false, defaultTrackClicks: false, trackingBaseUrl: "",
    webBaseUrl: "", siteUrl: "https://example.com" },
  agentNotes: "",
  prefs: { digestEnabled:true, digestTime:"09:30", digestTimezone:"Asia/Dhaka", notifyPositive:true, notifyComplaint:true, notifyReviewQueue:true, notifyMailboxHealth:true, quietHours:null },
  wave6: { agentLanguage: "en",
    reminderSequence: [ { kind: "24h", offsetHours: 24, channel: "both", enabled: true },
      { kind: "1h", offsetHours: 1, channel: "both", enabled: true } ],
    backupSchedule: { enabled: false, time: "03:30", timezone: "Asia/Dhaka", keepDays: 14 },
    googleCalendar: { clientIdSet: false, calendarId: "primary",
      note: "OAuth-ready interface only. No Google credentials exist in MailNex, nothing syncs, and no fake sync state is shown." },
    morningBrief: { enabled: true, time: "09:30", emailDemo: false } },
  stage2: { trainingAttempts: [], runbookChecked: [],
    planner: { hoursPerClient: 12, hoursAvailablePerMonth: 60, clientsPerMonth: 2,
      careAttachPct: 50, upsellAttachPct: 25, forecastMonths: 6, goalClients: 6, goalDate: "" },
    signature: { role: "Shopify tracking, CRO and e-commerce", site: "example.com",
      line: "Tracking + Conversion Fix for Shopify fashion & beauty brands" } },
};

const merge = (raw: any): AppSettings => ({
  ai: { ...DEFAULT_SETTINGS.ai, ...(raw?.ai ?? {}),
    models: { ...DEFAULT_SETTINGS.ai.models, ...(raw?.ai?.models ?? {}) },
    prices: { ...DEFAULT_SETTINGS.ai.prices, ...(raw?.ai?.prices ?? {}) } },
  tracking: { ...DEFAULT_SETTINGS.tracking, ...(raw?.tracking ?? {}) },
  agentNotes: typeof raw?.agentNotes === "string" ? raw.agentNotes : "",
  prefs: { ...DEFAULT_SETTINGS.prefs, ...(raw?.prefs ?? {}) },
  wave6: { ...DEFAULT_SETTINGS.wave6, ...(raw?.wave6 ?? {}),
    backupSchedule: { ...DEFAULT_SETTINGS.wave6.backupSchedule, ...(raw?.wave6?.backupSchedule ?? {}) },
    googleCalendar: { ...DEFAULT_SETTINGS.wave6.googleCalendar, ...(raw?.wave6?.googleCalendar ?? {}) },
    morningBrief: { ...DEFAULT_SETTINGS.wave6.morningBrief, ...(raw?.wave6?.morningBrief ?? {}) } },
  stage2: { trainingAttempts: Array.isArray(raw?.stage2?.trainingAttempts) ? raw.stage2.trainingAttempts.slice(-200) : [],
    runbookChecked: Array.isArray(raw?.stage2?.runbookChecked) ? raw.stage2.runbookChecked.map(String).slice(0, 200) : [],
    planner: { ...DEFAULT_SETTINGS.stage2.planner, ...(raw?.stage2?.planner ?? {}) },
    signature: { ...DEFAULT_SETTINGS.stage2.signature, ...(raw?.stage2?.signature ?? {}) } },
});

export async function getSettings(): Promise<AppSettings> {
  const [p] = await db.select({ settings: ownerProfile.settings }).from(ownerProfile);
  return merge(p?.settings ?? {});
}
export async function saveSettings(patch: { ai?: Partial<AiSettings>; tracking?: Partial<TrackingSettings>; agentNotes?: string; prefs?: Partial<PrefSettings>; wave6?: Partial<Wave6Settings>; stage2?: Partial<Stage2Settings> }) {
  const current = await getSettings();
  const next = merge({ ai: { ...current.ai, ...(patch.ai ?? {}),
      models: { ...current.ai.models, ...(patch.ai?.models ?? {}) },
      prices: { ...current.ai.prices, ...(patch.ai?.prices ?? {}) } },
    tracking: { ...current.tracking, ...(patch.tracking ?? {}) },
    agentNotes: patch.agentNotes ?? current.agentNotes, prefs: { ...current.prefs, ...(patch.prefs ?? {}) }, wave6: { ...current.wave6, ...(patch.wave6 ?? {}) },
    stage2: { ...current.stage2, ...(patch.stage2 ?? {}),
      planner: { ...current.stage2.planner, ...(patch.stage2?.planner ?? {}) },
      signature: { ...current.stage2.signature, ...(patch.stage2?.signature ?? {}) } } });
  await db.update(ownerProfile).set({ settings: next as any });
  return next;
}

/** Where tracking URLs point. Env wins (deployment fact), then the custom
 *  tracking domain the owner set, then this API. A custom domain needs a CNAME
 *  to wherever the app is served + HTTPS — see docs; code cannot create DNS. */
export function trackingBaseUrl(s: TrackingSettings, env: NodeJS.ProcessEnv = process.env): string {
  return (env.TRACKING_BASE_URL?.trim() || s.trackingBaseUrl?.trim()
    || env.API_URL?.trim() || "http://127.0.0.1:54000").replace(/\/+$/, "");
}
export function webBaseUrl(s: TrackingSettings, env: NodeJS.ProcessEnv = process.env): string {
  return (env.WEB_BASE_URL?.trim() || s.webBaseUrl?.trim() || "http://127.0.0.1:53000").replace(/\/+$/, "");
}

// ---- AI keys: encrypted at rest, write-only through the API ---------------
export const aiKeyKind = (provider: string) => `ai:${provider}`;
const ENV_KEYS: Record<string, string> = { deepseek: "DEEPSEEK_API_KEY", "openai-compatible": "AI_API_KEY" };

/** Resolution order, documented for the UI: a key saved in Settings WINS
 *  (it is the thing the owner just typed), the private .env is the fallback. */
export async function getAiKey(provider: string, env: NodeJS.ProcessEnv = process.env):
  Promise<{ key: string; source: "settings" | "env" } | null> {
  const [row] = await db.select().from(credentials).where(eq(credentials.kind, aiKeyKind(provider)));
  if (row) return { key: decryptValue(row.encryptedValue), source: "settings" };
  const fromEnv = ENV_KEYS[provider] ? env[ENV_KEYS[provider]]?.trim() : "";
  return fromEnv ? { key: fromEnv, source: "env" } : null;
}
/** Status only — not one character of any key, ever. */
export async function aiKeyStatus(env: NodeJS.ProcessEnv = process.env) {
  const rows = await db.select({ kind: credentials.kind, updatedAt: credentials.updatedAt }).from(credentials);
  const one = (provider: string) => {
    const row = rows.find((r) => r.kind === aiKeyKind(provider));
    if (row) return { status: "set" as const, source: "settings" as const, updatedAt: row.updatedAt };
    if (ENV_KEYS[provider] && env[ENV_KEYS[provider]]?.trim())
      return { status: "set" as const, source: "env" as const, updatedAt: null };
    return { status: "not_set" as const, source: null, updatedAt: null };
  };
  return { deepseek: one("deepseek"), "openai-compatible": one("openai-compatible") };
}
export async function saveAiKey(provider: string, key: string) {
  const encryptedValue = encryptValue(key.trim());   // throws plainly without APP_SECRET
  await db.insert(credentials).values({ kind: aiKeyKind(provider), encryptedValue, updatedAt: new Date() })
    .onConflictDoUpdate({ target: credentials.kind, set: { encryptedValue, updatedAt: new Date() } });
}
export async function deleteAiKey(provider: string) {
  const rows = await db.delete(credentials).where(eq(credentials.kind, aiKeyKind(provider))).returning();
  return rows.length > 0;
}
