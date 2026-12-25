import { z } from "zod";
export const storeAuditSchema=z.object({platform:z.string(),metaPixel:z.boolean(),serverSideCapiSigns:z.boolean(),ga4:z.boolean(),gtm:z.boolean(),speedScore:z.number().min(0).max(100),painPoints:z.array(z.string()).max(3),proof:z.string()});
export const personalizationSchema=z.object({subject:z.string(),firstLine:z.string(),observation:z.string(),cta:z.string(),fullBody:z.string()});
export const replyClassificationSchema=z.object({category:z.enum(["interested","meeting_ready","objection","not_now","wrong_person","out_of_office","unsubscribe","auto_reply","other"]),confidence:z.number().min(0).max(1),suggestedReply:z.string().optional(),returnDate:z.string().optional()});
export interface AiProvider{ name:string; model:string;
  auditStore(input:{name:string;domain:string}):Promise<z.infer<typeof storeAuditSchema>>;
  personalize(input:{leadName?:string;company:string;painPoints:string[];offer:string}):Promise<z.infer<typeof personalizationSchema>>;
  classifyReply(text:string):Promise<z.infer<typeof replyClassificationSchema>>; }
/** DEMO provider: deterministic sample output, no API key, never present as real research. */
export const mockProvider:AiProvider={ name:"mock", model:"demo-no-key",
  async auditStore(i){ return storeAuditSchema.parse({platform:"Shopify (demo)",metaPixel:true,serverSideCapiSigns:false,ga4:true,gtm:true,speedScore:62,painPoints:["No server-side Meta CAPI signs detected (demo)","Slow mobile product pages (demo)","No reviews on key PDPs (demo)"],proof:`DEMO audit for ${i.domain} — replace with real Playwright audit`});},
  async personalize(i){ const first=`Hi ${i.leadName??"there"}, I looked at ${i.company} (demo draft).`; return personalizationSchema.parse({subject:`${i.company}: tracking gap I noticed`,firstLine:first,observation:i.painPoints[0]??"One tracking gap stood out.",cta:"Want me to send the 3-point breakdown?",fullBody:`${first}\n\n${i.painPoints[0]??""}\n\nI help fashion and beauty brands fix server-side tracking and CRO. ${i.offer}\n\nWant me to send the 3-point breakdown?\n\n— MailNex Owner, example.com\n[DEMO DRAFT — the owner must approve before any send]`});},
  async classifyReply(t){ const s=t.toLowerCase(); const category=s.includes("unsubscribe")||s.includes("stop")?"unsubscribe":s.includes("out of office")?"out_of_office":s.includes("call")||s.includes("interested")||s.includes("send")?"interested":"other"; return replyClassificationSchema.parse({category,confidence:0.6,suggestedReply:"[DEMO draft reply — review before sending]"});} };
export function getAi():AiProvider{
  const p=process.env.AI_PROVIDER??"mock";
  if(p==="mock") return mockProvider;
  throw new Error(`AI provider "${p}" not wired yet. Add the key to private .env and implement the adapter — keys never go in code or chat.`);
}

export * from "./real.ts";
export * from "./sequence.ts";

export * from "./client.ts";
