import { db, pool, ownerProfile, offers, ensureApprovedOffers, offerSnapshotOf, domains, mailboxes, companies, leads, audits, campaigns, sequenceSteps, drafts, suppressions, deals, events, meetingTypes, availabilityRules } from "./index.ts";
import { sql } from "drizzle-orm";
// DEMO seed. All prospects are fictional .test brands. the owner facts only from example.com positioning.
for (const t of "notifications,eval_runs,audit_cache,agent_approvals,agent_messages,agent_conversations,agent_memory,tracking_events,booking_events,bookings,availability_overrides,availability_rules,meeting_types,lead_lists,deals,tasks,drafts,messages,threads,enrollments,sequence_steps,campaigns,audits,verifications,leads,companies,mailboxes,domains,suppressions,ai_runs,events,offers,owner_profile".split(",")) { await db.execute(sql`set foreign_key_checks=0`); await db.execute(sql.raw("truncate table `"+t+"`")); } await db.execute(sql`set foreign_key_checks=1`);
await db.insert(ownerProfile).values({id:1,name:"MailNex Owner",website:"example.com",
 headline:"Web developer, digital marketing professional and e-commerce specialist for fashion, beauty and lifestyle brands",
 services:["Next.js/React","Shopify/WooCommerce","Server-side Meta CAPI / GA4 / GTM tracking","CRO","Meta/Google performance marketing"],
 signature:"MailNex Owner\nexample.com",targetNiche:"Shopify fashion & beauty brands",targetCountries:["US","GB"],dailySendCap:50,automationMode:'autopilot',paused:false,approvalRequired:false});
// Approved offers (12 Dec 2026): Tracking Fix $499 default, AI Agent $500
// upsell, Care Plan $299/mo — confirmed, editable, no invented proof.
const approved = await ensureApprovedOffers("seed");
const primary = approved["shopify-tracking-conversion-fix-7-days"];
const [d1]=await db.insert(domains).values({domain:"outreach-demo.test",spfOk:true,dkimOk:true,dmarcOk:true,mxOk:true,healthScore:80}).returning();
await db.insert(mailboxes).values([
 {domainId:d1.id,email:"owner@outreach-demo.test",displayName:"MailNex Owner",provider:"local-mailpit",status:"healthy",dailyCap:15},
 {domainId:d1.id,email:"hello@outreach-demo.test",displayName:"MailNex Owner",provider:"local-mailpit",status:"warming",dailyCap:10}]);
const brands=[["Demo Velvet Fashion","velvet-fashion.test","fashion",88],["Demo Glow Beauty","glow-beauty.test","beauty",82],["Demo Linen Co","linen-co.test","lifestyle",74],["Demo Silk Road","silk-road.test","fashion",69],["Demo Pure Skin","pure-skin.test","beauty",91],["Demo Atelier North","atelier-north.test","fashion",63]] as const;
const leadRows:any[]=[];
for(const [name,domain,industry,score] of brands){
  const [c]=await db.insert(companies).values({name,domain,platform:"Shopify",industry,country:"US",signals:{demo:true,metaAds:true}}).returning();
  await db.insert(audits).values({companyId:c.id,status:"demo_complete",findings:{demo:true,metaPixel:true,serverSideCapiSigns:false,speedScore:60+ (score%20)},painPoints:["No server-side CAPI signs (demo)","Slow mobile PDP (demo)","Missing reviews (demo)"]});
  const [l]=await db.insert(leads).values({companyId:c.id,email:`founder@${domain}`,firstName:"Demo",title:"Founder",country:"US",source:"demo-seed",legalBasis:"demo_only",status:"verified",icpScore:score}).returning();
  leadRows.push(l);
}
const [camp]=await db.insert(campaigns).values({offerId:primary.id,offerVersion:primary.version,offerSnapshot:offerSnapshotOf(primary),name:"DEMO - Shopify tracking audit",offer:primary.tagline,icp:"Shopify fashion/beauty, running Meta ads",status:"draft",dailyCap:30,segment:{countries:["US"],minScore:60,tags:["demo"]},sendWindow:{days:[1,2,3,4,5],startHour:9,endHour:16,timezoneMode:"prospect_local"},pilotSize:40}).returning();
await db.insert(sequenceSteps).values([
 {campaignId:camp.id,stepNumber:1,delayDays:0,subject:"{{company}} — purchase events",body:"Hi {{firstName}}, {{observation}}\n\nWant the 2-minute breakdown?\n\n- the owner",angle:"The finding"},
 {campaignId:camp.id,stepNumber:2,delayDays:3,subject:"Re: {{company}} — purchase events",body:"Quick follow-up: incomplete CAPI means Meta optimises on partial data. The fix is a fixed-scope 7-day job, no retainer required. Worth a look?",angle:"The cost"},
 {campaignId:camp.id,stepNumber:3,delayDays:7,subject:"recorded this for {{company}}",body:"Hi {{firstName}}, happy to put the findings on one page, with what I observed and what I could not observe.\n\nWant me to send it?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",angle:"The teardown"},
 {campaignId:camp.id,stepNumber:4,delayDays:14,subject:"should I close this?",body:"Hi {{firstName}}, last one from me. If timing is wrong, that is a perfectly good answer and I will leave it there.\n\nThanks for reading.\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",angle:"The close"}]);
await db.insert(drafts).values({leadId:leadRows[0].id,campaignId:camp.id,subject:"Demo Velvet Fashion: tracking gap I noticed",body:"[DEMO DRAFT pending the owner approval] I noticed no server-side CAPI signs on your store...",status:"pending_approval"});
await db.insert(suppressions).values({email:"never@blocked.test",reason:"manual",note:"demo suppression"});
await db.insert(deals).values({leadId:leadRows[1].id,stage:"replied",valueUsd:"0",notes:"DEMO pipeline row"});
await db.insert(events).values({type:"seed.completed",data:{demo:true,leads:leadRows.length}});
await db.insert(meetingTypes).values([
 {slug:"discovery",name:"20-Minute Tracking Review",offerId:primary.id,description:primary.bookingSub,durationMinutes:20,bufferMinutes:10,minimumNoticeHours:12,maxPerDay:4},
 {slug:"audit-review",name:"30-min Shopify audit review",durationMinutes:30,bufferMinutes:15,minimumNoticeHours:12,maxPerDay:3}]);
// EDITABLE default hours: Sun-Thu 10:00-18:00 + 20:00-23:00 Asia/Dhaka (evening = US/EU daytime). the owner to confirm.
for(const d of [0,1,2,3,4]) await db.insert(availabilityRules).values([{weekday:d,startTime:"10:00",endTime:"18:00"},{weekday:d,startTime:"20:00",endTime:"23:00"}]);
console.log(`seeded: owner=MailNex Owner, offers=3 approved, demo leads=${leadRows.length}, campaign=${camp.name}`);
await pool.end();
