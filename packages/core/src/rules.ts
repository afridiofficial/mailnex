// Safety rules with floors (10-AUTOMATION-RULES §4).
// the owner can tighten any of these in the UI. He cannot loosen one past its floor and
// he cannot switch one off — a tired 2am settings change must not be able to burn a
// domain. Priority when rules conflict: safety > deliverability > revenue > convenience.

export interface RuleFloor { default: number; min?: number; max?: number; label: string; class: "safety" | "deliverability" | "revenue" | "convenience" }

export const RULE_FLOORS: Record<string, RuleFloor> = {
  campaign_bounce_pause: { default: 0.03, min: 0.005, max: 0.05, class: "safety", label: "Pause a campaign when bounces pass this share of the last 100 sends" },
  campaign_bounce_warn: { default: 0.02, min: 0.005, max: 0.04, class: "deliverability", label: "Warn when campaign bounces pass this share" },
  mailbox_bounce_rest: { default: 0.03, min: 0.005, max: 0.05, class: "safety", label: "Rest a mailbox for 7 days when its bounces pass this share of 50 sends" },
  mailbox_health_rest: { default: 60, min: 50, max: 90, class: "safety", label: "Rest a mailbox below this health score" },
  mailbox_health_burn: { default: 30, min: 25, max: 50, class: "safety", label: "Treat a mailbox below this health score as burned" },
  list_invalid_halt: { default: 0.15, min: 0.05, max: 0.25, class: "safety", label: "Halt a list when this share of verified addresses are invalid" },
  complaint_pause_count: { default: 2, min: 1, max: 2, class: "safety", label: "Complaints in 7 days before the campaign pauses itself" },
  draft_confidence_threshold: { default: 0.75, min: 0.6, max: 0.95, class: "safety", label: "Autopilot only sends drafts at or above this confidence" },
  lead_score_line: { default: 60, min: 40, max: 90, class: "deliverability", label: "Leads below this score never enter autopilot" },
  daily_cap_per_mailbox: { default: 20, min: 1, max: 30, class: "safety", label: "Hard ceiling on cold emails per mailbox per rolling 24 hours" },
  pilot_daily_cap_per_mailbox: { default: 10, min: 1, max: 10, class: "safety", label: "Per-mailbox cap while in pilot mode" },
  no_positives_after: { default: 300, min: 100, max: 1000, class: "revenue", label: "Prospects sent with zero positives before scaling pauses for an offer review" },
  recycle_after_days: { default: 90, min: 60, max: 365, class: "convenience", label: "Days after a silent finish before a lead may be re-audited and recycled" },
  max_recycles: { default: 2, min: 0, max: 2, class: "safety", label: "Times one person may ever be recycled into a new sequence" },
};

export const DEFAULT_RULES: Record<string, number> = Object.fromEntries(Object.entries(RULE_FLOORS).map(([k, v]) => [k, v.default]));

/** Merge overrides onto defaults, refusing anything past a floor. A refused override
 *  keeps the SAFE default rather than a clamped surprise, and says why in plain words. */
export function validateRules(overrides: Record<string, number> = {}): { ok: boolean; errors: string[]; effective: Record<string, number> } {
  const effective = { ...DEFAULT_RULES };
  const errors: string[] = [];
  for (const [key, value] of Object.entries(overrides ?? {})) {
    const floor = RULE_FLOORS[key];
    if (!floor) { errors.push(`Unknown rule "${key}" — ignored. Rules are defined in code so a typo can't disable a safety check.`); continue; }
    if (typeof value !== "number" || !Number.isFinite(value)) { errors.push(`"${key}" must be a number.`); continue; }
    if (floor.max != null && value > floor.max) {
      errors.push(`"${key}" cannot go above ${floor.max} (you asked for ${value}). ${floor.label}. This floor exists so one bad list can't burn a domain — keeping ${floor.default}.`);
      continue;
    }
    if (floor.min != null && value < floor.min) {
      errors.push(`"${key}" cannot go below ${floor.min} (you asked for ${value}). ${floor.label}. Keeping ${floor.default}.`);
      continue;
    }
    effective[key] = value;
  }
  // Cross-checks a single floor can't express.
  if (effective.campaign_bounce_warn > effective.campaign_bounce_pause) {
    errors.push("The bounce warning line must sit below the bounce pause line, otherwise you get paused with no warning first.");
    effective.campaign_bounce_warn = Math.min(effective.campaign_bounce_warn, effective.campaign_bounce_pause);
  }
  if (effective.mailbox_health_burn >= effective.mailbox_health_rest) {
    errors.push("The burned health line must sit below the resting line.");
    effective.mailbox_health_burn = Math.min(effective.mailbox_health_burn, effective.mailbox_health_rest - 5);
  }
  return { ok: errors.length === 0, errors, effective };
}

export interface FiredRule { rule: string; action: string; value: number; message: string }

/**
 * Metric-triggered rules. Metrics are whatever the caller measured; missing metrics
 * simply don't fire. Sample-size guards matter: 1 bounce out of 3 sends is not a 33%
 * bounce problem, it is Tuesday. Pass campaign_sends / mailbox_sends / list_verified
 * to get the guards; without them the rule evaluates on the rate alone.
 */
export function evaluateRules(metrics: Record<string, number>, effective: Record<string, number> = DEFAULT_RULES): FiredRule[] {
  const r = { ...DEFAULT_RULES, ...effective };
  const m = metrics ?? {};
  const fired: FiredRule[] = [];
  const enough = (n: number | undefined, min: number) => n == null || n >= min;
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const fire = (rule: string, action: string, value: number, message: string) => fired.push({ rule, action, value, message });

  if (m.complaints_7d != null && m.complaints_7d >= r.complaint_pause_count)
    fire("complaint_pause", "pause_campaign", m.complaints_7d, `${m.complaints_7d} spam complaints in 7 days. Campaign paused, domains suppressed. Read the complaints before restarting anything.`);
  else if ((m.complaints_7d ?? m.complaints ?? 0) >= 1)
    fire("complaint_pause", "suppress_domain", m.complaints_7d ?? m.complaints, "A spam complaint landed. That email and domain are suppressed forever; one more this week pauses the campaign.");

  if (m.campaign_bounce_rate != null && enough(m.campaign_sends, 100)) {
    if (m.campaign_bounce_rate > r.campaign_bounce_pause)
      fire("campaign_bounce_pause", "pause_campaign", m.campaign_bounce_rate, `Bounces are ${pct(m.campaign_bounce_rate)} over the last ${m.campaign_sends ?? 100} sends, past the ${pct(r.campaign_bounce_pause)} line. Campaign paused — this is almost always list quality, not copy.`);
    else if (m.campaign_bounce_rate > r.campaign_bounce_warn)
      fire("campaign_bounce_warn", "notify_info", m.campaign_bounce_rate, `Bounces are ${pct(m.campaign_bounce_rate)}, approaching the ${pct(r.campaign_bounce_pause)} pause line. Check the newest list.`);
  }
  if (m.mailbox_bounce_rate != null && enough(m.mailbox_sends, 50) && m.mailbox_bounce_rate > r.mailbox_bounce_rest)
    fire("mailbox_bounce_rest", "rest_mailbox_7d", m.mailbox_bounce_rate, `Mailbox bounces are ${pct(m.mailbox_bounce_rate)}. Resting it for 7 days; its sequences wait rather than move, so threads stay intact.`);
  if (m.mailbox_health != null) {
    if (m.mailbox_health < r.mailbox_health_burn)
      fire("mailbox_health_burn", "burn_mailbox", m.mailbox_health, `Mailbox health ${m.mailbox_health}/100 is below ${r.mailbox_health_burn}. Treated as burned — retire it, do not try to warm it back.`);
    else if (m.mailbox_health < r.mailbox_health_rest)
      fire("mailbox_health_rest", "rest_mailbox_7d", m.mailbox_health, `Mailbox health ${m.mailbox_health}/100 is below ${r.mailbox_health_rest}. Resting it for 7 days.`);
  }
  if (m.list_invalid_rate != null && enough(m.list_verified, 50) && m.list_invalid_rate > r.list_invalid_halt)
    fire("list_invalid_halt", "halt_list", m.list_invalid_rate, `${pct(m.list_invalid_rate)} of this list verified as invalid, past the ${pct(r.list_invalid_halt)} line. List halted before it can hurt a mailbox — re-source it.`);
  if (m.dns_check_failed)
    fire("dns_fail_pause", "mark_mailboxes_ineligible", m.dns_check_failed, "SPF, DKIM, DMARC or MX failed the daily check. Mailboxes on that domain are ineligible until the record is fixed.");
  if (m.campaign_positive_count === 0 && (m.campaign_prospects_sent ?? 0) >= r.no_positives_after)
    fire("no_positives_pause", "pause_campaign_scaling", m.campaign_prospects_sent, `${m.campaign_prospects_sent} prospects and zero positive replies. Scaling paused and an offer-review task created — more volume will not fix an offer.`);
  if (m.cost_per_booked_call_ratio_to_best != null && enough(m.segment_prospects, 300) && m.cost_per_booked_call_ratio_to_best > 3)
    fire("segment_cost_kill", "recommend_kill_segment", m.cost_per_booked_call_ratio_to_best, `This segment costs ${m.cost_per_booked_call_ratio_to_best.toFixed(1)}x your best segment per booked call. Recommendation only — the owner decides.`);
  if (m.owner_review_minutes_per_day != null && m.owner_review_minutes_per_day > 20)
    fire("review_time_hint", "recommend_stricter_score_line", m.owner_review_minutes_per_day, `Review is eating ${Math.round(m.owner_review_minutes_per_day)} minutes a day. Raising the score line would send less and better.`);

  const order = { safety: 0, deliverability: 1, revenue: 2, convenience: 3 } as const;
  const cls = (f: FiredRule) => RULE_FLOORS[f.rule]?.class ?? (f.rule.startsWith("complaint") || f.rule.startsWith("dns") ? "safety" : "revenue");
  return fired.sort((a, b) => order[cls(a)] - order[cls(b)]);
}
