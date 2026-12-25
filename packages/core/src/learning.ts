// Honest small-data learning math (Wave 6). Cold email at the owner's scale is
// ALWAYS small data for months: 3 replies from 40 sends is not "7.5%", it is
// a wide interval around maybe-5%. So every rate here is a Beta posterior
// (shrinkage toward a stated, sceptical prior), carries n + raw + shrunk +
// an approximate 90% credible interval, and a winner is only ever declared
// when BOTH sides clear hard thresholds AND the posterior separation is
// strong. Pure functions; synthetic numbers belong in tests, never in demo.
import crypto from "node:crypto";

export const LEARNING_THRESHOLDS = {
  exploratory: { minSends: 50, minOutcomes: 3 },
  decisionReady: { minSends: 200, minOutcomes: 10 },
  winnerProbability: 0.95,
  note: "Below 50 sends or 3 outcomes: not enough data. 50-199: exploratory only, look but do not switch copy on it. A winner needs 200+ sends AND 10+ outcomes on both sides and >=95% posterior probability one is better. These lines are deliberately hard to clear at solo scale — that is the point.",
} as const;

/** Sceptical priors, stated in every API response. Strength ~40-50 sends, so
 *  the first campaign cannot drag an estimate anywhere wild. */
export const OUTCOME_PRIORS: Record<string, { alpha: number; beta: number; label: string }> = {
  reply: { alpha: 2, beta: 38, label: "Beta(2,38) — 5% reply prior, worth 40 sends" },
  positive: { alpha: 1, beta: 49, label: "Beta(1,49) — 2% positive prior, worth 50 sends" },
  booked: { alpha: 0.5, beta: 49.5, label: "Beta(0.5,49.5) — 1% booked prior, worth 50 sends" },
  bounce: { alpha: 1, beta: 49, label: "Beta(1,49) — 2% bounce prior" },
  unsubscribe: { alpha: 0.5, beta: 49.5, label: "Beta(0.5,49.5) — 1% unsubscribe prior" },
};

export type DataState = "not_enough_data" | "exploratory" | "decision_ready";
export function dataState(n: number, outcomes: number): DataState {
  const t = LEARNING_THRESHOLDS;
  if (n >= t.decisionReady.minSends && outcomes >= t.decisionReady.minOutcomes) return "decision_ready";
  if (n >= t.exploratory.minSends && outcomes >= t.exploratory.minOutcomes) return "exploratory";
  return "not_enough_data";
}

const r4 = (x: number) => Math.round(x * 10000) / 10000;
export interface BetaEstimate {
  n: number; outcomes: number; rawRate: number | null; shrunkRate: number;
  credible90: { low: number; high: number; method: string };
  prior: { alpha: number; beta: number; label: string };
  state: DataState; plain: string;
}
/** Beta(alpha+k, beta+n-k) posterior. Interval = normal approximation to the
 *  posterior (mean +/- 1.645 sd, clamped 0..1) — labelled an approximation;
 *  at these n the honest message is the width, not the third decimal. */
export function betaEstimate(outcomes: number, n: number, outcome = "reply"): BetaEstimate {
  const prior = OUTCOME_PRIORS[outcome] ?? OUTCOME_PRIORS.reply;
  const k = Math.max(0, Math.min(outcomes, Math.max(n, 0))), sends = Math.max(0, n);
  const a = prior.alpha + k, b = prior.beta + (sends - k);
  const mean = a / (a + b);
  const sd = Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1)));
  const state = dataState(sends, k);
  return { n: sends, outcomes: k, rawRate: sends ? r4(k / sends) : null, shrunkRate: r4(mean),
    credible90: { low: r4(Math.max(0, mean - 1.645 * sd)), high: r4(Math.min(1, mean + 1.645 * sd)),
      method: "normal approximation to the Beta posterior, 90%" },
    prior, state,
    plain: state === "not_enough_data"
      ? `Not enough data (${k} of ${sends}). The shrunk estimate is mostly the prior talking — do not decide anything on it.`
      : state === "exploratory"
        ? `Exploratory only (${k} of ${sends}). Worth watching, not worth switching copy.`
        : `Decision-ready sample (${k} of ${sends}), interval still shown.` };
}

const erf = (x: number) => { // Abramowitz-Stegun 7.1.26, plenty here
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
};
const posterior = (k: number, n: number, outcome: string) => {
  const p = OUTCOME_PRIORS[outcome] ?? OUTCOME_PRIORS.reply;
  const a = p.alpha + k, b = p.beta + Math.max(0, n - k);
  return { mean: a / (a + b), sd: Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1))) };
};
/** Compare two variants. Refuses a winner at small n no matter how pretty
 *  the raw rates look — that refusal IS the feature. */
export function compareVariants(a: { label: string; outcomes: number; n: number },
  b: { label: string; outcomes: number; n: number }, outcome = "reply") {
  const ea = betaEstimate(a.outcomes, a.n, outcome), eb = betaEstimate(b.outcomes, b.n, outcome);
  const pa = posterior(a.outcomes, a.n, outcome), pb = posterior(b.outcomes, b.n, outcome);
  const sd = Math.sqrt(pa.sd ** 2 + pb.sd ** 2) || 1e-9;
  const probABetter = r4(0.5 * (1 + erf((pa.mean - pb.mean) / (sd * Math.SQRT2))));
  const ready = ea.state === "decision_ready" && eb.state === "decision_ready";
  const winner = !ready ? null
    : probABetter >= LEARNING_THRESHOLDS.winnerProbability ? a.label
    : probABetter <= 1 - LEARNING_THRESHOLDS.winnerProbability ? b.label : null;
  return { outcome, a: { label: a.label, ...ea }, b: { label: b.label, ...eb },
    probabilityABetter: probABetter, winner,
    verdict: !ready
      ? `No winner. ${a.label} is ${ea.state.replaceAll("_", " ")} (${a.outcomes}/${a.n}), ${b.label} is ${eb.state.replaceAll("_", " ")} (${b.outcomes}/${b.n}). A winner needs ${LEARNING_THRESHOLDS.decisionReady.minSends}+ sends and ${LEARNING_THRESHOLDS.decisionReady.minOutcomes}+ outcomes on both sides.`
      : winner ? `${winner} is ahead with >=95% posterior probability. Still change one thing at a time.`
        : "Both samples are decision-ready and still too close to call. That is a real answer: keep either, test something bigger." };
}

/** Deterministic, stable, balanced A/B assignment: sha256(campaign:lead),
 *  first 32 bits mod 10000, weights in percent. Same lead + campaign always
 *  lands in the same variant, on any machine, forever. */
export function assignVariant(campaignId: string, leadId: string,
  variants: { label: string; weight?: number; angle?: string; subjectStyle?: string }[] =
    [{ label: "A" }, { label: "B" }]) {
  const list = variants.length ? variants : [{ label: "A" }];
  const bucket = crypto.createHash("sha256").update(`${campaignId}:${leadId}`).digest().readUInt32BE(0) % 10000;
  const total = list.reduce((s, v) => s + Math.max(0, v.weight ?? 100 / list.length), 0) || 1;
  let edge = 0;
  for (const v of list) {
    edge += (Math.max(0, v.weight ?? 100 / list.length) / total) * 10000;
    if (bucket < edge) return { variantLabel: v.label, angle: v.angle ?? null,
      subjectStyle: v.subjectStyle ?? null, hashBucket: bucket, method: "sha256(campaign:lead)%10000" };
  }
  const last = list[list.length - 1];
  return { variantLabel: last.label, angle: last.angle ?? null, subjectStyle: last.subjectStyle ?? null,
    hashBucket: bucket, method: "sha256(campaign:lead)%10000" };
}

/** Subject style tag, derived from the words themselves (rules, labelled). */
export function subjectStyle(subject: string): string {
  const s = String(subject ?? "").trim();
  if (!s) return "empty";
  if (/\?$/.test(s)) return "question";
  if (/^\s*(re|fw):/i.test(s)) return "thread_reply";
  if (/\d/.test(s)) return "with_number";
  if (/[:—–-]/.test(s)) return "label_colon";
  if (s.split(/\s+/).length <= 3) return "short";
  if (/^[a-z]/.test(s)) return "lowercase_casual";
  return "plain_statement";
}
export const scoreBand = (score?: number | null) =>
  score == null ? "unscored" : score >= 80 ? "80-100" : score >= 60 ? "60-79" : score >= 40 ? "40-59" : "under_40";
export const sendHourBand = (d: Date | string) => {
  const h = new Date(d).getUTCHours();
  return `${String(h).padStart(2, "0")}:00 UTC`;
};
export const normaliseTag = (v?: string | null, fallback = "untagged") =>
  String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80) || fallback;
