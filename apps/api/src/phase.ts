import { z } from "zod"; import crypto from "node:crypto";
import { eq, desc, count, and, gte, inArray } from "drizzle-orm";
import { db, leads, companies, drafts, threads, messages, ownerProfile, offers, sessions, suppressions, audits, publicTokens, bookings, tasks, events, mailboxes, domains, campaigns, enrollments, deals, reminders, automationActions, classifications } from "@ces/db";
import { config, normalizeEmail, parseBooleanEnv, QUEUES } from "@ces/shared";
import { queues, suppressionCheck, logEvent, logAction, checkDns, capacityPlan, mailboxHealthScore, fetchAudit, auditHtml, scoreLead, validateRules, clampDays, buildSeries, rateWithDenominator, aggregateCampaigns, POSITIVE, tzDayKey, ageHours, pageParams, hasAppSecret, recordTrackingEvent, checkSecondFactor, cookieSecure, clientIp } from "@ces/core";
import { parseCsv } from "./extra.ts";

export const sha=(s:string)=>crypto.createHash("sha256").update(s).digest("hex");
export function hashPassword(pw:string){const salt=crypto.randomBytes(16).toString("hex");return salt+":"+crypto.scryptSync(pw,salt,64).toString("hex")}
export function verifyPassword(pw:string,stored:string){const [salt,h]=String(stored??"").split(":");if(!salt||!h||pw.length>200)return false;const want=Buffer.from(h,"hex");if(want.length!==64)return false;const c=crypto.scryptSync(pw,salt,64);return crypto.timingSafeEqual(c,want)}
const attempts=new Map<string,{n:number;until:number}>();
// Strict boolean (v0.10.0): True/1/yes/on all mean auth ON — the old exact
// "true" check silently disabled login on a capitalised typo. An
// unrecognised value throws (startup validation catches it first).
export const authRequired=()=>parseBooleanEnv("AUTH_REQUIRED",process.env.AUTH_REQUIRED,false);

const hits=new Map<string,{n:number;reset:number}>();
export async function registerPhase(app:any){
  app.addHook("onRequest",async(req:any,reply:any)=>{ const url=String(req.url);
    if(!/\/api\/(auth|public|booking)\//.test(url)) return;
    const k=clientIp(req)+url.split("/").slice(0,4).join("/");
    const now=Date.now(); if(hits.size>10000){for(const [key,v] of hits) if(v.reset<now) hits.delete(key); if(hits.size>20000) hits.clear();}
    let h=hits.get(k); if(!h||h.reset<now){h={n:0,reset:now+60000};hits.set(k,h)}
    if(++h.n>60) return reply.code(429).send({error:"Too many requests. Wait a minute."}); });
  app.post("/api/auth/change-password",async(req:any,reply:any)=>{
    // Stage 4: a stolen session alone must not be enough to take the account
    // over — the current password is required when one is set, and every
    // OTHER session is revoked on change.
    const pw=String(req.body?.password??"");
    if(pw.length<10||pw.length>200) return reply.code(400).send({error:"Password must be 10-200 characters."});
    const [p]=await db.select().from(ownerProfile);
    const stored=p?.passwordHash||process.env.OWNER_PASSWORD_HASH;
    if(stored&&!verifyPassword(String(req.body?.currentPassword??""),stored))
      return reply.code(401).send({error:"Current password did not match.",code:"CURRENT_PASSWORD_REQUIRED"});
    await db.update(ownerProfile).set({passwordHash:hashPassword(pw),rulesOverrides:{...((p?.rulesOverrides as any)??{}),mustChangePassword:false}});
    const m=String(req.headers.cookie??"").match(/ces_session=([^;]+)/);
    const tok=m?.[1]||String(req.headers.authorization??"").replace("Bearer ","");
    const { ne, lt }=await import("drizzle-orm");
    if(tok) await db.delete(sessions).where(ne(sessions.tokenHash,sha(tok)));
    else await db.delete(sessions);
    await db.delete(sessions).where(lt(sessions.expiresAt,new Date())).catch(()=>{});
    await logAction("auth.password_changed",{otherSessionsRevoked:true},"owner").catch(()=>{});
    return {ok:true,note:"Password changed. Other sessions were signed out."};});
  // ---- single-owner auth (enforced when AUTH_REQUIRED=true; localhost demo default off, documented) ----
  app.addHook("onRequest",async(req:any,reply:any)=>{
    if(!authRequired()) return;
    const url=String(req.url).split("?")[0];
    if(url==="/health"||["/api/auth/login","/api/auth/me","/api/auth/logout"].includes(url)||url.startsWith("/api/public/")||url.startsWith("/api/booking/")||url.startsWith("/t/")||url.startsWith("/api/v1/")||url==="/api/integrations/google/callback") return; // /api/v1 = scoped personal API keys (own auth); google callback = hashed single-use state; /t/ = signed tracking pixel/click, no login exists in an inbox
    const cookie=String(req.headers.cookie??""); const m=cookie.match(/ces_session=([^;]+)/);
    const bearer=String(req.headers.authorization??"").replace("Bearer ","");
    const token=m?.[1]||bearer;
    if(!token) return reply.code(401).send({error:"Please log in."});
    const [s]=await db.select().from(sessions).where(eq(sessions.tokenHash,sha(token)));
    if(!s||s.expiresAt<new Date()) return reply.code(401).send({error:"Session expired. Please log in again."});
  });
  app.get("/api/auth/me",async(req:any)=>{ let authed=!authRequired();
    const m=String(req.headers.cookie??"").match(/ces_session=([^;]+)/); const tok=m?.[1]||String(req.headers.authorization??"").replace("Bearer ","");
    if(tok){const [s]=await db.select().from(sessions).where(eq(sessions.tokenHash,sha(tok))); authed=!!s&&s.expiresAt>new Date();}
    const [prof]=await db.select().from(ownerProfile);
    return {authenticated:authed,authRequired:authRequired(),owner:"MailNex Owner",mustChangePassword:!!(prof?.rulesOverrides as any)?.mustChangePassword,
    setup:authRequired()?"":"Local demo: auth is off on 127.0.0.1. Run npm run set-password, set AUTH_REQUIRED=true in .env, restart."};});
  app.post("/api/auth/login",async(req:any,reply:any)=>{
    const ip=req.ip??"local"; if(attempts.size>10000){const t=Date.now();for(const [k,v] of attempts) if(v.until<t&&v.n<5) attempts.delete(k); if(attempts.size>20000) attempts.clear();}
    const a=attempts.get(ip);
    if(a&&a.until>Date.now()) return reply.code(429).send({error:"Too many tries. Wait 15 minutes."});
    const pw=String(req.body?.password??""); const [p]=await db.select().from(ownerProfile);
    const stored=p?.passwordHash||process.env.OWNER_PASSWORD_HASH;
    if(!stored) return reply.code(400).send({error:"No password set yet. Run: npm run set-password"});
    if(!verifyPassword(pw,stored)){const n=(a?.n??0)+1;attempts.set(ip,{n,until:n>=5?Date.now()+15*60e3:0});
      await logAction("auth.login_failed",{tries:n},"system").catch(()=>{});
      return reply.code(401).send({error:"Wrong password."});}
    let second:any; try{ second=await checkSecondFactor(String(req.body?.totp??req.body?.code??"")); }
    catch{ return reply.code(503).send({error:"Second-factor check could not run, so login was refused rather than waved through. Try again.",code:"TWO_FACTOR_UNAVAILABLE"}); } // Stage 4: fail CLOSED (was fail-open)
    if(second.required&&!second.ok){const n=(a?.n??0)+1;attempts.set(ip,{n,until:n>=5?Date.now()+15*60e3:0});
      await logAction("auth.2fa_failed",{code:second.code},"system").catch(()=>{});
      return reply.code(401).send({error:second.code==="TOTP_REQUIRED"?"Password right. Now the 6-digit authenticator code (or a recovery code).":"That authenticator code did not match.",code:second.code,needsTotp:true});}
    attempts.delete(ip);
    await logAction("auth.login",{twoFactor:!!second.required},"owner").catch(()=>{});
    const token=crypto.randomBytes(32).toString("base64url");
    const { lt:ltOp }=await import("drizzle-orm");
    await db.delete(sessions).where(ltOp(sessions.expiresAt,new Date())).catch(()=>{});
    await db.insert(sessions).values({tokenHash:sha(token),expiresAt:new Date(Date.now()+7*86400e3)});
    reply.header("set-cookie",`ces_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7*86400}${cookieSecure(process.env,req.protocol)?"; Secure":""}`); // wave 8: COOKIE_SECURE > https PUBLIC_URL > production > trusted https hop (req.protocol, so an untrusted X-Forwarded-Proto cannot decide it); loopback demo stays usable
    return {ok:true,token};
  });
  app.post("/api/auth/logout",async(req:any,reply:any)=>{ // revoke server-side too, not just the cookie
    const m=String(req.headers.cookie??"").match(/ces_session=([^;]+)/); const tok=m?.[1]||String(req.headers.authorization??"").replace("Bearer ","");
    if(tok) await db.delete(sessions).where(eq(sessions.tokenHash,sha(tok)));
    reply.header("set-cookie",`ces_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${cookieSecure(process.env,req.protocol)?"; Secure":""}`);return {ok:true,sessionRevoked:!!tok}});

  // ---- settings (secrets never returned) ----
  app.get("/api/settings",async()=>{const [p]=await db.select().from(ownerProfile);const {passwordHash:_x,...profile}=p??{} as any;
    return {profile,offers:await db.select().from(offers),
      configured:{ai:!!process.env.AI_API_KEY,mailboxEncryption:!!process.env.MAILBOX_ENCRYPTION_KEY,verification:!!process.env.VERIFICATION_API_KEY,password:!!p?.passwordHash},
      sendingMode:config.sendingMode,externalSendingEnabled:!!p?.externalSendingEnabled&&config.externalSendingEnabled,
      rules:validateRules((p?.rulesOverrides as any)??{}).effective,authRequired:authRequired()};});
  app.patch("/api/settings",async(req:any,reply:any)=>{
    const b=z.object({dailySendCap:z.number().int().min(1).max(500).optional(),automationMode:z.enum(["autopilot","assisted","manual"]).optional(),
      signature:z.string().max(2000).optional(),businessAddress:z.string().max(500).optional(),targetNiche:z.string().max(300).optional(),rulesOverrides:z.record(z.number()).optional(),
      name:z.string().min(1).max(200).optional(),headline:z.string().max(300).optional(),website:z.string().max(300).refine(v=>!v||/^(https:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(v),"domain or https URL").optional(),
      calendarLink:z.string().max(500).refine(v=>!v||/^https:\/\/[^\s]+$/.test(v),"https URL").optional(),targetCountries:z.array(z.string().max(60)).max(30).optional(),
      services:z.array(z.string().max(200)).max(30).optional(),portfolioLinks:z.array(z.string().max(500).refine(v=>/^https:\/\/[^\s]+$/.test(v),"https URL")).max(20).optional(),
      approvalRequired:z.boolean().optional(),
      sendingHours:z.object({start:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),end:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        days:z.array(z.enum(["Mon","Tue","Wed","Thu","Fri","Sat","Sun"])).min(1).max(7)}).optional()}).safeParse(req.body);
    // Deliberately NOT editable here: externalSendingEnabled / paused / password.
    // External sending needs its own explicit pilot decision, not a settings form.
    if(!b.success) return reply.code(400).send({error:"Check the settings values."});
    if(b.data.rulesOverrides){const v=validateRules(b.data.rulesOverrides);if(!v.ok)return reply.code(422).send({error:"Safety rules can be tightened, never loosened below their floor.",errors:v.errors});}
    const [p]=await db.update(ownerProfile).set(b.data).returning(); const {passwordHash:_x,...profile}=p as any;
    await logAction("settings.updated",{fields:Object.keys(b.data)},"owner"); return {profile};});

  // ---- review queue ----
  app.get("/api/review",async()=>{const rows=await db.select({d:drafts,lead:leads,company:companies}).from(drafts)
      .leftJoin(leads,eq(drafts.leadId,leads.id)).leftJoin(companies,eq(leads.companyId,companies.id))
      .where(eq(drafts.status,"pending_approval")).orderBy(desc(drafts.createdAt)).limit(100);
    const draftsOut=rows.map(r=>({...r.d,leadEmail:r.lead?.email,companyName:r.company?.name,ageHours:ageHours(r.d.createdAt)}));
    return {drafts:draftsOut,total:draftsOut.length,
      oldestAgeHours:draftsOut.length?Math.max(...draftsOut.map(d=>d.ageHours??0)):null,
      note:"ageHours = hours since the draft was written. No SLA is promised in code — the age is shown so the owner can judge."};});
  app.patch("/api/drafts/:id",async(req:any,reply:any)=>{
    const b=z.object({subject:z.string().min(1).max(300).optional(),body:z.string().min(1).max(20000).optional()}).strict().safeParse(req.body);
    if(!b.success||(!b.data.subject&&!b.data.body)) return reply.code(400).send({error:"Give a subject and/or body within sane lengths."});
    const [cur]=await db.select().from(drafts).where(eq(drafts.id,req.params.id));
    if(!cur) return reply.code(404).send({error:"Draft not found"});
    if(cur.status==="sent") return reply.code(422).send({error:"That draft already sent. History is not rewritten."});
    const [d]=await db.update(drafts).set(b.data).where(eq(drafts.id,req.params.id)).returning();return d;});
  app.post("/api/drafts/:id/reject",async(req:any,reply:any)=>{
    const [cur]=await db.select().from(drafts).where(eq(drafts.id,req.params.id));
    if(!cur) return reply.code(404).send({error:"Draft not found"});
    if(cur.status==="sent") return reply.code(422).send({error:"That draft already sent — it cannot be rejected after the fact."});
    const [d]=await db.update(drafts).set({status:"rejected",reviewReason:String(req.body?.reason??"Rejected by the owner").slice(0,500)}).where(eq(drafts.id,req.params.id)).returning();
    if(d)await logAction("draft.rejected",{draftId:d.id},"owner");return d??{error:"Draft not found"}});
  app.post("/api/drafts/:id/approve-and-queue",async(req:any,reply:any)=>{
    const [d]=await db.select().from(drafts).where(eq(drafts.id,req.params.id)); if(!d)return reply.code(404).send({error:"Draft not found"});
    if(!["pending_approval","approved"].includes(d.status)) return reply.code(422).send({error:`A ${d.status} draft cannot be approved and queued.`});
    await db.update(drafts).set({status:"approved"}).where(eq(drafts.id,d.id));
    const [lead]=d.leadId?await db.select().from(leads).where(eq(leads.id,d.leadId)):[undefined];
    if(!lead) return {approved:true,queued:false,note:"No lead attached"};
    const j=await queues()[QUEUES.sender].add("approved-send",{demo:config.demoMode,to:lead.email,subject:d.subject,text:d.body,approved:true,leadId:lead.id,draftId:d.id,confidence:(d.confidence??80)/100,idempotencyKey:`draft-${d.id}`},{jobId:`draft-${d.id}`,attempts:3}); // Stage 4: same jobId = double-click cannot queue twice
    await logAction("draft.approved",{draftId:d.id,lead:lead.email},"owner"); return {approved:true,queued:true,jobId:j.id};});

  // ---- import dry-run + suppression immutability ----
  app.post("/api/imports/preview",async(req:any)=>{const {headers,rows}=parseCsv(String(req.body?.csv??""));
    let valid=0,invalid=0,suppressed=0,duplicateInFile=0;const seen=new Set<string>();const problems:any[]=[];
    for(const [i,r] of rows.entries()){const raw=Object.entries(r).find(([k])=>/email/i.test(k))?.[1]??"";
      if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)){invalid++;if(problems.length<20)problems.push({row:i+2,reason:"missing/invalid email"});continue}
      const e=normalizeEmail(raw); if(seen.has(e)){duplicateInFile++;continue} seen.add(e);
      if((await suppressionCheck(e)).suppressed){suppressed++;continue} valid++;}
    return {headers,total:rows.length,valid,invalid,suppressed,duplicateInFile,problems,preview:rows.slice(0,5),note:"Dry run only — nothing was imported. Commit with POST /api/leads/upload-csv"};});
  app.delete("/api/suppressions/:id",async(req:any,reply:any)=>{const [s]=await db.select().from(suppressions).where(eq(suppressions.id,req.params.id));
    if(!s)return reply.code(404).send({error:"Not found"});
    if(["unsubscribed","complaint","hard_bounce"].includes(s.reason))return reply.code(422).send({error:`This suppression is immutable (${s.reason}). People who said no stay no.`});
    await db.delete(suppressions).where(eq(suppressions.id,s.id));await logAction("suppression.removed",{email:s.email,reason:s.reason},"owner");return {removed:true};});

  // ---- audit (real code; own site / fixtures in this environment) ----
  app.post("/api/audit/run",async(req:any,reply:any)=>{
    const url=String(req.body?.url??"");
    // SPEC: in Muse demo environment, live audit is limited to the owner's own site. Uploaded prospect audits run when he provides lists + goes pilot.
    if(config.sendingMode==="demo"&&!/example.com/.test(url)&&!req.body?.html)
      return reply.code(400).send({error:"Demo environment: live audit is limited to example.com (your own site), or pass fixture html. Prospect audits unlock with your uploaded list in pilot."});
    try{const result=req.body?.html?auditHtml(String(req.body.html),url||"https://fixture.test/"):await fetchAudit(url);
      await logEvent("audit.completed",{url:result.url,platform:result.platform,confidence:result.confidence});
      return {audit:result,score:scoreLead({audit:result,hasWebsite:true})};
    }catch(e:any){return reply.code(400).send({error:`Audit could not run: ${e.message}`})}});
  app.get("/api/dns/check",async(req:any,reply:any)=>{const d=String(req.query.domain??"");if(!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d))return reply.code(400).send({error:"Give a domain like example.com"});
    const r=await checkDns(d,req.query.selector?String(req.query.selector):undefined);return r;});

  // ---- inbox ----
  app.get("/api/inbox",async()=>{const rows=await db.select({t:threads,lead:leads,company:companies}).from(threads)
      .leftJoin(leads,eq(threads.leadId,leads.id)).leftJoin(companies,eq(leads.companyId,companies.id)).orderBy(desc(threads.createdAt)).limit(100);
    const out:any[]=[];
    for(const r of rows){const [last]=await db.select().from(messages).where(eq(messages.threadId,r.t.id)).orderBy(desc(messages.createdAt)).limit(1);
      const inbound=await db.select({readAt:messages.readAt}).from(messages).where(and(eq(messages.threadId,r.t.id),eq(messages.direction,"inbound")));
      out.push({id:r.t.id,subject:r.t.subject,classification:r.t.classification,leadEmail:r.lead?.email,companyName:r.company?.name,
        lastMessage:last?.bodyText?.slice(0,240),lastAt:last?.createdAt,unread:inbound.filter(m=>!m.readAt).length,needsOwner:["interested","meeting_ready","asks_for_findings","objection","complaint"].includes(r.t.classification??"")});}
    return {threads:out,unreadThreads:out.filter(t=>t.unread>0).length,unreadMessages:out.reduce((n,t)=>n+t.unread,0)};});
  app.get("/api/inbox/:id",async(req:any,reply:any)=>{const [t]=await db.select().from(threads).where(eq(threads.id,req.params.id));
    if(!t)return reply.code(404).send({error:"Thread not found"});
    return {thread:t,messages:await db.select().from(messages).where(eq(messages.threadId,t.id)).orderBy(messages.createdAt)};});
  app.post("/api/inbox/simulate",async(req:any,reply:any)=>{
    if(config.sendingMode!=="demo")return reply.code(400).send({error:"Simulated replies are demo-only."});
    const b=z.object({from:z.string().email(),subject:z.string().default("Re: tracking gap"),body:z.string().min(1),to:z.string().optional()}).safeParse(req.body);
    if(!b.success)return reply.code(400).send({error:"from, subject and body are needed."});
    const j=await queues()[QUEUES.replySync].add("inbound",{demo:true,inbound:b.data});
    return {queued:true,jobId:j.id,note:"Demo inbound queued: threading, stop-on-reply, classification, auto-actions."};});

  // ---- today / digest / analytics / capacity / seed test ----
  app.get("/api/today",async()=>{const since=new Date(Date.now()-86400e3);
    const ev=await db.select().from(events).where(gte(events.createdAt,since)).orderBy(desc(events.createdAt)).limit(300);
    const n=(t:string)=>ev.filter(e=>e.type===t).length;
    const review=(await db.select({c:count()}).from(drafts).where(eq(drafts.status,"pending_approval")))[0].c;
    return {digest:{sent:n("message.sent_local"),replies:n("reply.received"),positive:ev.filter(e=>e.type==="reply.received"&&["interested","meeting_ready","asks_for_findings"].includes(String((e.data as any)?.category))).length,
      bookings:(await db.select({c:count()}).from(bookings).where(gte(bookings.createdAt,since)))[0].c,reviewCount:review,
      blocked:ev.filter(e=>e.type.startsWith("send.blocked")).length,
      alerts:ev.filter(e=>/danger|blocked|paused|complaint/.test(e.type)).slice(0,8).map(e=>({type:e.type,at:e.createdAt,data:e.data})),
      generatedAt:new Date().toISOString(),timezone:"Asia/Dhaka",demo:config.sendingMode==="demo"},
      tasks:await db.select().from(tasks).where(eq(tasks.status,"open")).orderBy(desc(tasks.createdAt)).limit(20)};});
  app.get("/api/analytics/series",async(req:any)=>{const days=clampDays(req.query?.days);
    const since=new Date(Date.now()-(days+1)*86400e3);
    const [msgs,cls,bks,ev,dr]=await Promise.all([
      db.select({direction:messages.direction,kind:messages.kind,sentAt:messages.sentAt,createdAt:messages.createdAt}).from(messages).where(gte(messages.createdAt,since)),
      db.select({category:classifications.category,createdAt:classifications.createdAt}).from(classifications).where(gte(classifications.createdAt,since)),
      db.select({createdAt:bookings.createdAt}).from(bookings).where(gte(bookings.createdAt,since)),
      db.select({type:events.type,createdAt:events.createdAt}).from(events).where(gte(events.createdAt,since)),
      db.select({createdAt:drafts.createdAt}).from(drafts).where(gte(drafts.createdAt,since))]);
    const series=buildSeries(days,{
      sent:msgs.filter(m=>m.direction==="outbound").map(m=>m.sentAt??m.createdAt),
      replies:msgs.filter(m=>m.direction==="inbound").map(m=>m.createdAt),
      positive:cls.filter(c=>POSITIVE.includes(c.category)).map(c=>c.createdAt),
      booked:bks.map(b=>b.createdAt),
      blocked:ev.filter(e=>e.type.startsWith("send.blocked")).map(e=>e.createdAt),
      draftsCreated:dr.map(d=>d.createdAt)});
    const coldSeries=buildSeries(days,{sent:msgs.filter(m=>m.direction==="outbound"&&["cold","followup"].includes(m.kind)).map(m=>m.sentAt??m.createdAt),
      replies:[],positive:[],booked:[],blocked:[],draftsCreated:[]});
    return {days,timezone:"Asia/Dhaka",demo:config.sendingMode==="demo",
      series:series.map((d,i)=>({...d,coldSent:coldSeries[i].sent,otherSent:d.sent-coldSeries[i].sent})),
      definitions:{sent:"all outbound messages by sent time",coldSent:"cold + follow-up only (messages.kind) — the number outreach is judged on",otherSent:"booking / reply / transactional / test",replies:"inbound messages",positive:"interested / meeting-ready / asks-for-findings classifications",booked:"bookings by the day they were made",blocked:"sends refused by a gate",draftsCreated:"drafts written"},
      note:"Real database counts per Dhaka calendar day. A zero is a counted zero, not missing data."};});
  app.get("/api/analytics",async()=>{const c=async(t:any,w?:any)=>(await db.select({c:count()}).from(t).where(w))[0].c;
    const sent=await c(messages,eq(messages.direction,"outbound"));const replied=await c(messages,eq(messages.direction,"inbound"));
    const kindRows=await db.select({kind:messages.kind,direction:messages.direction}).from(messages);
    const sentByKind=Object.fromEntries(["cold","followup","reply","booking","transactional","test"].map(k=>[k,kindRows.filter(m=>m.direction==="outbound"&&m.kind===k).length]));
    const coldSent=sentByKind.cold+sentByKind.followup;
    // Deliverability, last 30 days, denominators attached. Classifications are
    // the record (DSN/complaint inbound); in demo these can only be simulated.
    const since=new Date(Date.now()-30*86400e3);
    const [out30,cls30]=await Promise.all([
      db.select({kind:messages.kind}).from(messages).where(and(eq(messages.direction,"outbound"),gte(messages.createdAt,since))),
      db.select({category:classifications.category}).from(classifications).where(gte(classifications.createdAt,since))]);
    const sent30=out30.filter(m=>["cold","followup"].includes(m.kind)).length; const nCat=(x:string)=>cls30.filter(r=>r.category===x).length;
    const [camps,enrs,outMsgs,inThreads,allThreads,bks]=await Promise.all([
      db.select().from(campaigns),db.select().from(enrollments),
      db.select({enrollmentId:messages.enrollmentId,kind:messages.kind}).from(messages).where(eq(messages.direction,"outbound")),
      db.select({threadId:messages.threadId}).from(messages).where(eq(messages.direction,"inbound")),
      db.select().from(threads),db.select({campaignId:bookings.campaignId,leadId:bookings.leadId}).from(bookings)]);
    const threadLead=new Map(allThreads.map(t=>[t.id,t.leadId]));
    // Same definitions as /api/dashboard/summary, so the two pages cannot
    // disagree: audited = prospects whose brand has an audit (not audit
    // rows, which include re-audits), queued = distinct enrolled prospects,
    // booked = not cancelled. replied stays inbound messages (= KPI replies;
    // the dashboard funnel's "Replied" is prospects and says so).
    const [leadCo,auditCo,bkStatus]=await Promise.all([
      db.select({companyId:leads.companyId}).from(leads),
      db.select({companyId:audits.companyId}).from(audits),
      db.select({status:bookings.status}).from(bookings)]);
    const auditedCos=new Set(auditCo.map(a=>a.companyId));
    return {funnel:{leads:leadCo.length,
      audited:leadCo.filter(l=>l.companyId&&auditedCos.has(l.companyId)).length,
      queued:new Set(enrs.map(e=>e.leadId)).size,sent,replied,
      positive:await c(threads,inArray(threads.classification,POSITIVE)),
      booked:bkStatus.filter(b=>b.status!=="cancelled").length,won:await c(deals,eq(deals.stage,"won"))},
      sentByKind,coldSent,
      byCampaign:aggregateCampaigns({campaigns:camps,enrollments:enrs,outbound:outMsgs.filter(m=>["cold","followup"].includes(m.kind)),
        inboundLeadIds:inThreads.map(m=>m.threadId?threadLead.get(m.threadId):null),
        positiveLeadIds:allThreads.filter(t=>POSITIVE.includes(t.classification??"")).map(t=>t.leadId),
        bookings:bks}),
      byCampaignNote:"Sends are attributed exactly through the enrollment; replies, positives and bookings without a campaign id are attributed by enrolled lead, so a lead in two campaigns can count in both. Prospects = distinct enrolled leads.",
      deliverability:{windowDays:30,sent:sent30,sentCold:sent30,sentAll:out30.length,
        hardBounces:rateWithDenominator(nCat("hard_bounce"),sent30),
        softBounces:rateWithDenominator(nCat("soft_bounce"),sent30),
        complaints:rateWithDenominator(nCat("complaint"),sent30),
        unsubscribes:rateWithDenominator(nCat("unsubscribe"),sent30),
        note:config.sendingMode==="demo"?"Demo: bounces and complaints can only come from simulated inbound — Mailpit never bounces. Real rates start in pilot.":"From classified DSN/complaint inbound, last 30 days."},
      sampleSizes:{sent,coldSent,replied},note:coldSent<200?`Not enough data yet (${coldSent} cold sends; ${sent} outbound including booking/test). Decisions need ~200+ per variant — the system will say so instead of pretending.`:"Sample sizes shown with every rate.",
      demo:config.sendingMode==="demo"};});
  app.get("/api/capacity",async()=>{const boxes=await db.select().from(mailboxes);
    const due=await db.select().from(enrollments).where(and(eq(enrollments.status,"active")));
    const plan=capacityPlan({mailboxes:boxes.map(b=>({dailyCap:b.dailyCap,status:b.status})),followUpsDue:due.filter(e=>e.currentStep>1).length,sequenceSteps:4});
    // sentToday = outbound messages from this mailbox on today's Dhaka date.
    const today=tzDayKey(new Date());
    const recent=await db.select({mailboxId:messages.mailboxId,sentAt:messages.sentAt,createdAt:messages.createdAt}).from(messages)
      .where(and(eq(messages.direction,"outbound"),gte(messages.createdAt,new Date(Date.now()-2*86400e3))));
    const doms=await db.select().from(domains);
    return {...plan,timezone:"Asia/Dhaka",mailboxes:boxes.map(b=>{const d=doms.find(x=>x.id===b.domainId);
      const sentToday=recent.filter(m=>m.mailboxId===b.id&&tzDayKey(m.sentAt??m.createdAt)===today).length;
      return {id:b.id,email:b.email,status:b.status,dailyCap:b.dailyCap,provider:b.provider,sentToday,usedToday:sentToday,
      dns:d?{spf:!!d.spfOk,dkim:!!d.dkimOk,dmarc:!!d.dmarcOk,mx:!!d.mxOk,domain:d.domain}:null,
      health:mailboxHealthScore({status:b.status,sent:0,spfOk:d?.spfOk??undefined,dkimOk:d?.dkimOk??undefined,dmarcOk:d?.dmarcOk??undefined,mxOk:d?.mxOk??undefined})}})};});
  app.get("/api/seed-test",async()=>{const [p]=await db.select().from(ownerProfile);const boxes=await db.select().from(mailboxes);const doms=await db.select().from(domains);
    const checklist=[
      {id:"demo",label:"Demo mode / external sending off in this environment",ok:config.sendingMode==="demo",detail:`SENDING_MODE=${config.sendingMode}`},
      {id:"kill",label:"Kill switch available and tested in smoke",ok:true,detail:p?.paused?"Currently PAUSED":"Currently running"},
      {id:"mailboxes",label:"At least one mailbox configured",ok:boxes.length>0,detail:`${boxes.length} mailbox(es), provider details from the owner still needed for real`},
      {id:"dns",label:"Sending domain SPF/DKIM/DMARC/MX green",ok:doms.some(d=>d.spfOk&&d.dkimOk&&d.dmarcOk&&d.mxOk),detail:"Demo domain only — check real domains at /api/dns/check?domain="},
      {id:"address",label:"Business address + signature in Settings",ok:!!(p?.businessAddress&&p?.signature),detail:p?.businessAddress?"Set":"Missing business address (needed before real sending)"},
      {id:"unsubscribe",label:"One-click unsubscribe endpoint",ok:true,detail:"GET/POST /api/public/unsubscribe/:token (RFC 8058 headers on sends)"},
      {id:"pilot",label:"One reviewed pilot before full Autopilot",ok:false,detail:"Not yet — by design. 30-50 prospects you review once."}];
    return {checklist,ready:checklist.every(c=>c.ok),note:"Seed test is a pre-pilot gate, not permission to send."};});

  // ---- public tokens: audit page + unsubscribe ----
  app.post("/api/demo/audit-token",async(req:any,reply:any)=>{
    const [a]=await db.select().from(audits).orderBy(desc(audits.createdAt)).limit(1);
    if(!a)return reply.code(404).send({error:"No audit yet"});
    const token=crypto.randomBytes(24).toString("base64url");
    await db.insert(publicTokens).values({kind:"audit",tokenHash:sha(token),auditId:a.id,companyId:a.companyId,expiresAt:new Date(Date.now()+30*86400e3)});
    return {url:`/a/${token}`,token};});
  app.get("/api/public/audit/:token",async(req:any,reply:any)=>{
    const [t]=await db.select().from(publicTokens).where(and(eq(publicTokens.tokenHash,sha(req.params.token)),eq(publicTokens.kind,"audit")));
    if(!t||(t.expiresAt&&t.expiresAt<new Date()))return reply.code(404).send({error:"This audit link is not available."});
    const [a]=t.auditId?await db.select().from(audits).where(eq(audits.id,t.auditId)):[undefined];
    const [co]=t.companyId?await db.select().from(companies).where(eq(companies.id,t.companyId)):[undefined];
    if(!t.usedAt){await db.update(publicTokens).set({usedAt:new Date()}).where(eq(publicTokens.id,t.id));await logEvent("audit_page.first_view",{company:co?.name});}
    // Every load is a tracking event, classified (scanners load these too).
    if(hasAppSecret()) await recordTrackingEvent({type:"audit_view",leadId:t.leadId,
      userAgent:String(req.headers["user-agent"]??"")||null,ip:clientIp(req)}).catch(()=>{});
    const f:any=a?.findings??{};
    return {company:co?{name:co.name,domain:co.domain}:null,
      audit:{platform:f.platform??co?.platform??"unknown",observations:f.observations??[],painPoints:a?.painPoints??[],confidence:f.confidence??null,speed:f.speed??null},
      bookingUrl:"/book",demo:config.sendingMode==="demo",
      language:"Findings say what was observed in the page source. 'Not observed' never means 'you do not have it'."};});
  const unsub=async(req:any,reply:any,commit:boolean)=>{
    const [t]=await db.select().from(publicTokens).where(and(eq(publicTokens.tokenHash,sha(req.params.token)),eq(publicTokens.kind,"unsubscribe")));
    if(!t)return reply.code(404).send({error:"This unsubscribe link is not available."});
    if(commit&&t.email){await db.insert(suppressions).values({email:normalizeEmail(t.email),reason:"unsubscribed",note:"one-click unsubscribe"}).onConflictDoNothing();
      if(t.leadId){await db.update(leads).set({status:"unsubscribed"}).where(eq(leads.id,t.leadId));
        await db.update(enrollments).set({status:"unsubscribed"}).where(eq(enrollments.leadId,t.leadId));}
      await db.update(publicTokens).set({usedAt:new Date()}).where(eq(publicTokens.id,t.id));
      await logAction("unsubscribe.one_click",{email:t.email});}
    // GET must not claim success it did not perform: scanners prefetch GETs,
    // so only the POST commits, and the wording says which state this is.
    const done=commit||!!t.usedAt;
    return {email:t.email,already:!!t.usedAt&&!commit,unsubscribed:done,
      message:done?"You will not be emailed again.":"Not unsubscribed yet. Opening this link does not unsubscribe you, because mail scanners open links automatically — use the button on the unsubscribe page, or your mail app's one-click unsubscribe, or reply \"stop\" to the email."};};
  app.get("/api/public/unsubscribe/:token",async(req:any,reply:any)=>unsub(req,reply,false));
  app.post("/api/public/unsubscribe/:token",async(req:any,reply:any)=>unsub(req,reply,true));
  app.get("/api/automation/actions",async(req:any,reply:any)=>{const {limit,offset}=pageParams(req.query,50,200);
    const [rows,total]=await Promise.all([db.select().from(automationActions).orderBy(desc(automationActions.createdAt)).limit(limit).offset(offset),
      db.select({c:count()}).from(automationActions).then(r=>r[0].c)]);
    reply.header("x-total-count",String(total));
    return ["1","true"].includes(String(req.query?.meta))?{actions:rows,total,limit,offset,hasMore:offset+rows.length<total,nextOffset:offset+rows.length<total?offset+rows.length:null}:rows;});
  app.get("/api/reminders",async()=>db.select().from(reminders).orderBy(reminders.dueAt).limit(50));
}
