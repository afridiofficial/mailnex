import { spamLint } from "./wave6-pure.ts";
// Copy linter (06-AI §5). Errors block sending in EVERY mode; warnings only lower
// confidence. The point is not style — it is that no email ever states a fact about a
// prospect's store that does not trace to an observation, or a result that does not
// trace to proof the owner supplied. Pure and deterministic, so it is testable.

export interface LintInput {
  subject: string;
  body: string;
  /** Observation IDs (tracking.meta.pixel, pp.…) and/or proof IDs (proof:…) the draft relies on. */
  claimTrace?: string[];
  observations?: { id: string }[];
  step?: number;
  html?: string;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Sentences that assert something about THEIR store, as opposed to an offer or a question. */
const FACTUAL = /\b(your|you)\b[^.!?\n]*\b(pixel|tracking|analytics|ga4|gtm|store|site|website|checkout|cart|product pages?|homepage|ads?|events?|reviews?|bundles?|speed|conversion)\b/i;
const ASSERTIVE = /\b(is|are|has|have|doesn'?t|don'?t|isn'?t|aren'?t|lacks?|missing|no |not |never|broken|losing|leaking|slow|heavy|double|twice|observed|see|saw|noticed|found)\b/i;

export function lintDraft(input: LintInput): { clean: boolean; issues: string[]; confidence: number } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const subject = (input.subject ?? "").trim();
  const body = input.body ?? "";
  const all = `${subject}\n${body}`;
  const step = input.step ?? 1;
  const trace = input.claimTrace ?? [];
  const hasProof = trace.some((t) => /^proof[:.]/i.test(t));

  // Merge tags and template leftovers — the classic cold-email humiliation.
  if (/\{\{[^}]*\}\}|\$\{[^}]*\}|%[a-z_]+%|\[(first_?name|name|company|store|brand|city|pain_?point|insert[^\]]*|todo[^\]]*|xxx+)\]|<first_?name>|lorem ipsum/i.test(all))
    errors.push("Unfilled merge tag or template placeholder is still in the email.");
  if (/\b(undefined|null|NaN|\[object Object\])\b/.test(all)) errors.push("A programming value (undefined/null) leaked into the copy.");

  // Subject.
  if (!subject) errors.push("Subject is empty.");
  if (subject.length > 70) warnings.push(`Subject is ${subject.length} characters — it will be cut off on a phone.`);
  if (step === 1 && /^\s*(re|fw|fwd)\s*:/i.test(subject)) errors.push("Step 1 must not fake a reply with 'Re:' or 'Fwd:'.");
  if (/\b[A-Z]{4,}\b/.test(subject.replace(/\b(GA4|GTM|CAPI|CRO|SEO|PDP|USA|UK|DTC)\b/g, ""))) warnings.push("Shouty ALL-CAPS word in the subject.");
  if (/urgent|last chance|act (now|fast)|limited time|expires (today|soon)|final notice/i.test(subject)) errors.push("Deceptive urgency in the subject.");

  // Length and links. Step 1 stays short and link-free; the opt-out is reply-based.
  const n = words(body);
  if (!body.trim()) errors.push("Body is empty.");
  if (n > 170) errors.push(`Email is ${n} words. Cold email over 170 words does not get read.`);
  else if (step === 1 && n > 120) warnings.push(`Step 1 is ${n} words — 50 to 90 works better.`);
  if (n > 0 && n < 25) warnings.push(`Email is only ${n} words — probably too thin to be credible.`);
  const links = body.match(/https?:\/\/[^\s)]+/gi) ?? [];
  if (links.length > 1) errors.push(`${links.length} links in one cold email. One maximum.`);
  if (step === 1 && links.length === 1) warnings.push("Link in step 1 — reply-based step 1s land better and look human.");
  if (/bit\.ly|tinyurl|t\.co\/|goo\.gl|shorturl/i.test(body)) errors.push("Shortened link — filters and humans both distrust these.");

  // Claims we can never make.
  if (/\bguarantee[ds]?\b|\b100%\b|risk[- ]free|no risk|double your|triple your|10x\b|free money|get rich/i.test(all))
    errors.push("Guarantee or impossible-result language. the owner sells work, not miracles.");
  if (/!!!|\$\$\$|💰|🔥|🚀/.test(all)) errors.push("Spam punctuation or emoji in a cold email.");
  const spammy = all.match(/\b(free|act now|winner|congratulations|exclusive deal|once in a lifetime|buy now|click here|special promotion|amazing offer|dear friend)\b/gi) ?? [];
  if (spammy.length) warnings.push(`Spam-filter words: ${[...new Set(spammy.map((s) => s.toLowerCase()))].join(", ")}.`);
  if (/i hope this (email )?finds you well|i hope you'?re (doing )?well|just (checking|following) (in|up) on my (last|previous)|circling back|bumping this|quick question\s*$/im.test(all))
    warnings.push("Template filler every prospect has read a hundred times.");

  // Fake familiarity: pretending a relationship or research that never happened.
  if (/as (we )?discussed|per our (conversation|call|chat)|great to (reconnect|catch up)|following up on our (conversation|call|meeting)|loved your (latest|recent) (post|video|podcast)|big fan of|i'?ve been following you|mutual (friend|connection)|your (team|colleague) (told|said|mentioned)/i.test(all))
    errors.push("Fake familiarity — this implies a conversation or research that never happened.");

  // Numbers and results need proof the owner supplied, not a model's imagination.
  const numbers = all.match(/\b\d+(?:\.\d+)?\s*%|\b(?:increased|boosted|lifted|grew|raised|cut|reduced|saved|added)\b[^.!?\n]{0,40}\b\d|\b(?:\$|£)\s?\d[\d,]*(?:k|m)?\b[^.!?\n]{0,30}\b(?:revenue|sales|extra|more|month|year)\b|\b\d+\s*(?:x|times)\s+(?:more|the)\b/gi) ?? [];
  if (numbers.length && !hasProof)
    errors.push(`Result or money claim with no proof item behind it: "${(numbers[0] ?? "").trim()}". Add a real proof item or delete the number.`);

  // Absolute audit claims. Source shows absence of evidence, not evidence of absence.
  if (/\byou (don'?t|do not|have no|haven'?t got)\b[^.!?\n]*\b(pixel|capi|server[- ]side|ga4|analytics|tracking|reviews?|bundles?|upsell|email capture)\b|\b(no|missing) (meta )?(pixel|capi|ga4|tracking)\b[^.!?\n]*\b(at all|whatsoever|period)\b/i.test(all))
    errors.push("Absolute claim about their setup. Say what was observed ('I could not observe … in the page source'), not what they don't have.");

  // Claim trace: factual sentences must cite observations, and cited IDs must exist.
  const factual = body.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 20 && FACTUAL.test(s) && ASSERTIVE.test(s) && !s.endsWith("?"));
  if (factual.length && !trace.length)
    errors.push(`Factual claim about their store with no observation behind it: "${factual[0].slice(0, 110)}…". Audit first, or write an email that claims nothing.`);
  if (input.observations?.length && trace.length) {
    const known = new Set(input.observations.map((o) => o.id));
    const unknown = trace.filter((t) => !/^proof[:.]/i.test(t) && !known.has(t) && !t.startsWith("pp."));
    if (unknown.length) errors.push(`Claim trace cites observations this audit never made: ${unknown.join(", ")}.`);
  }

  // Honest identity and an easy way out.
  if (!/\b(stop|unsubscribe|not relevant|won'?t email|no more emails|opt ?out)\b/i.test(body))
    warnings.push("No visible opt-out line ('Reply stop and I won't email you again').");
  if (/\b(we|our team|our agency)\b/i.test(body) && !/\bI\b/.test(body)) warnings.push("Sounds like an agency, not the owner. First person works better and is true.");

  // Wave 6 spam-content depth: blocks are errors, the rest warnings.
  // De-duplicated by topic so one shortener is not reported three times.
  const spam = spamLint({ subject, body, html: input.html });
  for (const b of spam.blocks) if (!errors.some((e) => e.slice(0, 18) === b.slice(0, 18) || (/shorten/i.test(e) && /shortener/i.test(b)) || (/links in one/i.test(e) && /links in one/i.test(b)))) errors.push(b);
  for (const w of spam.warnings) if (!warnings.some((e) => e.slice(0, 18) === w.slice(0, 18) || (/Spam-filter words/i.test(e) && /Spam-filter words/i.test(w)) || (/ALL-CAPS/i.test(e) && /ALL-CAPS/i.test(w)))) warnings.push(w);

  const issues = [...errors, ...warnings.map((w) => `warning: ${w}`)];
  const confidence = errors.length ? 0 : Number(Math.max(0.3, 1 - warnings.length * 0.1).toFixed(2));
  return { clean: errors.length === 0, issues, confidence };
}

/** 06-AI §6, adapted: lint errors mean 0, full stop. Otherwise audit quality carries
 *  the most weight, because a shaky audit makes even beautiful copy a guess. */
export function draftConfidence(input: { lintClean: boolean; auditConfidence?: number; score?: number; hasProof?: boolean; lintWarnings?: number; claimTraceRatio?: number }): number {
  if (!input.lintClean) return 0;
  const audit = input.auditConfidence ?? 0.65;
  const score = Math.max(0, Math.min(100, input.score ?? 60)) / 100;
  const lint = Math.max(0, 1 - (input.lintWarnings ?? 0) * 0.1);
  const value =
    0.4 * audit +
    0.2 * score +
    0.15 * lint +
    0.15 * (input.claimTraceRatio ?? 1) +
    0.1 * (input.hasProof ? 1 : 0.6);
  return Number(Math.max(0, Math.min(1, value)).toFixed(3));
}
