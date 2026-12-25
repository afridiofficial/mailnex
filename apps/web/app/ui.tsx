// Shared shell + defensive API helpers. No hooks here, so both server
// components (private audit page) and client pages can import this file.
import React from "react";
import Chrome from "./Chrome";

// Client-side base. NEXT_PUBLIC_API_URL can override at build time; the
// server-side API_URL env is read directly by server components.
export const API =
  "" // same origin; Next proxies /api to loopback API;

export type ApiResult = { ok: boolean; status: number; data: any; error: string };

function plainError(status: number, data: any): string {
  const raw = typeof data?.error === "string" ? data.error
    : typeof data?.message === "string" ? data.message : "";
  if (status === 401) return raw || "Please sign in again.";
  if (status === 403) return raw || "Not allowed right now.";
  if (status === 404) return raw || "Not found. The link may be old.";
  if (status === 409) return raw || "Changed already — refresh and try again.";
  if (status === 429) return "Too many tries — wait a moment.";
  if (status >= 500) return raw || "Something broke. Nothing was changed.";
  return raw || `Not done (HTTP ${status}).`;
}

/** Fetch JSON from the local API. Never throws: callers render `error`. */
export async function api(path: string, init: RequestInit = {}, base: string = API): Promise<ApiResult> {
  try {
    const r = await fetch(base + path, {
      cache: "no-store",
      ...(typeof window !== "undefined" ? { credentials: "include" as const } : {}),
      ...init,
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers || {}),
      },
    });
    const text = await r.text().catch(() => "");
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return r.ok
      ? { ok: true, status: r.status, data, error: "" }
      : { ok: false, status: r.status, data, error: plainError(r.status, data) };
  } catch {
    return {
      ok: false, status: 0, data: null,
      error: "Can't reach MailNex. Is it running? Nothing is lost.",
    };
  }
}

export const post = (path: string, body: any = {}) =>
  api(path, { method: "POST", body: JSON.stringify(body) });
export const patch = (path: string, body: any = {}) =>
  api(path, { method: "PATCH", body: JSON.stringify(body) });

export const arr = (v: any): any[] => (Array.isArray(v) ? v : []);
export const num = (v: any, d = 0): number => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : d);

/** 0.87 -> "87%", 87 -> "87%", junk -> "—" */
export function conf(v: any): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return `${Math.round(n <= 1 ? n * 100 : n)}%`;
}

export function when(v: any): string {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v)
    // Operator screens are Dhaka time wherever the browser is; public pages
    // format slots in the visitor's own timezone themselves.
    : new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

/** DB enum / event type -> sentence case: asks_for_findings -> "Asks for findings",
 *  send.blocked_paused -> "Send blocked paused". Acronyms stay readable. */
const PLAIN: Record<string, string> = {
  suppressed: "Do not email", suppression: "Do not email", suppressions: "Do not email",
  deliverability: "Will emails reach inbox?", claim_trace: "Proof for each claim",
  claimTrace: "Proof for each claim", prospects: "People", prospect: "Person",
};
export const label = (s: any) => {
  if (PLAIN[String(s ?? "")]) return PLAIN[String(s ?? "")];
  const t = String(s ?? "—").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ").trim().toLowerCase()
    .replace(/\b(dns|spf|dkim|dmarc|mx|cro|capi|smtp|imap|ai|us|uk|api)\b/g, (w) => w.toUpperCase());
  return t ? t[0].toUpperCase() + t.slice(1) : "—";
};

/** Render unknown-shaped evidence/trace values readably, never as raw [object Object]. */
export function readable(v: any): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(readable).join("; ") || "—";
  const pick = v.text ?? v.claim ?? v.statement ?? v.label ?? v.detail ?? v.evidence ?? v.value ?? v.note;
  const rest = Object.entries(v)
    .filter(([k, x]) => !/secret|token|password|key|credential/i.test(k) && !/(^id$|Id$|_id$)/.test(k)
      && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(String(x)) && x !== null && x !== "" && typeof x !== "object")
    .map(([k, x]) => `${label(k)}: ${typeof x === "string" && /^[a-z]+(_[a-z]+)+$/.test(x) ? label(x) : x}`);
  if (pick && rest.length > 1) return rest.join(" · ");
  return pick ? String(pick) : rest.join(" · ") || "—";
}

/** App shell. Chrome is a client component so status, the review count and
 *  the kill switch are live; helpers above stay hook-free for server pages. */
export function Shell(props: {
  title: string; sub?: React.ReactNode; active?: string; children: React.ReactNode;
}) { return <Chrome {...props} />; }

/** Quiet tick mark for checklists — an SVG, not an emoji. */
export const Mark = ({ yes }: { yes?: boolean }) => (
  <span className={`mark${yes ? " yes" : ""}`} aria-hidden="true">
    {yes ? <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5l3.2 3.2L13 4.5" /></svg> : null}
  </span>
);

/** Header for prospect-facing pages. MailNex Owner is the person they are
 *  booking or reading — he leads; MailNex is a quiet secondary mark, never
 *  a product pitch (this is one freelancer's system, not a SaaS). */
export const PublicHead = () => (
  <div className="public-head">
    <span><b>MailNex Owner</b> · example.com</span>
    <span className="nx">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/mailnex-icon.svg" alt="" width={18} height={18} />
      Sent with MailNex
    </span>
  </div>
);

export const Loading = ({ what = "this" }: { what?: string }) => (
  <div role="status" aria-label={`Loading ${what}`}>
    <p className="loading" style={{ margin: 0 }}>Loading {what}…</p>
    <div className="skel" aria-hidden="true"><i /><i /><i /></div>
  </div>
);

export function ErrBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="card errbox" role="alert">
      <p style={{ margin: 0 }}>{error}</p>
      {onRetry ? <button className="btn" style={{ marginTop: 12 }} onClick={onRetry}>Try again</button> : null}
    </div>
  );
}

export const Empty = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="card empty">
    <b>{title}</b>
    {children ? <p className="sub" style={{ margin: "6px 0 0", maxWidth: 640 }}>{children}</p> : null}
  </div>
);

/** A stat is a number, its label and what it means. No mini chart. */
export const Stat = ({ k, v, hint, lead }: { k: string; v: any; hint?: string; lead?: boolean }) => (
  <div className="kpi"><div className="k">{k}</div>
    <div className={`stat-v${lead ? " lead" : ""}`}>{v ?? 0}</div>
    {hint ? <div className="hint">{hint}</div> : null}</div>
);

/* ---- honest number formatting, shared by dashboard + new pages ---- */
export const has = (v: any) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
export const nfmt = (v: any) => (has(v) ? Number(v).toLocaleString("en-GB") : "—");
/** Cents -> "$1,250" / "$12.50". Null stays null: no invented money. */
export function money(cents: any, currency = "USD"): string | null {
  if (!has(cents)) return null;
  const v = Number(cents) / 100;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD",
      minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }).format(v);
  } catch { return `${currency} ${v.toFixed(2)}`; }
}
/** A rate is only a rate with a denominator. null -> null (caller prints
 *  "Not measured"), never a fake 0%. Accepts 0.031 or 3.1. */
export function pct(v: any, denominator?: any): string | null {
  if (!has(v)) return null;
  if (denominator !== undefined && !num(denominator)) return null;
  const n = Number(v), p = Math.abs(n) <= 1 ? n * 100 : n;
  return `${p >= 10 || p === 0 ? Math.round(p * 10) / 10 : p.toFixed(1)}%`;
}
export const rateText = (r: any, unit = "sent"): string =>
  pct(r?.value ?? r?.rate, r?.denominator) ?? "Not measured";
export const rateHint = (r: any, unit = "sent"): string =>
  r && (r.denominator !== undefined)
    ? `${nfmt(r.numerator ?? r.count)} of ${nfmt(r.denominator)} ${unit}`
    : "no data yet";
/** Hours -> "3h" / "2d 4h" / "40m". */
export function ageText(hours: any): string {
  if (!has(hours)) return "—";
  const h = Number(hours);
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`;
  if (h < 48) return `${Math.round(h)}h`;
  return `${Math.floor(h / 24)}d ${Math.round(h % 24)}h`;
}
export const ageHoursOf = (v: any): number | null => {
  const t = v ? +new Date(v) : NaN;
  return Number.isFinite(t) ? Math.max(0, (Date.now() - t) / 3600e3) : null;
};
/** Contract-tolerant: [{label,count}] | [{key/niche/country/status,count}] |
 *  {valid: 3} | ["x"] -> [{label, count|null}], biggest first. */
export function entries(v: any): { label: string; count: number | null; raw: any }[] {
  const one = (x: any, k?: string) => {
    if (x === null || x === undefined) return null;
    if (typeof x !== "object") return { label: label(k ?? x), count: has(x) && k ? Number(x) : null, raw: x };
    const l = x.label ?? x.key ?? x.name ?? x.niche ?? x.country ?? x.status ?? x.band ?? x.reason ??
      x.classification ?? x.painPoint ?? x.stage ?? x.domain ?? k;
    const c = x.count ?? x.value ?? x.n ?? x.total;
    return l === undefined ? null : { label: String(l), count: has(c) ? Number(c) : null, raw: x };
  };
  const rows = Array.isArray(v) ? v.map((x) => one(x))
    : v && typeof v === "object" ? Object.entries(v).map(([k, x]) => one(x, k)) : [];
  return rows.filter(Boolean).sort((a: any, b: any) => (b.count ?? -1) - (a.count ?? -1)) as any;
}
