// Email verification (S3-2, 07 §4). Adapter interface + deterministic mock
// (demo/tests) + a real MillionVerifier-style adapter that is CODE-COMPLETE
// but UNTESTED LIVE: no key exists in this environment and no signup/spending
// was done. It activates only when VERIFICATION_API_KEY is set in the private
// .env on the owner's machine, and its response mapping is unit-tested with a
// fake fetch. The key is never logged or put in an error.
//
// Hard rules, every path (API, autopilot, scheduler, sender gate):
//   invalid NEVER enrolls · catch-all/risky = slow lane only ·
//   a result older than 90 days is stale and must be re-verified before
//   real sending · unknown never sends in pilot/live (gates.ts enforces).

export type VerificationStatus = "valid" | "catch_all" | "risky" | "invalid" | "unknown";
export interface VerificationResult { email: string; status: VerificationStatus; provider: string; detail: Record<string, unknown>; checkedAt: Date }
export interface VerificationAdapter { name: string; live: boolean; verify(email: string): Promise<VerificationResult> }

export const VERIFICATION_FRESH_DAYS = 90;
export const isVerificationFresh = (checkedAt: Date | string | null | undefined, now = new Date(), days = VERIFICATION_FRESH_DAYS) =>
  !!checkedAt && +now - +new Date(checkedAt) <= days * 86400e3 && +new Date(checkedAt) <= +now + 60e3;

const ROLE = /^(info|hello|contact|support|sales|admin|office|team|help|enquiries|inquiries|customerservice|noreply|no-reply|donotreply)@/i;

/** Deterministic mock: same address, same answer, forever. Demo + tests only —
 *  it says so in every detail blob so a mock result can never pass as real. */
export function mockVerifier(): VerificationAdapter {
  return { name: "mock", live: false, async verify(raw: string) {
    const email = raw.trim().toLowerCase();
    const done = (status: VerificationStatus, why: string): VerificationResult =>
      ({ email, status, provider: "mock", detail: { mock: true, why, note: "Deterministic demo mock — NOT a real verification. Set VERIFICATION_API_KEY for the real provider." }, checkedAt: new Date() });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return done("invalid", "syntax");
    if (/(^|[._-])(invalid|bounce|dead|nosuch|gone)([._-]|@)/.test(email) || /@(invalid|dead|no-such)/.test(email)) return done("invalid", "fixture-invalid");
    if (/catch-?all/.test(email)) return done("catch_all", "fixture-catch-all: domain accepts everything");
    if (/^(noreply|no-reply|donotreply)@/.test(email)) return done("invalid", "no-reply mailbox");
    if (ROLE.test(email) || /risky|disposable|mailinator|tempmail/.test(email)) return done("risky", "role or disposable-style address");
    if (/unknown/.test(email)) return done("unknown", "fixture-unknown");
    return done("valid", "fixture-valid");
  } };
}

/** MillionVerifier v3 mapping, kept pure so it is testable without a key.
 *  Their `result`: ok | catch_all | invalid | disposable | unknown | risky-ish
 *  fields (role, free, didyoumean). Unknown shapes map to "unknown", never valid. */
export function mapMillionVerifier(email: string, j: any): VerificationResult {
  const r = String(j?.result ?? j?.resultcode ?? "").toLowerCase();
  const status: VerificationStatus =
    r === "ok" || r === "1" ? (j?.role ? "risky" : "valid")
    : r === "catch_all" || r === "catchall" || r === "2" ? "catch_all"
    : r === "invalid" || r === "3" || r === "bad" ? "invalid"
    : r === "disposable" || r === "risky" ? "risky" : "unknown";
  return { email: email.trim().toLowerCase(), status, provider: "millionverifier",
    detail: { result: j?.result ?? null, quality: j?.quality ?? null, role: !!j?.role, free: !!j?.free,
      didYouMean: j?.didyoumean || null, creditsLeft: j?.credits ?? null, untestedLive: true },
    checkedAt: new Date() };
}

export function millionVerifier(opts: { apiKey?: string; fetchFn?: typeof fetch; baseUrl?: string } = {}): VerificationAdapter {
  const key = opts.apiKey ?? process.env.VERIFICATION_API_KEY;
  if (!key) throw new Error("VERIFICATION_API_KEY is not set in the private .env, so the real verification adapter cannot be built. Demo uses the deterministic mock; no key was created or bought.");
  const doFetch = opts.fetchFn ?? fetch;
  return { name: "millionverifier", live: true, async verify(email: string) {
    const url = `${opts.baseUrl ?? "https://api.millionverifier.com/api/v3/"}` +
      `?api=${encodeURIComponent(key)}&email=${encodeURIComponent(email.trim().toLowerCase())}&timeout=10`;
    let res: Response;
    try { res = await doFetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } }); }
    catch (e: any) { throw new Error(`Verification provider unreachable (${String(e?.name ?? "network error")}). The address stays unverified — real email is never sent unverified.`); }
    if (!res.ok) throw new Error(`Verification provider answered ${res.status}. Check the key and credit balance in their dashboard; nothing was marked valid.`);
    return mapMillionVerifier(email, await res.json().catch(() => ({})));
  } };
}

export function getVerifier(env: NodeJS.ProcessEnv = process.env): VerificationAdapter {
  return env.VERIFICATION_API_KEY && env.VERIFICATION_PROVIDER !== "mock"
    ? millionVerifier({ apiKey: env.VERIFICATION_API_KEY }) : mockVerifier();
}

export type EnrollDecision = { ok: true; lane: "normal" | "slow"; note: string }
  | { ok: false; code: string; reason: string };

/** THE enrollment check. API enroll, autopilot and the scheduler all call this,
 *  so there is no path where an invalid address slips in because one caller
 *  forgot. Suppression is passed in by the caller (fresh DB read) and wins. */
export function canEnroll(input: {
  email: string; verification?: string | null; checkedAt?: Date | string | null;
  suppressed?: boolean; leadStatus?: string; mode?: "demo" | "pilot" | "live"; now?: Date;
  catchAllApproved?: boolean;
}): EnrollDecision {
  const mode = input.mode ?? "demo";
  if (input.suppressed || input.leadStatus === "suppressed")
    return { ok: false, code: "SUPPRESSED", reason: "On the do-not-email list. No enrollment, no override." };
  if (["replied", "bounced", "unsubscribed", "call_booked", "client"].includes(input.leadStatus ?? ""))
    return { ok: false, code: "LEAD_STATUS", reason: `Lead is ${input.leadStatus}; a cold sequence would be wrong.` };
  const v = input.verification ?? null;
  if (v === "invalid")
    return { ok: false, code: "EMAIL_INVALID", reason: "Verification says this address does not exist. Invalid never enrolls, in any mode, through any path." };
  if (v && input.checkedAt && !isVerificationFresh(input.checkedAt, input.now) && mode !== "demo")
    return { ok: false, code: "VERIFICATION_STALE", reason: `Last verified over ${VERIFICATION_FRESH_DAYS} days ago. People change jobs — re-verify before real sending.` };
  if (v === "catch_all" || v === "risky") {
    if (mode !== "demo" && input.catchAllApproved === false)
      return { ok: false, code: "SLOW_LANE_NOT_APPROVED", reason: "Catch-all/risky addresses only send in the slow lane once the owner approves that lane." };
    return { ok: true, lane: "slow", note: "Catch-all/risky: slow lane (few per mailbox per day, wide spacing), never mixed into normal volume." };
  }
  if (v !== "valid" && mode !== "demo")
    return { ok: false, code: "VERIFICATION_PENDING", reason: "Not verified yet. Real email is never sent unverified — run verification first." };
  return { ok: true, lane: "normal", note: v === "valid" ? "Verified valid and fresh." : "Demo mode: unverified .test address allowed locally only." };
}

/** List-quality halt input (10 §4): invalid share of what was actually checked. */
export function invalidRate(results: { status: string }[]): { checked: number; invalid: number; rate: number } {
  const checked = results.filter((r) => r.status !== "unknown").length;
  const invalid = results.filter((r) => r.status === "invalid").length;
  return { checked, invalid, rate: checked ? invalid / checked : 0 };
}
