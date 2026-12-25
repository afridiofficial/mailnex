import { z } from "zod"; import { eq, and, gte, lte, desc, lt, gt, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db, lockTx, domains, leads, companies, leadLists, ownerProfile, mailboxes, meetingTypes, availabilityRules, availabilityOverrides, bookings, bookingEvents, deals, messages, offers } from "@ces/db";
import { config, normalizeEmail, QUEUES } from "@ces/shared";
import { dnsRecordsToAdd, logAction, queues, rampSchedule, suppressionCheck, logEvent, hasAppSecret, recordTrackingEvent, validateRules, verifyTrackingToken, buildIcs, emitWebhook, clientIp, sha256 } from "@ces/core";
import { MAILBOX_PRESETS } from "@ces/email";

// --- tiny CSV parser (quoted fields supported). XLSX: convert to CSV for now. ---
export function parseCsv(text:string){
  const rows:string[][]=[]; let row:string[]=[],cur="",q=false;
  for(let i=0;i<text.length;i++){ const c=text[i];
    if(q){ if(c=='"'){ if(text[i+1]=='"'){cur+='"';i++} else q=false } else cur+=c }
    else if(c=='"') q=true; else if(c==","){row.push(cur);cur=""}
    else if(c=="\n"){row.push(cur);rows.push(row);row=[];cur=""} else if(c!="\r") cur+=c; }
  if(cur||row.length){row.push(cur);rows.push(row)}
  const [head,...body]=rows.filter(r=>r.some(c=>c.trim()));
  const headers=(head??[]).map(h=>h.trim());
  return {headers,rows:body.map(r=>Object.fromEntries(headers.map((h,i)=>[h,(r[i]??"").trim()])))};
}
const pick=(r:any,names:string[])=>{ for(const n of names){ const k=Object.keys(r).find(k=>k.toLowerCase().replace(/[\s_-]/g,"")===n); if(k&&r[k]) return r[k]; } };
export function encryptSecret(plain:string){ const key=process.env.MAILBOX_ENCRYPTION_KEY||process.env.APP_SECRET; // same fallback as decryptSecret
  if(!key||key.length<32) throw new Error("Set MAILBOX_ENCRYPTION_KEY or APP_SECRET (32+ chars) in private .env before storing mailbox credentials. Never plain text, never chat.");
  const iv=crypto.randomBytes(12); const c=crypto.createCipheriv("aes-256-gcm",crypto.createHash("sha256").update(key).digest(),iv);
  const enc=Buffer.concat([c.update(plain,"utf8"),c.final()]); return [iv,c.getAuthTag(),enc].map(b=>b.toString("base64")).join("."); }

export async function registerExtra(app:any){
 // System / autopilot kill switch
 app.get("/api/system",async()=>{ const [p]=await db.select().from(ownerProfile); return {automationMode:p?.automationMode,paused:p?.paused,demoMode:config.demoMode,externalSending:config.externalSendingEnabled,dailySendCap:p?.dailySendCap};});
 app.post("/api/system/pause",async()=>{ await db.update(ownerProfile).set({paused:true}); await logEvent("system.paused_kill_switch",{}); return {paused:true};});
 app.post("/api/system/resume",async()=>{ await db.update(ownerProfile).set({paused:false}); await logEvent("system.resumed",{}); return {paused:false};});
 app.post("/api/system/mode",async(req:any,reply:any)=>{ const b=z.object({mode:z.enum(["autopilot","assisted","manual"])}).safeParse(req.body); if(!b.success) return reply.code(400).send({error:"mode"}); await db.update(ownerProfile).set({automationMode:b.data.mode}); return {automationMode:b.data.mode};});
 app.post("/api/autopilot/run",async(req:any)=>{ const j=await queues()[QUEUES.scheduler].add("autopilot-run",{demo:true,limit:req.body?.limit??3,at:Date.now()}); return {queued:true,jobId:j.id,note:"upload->clean/score->audit->AI draft->quality gates->Mailpit (dev)"};});

 // List upload: preview then import
 app.post("/api/leads/preview-csv",async(req:any)=>{ const {headers,rows}=parseCsv(String(req.body?.csv??"")); return {headers,total:rows.length,preview:rows.slice(0,5)};});
 app.post("/api/leads/upload-csv",async(req:any,reply:any)=>{
   const b=z.object({csv:z.string().min(5).max(4_000_000),listName:z.string().max(160).default("Uploaded list"),filename:z.string().max(200).optional(),runAutopilot:z.boolean().default(true)}).safeParse(req.body);
   if(!b.success) return reply.code(400).send({error:b.error.issues});
   const {headers,rows}=parseCsv(b.data.csv); if(rows.length>10000) return reply.code(413).send({error:"Over 10,000 rows — split the list."}); let inserted=0,skipped=0,invalid=0,suppressed=0; const invalidRows:any[]=[];
   for(const [i,r] of rows.entries()){
     const emailRaw=pick(r,["email","emailaddress","workemail"]);
     if(!emailRaw||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailRaw)){invalid++;invalidRows.push({row:i+2,reason:"missing/invalid email",data:r});continue;}
     const email=normalizeEmail(emailRaw);
     if((await suppressionCheck(email)).suppressed){suppressed++;continue;}
     const companyName=pick(r,["company","companyname","brand","store","storename"]);
     const website=pick(r,["website","domain","url","storeurl"])?.replace(/^https?:\/\//,"").replace(/\/.*$/,"");
     let companyId:string|undefined;
     if(companyName||website){ const [c]=await db.insert(companies).values({name:companyName??website,domain:website,country:pick(r,["country"]),platform:pick(r,["platform"])}).returning(); companyId=c.id; }
     const res=await db.insert(leads).values({email,companyId,firstName:pick(r,["firstname","first","name"]),lastName:pick(r,["lastname","last"]),title:pick(r,["title","role","position"]),country:pick(r,["country"]),source:"csv_upload",legalBasis:"uploaded_by_owner_assessment_required",listTag:b.data.listName,customFields:r,icpScore:website?70:55}).onConflictDoNothing().returning();
     res.length?inserted++:skipped++;
   }
   await db.insert(leadLists).values({name:b.data.listName,filename:b.data.filename,rowsTotal:rows.length,rowsInserted:inserted,rowsSkipped:skipped+suppressed,rowsInvalid:invalid,columnMapping:{headers}});
   await logEvent("list.uploaded",{listName:b.data.listName,inserted,skipped,invalid,suppressed});
   const [p]=await db.select().from(ownerProfile);
   let autopilotJob:any=null;
   if(b.data.runAutopilot&&p?.automationMode==="autopilot"&&!p?.paused&&inserted>0){ const j=await queues()[QUEUES.scheduler].add("autopilot-run",{demo:config.demoMode,listTag:b.data.listName,limit:Math.min(inserted,10)}); autopilotJob=j.id; }
   return {total:rows.length,inserted,duplicates:skipped,invalid,suppressed,invalidRows:invalidRows.slice(0,20),autopilotJob};});

 // Mailboxes the owner already owns: Google OAuth / Microsoft OAuth / generic SMTP+IMAP
 app.get("/api/mailboxes",async()=> (await db.select().from(mailboxes)).map(m=>({...m,encryptedCredentials:m.encryptedCredentials?"[encrypted]":null})));
 app.post("/api/mailboxes",async(req:any,reply:any)=>{
   const b=z.object({email:z.string().email(),displayName:z.string().default("MailNex Owner"),
     connectionType:z.enum(["google_oauth","microsoft_oauth","smtp_imap","local"]).optional(),
     preset:z.enum(["google","microsoft","zoho","generic","local"]).optional(),
     provider:z.string().optional(),smtpHost:z.string().optional(),smtpPort:z.number().optional(),
     imapHost:z.string().optional(),imapPort:z.number().optional(),username:z.string().optional(),
     appPassword:z.string().optional(),dailyCap:z.number().int().min(1).max(50).default(10),
     rampStart:z.string().optional(),targetCap:z.number().int().min(1).max(30).optional()}).safeParse(req.body);
   if(!b.success) return reply.code(400).send({error:"A mailbox needs a valid email and a preset (google/microsoft/zoho/generic).",issues:b.error.issues});
   const email=normalizeEmail(b.data.email); const domain=email.split("@")[1];
   if(domain==="example.com") return reply.code(422).send({error:"example.com never sends cold email. Outreach lives on its own domains — this is a wall, not a setting."});
   const [prof]=await db.select().from(ownerProfile);
   const ceiling=validateRules((prof?.rulesOverrides as any)??{}).effective.daily_cap_per_mailbox;
   if(b.data.dailyCap>ceiling) return reply.code(422).send({error:`${b.data.dailyCap}/day is past the ${ceiling}-per-mailbox safety ceiling. Floors cannot be loosened from a mailbox form.`});
   const preset=b.data.preset&&b.data.preset!=="local"?MAILBOX_PRESETS[b.data.preset]:undefined;
   const local=b.data.preset==="local"||b.data.connectionType==="local";
   const {appPassword,preset:_p,rampStart,targetCap,...rest}=b.data; let encryptedCredentials:string|undefined;
   try{ if(appPassword) encryptedCredentials=encryptSecret(appPassword); }catch(e:any){ return reply.code(400).send({error:e.message}); }
   let [dom]=await db.select().from(domains).where(eq(domains.domain,domain));
   if(!dom)[dom]=await db.insert(domains).values({domain,purpose:"outreach"}).returning();
   const ramp=rampSchedule({targetCap:targetCap??Math.max(b.data.dailyCap,20),ceiling,startedAt:rampStart??null});
   const [m]=await db.insert(mailboxes).values({...rest,email,domainId:dom.id,
     connectionType:local?"local":(rest.connectionType??"smtp_imap"),
     provider:rest.provider??b.data.preset??rest.connectionType??"generic",
     smtpHost:rest.smtpHost??preset?.smtpHost??undefined,smtpPort:rest.smtpPort??preset?.smtpPort,
     imapHost:rest.imapHost??preset?.imapHost??undefined,imapPort:rest.imapPort??preset?.imapPort,
     username:rest.username??email,encryptedCredentials,ramp:{startedAt:ramp.startedAt,targetCap:ramp.targetCap},
     status:local?"healthy":"disconnected"}).onConflictDoNothing().returning();
   if(!m) return reply.code(409).send({error:"That mailbox already exists."});
   await logAction("mailbox.added",{mailboxId:m.id,email,provider:m.provider,credentials:encryptedCredentials?"set (encrypted)":"not set"},"owner");
   return {...m,encryptedCredentials:encryptedCredentials?"[encrypted]":null,credentialsSet:!!encryptedCredentials,
     domain:dom,ramp,dnsRecords:local?null:dnsRecordsToAdd(domain,preset),
     note:local?"Local Mailpit mailbox.":"Saved disconnected. Nothing was contacted: demo refuses live connection tests, and credentials are encrypted write-only. Add the DNS records, then run the DNS check."};});
 app.post("/api/mailboxes/:id/test",async(req:any)=>{ const [m]=await db.select().from(mailboxes).where(eq(mailboxes.id,req.params.id));
   if(!m) return {error:"not found"};
   if(m.connectionType==="local") return {ok:true,detail:"local Mailpit mailbox"};
   return {ok:false,detail:"Live test disabled in dev (external sending off). Design: OAuth token refresh / SMTP verify + IMAP login, then DNS SPF/DKIM/DMARC check."};});

 // Built-in booking. Owner TZ Asia/Dhaka = UTC+6, no DST (documented simplification).
 const DHAKA=6*3600e3;
 app.get("/api/booking/types",async(req:any)=>{
   // booking_view ONLY with a signed campaign ref (?ref= from a tracked
   // booking click). Anonymous /book visitors are never tracked.
   const ref=String(req.query?.ref??"");
   if(ref&&hasAppSecret()){ const payload=verifyTrackingToken(ref);
     if(payload){ const [m]=await db.select().from(messages).where(eq(messages.id,payload.m));
       if(m) await recordTrackingEvent({type:"booking_view",message:m,linkKind:"booking",
         userAgent:String(req.headers["user-agent"]??"")||null,ip:clientIp(req)}).catch(()=>{}); } }
   const types=await db.select().from(meetingTypes).where(eq(meetingTypes.isActive,true));
   const offerRows=await db.select().from(offers);
   const def=offerRows.find((o:any)=>o.isDefault);
   // Approved booking copy from the meeting type's offer (else the default).
   // No price on /book, ever — price comes after a reply or on the call.
   return types.map((t:any)=>{ const o=offerRows.find((x:any)=>x.id===t.offerId)??def;
     const {offerId:_oid, ...pub}=t;
     return {...pub, headline:o?.bookingHeadline??"20-Minute Tracking Review",
       description:t.description??o?.bookingSub??null,
       bookingCopy:o?.bookingCopy??null, offerName:o?.name??null};});});
 app.get("/api/booking/slots",async(req:any,reply:any)=>{
   const date=String(req.query.date??""); const slug=String(req.query.type??"discovery");
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+"T12:00:00Z").toISOString().slice(0,10)!==date)
     return reply.code(400).send({error:"date=YYYY-MM-DD required (a real calendar date)"});
   const [t]=await db.select().from(meetingTypes).where(eq(meetingTypes.slug,slug)); if(!t) return reply.code(404).send({error:"meeting type"});
   const [ov]=await db.select().from(availabilityOverrides).where(eq(availabilityOverrides.date,date));
   if(ov?.isOff) return {date,slots:[],note:ov.note??"day off"};
   const weekday=new Date(date+"T12:00:00Z").getUTCDay();
   const rules=await db.select().from(availabilityRules).where(eq(availabilityRules.weekday,weekday));
   const dayStart=new Date(date+"T00:00:00Z").getTime()-DHAKA;
   const existing=await db.select().from(bookings).where(and(gte(bookings.startsAt,new Date(dayStart)),lte(bookings.startsAt,new Date(dayStart+86400e3)),eq(bookings.status,"confirmed")));
   if(existing.length>=(t.maxPerDay??4)) return {date,slots:[],note:"max per day reached"};
   const slots:string[]=[]; const minNotice=Date.now()+(t.minimumNoticeHours??12)*3600e3;
   for(const r of rules){ const [sh,sm]=r.startTime.split(":").map(Number),[eh,em]=r.endTime.split(":").map(Number);
     for(let m=sh*60+sm;m+t.durationMinutes<=eh*60+em;m+=t.durationMinutes+(t.bufferMinutes??0)){
       const start=dayStart+m*60e3; if(start<minNotice) continue;
       if(existing.some(b=>Math.abs(b.startsAt.getTime()-start)<(t.durationMinutes+(t.bufferMinutes??0))*60e3)) continue;
       slots.push(new Date(start).toISOString()); } }
   return {date,ownerTimezone:"Asia/Dhaka",meetingType:t.slug,durationMinutes:t.durationMinutes,slots};});
 app.post("/api/booking/book",async(req:any,reply:any)=>{
   // Stage 4: this is a PUBLIC endpoint, so it validates like one. Before,
   // any startsAt was accepted (past, 3am, inactive type, years out), field
   // lengths were unbounded, and a caller-supplied leadId mutated that lead
   // and created a deal — an unauthenticated IDOR. Now: offered slots only.
   const b=z.object({type:z.string().max(60).default("discovery"),startsAt:z.string().max(40),
     name:z.string().trim().min(1).max(120),email:z.string().email().max(254),
     timezone:z.string().max(60).default("UTC"),notes:z.string().max(2000).optional()}).strict().safeParse(req.body);
   if(!b.success) return reply.code(400).send({error:"Check the booking details (name, email, time)."});
   try{ new Intl.DateTimeFormat("en",{timeZone:b.data.timezone}); }
   catch{ return reply.code(400).send({error:"That timezone is not one I recognise."}); }
   const [t]=await db.select().from(meetingTypes).where(eq(meetingTypes.slug,b.data.type));
   if(!t||t.isActive===false) return reply.code(404).send({error:"meeting type"});
   const start=new Date(b.data.startsAt); if(isNaN(+start)) return reply.code(400).send({error:"bad startsAt"});
   const end=new Date(+start+t.durationMinutes*60e3);
   if(+start<Date.now()+(t.minimumNoticeHours??12)*3600e3)
     return reply.code(422).send({error:"That time is too soon — pick one of the offered slots.",code:"SLOT_NOT_OFFERED"});
   if(+start>Date.now()+90*86400e3)
     return reply.code(422).send({error:"Bookings open 90 days ahead — pick a nearer slot.",code:"SLOT_NOT_OFFERED"});
   // The slot must be one the slots endpoint would offer: Dhaka date,
   // not a day off, inside an availability rule, aligned to duration+buffer.
   const dhaka=new Date(+start+DHAKA); const date=dhaka.toISOString().slice(0,10);
   const dayStart=new Date(date+"T00:00:00Z").getTime()-DHAKA;
   const minuteOfDay=Math.round((+start-dayStart)/60e3);
   const [ov]=await db.select().from(availabilityOverrides).where(eq(availabilityOverrides.date,date));
   if(ov?.isOff) return reply.code(422).send({error:"That day is not available.",code:"SLOT_NOT_OFFERED"});
   const rules=await db.select().from(availabilityRules).where(eq(availabilityRules.weekday,dhaka.getUTCDay()));
   const offered=rules.some((r:any)=>{const [sh,sm]=r.startTime.split(":").map(Number),[eh,em]=r.endTime.split(":").map(Number);
     const step=t.durationMinutes+(t.bufferMinutes??0);
     return minuteOfDay>=sh*60+sm&&minuteOfDay+t.durationMinutes<=eh*60+em&&(minuteOfDay-(sh*60+sm))%step===0;});
   if(!offered) return reply.code(422).send({error:"That is not an offered slot — pick one from the list.",code:"SLOT_NOT_OFFERED"});
   const token=crypto.randomBytes(24).toString("base64url");
   let bk:any;
   try{ bk=await db.transaction(async(tx:any)=>{
     await lockTx(tx, "booking");
     const sameDay=await tx.select().from(bookings).where(and(eq(bookings.status,"confirmed"),
       gte(bookings.startsAt,new Date(dayStart)),lte(bookings.startsAt,new Date(dayStart+86400e3))));
     if(sameDay.length>=(t.maxPerDay??4)) return null;
     const clash=await tx.select().from(bookings).where(and(eq(bookings.status,"confirmed"),lt(bookings.startsAt,end),gt(bookings.endsAt,start)));
     if(clash.length) return null;
     const [row]=await tx.insert(bookings).values({meetingTypeId:t.id,name:b.data.name,email:normalizeEmail(b.data.email),timezone:b.data.timezone,startsAt:start,endsAt:end,manageToken:sha256(token),notes:b.data.notes}).returning();
     return row; }); }
   catch(e:any){ if(/bookings_confirmed_start_unique|duplicate key/.test(String(e?.message))) return reply.code(409).send({error:"slot just taken"}); throw e; }
   if(!bk) return reply.code(409).send({error:"slot just taken"});
   await db.insert(bookingEvents).values({bookingId:bk.id,type:"confirmed",data:{demo:config.demoMode}});
   await emitWebhook("booking_created",{bookingId:bk.id,startsAt:start.toISOString(),timezone:bk.timezone}).catch(()=>{});
   const ics=buildIcs({uid:`${bk.id}@example.com`,title:`${t.name} — MailNex Owner and ${bk.name}`,startsAt:start,endsAt:bk.endsAt,location:t.location??"Video call",attendeeName:bk.name,attendeeEmail:bk.email,timezoneNote:`Your timezone: ${bk.timezone}. the owner: Asia/Dhaka. Calendar instant is UTC.`});
   if(/(\.test|example\.com)$/.test(bk.email)) await queues()[QUEUES.sender].add("booking-confirmation",{demo:true,to:bk.email,subject:`Booked: ${t.name} ${start.toISOString()}`,text:`Hi ${bk.name}, your call with MailNex Owner is confirmed.\nWhen: ${start.toISOString()} (${bk.timezone})\nManage: /book/manage/${token}`,attachments:[{filename:"call-with-owner.ics",content:ics,contentType:"text/calendar"}]});
   const {manageToken:_mt,...safeBk}=bk; return {booking:safeBk,manageUrl:`/book/manage/${token}`,ics,icsAttachment:{filename:"call-with-owner.ics",contentType:"text/calendar",base64:Buffer.from(ics).toString("base64")}};});
 // Manage tokens are credentials: only their sha256 is stored (Stage 3).
 // Pre-Stage-3 plaintext rows still work once and are upgraded in place.
 const byManageToken=async(token:string)=>{
   const [b]=await db.select().from(bookings).where(eq(bookings.manageToken,sha256(token)));
   if(b) return b;
   const [legacy]=await db.select().from(bookings).where(eq(bookings.manageToken,token));
   if(legacy) await db.update(bookings).set({manageToken:sha256(token)}).where(eq(bookings.id,legacy.id));
   return legacy??null; };
 app.get("/api/booking/manage/:token",async(req:any,reply:any)=>{ const b=await byManageToken(String(req.params.token));
   if(!b) return reply.code(404).send({error:"not found"});
   const {manageToken:_t,...safe}=b; return safe;});
 app.post("/api/booking/manage/:token/cancel",async(req:any,reply:any)=>{ const found=await byManageToken(String(req.params.token));
   if(!found) return reply.code(404).send({error:"not found"});
   if(found.status==="cancelled"){const {manageToken:_t,...safe}=found;return {...safe,alreadyCancelled:true};}
   const [b]=await db.update(bookings).set({status:"cancelled"}).where(and(eq(bookings.id,found.id),eq(bookings.status,"confirmed"))).returning();
   if(b) await db.insert(bookingEvents).values({bookingId:b.id,type:"cancelled"});
   const {manageToken:_t,...safe}=b; return safe;});
 app.get("/api/bookings",async()=>{const rows=await db.select().from(bookings).orderBy(desc(bookings.startsAt)).limit(50);
   return rows.map(({manageToken:_t,...b}:any)=>b);}); // manage token is a credential; dashboard never gets it
}
