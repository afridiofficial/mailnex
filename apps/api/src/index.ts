// @ces/shared first: importing it parses the environment fail-closed
// (parseConfig), so a bad .env stops the API before anything else loads.
import { config, leadInput, campaignInput, normalizeEmail, validateConfig, QUEUES } from "@ces/shared";
import Fastify from "fastify"; import cors from "@fastify/cors"; import IORedis from "ioredis";
import { z } from "zod"; import { and, desc, eq, like, or, sql, count } from "drizzle-orm";
import { db, pool, leads, companies, campaigns, suppressions, ownerProfile, offers, mailboxes, domains, drafts, deals, events, ensureApprovedOffers } from "@ces/db";
import { queues, suppressionCheck, logEvent, getSettings, recordError, parseTrustProxy, domainErrorOf } from "@ces/core";
import { listLeads } from "./depth.ts"; import { loadCampaignRows } from "./dashboard.ts";
import { draftFilters, filterCampaignRows, wantsMeta } from "./search.ts";
// MailNex API — single owner (the owner), login in phase.ts, loopback by default.
// Wave 8: forwarded headers are believed only from peers that can be our own
// proxy (default loopback + private network; TRUST_PROXY=false|CIDRs|true).
// It used to be trustProxy:true, which meant any caller who could reach this
// port could forge X-Forwarded-For and walk around the login lockout and
// every rate limit. A bad TRUST_PROXY value stops the API with the value
// named, rather than running on a trust setting nobody chose.
// Fail fast on a bad environment (strict booleans, known SENDING_MODE,
// real ports, DATABASE_URL required outside demo) with the variable named.
try{ validateConfig(); }catch(e:any){ console.error("[mailnex] Refusing to start: "+e.message); process.exit(1); }
const proxyTrust=parseTrustProxy();
if(proxyTrust.warning) console.warn("[mailnex] "+proxyTrust.warning);
console.log(`[mailnex] trustProxy: ${proxyTrust.description} (${proxyTrust.source})`);
// tokens never in logs or error records: proposal/audit/unsubscribe/manage/
// invoice/tracking path segments masked, query string dropped.
const maskPath=(u:any)=>String(u).split("?")[0].replace(/\/(proposal|audit|unsubscribe|manage|invoice)\/[^/]+/g,"/$1/[token]").replace(/^\/t\/[^/]+\/[^/]+/,"/t/[token]");
const app=Fastify({logger:{serializers:{req:(r:any)=>({method:r.method,
  url:maskPath(r.url),
  host:r.headers?.host,remoteAddress:r.ip})}},bodyLimit:5*1024*1024,trustProxy:proxyTrust.value,maxParamLength:512}) // signed tracking tokens are ~140 chars; Fastify defaults to 100 and 414s the pixel; // Wave 6 security: CORS is an allowlist (was reflect-any-origin with
// credentials — the audit's one real finding), headers on every response,
// CSRF origin check on mutations, a coarse global rate limit under the
// stricter public/auth ones, and errors recorded in-app (redacted).
const ALLOWED_ORIGINS=new Set(["http://127.0.0.1:53000","http://localhost:53000","http://127.0.0.1:54000",
  ...(process.env.WEB_ORIGIN?process.env.WEB_ORIGIN.split(",").map((x:string)=>x.trim()).filter(Boolean):[])]);
await app.register(cors,{credentials:true,origin:(origin:any,cb:any)=>cb(null,!origin||ALLOWED_ORIGINS.has(origin))});
const globalHits=new Map<string,{n:number;reset:number}>();
app.addHook("onRequest",async(req:any,reply:any)=>{
  reply.header("x-content-type-options","nosniff").header("referrer-policy","no-referrer")
    .header("x-frame-options","DENY").header("content-security-policy","default-src 'none'; frame-ancestors 'none'")
    .header("cross-origin-resource-policy","same-site").header("cache-control","no-store")
    .header("cross-origin-opener-policy","same-origin").header("x-permitted-cross-domain-policies","none");
  // HSTS only on a request that actually arrived over https (trusted proxy
  // proto) — sending it from the loopback http demo would poison localhost.
  if(req.protocol==="https") reply.header("strict-transport-security","max-age=31536000; includeSubDomains");
  const now=Date.now(), ip=String(req.ip??"local");
  if(globalHits.size>10000){for(const [k,v] of globalHits) if(v.reset<now) globalHits.delete(k); if(globalHits.size>20000) globalHits.clear();}
  let h=globalHits.get(ip);
  if(!h||h.reset<now){h={n:0,reset:now+60000};globalHits.set(ip,h)}
  if(++h.n>1200) return reply.code(429).send({error:"Too many requests. Wait a minute.",code:"RATE_LIMITED"});
  const url=String(req.url).split("?")[0];
  if(!["GET","HEAD","OPTIONS"].includes(req.method)&&!url.startsWith("/api/public/")&&!url.startsWith("/api/v1/")&&!url.startsWith("/t/")){
    const origin=req.headers.origin;
    if(origin&&!ALLOWED_ORIGINS.has(origin)&&origin!==`http://${req.headers.host}`&&origin!==`https://${req.headers.host}`)
      return reply.code(403).send({error:"Cross-site request refused.",code:"CSRF_ORIGIN"});
    if(req.headers["sec-fetch-site"]==="cross-site")
      return reply.code(403).send({error:"Cross-site request refused.",code:"CSRF_FETCH_SITE"});
  }
});
app.setErrorHandler(async(err:any,req:any,reply:any)=>{
  const status=err.statusCode??500;
  if(status>=500) await recordError("api",String(err.message??err),{path:maskPath(req.url),code:err.code}).catch(()=>{});
  return reply.code(status).send({error:status>=500?"Something broke inside MailNex. It was recorded in Ops → Errors; no email was sent by this failure.":err.message,code:err.code??"ERROR"});
});
const redis=new IORedis(config.redisUrl,{maxRetriesPerRequest:2});
// A DELETE/POST with a JSON content-type and no body is a normal browser
// fetch, not a client error — Fastify's default parser 400s it.
app.addContentTypeParser("application/json",{parseAs:"string"},(_req:any,body:string,done:any)=>{
  if(!body?.trim()) return done(null,{});
  try{ done(null,JSON.parse(body)); }catch{ const e:any=new Error("That request body was not valid JSON."); e.statusCode=400; done(e); } });
// Wave 8: public health is deliberately boring — uptime checkers get ok/not-ok
// and nothing an attacker can use (no versions, services, mode, owner or counts).
// The detailed truth is GET /api/ops/overview, behind the login.
const withTimeout=(p:Promise<any>,ms=1000)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(new Error("timeout")),ms))]);
app.get("/health",async(_req:any,reply:any)=>{ let dbOk=false,redisOk=false; try{await withTimeout(pool.query("select 1"));dbOk=true}catch{} try{redisOk=(await withTimeout(redis.ping()))==="PONG"}catch{}
 const ok=dbOk&&redisOk; return reply.code(ok?200:503).send({ok,status:ok?"ok":"degraded",time:new Date().toISOString()});});
app.get("/api/me",async()=>{const [p]=await db.select().from(ownerProfile);const {passwordHash:_x,...profile}=p??{} as any;
 return {profile:p?profile:null,offers:await db.select().from(offers)};}); // password hash never leaves the API
app.get("/api/stats",async()=>{ const n=async(t:any)=>(await db.select({c:count()}).from(t))[0].c;
 return {leads:await n(leads),companies:await n(companies),campaigns:await n(campaigns),draftsPending:(await db.select({c:count()}).from(drafts).where(eq(drafts.status,"pending_approval")))[0].c,suppressions:await n(suppressions),deals:await n(deals),events:await n(events),demoMode:config.demoMode,externalSending:config.externalSendingEnabled};});
// Search/filters are additive: no params = the original array (score desc, 200).
// ?q&status&niche&country&platform&listTag&minScore&limit&offset; ?meta=1 -> {rows,total,...}
app.get("/api/leads",async(req:any,reply:any)=>{ const r=await listLeads(req.query??{});
 reply.header("x-total-count",String(r.total));
 return ["1","true"].includes(String(req.query?.meta)) ? r : r.rows;});
app.post("/api/leads/import",async(req,reply)=>{ const body=z.object({leads:z.array(leadInput).min(1).max(5000)}).safeParse(req.body);
 if(!body.success) return reply.code(400).send({error:body.error.issues});
 let inserted=0,skipped=0,suppressed=0;
 for(const l of body.data.leads){ const email=normalizeEmail(l.email);
   if((await suppressionCheck(email)).suppressed){suppressed++;continue;}
   let companyId:string|undefined;
   if(l.companyName){ const [c]=await db.insert(companies).values({name:l.companyName,domain:l.companyDomain,country:l.country}).returning(); companyId=c.id; }
   const r=await db.insert(leads).values({email,companyId,firstName:l.firstName,lastName:l.lastName,title:l.title,country:l.country,source:l.source,legalBasis:l.legalBasis}).onConflictDoNothing().returning();
   r.length?inserted++:skipped++; }
 await logEvent("leads.imported",{inserted,skipped,suppressed}); return {inserted,skipped,suppressed};});
app.get("/api/suppressions",async()=>db.select().from(suppressions).orderBy(desc(suppressions.createdAt)).limit(2000));
app.post("/api/suppressions",async(req,reply)=>{ const b=z.object({email:z.string().email().optional(),domain:z.string().optional(),reason:z.enum(["unsubscribed","hard_bounce","complaint","manual","client","competitor","do_not_contact"]).default("manual")}).safeParse(req.body);
 if(!b.success||(!b.data.email&&!b.data.domain)) return reply.code(400).send({error:"email or domain required"});
 const domain=b.data.domain?b.data.domain.trim().toLowerCase().replace(/^https?:\/\//,"").replace(/^www\./,"").replace(/[\/?#].*$/,""):undefined;
 if(b.data.domain&&!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain??"")) return reply.code(400).send({error:"That domain does not look like a domain."});
 const [r]=await db.insert(suppressions).values({reason:b.data.reason,email:b.data.email?normalizeEmail(b.data.email):undefined,domain}).onConflictDoNothing().returning(); return r??{alreadySuppressed:true};});
// Same rows as before plus real counts (prospects/sent/replies/positive/booked/
/// bounces/activeEnrollments/draftsWaiting) so the campaigns page needs one call.
/// Preview stays GET /api/campaigns/:id/preview (same planner as the worker).
// ?q&status&limit&offset filter server-side; no params = original array.
app.get("/api/campaigns",async(req:any,reply:any)=>{ const r=filterCampaignRows(await loadCampaignRows(),req.query??{});
 reply.header("x-total-count",String(r.total)); return wantsMeta(req.query)?r:r.rows;});
app.post("/api/campaigns",async(req,reply)=>{ // builder: offer/segment/pool/caps/window/tracking/steps (defaults: 4 steps, tracking off)
 try{ const {createCampaign}=await import("@ces/core"); return await createCampaign(req.body??{}); }
 catch(e:any){ const d=domainErrorOf(e); if(!d) throw e; return reply.code(d.status).send({error:d.message,code:d.code}); }});
// ?q (subject/body)&status&kind&campaignId&leadId&limit&offset; ?meta=1 adds total.
app.get("/api/drafts",async(req:any,reply:any)=>{ const f:any=draftFilters(req.query??{});
 if(f.error) return reply.code(400).send({error:f.error,code:"INVALID"});
 const conds:any[]=[];
 if(f.status) conds.push(eq(drafts.status,f.status as any));
 if(f.kind) conds.push(eq(drafts.kind,f.kind));
 if(f.campaignId) conds.push(eq(drafts.campaignId,f.campaignId));
 if(f.leadId) conds.push(eq(drafts.leadId,f.leadId));
 if(f.needle){ const pat=`%${f.needle.replace(/[%_\\]/g,"\\$&")}%`; conds.push(or(like(drafts.subject,pat),like(drafts.body,pat))); }
 const where=conds.length?and(...conds):undefined;
 const [rows,total]=await Promise.all([
   db.select().from(drafts).where(where).orderBy(desc(drafts.createdAt)).limit(f.limit).offset(f.offset),
   db.select({c:count()}).from(drafts).where(where).then((r:any)=>r[0].c)]);
 reply.header("x-total-count",String(total));
 return wantsMeta(req.query)?{rows,total,limit:f.limit,offset:f.offset,hasMore:f.offset+rows.length<total}:rows;});
app.post("/api/drafts/:id/approve",async(req:any,reply:any)=>{
 const [cur]=await db.select().from(drafts).where(eq(drafts.id,req.params.id));
 if(!cur) return reply.code(404).send({error:"not found"});
 if(!["pending_approval","approved"].includes(cur.status)) return reply.code(422).send({error:`A ${cur.status} draft cannot be approved.`});
 const [d]=await db.update(drafts).set({status:"approved"}).where(eq(drafts.id,req.params.id)).returning(); return d;});
app.get("/api/infrastructure",async()=>({domains:await db.select().from(domains),mailboxes:(await db.select().from(mailboxes)).map(m=>({...m,encryptedCredentials:m.encryptedCredentials?"[encrypted]":null}))}));
app.get("/api/pipeline",async()=>db.select().from(deals).orderBy(desc(deals.createdAt)).limit(500));
app.post("/api/demo/enqueue",async(req:any)=>{ const kind=req.body?.kind??"audit"; const q=kind==="send-test"?QUEUES.sender:QUEUES.audit;
 const job=await queues()[q].add(kind,{demo:true,to:req.body?.to??"founder@velvet-fashion.test",at:Date.now()},{jobId:`demo-${kind}-${Date.now()}`}); return {queued:q,jobId:job.id};});
const {registerExtra}=await import("./extra.ts"); await registerExtra(app);
const {registerPhase}=await import("./phase.ts"); await registerPhase(app);
const {registerWave}=await import("./wave.ts"); await registerWave(app);
const {registerDashboard}=await import("./dashboard.ts"); await registerDashboard(app);
const {registerDepth}=await import("./depth.ts"); await registerDepth(app);
const {registerTracking}=await import("./tracking.ts"); await registerTracking(app);
const {registerAgent}=await import("./agent.ts"); await registerAgent(app);
const {registerPilot}=await import("./pilot.ts"); await registerPilot(app);
const {registerWave6}=await import("./wave6.ts"); await registerWave6(app);
const {registerWave7}=await import("./wave7.ts"); await registerWave7(app);
const {registerWave8}=await import("./wave8.ts"); await registerWave8(app);
const {registerOffers}=await import("./offers.ts"); await registerOffers(app);
const {registerStage2}=await import("./stage2.ts"); await registerStage2(app);
// Stage 1: approved offers exist on this DB too (idempotent, edit-safe).
await ensureApprovedOffers("api-boot").catch((e:any)=>console.warn("[mailnex] ensureApprovedOffers:",e.message));
const port=config.apiPort; // validated 1-65535 at startup, never NaN
await app.listen({port,host:process.env.API_HOST??"127.0.0.1"}); console.log(`API http://127.0.0.1:${port} (local, single-owner, demo=${config.demoMode})`);
