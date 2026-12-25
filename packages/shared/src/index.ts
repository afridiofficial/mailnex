import { z } from "zod";
export const config = {
  databaseUrl: process.env.DATABASE_URL ?? "mysql://mailnex:mailnex_local_only@127.0.0.1:3306/mailnex",
  redisUrl: process.env.REDIS_URL ?? "redis://127.0.0.1:56379",
  sendingMode: (["demo","pilot","live"].includes(process.env.SENDING_MODE??"")?process.env.SENDING_MODE:"demo") as "demo"|"pilot"|"live",
  demoMode: (process.env.SENDING_MODE??"demo")==="demo",
  externalSendingEnabled: process.env.EXTERNAL_SENDING_ENABLED === "true",
  smtpHost: process.env.SMTP_HOST ?? "127.0.0.1",
  smtpPort: Number(process.env.SMTP_PORT ?? 51025),
};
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
