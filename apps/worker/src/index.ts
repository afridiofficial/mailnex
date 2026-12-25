// @ces/shared first: importing it parses the environment fail-closed
// (parseConfig), so a bad .env stops the worker before anything else loads.
import { config, QUEUES, normalizeEmail, validateConfig } from "@ces/shared";
import { Worker } from "bullmq"; import crypto from "node:crypto";
import { eq, desc, inArray, and, gte, isNull, lte } from "drizzle-orm";
import { db, messages, aiRuns, ownerProfile, leads, companies, drafts, offers, audits, campaigns, enrollments, threads, suppressions, tasks, mailboxes, domains, publicTokens, outbox, deadLetters, bookings, reminders, classifications, deals, sequenceSteps, variantAssignments } from "@ces/db";
import { redisConnection, suppressionCheck, logEvent, logAction, queues, canSend, finalCheck, auditHtml, scoreLead, lintDraft, draftConfidence, classifyInbound, autoActionFor, isInSendWindow, countryTimezone, chooseMailbox, evaluateRules } from "@ces/core";
import { getSender } from "@ces/email";
import { getAi, buildDemoSequence } from "@ces/ai";
import { analyzeAuditRouted, canEnroll, classifyReplyRouted, draftReplyRouted, generateSequence, homepageExtras, latestVerifications, buildHtmlAlternative, getSettings, hasAppSecret, notify, stepFromIdempotencyKey, trackingBaseUrl, resolveMailPublicBase, unsubscribeUrl, unsubscribePageUrl, applyOooPause, extractThreadReferral, subjectStyle, wave6Tick, wave7Tick, wave8Tick, emitWebhook } from "@ces/core";
import { advanceEnrollment, runDueFollowups, runHealthDaily, runImapSweep, runSweep, runVerification } from "./jobs.ts";
// Fail fast on a bad environment (strict booleans, known SENDING_MODE,
// real ports, DATABASE_URL required outside demo) with the variable named.
try{ validateConfig(); }catch(e:any){ console.error("[mailnex] Worker refusing to start: "+e.message); process.exit(1); }
const connection=redisConnection(); const ai=getAi(); const workers:Worker[]=[];
const sha=(s:string)=>crypto.createHash("sha256").update(s).digest("hex");
function work(name:string,fn:(job:any)=>Promise<any>){
  const w=new Worker(name,fn,{connection,concurrency:2});
  w.on("failed",async(j,e)=>{console.error(name,"failed",j?.id,e.message);
    if(j&&(j.attemptsMade??0)>=((j.opts as any)?.attempts??1))
      await db.insert(deadLetters).values({queue:name,jobId:String(j.id),payload:j.data??{},error:e.message,attempts:j.attemptsMade}).catch(()=>{});});
  w.on("completed",j=>console.log(name,"done",j.id)); workers.push(w);
}
async function owner(){const [p]=await db.select().from(ownerProfile);return p}

// SENDER: the ONLY send path. canSend + finalCheck, suppression last.
work(QUEUES.sender,async job=>{
  const to=normalizeEmail(String(job.data.to??"founder@velvet-fashion.test"));
  const me=await owner(); const transactional=!!job.data.transactional||job.name==="booking-confirmation"||job.name==="reminder";
  const lead=job.data.leadId?(await db.select().from(leads).where(eq(leads.id,job.data.leadId)))[0]
    :(await db.select().from(leads).where(eq(leads.email,to)))[0];
  const boxes=await db.select().from(mailboxes);
  const sentRows=(await db.select().from(messages).where(and(eq(messages.direction,"outbound"),gte(messages.createdAt,new Date(Date.now()-86400e3))))).filter(m=>["cold","followup"].includes(m.kind)); // caps count cold mail, not booking/test/replies
  const box=(job.data.mailboxId?boxes.find(b=>b.id===job.data.mailboxId):undefined)??chooseMailbox(boxes.map(b=>({...b,healthScore:b.status==="healthy"?90:70,sentLast24h:sentRows.filter(m=>m.mailboxId===b.id).length})))??boxes[0];
  const verRow=lead?(await latestVerifications()).get(lead.id):undefined;
  const dom=box?.domainId?(await db.select().from(domains).where(eq(domains.id,box.domainId)))[0]:undefined;
  const key=String(job.data.idempotencyKey??`send-${job.id}`);
  const existing=(await db.select().from(messages).where(eq(messages.idempotencyKey,key))).filter(m=>m.status!=="failed"); // a failed claim may be retried; sent/sending may not
  const sup=await suppressionCheck(to);
  // What IS this message, and whose campaign? Recorded on the row (kind /
  // campaign / step / tracking snapshot) so stats never have to guess from
  // subjects again. Campaign: job > enrollment > draft.
  const enr=job.data.enrollmentId?(await db.select().from(enrollments).where(eq(enrollments.id,job.data.enrollmentId)))[0]:undefined;
  const draftRow=job.data.draftId?(await db.select().from(drafts).where(eq(drafts.id,job.data.draftId)))[0]:undefined;
  const campaignId=job.data.campaignId??enr?.campaignId??draftRow?.campaignId??undefined;
  const camp=campaignId?(await db.select().from(campaigns).where(eq(campaigns.id,campaignId)))[0]:undefined;
  const step=Number(job.data.step??draftRow?.stepNumber??stepFromIdempotencyKey(key)??0)||undefined;
  const kind=String(job.data.kind??(transactional?(/booking|reminder/.test(job.name)?"booking":"transactional")
    :/test/.test(job.name)?"test":(step??1)>1?"followup":(enr||draftRow||/autopilot|scheduled|followup|approved/.test(job.name))?"cold":"test"));
  // Wave 8: the only addresses allowed into this email, resolved BEFORE the
  // gate so a missing/loopback/http public URL blocks the send instead of
  // shipping a dead opt-out (deploy-config.ts has the routing truth: the
  // tracking host serves /t/* + /api/public/unsubscribe/*, the web host
  // serves /u/<token> and rewrites /api/*). Demo stays loopback-clickable.
  const settings=await getSettings();
  const mailBase=resolveMailPublicBase(config.sendingMode,settings.tracking);
  if(mailBase.skipped.length) await logAction("send.public_url_config_ignored",{mode:config.sendingMode,
    skipped:mailBase.skipped,using:mailBase.base,note:"A configured public URL was unusable for real mail and was not put in an inbox. Fix it in the private .env or Settings -> Tracking."}).catch(()=>{});
  const ctx:any={now:new Date(),killSwitch:!!me?.paused||process.env.KILL_SWITCH==="1",sendingMode:config.sendingMode,
    externalSendingEnabled:config.externalSendingEnabled&&!!me?.externalSendingEnabled,
    dnsPass:!!(dom?.spfOk&&dom?.dkimOk&&dom?.dmarcOk&&dom?.mxOk),to,country:lead?.country??"US",
    allowedCountries:["US","GB","AU","IE","CA","DE"], // SPEC: PRD US+UK first; no locked country block
    leadStatus:(transactional||kind==="reply"||kind==="test")?undefined:lead?.status, // answering a reply must not be blocked by "they replied"; suppression still is
    verification:(kind==="reply"||kind==="test")?"valid":verRow?.status??job.data.verification??(config.sendingMode==="demo"?"valid":undefined), // invalid blocks even in demo
    campaignStatus:transactional||kind==="test"||kind==="reply"?"active":camp?(camp.status==="draft"&&config.sendingMode==="demo"?"active":camp.status):"active", // paused/completed campaigns really stop here; a demo draft may still prove the pipeline in Mailpit
    draftApproved:job.data.approved!==false,confidence:job.data.confidence??0.9,lintClean:job.data.lintClean!==false,
    mailboxStatus:box?.status??"healthy",mailboxHealth:90,sentLast24h:box?sentRows.filter(m=>m.mailboxId===box.id).length:0,
    dailyCap:(kind==="reply"||kind==="test")?undefined:box?.dailyCap??15,globalSentToday:sentRows.length,globalCap:(kind==="reply"||kind==="test")?undefined:me?.dailySendCap??50,
    signature:me?.signature,businessAddress:config.sendingMode==="demo"?(me?.businessAddress??"demo"):me?.businessAddress,
    suppressed:sup.suppressed,suppressionReason:(sup as any).reason,idempotencyKey:key,alreadySent:existing.length>0,
    inSendWindow:(config.sendingMode==="demo"&&(job.data.demoWindowOverride??true))?true:isInSendWindow(new Date(),(lead as any)?.timezone||countryTimezone(lead?.country)),transactional,unsubscribeUrlProblem:transactional?null:mailBase.problem}; // demo override explicit per job; scheduled jobs pass the planner flag, pilot/live never overrides
  const decision=canSend(ctx);
  if(decision.kind!=="allow"){
    const type=decision.code==="KILL_SWITCH"?"send.blocked_paused":/SUPPRESS/.test(decision.code)?"send.blocked_suppressed":`send.blocked_${decision.code.toLowerCase()}`;
    await logAction(type,{to,code:decision.code,message:decision.message,kind:decision.kind});
    if(decision.kind==="review"&&lead) await db.insert(tasks).values({leadId:lead.id,title:`Review send gate: ${decision.message}`});
    return {blocked:true,...decision};
  }
  const sup2=await suppressionCheck(to); const me2=await owner();
  const fin=finalCheck({...ctx,killSwitch:!!me2?.paused,suppressed:sup2.suppressed,suppressionReason:(sup2 as any).reason,
    enrollmentActive:job.data.enrollmentId?!!(await db.select().from(enrollments).where(and(eq(enrollments.id,job.data.enrollmentId),eq(enrollments.status,"active")))).length:undefined});
  if(!fin.ok){await logAction("send.blocked_final",{to,reason:fin.reason,code:(fin as any).code});return {blocked:true,reason:fin.reason};}
  const subject=job.data.subject??"[DEMO] Mailpit test from the owner's system";
  let text=job.data.text??"Demo only. This landed in local Mailpit, no real email was sent.\n\n- MailNex Owner, example.com";
  const from=box?.email??"owner@outreach-demo.test";
  // Message-ID domain = the sending domain (it used to say outreach-demo.test
  // in every mode, which in pilot is a mismatch filters notice). Transactional
  // mail is From the transactional address, so it names that domain.
  const midDomain=((transactional&&process.env.TRANSACTIONAL_FROM?process.env.TRANSACTIONAL_FROM:from)
    .match(/@([A-Za-z0-9.-]+)/)?.[1]??"outreach-demo.test").toLowerCase();
  const headers:Record<string,string>={"Message-ID":`<${sha(key).slice(0,32)}@${midDomain}>`};
  if(!transactional){
    // canSend + finalCheck already refused real mail with no usable base, so
    // a null here is a programming error, not a configuration to improvise around.
    if(!mailBase.base||!mailBase.webBase) throw new Error(mailBase.problem??"No public unsubscribe address resolved; refusing to send without a working opt-out.");
    const token=crypto.randomBytes(24).toString("base64url");
    await db.insert(publicTokens).values({kind:"unsubscribe",tokenHash:sha(token),leadId:lead?.id,email:to,expiresAt:new Date(Date.now()+365*86400e3)});
    // Header = RFC 8058 one-click POST endpoint (tracking host when there is
    // one). Body = the /u/<token> PAGE with a button, because the endpoint's
    // GET deliberately does not unsubscribe (scanners prefetch) — mailing a
    // human that URL told them they were out when they were not.
    headers["List-Unsubscribe"]=`<${unsubscribeUrl(mailBase.base,token)}>, <mailto:${from}?subject=unsubscribe>`;
    headers["List-Unsubscribe-Post"]="List-Unsubscribe=One-Click";
    // A "reply stop" line in the copy is good manners, not a working link, so
    // only an actual opt-out URL already in the text suppresses this.
    if(!/https?:\/\/\S*(\/u\/|unsubscribe)/i.test(text)) text+=`\n\nNot relevant? Unsubscribe: ${unsubscribePageUrl(mailBase.webBase,token)}`;
  }
  if(job.data.inReplyTo){headers["In-Reply-To"]=job.data.inReplyTo;headers["References"]=job.data.inReplyTo;}
  // Tracking: only cold/follow-up (and a campaign test send), only when the
  // campaign switched it on, only with an APP_SECRET to sign tokens. Replies,
  // booking and transactional mail are NEVER tracked. Plain text always goes.
  const trackable=["cold","followup","test"].includes(kind)&&!!camp&&(camp.trackOpens||camp.trackClicks);
  const trackOpens=trackable&&!!camp?.trackOpens&&hasAppSecret();
  const trackClicks=trackable&&!!camp?.trackClicks&&hasAppSecret();
  if(trackable&&!hasAppSecret()) await logAction("tracking.skipped_no_secret",{campaignId,note:"Campaign tracks, but APP_SECRET is not set, so this went plain text. Set it in the private .env."});
  const messageId=crypto.randomUUID(); // known before sending, so the pixel can name it
  // Same wall for the pixel/clicks: trackingBaseUrl() falls back to API_URL,
  // which is http://api:54000 inside compose — an internal name in an inbox.
  // Real mail uses the validated mail base (both hosts route /t/* to the API);
  // demo keeps the old behaviour so a local pixel still proves itself.
  const html=(trackOpens||trackClicks)?buildHtmlAlternative({text,messageId,
    baseUrl:config.sendingMode==="demo"?trackingBaseUrl(settings.tracking):(mailBase.base as string),trackOpens,trackClicks}):undefined;
  // Stage 4 claim-before-send: concurrency is 2, and the old check-then-send
  // let two jobs with the same idempotency key both pass `existing` and both
  // deliver before either inserted. Claim the unique key first; only the
  // claim winner talks to SMTP. A failed claim can be reclaimed by a retry.
  const claim=await db.insert(messages).values({id:messageId,direction:"outbound",fromEmail:from,toEmail:to,subject,bodyText:text,
    idempotencyKey:key,status:"sending",mailboxId:box?.id,enrollmentId:job.data.enrollmentId,threadId:job.data.threadId,headers,
    kind,leadId:lead?.id,campaignId:camp?.id,step:step??null,trackOpens,trackClicks})
    .onConflictDoNothing({target:messages.idempotencyKey}).returning({id:messages.id});
  if(!claim.length){
    const [prior]=await db.select().from(messages).where(eq(messages.idempotencyKey,key));
    if(prior?.status!=="failed") return {blocked:true,code:"DUPLICATE",message:"Already sent or in flight (same idempotency key)."};
    const reclaimed=await db.update(messages).set({status:"sending",subject,bodyText:text,headers})
      .where(and(eq(messages.id,prior.id),eq(messages.status,"failed"))).returning({id:messages.id});
    if(!reclaimed.length) return {blocked:true,code:"DUPLICATE",message:"Another attempt claimed this send."};
  }
  let r:any;
  try{
    r=await getSender({transactional}).send({from,to,subject,text,html,idempotencyKey:key,headers,
      attachments:Array.isArray(job.data.attachments)?job.data.attachments.filter((a:any)=>/\.ics$/.test(a?.filename??"")&&String(a.content??"").length<20000).slice(0,2):undefined}); // .ics only, ever;
  }catch(e:any){
    await db.update(messages).set({status:"failed"}).where(eq(messages.idempotencyKey,key)).catch(()=>{});
    throw e;
  }
  const [m]=await db.update(messages).set({fromEmail:r.from??from,
    providerMessageId:r.providerMessageId,status:config.sendingMode==="demo"?"sent_local_mailpit":"sent",mailboxId:box?.id,
    enrollmentId:job.data.enrollmentId,threadId:job.data.threadId,headers,sentAt:new Date(),
    kind,leadId:lead?.id,campaignId:camp?.id,step:step??null,trackOpens,trackClicks,
    // Wave 6 learning tags, snapshot at send time (assignment > draft > step)
    ...(await (async()=>{ if(!["cold","followup"].includes(kind)) return {};
      const [va]=camp&&lead?await db.select().from(variantAssignments).where(and(eq(variantAssignments.campaignId,camp.id),eq(variantAssignments.leadId,lead.id))):[undefined];
      const [st]=camp?await db.select().from(sequenceSteps).where(and(eq(sequenceSteps.campaignId,camp.id),eq(sequenceSteps.stepNumber,step??1))):[undefined];
      return {variantLabel:va?.variantLabel??draftRow?.variantLabel??null,angle:va?.angle??draftRow?.angle??st?.angle??null,
        subjectStyle:va?.subjectStyle??draftRow?.subjectStyle??subjectStyle(String(subject)),
        painPoint:(draftRow?.claimTrace as string[]|undefined)?.[0]??null}; })())})
    .where(eq(messages.idempotencyKey,key)).returning();
  await logEvent("message.sent_local",{to,messageId:m.id,mailbox:from,transactional,kind,campaignId:camp?.id??null,step:step??null,trackOpens,trackClicks});
  if(job.data.advance&&job.data.enrollmentId&&job.data.step) await advanceEnrollment(job.data.enrollmentId,Number(job.data.step)).catch(e=>console.error("advance",e.message));
  return {messageId:m.id,provider:r.provider};
});

export function demoFixtureHtml(domain:string){
  return `<!doctype html><html><head><title>${domain}</title><meta name="viewport" content="width=device-width">
  <script src="https://cdn.shopify.com/s/files/1/000/theme.js"></script>
  <script>window.Shopify={shop:"${domain}"}; fbq('init','123'); gtag('config','G-XXXX');</script></head>
  <body><a href="/collections/new">New in</a><a href="/products/demo-dress">Dress</a>
  <img src="/a.jpg"><img src="/b.jpg"><form action="/contact"><input type="email" placeholder="Email for 10% off"></form>
  <p>DEMO FIXTURE for ${domain} - synthetic Shopify-like page, not a real store.</p></body></html>`;
}
async function auditCompany(company:any){
  const domain=company?.domain??"demo.test";
  const html=demoFixtureHtml(domain); const base=auditHtml(html,`https://${domain}/`);
  const seen=new Set(base.observations.map(o=>o.id));
  const result={...base,observations:[...base.observations,...homepageExtras(html).filter(o=>!seen.has(o.id))]};
  const analysis=await analyzeAuditRouted(result).catch(()=>null); // AI when a key is set, observation-only fallback otherwise
  const [a]=await db.insert(audits).values({companyId:company.id,status:config.sendingMode==="demo"?"demo_fixture_complete":"complete",
    findings:{...result,analysis:analysis?.analysis??null,analysisAi:analysis?.meta??null,demoFixture:config.sendingMode==="demo"},painPoints:result.painPoints}).returning();
  return {audit:a,result};
}
work(QUEUES.audit,async job=>{
  const [co]=job.data.companyId?await db.select().from(companies).where(eq(companies.id,job.data.companyId))
    :await db.select().from(companies).limit(1);
  if(!co) return {skipped:"no company"};
  const {result}=await auditCompany(co);
  await logEvent("audit.demo_completed",{jobId:job.id,demo:true,platform:result.platform,company:co.name});
  return result;
});

work(QUEUES.scheduler,async job=>{
  if(job.name==="due-followups") return runDueFollowups(connection,job.data??{});
  if(job.name==="sweep") return runSweep(connection);
  if(job.name==="health-daily") return runHealthDaily();
  const me=await owner();
  if(me?.paused){await logEvent("autopilot.skipped_paused",{});return {paused:true}}
  if(me?.automationMode!=="autopilot"&&!job.data.force) return {skipped:me?.automationMode};
  const limit=Math.min(Number(job.data.limit??3),me?.dailySendCap??50);
  const rows=await db.select({lead:leads,company:companies}).from(leads)
    .leftJoin(companies,eq(leads.companyId,companies.id))
    .where(job.data.listTag?and(inArray(leads.status,["new","verified"]),eq(leads.listTag,String(job.data.listTag))):inArray(leads.status,["new","verified"]))
    .orderBy(desc(leads.icpScore)).limit(limit);
  const [offer]=await db.select().from(offers).where(eq(offers.isPrimary,true));
  const [camp]=await db.select().from(campaigns).limit(1);
  let sent=0,review=0,belowLine=0;
  const vers=await latestVerifications();
  for(const {lead,company} of rows){
    if(!company){review++;continue}
    const vRow=vers.get(lead.id); const sup0=await suppressionCheck(lead.email);
    const enroll=canEnroll({email:lead.email,verification:vRow?.status??null,checkedAt:vRow?.checkedAt,suppressed:sup0.suppressed,leadStatus:lead.status,mode:config.sendingMode});
    if(!enroll.ok){review++;await logAction("autopilot.enrollment_refused",{lead:lead.email,code:enroll.code,reason:enroll.reason});continue}
    const {result}=await auditCompany(company);
    const scored=scoreLead({audit:result,country:lead.country,title:lead.title,industry:company.industry,hasWebsite:!!company.domain});
    const score=Math.max(scored.score,lead.icpScore??0);
    await db.update(leads).set({icpScore:score}).where(eq(leads.id,lead.id));
    if(score<60){belowLine++;await logAction("lead.below_score_line",{lead:lead.email,score,reasons:scored.reasons});continue}
    const campSteps=camp?await db.select().from(sequenceSteps).where(eq(sequenceSteps.campaignId,camp.id)):[];
    const routed=await generateSequence({company:company.name,firstName:lead.firstName??undefined,painPoints:result.painPoints,
      painPointIds:result.painPointIds,offer:camp?.offer??offer?.name??"Shopify tracking + CRO fix",
      observations:result.observations,auditConfidence:result.confidence,score,signature:me?.signature??undefined,
      steps:campSteps.filter((x:any)=>x.enabled!==false).sort((a:any,b:any)=>a.stepNumber-b.stepNumber)
        .map((x:any)=>({step:x.stepNumber,delayDays:x.delayDays,angle:x.angle,guidance:x.guidance}))||undefined});
    const seq=routed.steps;
    const step1=seq[0];
    const lint=lintDraft({subject:step1.subject,body:step1.body,claimTrace:step1.claimTrace,observations:result.observations,step:1});
    const confidence=draftConfidence({lintClean:lint.clean,auditConfidence:result.confidence,score,hasProof:step1.claimTrace.length>0});
    const sup=await suppressionCheck(lead.email);
    const needsReview=!lint.clean||confidence<0.75||sup.suppressed||(!!camp?.isPilot&&!!job.data.pilot);
    const [d]=await db.insert(drafts).values({leadId:lead.id,campaignId:camp?.id,subject:step1.subject,body:step1.body,
      status:needsReview?"pending_approval":"approved",confidence:Math.round(confidence*100),claimTrace:step1.claimTrace,
      reviewReason:needsReview?[...lint.issues,confidence<0.75?`confidence ${confidence.toFixed(2)}`:"",sup.suppressed?"suppressed":""].filter(Boolean).join("; "):null,stepNumber:1}).returning();
    if(routed.meta.source!=="ai")await db.insert(aiRuns).values({task:"drafts",provider:routed.meta.provider,model:routed.meta.model,output:{steps:seq.length,confidence,lint:lint.issues,source:routed.meta.source,reason:routed.meta.reason??null}}); // live calls already recorded with tokens/cost
    if(needsReview){review++;await logAction("autopilot.review_queue",{lead:lead.email,confidence,issues:lint.issues});continue}
    let enrollmentId:string|undefined;
    if(camp){const [e]=await db.insert(enrollments).values({campaignId:camp.id,leadId:lead.id,status:"active",currentStep:2,lane:enroll.lane,
      nextSendAt:new Date(Date.now()+3*86400e3)} as any).onConflictDoNothing().returning(); enrollmentId=e?.id;}
    await queues()[QUEUES.sender].add("autopilot-send",{demo:config.sendingMode==="demo",to:lead.email,subject:step1.subject,text:step1.body,
      approved:true,leadId:lead.id,draftId:d.id,enrollmentId,confidence,lintClean:lint.clean,idempotencyKey:`autopilot-${lead.id}-step1`},{attempts:3});
    await db.update(leads).set({status:"in_sequence"}).where(eq(leads.id,lead.id));
    sent++;
  }
  await logEvent("autopilot.run_completed",{considered:rows.length,queued:sent,review,belowLine,demo:config.sendingMode==="demo"});
  return {considered:rows.length,queued:sent,review,belowLine};
});

work(QUEUES.replySync,async job=>{
  const inbound=job.data.inbound;
  if(!inbound) return runImapSweep(); // demo: plain refusal, contacts nothing; pilot/live: imapflow sweep (untested live)
  const from=normalizeEmail(inbound.from);
  const [lead]=await db.select().from(leads).where(eq(leads.email,from));
  let [thread]:any[]=lead?await db.select().from(threads).where(eq(threads.leadId,lead.id)).orderBy(desc(threads.createdAt)).limit(1):[undefined];
  if(!thread)[thread]=await db.insert(threads).values({leadId:lead?.id,subject:inbound.subject}).returning();
  const routedCls=await classifyReplyRouted({from,subject:inbound.subject,body:inbound.body,headers:inbound.headers??{}}); const cls=routedCls.classification; // rules safety first, model only for ambiguity
  const [m]=await db.insert(messages).values({threadId:thread.id,direction:"inbound",fromEmail:from,
    toEmail:inbound.to??"owner@outreach-demo.test",subject:inbound.subject??"",bodyText:inbound.body,status:"received_demo",
    kind:"reply",leadId:lead?.id,
    idempotencyKey:job.data.idempotencyKey??`inbound-${job.id}`}).onConflictDoNothing().returning();
  await db.update(threads).set({classification:cls.category}).where(eq(threads.id,thread.id));
  if(m)await db.insert(classifications).values({messageId:m.id,threadId:thread.id,category:cls.category,confidence:Math.round(cls.confidence*100),source:cls.source??"rules",data:{rule:cls.rule,returnDate:cls.returnDate,ai:routedCls.meta}});
  const action=autoActionFor(cls.category,(await owner())?.automationMode??"autopilot");
  if(lead&&action.stopSequence){
    await db.update(enrollments).set({status:cls.category==="unsubscribe"?"unsubscribed":/bounce/.test(cls.category)?"bounced":"replied"})
      .where(and(eq(enrollments.leadId,lead.id),eq(enrollments.status,"active")));
    await db.update(leads).set({status:cls.category==="unsubscribe"?"unsubscribed":/bounce/.test(cls.category)?"bounced":"replied"}).where(eq(leads.id,lead.id));
  }
  if(lead&&cls.category==="out_of_office") await applyOooPause(lead.id,`${inbound.subject??""}\n${inbound.body??""}`).catch(e=>console.error("ooo",e.message));
  if(cls.category==="wrong_person") await extractThreadReferral(thread.id).catch(()=>{}); // pending suggestion only
  if(action.suppress)await db.insert(suppressions).values({email:from,reason:action.suppress as any,note:`auto: ${cls.category}`}).onConflictDoNothing();
  const positivePlaybook=["interested","meeting_ready","asks_for_findings"].includes(cls.category);
  if((action.needsOwner||positivePlaybook)&&lead){ // <5-min playbook: instant notification + draft ready to REVIEW, never auto-send here
    await db.insert(tasks).values({leadId:lead.id,title:`${cls.category}: reply from ${from} - you approve the answer`});
    const rd=await draftReplyRouted({category:cls.category,firstName:lead.firstName??undefined,inboundSubject:inbound.subject,inboundBody:inbound.body,bookingUrl:"/book"});
    await db.insert(drafts).values({leadId:lead.id,kind:"reply",subject:rd.draft.subject,body:rd.draft.body,claimTrace:rd.draft.claimTrace,
      status:"pending_approval",confidence:Math.round(cls.confidence*100),reviewReason:`${cls.category} reply — the owner approves the exact text (draft: ${rd.meta.source})`});
    if(positivePlaybook) await emitWebhook("positive_reply",{category:cls.category,threadId:thread.id,leadId:lead.id}).catch(()=>{}); // small facts only, never the reply body
    await notify("reply",`${cls.category.replace(/_/g," ")} reply from ${from}`,action.note,"thread",thread.id).catch(()=>{});
    if(["interested","meeting_ready","asks_for_findings"].includes(cls.category))
      await db.insert(deals).values({leadId:lead.id,stage:"replied",notes:`Auto: ${cls.category}`});
  }
  await logAction("reply.received",{from,category:cls.category,confidence:cls.confidence,needsOwner:action.needsOwner,note:action.note});
  return {category:cls.category,needsOwner:action.needsOwner,threadId:thread.id};
});
work(QUEUES.verify,async job=>runVerification(job.data??{}));
for(const q of [QUEUES.import,QUEUES.aiWrite])
  work(q,async job=>{await logEvent(`${q}.ran`,{jobId:job.id,note:"handled inline in demo"});return {ok:true,queue:q}});

async function relay(){
  const rows=await db.select().from(outbox).where(isNull(outbox.dispatchedAt)).limit(100);
  for(const r of rows){try{await queues()[r.queue]?.add(r.jobName,r.payload as any,{jobId:r.dedupeKey,attempts:3});
    await db.update(outbox).set({dispatchedAt:new Date()}).where(eq(outbox.id,r.id));}catch(e){console.error("outbox",e)}}
}
async function sweep(){
  const upcoming=await db.select().from(bookings).where(and(eq(bookings.status,"confirmed"),gte(bookings.startsAt,new Date())));
  for(const b of upcoming) for(const [kind,ms] of [["24h",86400e3],["1h",3600e3]] as const)
    await db.insert(reminders).values({bookingId:b.id,kind,dueAt:new Date(+b.startsAt-ms)}).onConflictDoNothing();
  const due=await db.select({r:reminders,b:bookings}).from(reminders).leftJoin(bookings,eq(reminders.bookingId,bookings.id))
    .where(and(isNull(reminders.sentAt),lte(reminders.dueAt,new Date()))).limit(20);
  for(const {r,b} of due){if(b&&/(\.test|example\.com)$/.test(b.email))
      await queues()[QUEUES.sender].add("reminder",{transactional:true,to:b.email,subject:"Reminder: your call with MailNex Owner",
        text:`Hi ${b.name}, reminder for your call at ${b.startsAt.toISOString()} (${b.timezone}).`,idempotencyKey:`reminder-${r.id}`});
    await db.update(reminders).set({sentAt:new Date()}).where(eq(reminders.id,r.id));}
}
setInterval(()=>relay().catch(e=>console.error("relay",e)),5000);
setInterval(()=>runSweep(connection).catch(e=>console.error("sweep",e)),60000);
setInterval(()=>{ if(process.env.SCHEDULER_TICK!=="off") runDueFollowups(connection,{demoWindowOverride:config.sendingMode==="demo"&&process.env.DEMO_WINDOW_OVERRIDE==="true"}).catch(e=>console.error("followups",e.message)); },60000);
setInterval(()=>wave7Tick().catch(e=>console.error("wave7",e.message)),300000); // touch reminders, webhook retries (demo refuses external), bounce spike
setInterval(()=>wave8Tick().catch(e=>console.error("wave8 ops",e.message)),300000); // metrics snapshot when due + alert evaluation + weekly ops report + metrics retention
wave8Tick().catch(e=>console.error("wave8 ops (boot)",e.message));
// Supervised-only restart signal (wave 8): the API sets it ONLY when
// WORKER_SUPERVISED=true, and the worker re-checks here, so an unsupervised
// box can never be talked into stopping its own worker. Clean close, exit 0,
// Docker/systemd brings it back; the heartbeat resetting is the proof.
setInterval(async()=>{ try{
  if(process.env.WORKER_SUPERVISED!=="true") return;
  const sig=await connection.get("worker:restart-requested"); if(!sig) return;
  await connection.del("worker:restart-requested");
  console.log("restart signal received (supervised); closing queues cleanly");
  await Promise.all(workers.map(w=>w.close())); process.exit(0);
}catch(e:any){console.error("restart check",e.message)} },15000);
setInterval(()=>wave6Tick().catch(e=>console.error("wave6",e.message)),3600e3); // OOO resumes, daily health brief, stale-proposal drafts
setInterval(()=>runHealthDaily().catch(e=>console.error("health",e.message)),24*3600e3);
setInterval(()=>{ if(config.sendingMode!=="demo") runImapSweep().catch(e=>console.error("imap",e.message)); },120000);
setInterval(async()=>{try{await connection.set("worker:heartbeat",new Date().toISOString(),"EX",180)}catch{}},30000);
connection.set("worker:heartbeat",new Date().toISOString(),"EX",180).catch(()=>{});
runSweep(connection).catch(()=>{});
console.log("worker up (gated sender, autopilot, replies, outbox, sweeper), mode=",config.sendingMode);
process.on("SIGTERM",async()=>{await Promise.all(workers.map(w=>w.close()));process.exit(0)});
