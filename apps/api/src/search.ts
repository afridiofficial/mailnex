// Search/filter helpers for campaigns + drafts (v0.10.0). Pure and
// unit-tested; routes in index.ts stay thin. Defaults reproduce the old
// unfiltered array responses exactly — filters are additive.
export const CAMPAIGN_STATUSES = ["draft", "active", "paused", "completed"] as const;
export const DRAFT_STATUSES = ["pending_approval", "approved", "rejected", "sent"] as const;

export function pageWindow(q: any, fallback = 500, max = 500) {
  const rawLimit = q?.limit === undefined ? fallback : Number(q.limit);
  const rawOffset = q?.offset === undefined ? 0 : Number(q.offset);
  const limit = Number.isFinite(rawLimit) ? Math.min(max, Math.max(1, Math.floor(rawLimit))) : fallback;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
  return { limit, offset };
}

export function wantsMeta(q: any) {
  return ["1", "true"].includes(String(q?.meta ?? ""));
}

/** Filter campaign rows (already loaded with counts) by ?q (name/offer)
 *  and ?status. Unknown status matches nothing rather than everything. */
export function filterCampaignRows(rows: any[], q: any = {}) {
  const needle = String(q.q ?? "").trim().toLowerCase();
  const status = q.status === undefined ? null : String(q.status);
  const filtered = rows.filter((r) =>
    (status === null || r.status === status) &&
    (!needle || `${r.name ?? ""} ${r.offer ?? ""}`.toLowerCase().includes(needle)));
  const { limit, offset } = pageWindow(q);
  return { rows: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset,
    hasMore: offset + Math.min(limit, Math.max(0, filtered.length - offset)) < filtered.length };
}

/** Validate/normalize draft list query params. Returns {error} for a 400
 *  or the filter set the route turns into DB conditions. */
export function draftFilters(q: any = {}):
  | { error: string }
  | { error: null; status: string | null; kind: string | null; campaignId: string | null;
      leadId: string | null; needle: string; limit: number; offset: number } {
  const status = q.status === undefined ? null : String(q.status);
  if (status !== null && !(DRAFT_STATUSES as readonly string[]).includes(status))
    return { error: `status must be one of: ${DRAFT_STATUSES.join(", ")}` };
  const { limit, offset } = pageWindow(q);
  return { error: null, status,
    kind: q.kind === undefined ? null : String(q.kind),
    campaignId: q.campaignId === undefined ? null : String(q.campaignId),
    leadId: q.leadId === undefined ? null : String(q.leadId),
    needle: String(q.q ?? "").trim(), limit, offset };
}
