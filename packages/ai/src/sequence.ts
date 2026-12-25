// Deterministic 4-step sequence builder (PRD default: 4 steps, not the dev docs' 3).
// No AI, no API key, no invented facts: the only claims in here are the pain points
// the audit observed, carried through with their IDs as the claim trace, plus the
// offer text the owner wrote. This is what demo mode sends and what a real campaign
// falls back to when the AI provider is down — a sequence that is honest by construction.

export interface SequenceStep {
  step: number;
  delayDays: number;
  angle: string;
  subject: string;
  body: string;
  claimTrace: string[];
}

export interface SequenceInput {
  company: string;
  firstName?: string;
  /** Observed pain points, already phrased honestly by the audit engine. */
  painPoints: string[];
  painPointIds?: string[];
  offer: string;
  /** Optional proof the owner supplied, e.g. { id: "proof:glow-studio", text: "…" }. Never invented here. */
  proof?: { id: string; text: string } | null;
  signature?: string;
  bookingUrl?: string;
}

const OPT_OUT = 'Not relevant? Reply "stop" and I won\'t email you again.';
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const sentence = (s: string) => { const t = tidy(s); return t && !/[.!?]$/.test(t) ? `${t}.` : t; };

export function buildDemoSequence(input: SequenceInput): SequenceStep[] {
  const company = tidy(input.company) || "your store";
  const hi = input.firstName?.trim() ? `Hi ${tidy(input.firstName)},` : "Hi there,";
  const pains = (input.painPoints ?? []).filter(Boolean).map(sentence);
  const ids = input.painPointIds ?? [];
  const trace = (i: number) => (ids[i] ? [ids[i]] : pains[i] ? [`pp.observed_${i + 1}`] : []);
  const offer = sentence(input.offer || "I fix server-side tracking and conversion leaks for Shopify and WooCommerce fashion and beauty brands");
  const sign = input.signature?.trim() || "MailNex Owner\nE-commerce developer · example.com";
  const foot = `\n\n${sign}\n\n${OPT_OUT}`;
  // With no audit finding we claim NOTHING about their store — we ask instead.
  const first = pains[0] ?? `I had a look at ${company} and there are a couple of tracking and conversion questions I could not answer from the outside.`;
  const second = pains[1];
  const subject1 = `${company}: one thing I noticed`.slice(0, 68);

  const steps: SequenceStep[] = [
    {
      step: 1, delayDays: 0, angle: "observed finding, yes/no question, no link",
      subject: subject1,
      body: `${hi}\n\n${first}\n\n${offer} Happy to send the short breakdown of what I observed and what I would check first — no deck, no pitch call required.\n\nWant me to send it over?${foot}`,
      claimTrace: trace(0),
    },
    {
      step: 2, delayDays: 3, angle: second ? "second observed finding" : "what the fix actually involves",
      subject: `Re: ${subject1}`,
      body: second
        ? `${hi}\n\nOne more from the same look at ${company}: ${second.charAt(0).toLowerCase()}${second.slice(1)}\n\nNeither of these is a rebuild. They are usually a focused tracking and theme pass, measured before and after so you can see whether it worked.\n\nShould I send the list in priority order?${foot}`
        : `${hi}\n\nTo be concrete about what I mean: I check the browser and server events side by side, confirm deduplication, then verify the numbers in Meta and GA4 against real orders before touching anything else.\n\nIf the numbers already agree, I will tell you that and stop there.\n\nWorth a look for ${company}?${foot}`,
      claimTrace: second ? trace(1) : [],
    },
    {
      step: 3, delayDays: 7, angle: input.proof ? "proof the owner supplied" : "how I work, no borrowed results",
      subject: `Re: ${subject1}`,
      body: input.proof
        ? `${hi}\n\n${sentence(input.proof.text)}\n\nI am not promising ${company} the same number — stores differ. What I can do is show you exactly what I observed on yours and what I would change first, so you can judge it on evidence.\n\n${input.bookingUrl ? `If a short call is easier: ${input.bookingUrl}` : "Want the findings page?"}\n\nEither way, a one-word reply is plenty.${foot}`
        : `${hi}\n\nI won't borrow another brand's results to sell you this. The honest version: I show you what I observed on ${company}, what I could not observe, and what I would fix first, with the measurement set up before any change.\n\n${input.bookingUrl ? `If a short call is easier than email: ${input.bookingUrl}` : "Want me to put the findings on one page for you?"}\n\nA one-word reply is plenty.${foot}`,
      claimTrace: input.proof ? [input.proof.id, ...trace(0)] : trace(0),
    },
    {
      step: 4, delayDays: 14, angle: "polite close, door left open, no guilt trip",
      subject: `Re: ${subject1}`,
      body: `${hi}\n\nLast one from me. If tracking and conversion work is not a priority for ${company} right now, that is a perfectly good answer and I will leave it there.\n\nIf it becomes one — usually when ad spend goes up and the numbers stop agreeing with each other — reply to this email and I will re-check the store fresh rather than recycle old notes.\n\nThanks for reading this far.${foot}`,
      claimTrace: [],
    },
  ];
  return steps;
}

export const SEQUENCE_DELAYS = [0, 3, 7, 14];
