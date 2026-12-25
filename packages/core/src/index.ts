import { Queue } from "bullmq"; import IORedis from "ioredis";
import { eq, or } from "drizzle-orm"; import { db, suppressions, events, automationActions, outbox } from "@ces/db";
import { config, QUEUES, normalizeEmail } from "@ces/shared";
export { QUEUES };
export const redisConnection = () => new IORedis(config.redisUrl,{maxRetriesPerRequest:null});
let _queues: Record<string,Queue>|undefined;
export function queues(){ if(!_queues){ const c=redisConnection(); _queues=Object.fromEntries(Object.values(QUEUES).map(n=>[n,new Queue(n,{connection:c})])); } return _queues; }
/** Last gate before EVERY send. Returns reason if suppressed. */
export async function suppressionCheck(raw:string){
  const email=normalizeEmail(raw); const domain=email.split("@")[1]??"";
  const rows=await db.select().from(suppressions).where(or(eq(suppressions.email,email),eq(suppressions.domain,domain)));
  return rows[0] ? {suppressed:true as const, reason:rows[0].reason} : {suppressed:false as const};
}
export async function logEvent(type:string,data:Record<string,unknown>={},entityType?:string,entityId?:string){
  const [e]=await db.insert(events).values({type,data,entityType,entityId}).returning(); return e;
}
/** Dev safety: external sending is OFF unless explicitly enabled AND demo mode off. */
export function assertCanSend(to:string){
  if(!config.externalSendingEnabled || config.demoMode){
    const host=to.split("@")[1]??"";
    if(!/(\.test|example\.com|example\.org|localhost)$/.test(host)) throw new Error(`External sending disabled (demo mode). Refusing non-demo recipient: ${to}`);
  }
}

/** Autopilot quality gates. Fail = review queue, never send. */
export function qualityGate(input:{email:string;subject:string;body:string;icpScore?:number|null}){
  const reasons:string[]=[];
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) reasons.push("invalid email");
  if(input.body.split(/\s+/).length>160) reasons.push("email too long");
  if(/guarantee|100%|free money|act now|!!!/i.test(input.subject+" "+input.body)) reasons.push("spam/claim language");
  if((input.body.match(/https?:\/\//g)??[]).length>1) reasons.push("too many links");
  if(/\{\{/.test(input.subject+input.body)) reasons.push("unfilled merge tag");
  if((input.icpScore??0)<50) reasons.push("low fit score");
  return {pass:reasons.length===0,reasons,confidence:reasons.length?0.4:0.9};
}

export async function logAction(action:string,data:Record<string,unknown>={},actor="system",ruleId?:string){
  const [a]=await db.insert(automationActions).values({action,data,actor,ruleId}).returning();
  await logEvent(action,data); return a;
}
/** Transactional-outbox style enqueue: row first (dedupe), relay dispatches. */
export async function enqueue(queue:string,jobName:string,payload:Record<string,unknown>,dedupeKey:string){
  const r=await db.insert(outbox).values({queue,jobName,payload,dedupeKey}).onConflictDoNothing().returning();
  return {queued:r.length>0,duplicate:r.length===0,dedupeKey};
}
export * from "./gates.ts";
export * from "./schedule.ts";
export * from "./classify.ts";
export * from "./audit.ts";
export { safeFetchHttps, resolvePublicHttps, type SafeResponse } from "./safe-fetch.ts";
export * from "./lint.ts";
export * from "./rules.ts";
export * from "./dns.ts";
export * from "./pacing.ts";
export * from "./verification.ts";
export * from "./imports.ts";
export * from "./ops.ts";
export * from "./audit-depth.ts";
export * from "./planning-db.ts";
export * from "./analytics.ts";
export * from "./dashboard.ts";
export * from "./secrets.ts";
export * from "./app-settings.ts";
export * from "./tracking.ts";
export * from "./tracking-db.ts";
export * from "./pipeline.ts";
export * from "./ai-runtime.ts";
export * from "./ai-pipelines.ts";
export * from "./audit-more.ts";
export * from "./offers.ts";
export * from "./stage2.ts";
export * from "./campaigns.ts";
export * from "./actions.ts";
export * from "./mailbox-plan.ts";
export * from "./learning.ts";
export * from "./wave6-pure.ts";
export * from "./wave6-db.ts";
export * from "./wave7-pure.ts";
export * from "./wave7-db.ts";
export * from "./wave7-more.ts";
export * from "./wave8-pure.ts";
export * from "./deploy-config.ts";
export * from "./wave8-db.ts";
export * from "./agent/index.ts";
