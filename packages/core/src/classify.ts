// Rule classifier for inbound mail (08-INBOX-REPLIES §3–4, 06-AI §4, 07 §3 bounce taxonomy).
// Rules run BEFORE any AI: bounces, opt-outs, complaints and out-of-office are certain
// cases and must never depend on a model. When unsure between positive and negative,
// choose the negative one and lower confidence. Pure, no I/O.

export type InboundClass =
  | "hard_bounce" | "soft_bounce" | "out_of_office" | "unsubscribe" | "complaint"
  | "interested" | "meeting_ready" | "asks_for_findings" | "objection" | "not_now"
  | "wrong_person" | "auto_reply" | "other";

export interface Classification { category: InboundClass; confidence: number; rule: string; returnDate?: string; highStakes: boolean }

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d)); // real calendar dates only (no Feb 31 rollover)
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
    ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : undefined;
};

/** Best-effort return date from an OOO body: 2027-01-05, "5 January 2027", "January 5, 2027". */
export function extractReturnDate(text: string): string | undefined {
  const t = text.replace(/(\d)(st|nd|rd|th)\b/gi, "$1");
  let m = t.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = t.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(20\d{2})\b/i);
  if (m) return iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d{2})\b/i);
  if (m) return iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  return undefined;
}

/** SMTP / DSN bounce taxonomy (07 §3). `code` is the enhanced status code when present. */
export function parseBounce(text: string): { kind: "hard" | "soft" | "rate_limited" | "auth" | "content" | "unknown"; code?: string; reason: string } {
  const t = text ?? "";
  const enhanced = t.match(/\b([245]\.\d{1,3}\.\d{1,3})\b/)?.[1];
  const basic = t.match(/\b(421|450|451|452|454|530|534|535|550|551|552|553|554|556|557)\b/)?.[1];
  const code = enhanced ?? basic;
  const has = (re: RegExp) => re.test(t);
  if (code === "5.7.8" || code === "535" || code === "534" || has(/authentication (failed|required)|login failed|invalid credentials|app password/i))
    return { kind: "auth", code, reason: "Mailbox login was rejected — the app password was probably revoked. Mark the mailbox disconnected." };
  if (code === "5.4.5" || code === "4.7.0" || code === "4.7.28" || code === "421" || has(/daily (user )?sending limit|rate limit|too many (messages|recipients)|try again later/i))
    return { kind: "rate_limited", code, reason: "Provider rate limit hit — rest the mailbox, do not retry into the limit." };
  if (code === "5.7.26" || code === "5.7.1" || has(/unsolicited|spam|dmarc|blocked (for|due to)|reputation|policy reasons/i))
    return { kind: "content", code, reason: code === "5.7.26" ? "DMARC authentication failed — run the DNS check and pause every campaign on this domain." : "Rejected as unwanted mail — pause the campaign and review list and copy." };
  if (code === "5.2.2" || code === "552" || has(/mailbox (is )?full|quota exceeded|over quota/i))
    return { kind: "soft", code, reason: "Mailbox full. Suppress only after 3 of these in 30 days." };
  if (["5.1.1", "5.1.10", "5.1.0", "5.2.1", "5.4.4", "5.1.2"].includes(code ?? "") ||
      has(/does not exist|no such user|user unknown|unknown (user|recipient|address)|address (not found|rejected)|account (disabled|inactive|closed)|domain (not found|does not exist)|undeliverable.*(not found|doesn'?t exist)/i))
    return { kind: "hard", code, reason: "Address does not exist or is disabled — suppress it and stop the sequence." };
  if (enhanced?.startsWith("4.") || (basic && basic.startsWith("4")) || has(/temporar|delayed|greylist|try again|timed out|connection (refused|reset)/i))
    return { kind: "soft", code, reason: "Temporary failure — retry with backoff (15m, 1h, 4h), then dead-letter." };
  if (enhanced?.startsWith("5.") || (basic && basic.startsWith("5")))
    return { kind: "hard", code, reason: "Permanent 5xx rejection. Treated as a hard bounce for this recipient (safer than retrying)." };
  return { kind: "unknown", code, reason: "Could not tell what kind of bounce this is — the owner to look, nothing auto-suppressed." };
}

const PRICE = /\b(price|pricing|cost|how much|quote|proposal|budget|rates?|fee|charge|invoice|discount|retainer|\$\s?\d|£\s?\d)\b/i;
const LEGAL = /\b(gdpr|data protection|legal action|lawyer|solicitor|attorney|regulator|ico\b|can-?spam|pecr|report(ing)? (you|this)|how did you get (my|this)|where did you get my|delete my (data|details|information)|subject access)\b/i;

export function classifyInbound(m: { from?: string; subject?: string; body?: string; headers?: Record<string, string> }): Classification {
  const from = (m.from ?? "").toLowerCase();
  const subject = m.subject ?? "";
  const body = m.body ?? "";
  const headers = Object.fromEntries(Object.entries(m.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const text = `${subject}\n${body}`;
  const low = text.toLowerCase();
  const highStakesText = PRICE.test(text) || LEGAL.test(text);
  const hit = (category: InboundClass, confidence: number, rule: string, extra: Partial<Classification> = {}): Classification =>
    ({ category, confidence, rule, highStakes: category === "complaint" || highStakesText, ...extra });

  // 1. Delivery status notifications — sender, headers or subject give it away.
  const isDsn =
    /(mailer-daemon|postmaster|mail delivery|delivery subsystem|microsoftexchange)/.test(from) ||
    /delivery status notification|undeliverable|delivery (has )?failed|returned mail|failure notice|address not found|message (blocked|not delivered)/i.test(subject) ||
    /multipart\/report|delivery-status/i.test(headers["content-type"] ?? "") ||
    /\b(final-recipient|original-recipient|diagnostic-code)\s*:/i.test(body);
  if (isDsn) {
    const b = parseBounce(text);
    if (b.kind === "soft" || b.kind === "rate_limited") return hit("soft_bounce", 0.95, `dsn:${b.kind}${b.code ? ":" + b.code : ""}`);
    if (b.kind === "unknown") return hit("soft_bounce", 0.6, "dsn:unparsed"); // SPEC: never suppress on a guess
    return hit("hard_bounce", 0.97, `dsn:${b.kind}${b.code ? ":" + b.code : ""}`);
  }

  // 2. Complaints before opt-outs: "unsubscribe me and I'm reporting this" is a complaint.
  if (LEGAL.test(text) || /\b(this is spam|spam!|stop spamming|reported? as spam|never (email|contact) (me|us) again or|harassment|unsolicited)\b/i.test(text))
    return hit("complaint", 0.92, "complaint:legal-or-spam-language", { highStakes: true });

  // 3. Opt-out. Our footer literally asks people to reply "stop", so a bare stop is certain.
  const newText = body.split(/^\s*(>|on .+ wrote:|-----original)/im)[0].trim();
  if (/^\W*(stop|no thanks?|remove( me)?|unsubscribe|opt ?out|not interested\.? stop)\W*$/i.test(newText) && newText.split(/\s+/).length <= 6)
    return hit("unsubscribe", 0.99, "unsubscribe:bare-stop");
  if (/\b(unsubscribe|remove me from|take me off|opt ?out|do not (email|contact) (me|us)|don'?t (email|contact) (me|us) again|stop (emailing|contacting))\b/i.test(low))
    return hit("unsubscribe", 0.95, "unsubscribe:explicit");

  // 4. Out of office, then other robots.
  const autoSubmitted = /auto-(replied|generated|notified)/i.test(headers["auto-submitted"] ?? "");
  if (/out of (the )?office|automatic reply|auto-?reply|away from (the|my) (office|desk|email)|on (annual )?leave|on holiday|on vacation|maternity leave|abwesend|absence|currently out|return(ing)? (to work|on)|back (in the office|on)/i.test(text) && (autoSubmitted || /out of|automatic|away|leave|holiday|vacation|absence|abwesend/i.test(text)))
    return hit("out_of_office", autoSubmitted ? 0.98 : 0.9, autoSubmitted ? "ooo:auto-submitted-header" : "ooo:language", { returnDate: extractReturnDate(text) });
  if (autoSubmitted || /\b(ticket|case|request) (#|number|id)?\s*[:#]?\s*\d+|we (have )?received your (message|email|enquiry|inquiry)|this is an automated|do not reply to this|noreply|no-reply/i.test(text) || /no-?reply|notifications?@|donotreply/.test(from))
    return hit("auto_reply", 0.9, "auto:robot-or-ticket");

  // 5. Human replies, negative shapes first.
  if (/\b(wrong person|not (the right|my) (person|department|area)|i (don'?t|do not) (handle|deal with|look after)|no longer (works?|with|at)|left the (company|business)|you (want|need|should (talk|speak) to)|speak to|contact (our|the)|reach out to)\b/i.test(low))
    return hit("wrong_person", 0.85, "human:wrong-person");
  if (/\b(not (right )?now|bad timing|too busy|next (quarter|year|month)|in (a few|six|3|6) months|after (christmas|the holidays|black friday|q[1-4])|circle back|check back|reach out (again )?(in|later)|maybe later|on hold|paused? (things|projects)|replatform|redesign(ing)? (soon|first))\b/i.test(low))
    return hit("not_now", 0.85, "human:not-now", { returnDate: extractReturnDate(text) });
  if (/\b(we (already )?have (an?|our) (agency|developer|team|someone)|already (covered|sorted|handled)|not interested|no (budget|need|thanks)|too expensive|can'?t afford|in-?house|happy with (our|the) (current|existing)|tried (that|this) before|why (would|should) (i|we)|how is this different|what makes you different|proof|case stud|references?)\b/i.test(low) || PRICE.test(text))
    return hit("objection", PRICE.test(text) ? 0.8 : 0.85, PRICE.test(text) ? "human:price-or-proposal" : "human:objection");

  // 6. Positives. Booking intent beats findings beats generic interest.
  if (/\b(book (a|the|me)|schedule (a|the)|set up a (call|meeting|chat)|send (me )?(your|the|a) (calendar|booking|link)|calendar link|what times|when (are you|works)|free (on|at|this|next)|let'?s (talk|chat|meet|have a call|do it)|hop on a call|jump on a call|call me|give me a call|15 min|20 min|30 min)\b/i.test(low))
    return hit("meeting_ready", 0.88, "human:booking-intent");
  if (/\b(send (me )?(the|it|over|through)? ?(findings|breakdown|audit|report|details|list|video|loom)|show me|what (did you find|are the (gaps|issues|findings|problems))|yes please|go on then|sounds good,? send|i'?d like to see|can you share|share (the|your) (findings|audit|breakdown))\b/i.test(low))
    return hit("asks_for_findings", 0.88, "human:asks-for-findings");
  if (/\b(interested|tell me more|more (info|information|detail)|sounds (good|interesting|useful)|curious|open to|worth a (chat|look)|how does (it|this) work|what would (that|it|you)|yes\b|please do|go ahead)\b/i.test(low))
    return hit("interested", 0.78, "human:interest-language");

  return hit("other", 0.4, "no-rule-hit");
}

/**
 * What automation may do with each class (08 §4 matrix), kept deliberately safe.
 * `mode` is the automation mode ("autopilot" | "assisted" | "manual") or "demo".
 * Price / proposal / complaint / legal ALWAYS need the owner. In demo (and assisted /
 * manual) nothing auto-sends at all; interested and meeting-ready need the owner's eyes
 * until autopilot has earned it with approved templates.
 */
export function autoActionFor(category: InboundClass, mode = "demo"): { stopSequence: boolean; suppress?: string; createTask?: string; needsthe owner: boolean; autoSendAllowed: boolean; note: string } {
  const auto = mode === "autopilot";
  const table: Record<InboundClass, ReturnType<typeof autoActionFor>> = {
    hard_bounce: { stopSequence: true, suppress: "hard_bounce", needsthe owner: false, autoSendAllowed: false, note: "Address does not exist. Suppressed, sequence stopped, mailbox health takes the hit." },
    soft_bounce: { stopSequence: false, needsthe owner: false, autoSendAllowed: false, note: "Temporary failure. Retry with backoff; suppress only after 3 in 30 days." },
    out_of_office: { stopSequence: false, needsthe owner: false, autoSendAllowed: false, note: "Pause until their return date + 2 days (default +7 days), then carry on. Not a reply." },
    auto_reply: { stopSequence: false, needsthe owner: false, autoSendAllowed: false, note: "A robot answered, not a person. Ignore it and keep the sequence running." },
    unsubscribe: { stopSequence: true, suppress: "unsubscribe", needsthe owner: false, autoSendAllowed: false, note: "Suppressed forever, every sequence stopped. No 'sorry to see you go' email." },
    complaint: { stopSequence: true, suppress: "complaint", createTask: "Complaint — read it now, check the list source and copy", needsthe owner: true, autoSendAllowed: false, note: "Suppress email and domain, pause the campaign if this is the second in 7 days, danger alert. the owner always handles complaints." },
    interested: { stopSequence: true, createTask: "Answer positive reply", needsthe owner: !auto, autoSendAllowed: false, note: auto ? "Positive. Draft with findings + booking link for one-tap approval; night template only at confidence ≥ 0.85." : "Positive reply — the owner approves the answer himself (demo/assisted/manual never auto-sends)." },
    meeting_ready: { stopSequence: true, createTask: "Send booking link — they asked for a call", needsthe owner: !auto, autoSendAllowed: auto, note: auto ? "They asked for a call: approved booking-link template may go out at confidence ≥ 0.85, through the same final gate." : "They asked for a call — the owner sends the booking link himself in demo/assisted/manual." },
    asks_for_findings: { stopSequence: true, createTask: "Send findings page + booking link", needsthe owner: !auto, autoSendAllowed: auto, note: auto ? "Create the audit page, approved template after an 8–25 minute delay at confidence ≥ 0.85." : "Create the audit page and let the owner approve the reply." },
    objection: { stopSequence: true, createTask: "Handle objection / price question", needsthe owner: true, autoSendAllowed: false, note: "Price, proposal and objection replies are always the owner's. Draft only, never auto-send." },
    not_now: { stopSequence: true, createTask: "Nurture — follow up at the date they mentioned (default +90 days)", needsthe owner: false, autoSendAllowed: false, note: "Timing, not rejection. Stop now, come back when they said." },
    wrong_person: { stopSequence: true, createTask: "Check referral — create the right contact, do not auto-enrol them", needsthe owner: true, autoSendAllowed: false, note: "If they named someone, that person is a new lead from a referral, never auto-enrolled." },
    other: { stopSequence: true, createTask: "Read this reply — the classifier was not sure", needsthe owner: true, autoSendAllowed: false, note: "Uncertain means a human reads it. Sequence stopped so we never talk over a person." },
  };
  return table[category];
}
