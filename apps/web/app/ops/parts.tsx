"use client";
// Wave 8 ops shared pieces. The honesty rules from docs/API-WAVE8-NOTES.md
// live here so no panel can quietly break them: null is "not measured" in
// words (never 0, never green), info never paints the box red, graph gaps
// stay gaps, and severity is always a word as well as a colour.
import React, { useEffect, useState } from "react";
import { api, arr, has, label, nfmt, num, when } from "../ui";

export const NM = ({ children }: any) =>
  <span className="notmeasured">{children ?? "Not measured"}</span>;

export const bytes = (n: any): string => {
  if (!has(n)) return "not measured";
  const v = Number(n);
  return v >= 1073741824 ? `${(v / 1073741824).toFixed(1)} GB`
    : v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB`
    : v >= 1024 ? `${Math.round(v / 1024)} KB` : `${nfmt(v)} B`;
};
/** Seconds -> "27s" / "4m" / "3h 12m" / "6d 4h". Null stays words. */
export const dur = (s: any): string => {
  if (!has(s)) return "not measured";
  const v = Math.max(0, Math.round(Number(s)));
  if (v < 90) return `${v}s`;
  if (v < 5400) return `${Math.round(v / 60)}m`;
  if (v < 172800) return `${Math.floor(v / 3600)}h ${Math.round((v % 3600) / 60)}m`;
  return `${Math.floor(v / 86400)}d ${Math.round((v % 86400) / 3600)}h`;
};
export const agoOf = (v: any) => v ? dur((Date.now() - +new Date(v)) / 1000) : null;
export const pct1 = (v: any) => has(v) ? `${Number(v).toFixed(1)}%` : null;

export const SEV: Record<string, [string, string]> = {
  critical: ["Critical", "bad"], warning: ["Warning", "warn"],
  info: ["Info", "blue"], ok: ["OK", "ok"], error: ["Error", "bad"],
};
export const SevPill = ({ s }: any) => {
  const [t, c] = SEV[String(s)] ?? [label(s), ""];
  return <span className={`pill ${c}`}>{t}</span>;
};
export const sevRank = (s: any) => s === "critical" ? 0 : s === "warning" ? 1 : 2;
export const worstFirst = (rows: any[]) =>
  [...rows].sort((a, b) => sevRank(a.severity) - sevRank(b.severity));

/** One firing/stored alert, runbook included — the runbook is the point. */
export function AlertRow({ a, children, stored }: any) {
  return <div className="alertrow">
    <span className={`sev ${a.severity === "warning" ? "warn" : a.severity}`} aria-hidden="true" />
    <span style={{ minWidth: 0, flex: 1 }}>
      <span className="row" style={{ gap: 7 }}>
        <b style={{ overflowWrap: "anywhere" }}>{a.title}</b><SevPill s={a.severity} />
        {a.acknowledgedAt && <span className="pill">Acknowledged</span>}
        {a.status === "resolved" && <span className="pill ok">Resolved{a.resolvedAt ? ` ${when(a.resolvedAt)}` : ""}</span>}
        <span className="mono sub" style={{ fontSize: 11 }}>{a.ruleId}</span>
      </span>
      <div className="sub" style={{ fontSize: 14, lineHeight: 1.65, marginTop: 4, maxWidth: 860 }}>{a.message}</div>
      {a.runbook && <div className="runbook"><b>Do:</b> {a.runbook}</div>}
      {stored && <div className="li-m" style={{ marginTop: 7 }}>
        First {when(a.firstSeenAt)} · last {when(a.lastSeenAt)} Dhaka
        {has(a.occurrences) ? ` · ×${nfmt(a.occurrences)}` : ""}
        {a.lastNotifiedAt ? ` · notified ${when(a.lastNotifiedAt)}` : ""}
        {arr(a.channels).length ? <> · {arr(a.channels).map((c: any) =>
          `${label(c.channel)}: ${label(c.status)}${c.label ? ` (${c.label})` : ""}`).join(" · ")}</> : null}
      </div>}
      {stored && arr(a.channels).some((c: any) => c.note) &&
        <div className="li-m">{arr(a.channels).filter((c: any) => c.note).map((c: any) => c.note).join(" ")}</div>}
    </span>
    {children}
  </div>;
}

/** Info alerts grouped by rule. Twenty-nine demo probe mailboxes are one
 *  honest line with the names one click away — not twenty-nine red rows,
 *  and not silently dropped either. */
export function InfoGroup({ rows, stored, action }: any) {
  const info = arr(rows).filter((a: any) => a.severity === "info");
  if (!info.length) return null;
  const byRule = new Map<string, any[]>();
  info.forEach((a: any) => byRule.set(a.ruleId, [...(byRule.get(a.ruleId) ?? []), a]));
  return <>{[...byRule.entries()].map(([rule, rs]) => rs.length === 1
    ? <AlertRow key={rule} a={rs[0]} stored={stored}>{action?.(rs[0])}</AlertRow>
    : <details className="fold" key={rule}>
        <summary>{nfmt(rs.length)} info notes — {label(rule)}.
          {" "}<span className="sub">{rs[0].message}</span></summary>
        <div style={{ paddingLeft: 20 }}>
          {rs.map((a: any, i: number) => <AlertRow key={a.id ?? a.fingerprint ?? i} a={a} stored={stored}>{action?.(a)}</AlertRow>)}
        </div>
      </details>)}</>;
}

export const Unmeasured = ({ rows }: any) => arr(rows).length ? (
  <p className="sub" style={{ fontSize: 13, lineHeight: 1.7, margin: "12px 0 0", maxWidth: 880 }}>
    <b style={{ color: "var(--text)" }}>Not measured right now</b>: {arr(rows).join(" · ")}.
  </p>) : null;

/** A command the owner runs on the host, copyable. MailNex shows commands; it
 *  never pretends the web page ran them. */
export function Cmd({ children }: { children: string }) {
  const [done, setDone] = useState(false);
  return <div className="cmd">
    <button type="button" aria-label="Copy command" onClick={async () => {
      try { await navigator.clipboard.writeText(children); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* clipboard refused: text is still selectable */ }
    }}>{done ? "Copied" : "Copy"}</button>
    {children}
  </div>;
}

/** Usage meter with the alert line drawn where it really is. */
export function Meter({ percent, warnAt, criticalAt, blue, what }: any) {
  if (!has(percent)) return <p className="sub small"><NM /></p>;
  const v = Math.min(100, Math.max(0, Number(percent)));
  const cls = criticalAt && v >= criticalAt ? "bad" : warnAt && v >= warnAt ? "warn" : blue ? "blue" : "";
  return <>
    <div className="meter" role="img"
      aria-label={`${what} ${Number(percent).toFixed(1)} percent used${warnAt ? `, warning line at ${warnAt} percent` : ""}${criticalAt ? `, critical at ${criticalAt} percent` : ""}`}>
      <i className={cls} style={{ width: `${v}%` }} />
      {warnAt ? <s style={{ left: `${warnAt}%` }} /> : null}
      {criticalAt ? <s style={{ left: `${criticalAt}%`, background: "#D92D20" }} /> : null}
    </div>
    <div className="meter-lab"><span>0</span>
      <span>{warnAt ? `warn ${warnAt}%` : ""}{criticalAt ? ` · critical ${criticalAt}%` : ""}</span><span>100</span></div>
  </>;
}

/* ---------------- hand-rolled SVG series ----------------
   No chart library (RAM, offline PC). Nulls break the line into segments —
   a gap is drawn as a gap, never bridged and never dropped to zero. Under
   two measured points there is no graph, only the sentence saying so. */
const dhakaTick = (v: any, spanH: number) => new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", ...(spanH > 72 ? { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const }),
}).format(new Date(v));

export function Series({ title, points, fmt, cap, domain, threshold, thresholdLabel, colour = "var(--violet)" }: any) {
  const pts = arr(points);
  const measured = pts.filter((p: any) => has(p.value));
  const gaps = pts.length - measured.length;
  const last = measured[measured.length - 1];
  const head = <div className="hd"><b>{title}</b>
    <span className="now">{last ? fmt(last.value) : <NM />}</span></div>;
  if (measured.length < 2) return <div className="chartcard">{head}
    <p className="sub" style={{ fontSize: 13, lineHeight: 1.7, margin: "10px 0 0" }}>
      {measured.length === 0
        ? "Not measured in this window."
        : `One point only (${fmt(last.value)}). No trend yet.`}
    </p>{cap && <div className="cap">{cap}</div>}</div>;

  const t0 = +new Date(pts[0].at), t1 = +new Date(pts[pts.length - 1].at);
  const spanH = Math.max(1, (t1 - t0) / 3600e3);
  const vals = measured.map((p: any) => Number(p.value));
  let [lo, hi] = domain ?? [Math.min(...vals), Math.max(...vals)];
  if (!domain) { // counts keep a zero floor; sizes get a labelled window
    if (hi <= 1000) lo = 0;
    const pad = (hi - lo) * 0.15 || Math.max(1, hi * 0.05);
    hi += pad; if (lo > 0) lo = Math.max(0, lo - pad);
  }
  if (hi <= lo) hi = lo + 1;
  const W = 340, H = 122, L = 6, R = 6, T = 19, B = 20;
  const x = (at: any) => L + ((+new Date(at) - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const segs: any[][] = []; let cur: any[] = [];
  pts.forEach((p: any) => { if (has(p.value)) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
  if (cur.length) segs.push(cur);
  const thr = has(threshold) && Number(threshold) > lo && Number(threshold) < hi ? Number(threshold) : null;
  return <div className="chartcard">{head}
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`${title}: ${measured.length} measured snapshots${gaps ? `, ${gaps} gaps where it was not measured` : ""}, from ${fmt(measured[0].value)} to ${fmt(last.value)}, low ${fmt(Math.min(...vals))}, high ${fmt(Math.max(...vals))}.`}>
      {[lo, (lo + hi) / 2, hi].filter((v, i, a) => a.findIndex(x => fmt(x) === fmt(v)) === i).map((v, i) => <g key={i}>
        <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth="1" />
        <text x={L} y={y(v) - 3}>{fmt(v)}</text></g>)}
      {thr !== null && <g>
        <line x1={L} x2={W - R} y1={y(thr)} y2={y(thr)} stroke="#DC8A03" strokeWidth="1.2" strokeDasharray="4 3" />
        <text x={W - R} y={y(thr) - 3} textAnchor="end" style={{ fill: "var(--warn)" }}>{thresholdLabel ?? `warn ${fmt(thr)}`}</text></g>}
      {segs.map((s, i) => s.length === 1
        ? <rect key={i} x={x(s[0].at) - 2.5} y={y(Number(s[0].value)) - 2.5} width="5" height="5" rx="1" fill={colour} />
        : <polyline key={i} fill="none" stroke={colour} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
            points={s.map((p: any) => `${x(p.at).toFixed(1)},${y(Number(p.value)).toFixed(1)}`).join(" ")} />)}
      <rect x={x(last.at) - 3} y={y(Number(last.value)) - 3} width="6" height="6" rx="1" fill="var(--teal)" stroke="var(--card)" />
      <text x={L} y={H - 5}>{dhakaTick(pts[0].at, spanH)}</text>
      <text x={W - R} y={H - 5} textAnchor="end">{dhakaTick(pts[pts.length - 1].at, spanH)} Dhaka</text>
    </svg>
    <div className="cap">
      {nfmt(measured.length)} measured{gaps ? ` · ${nfmt(gaps)} gaps (not measured)` : ""}
      {" "}· low {fmt(Math.min(...vals))} · high {fmt(Math.max(...vals))}{domain ? "" : lo > 0 ? " · axis is a window, not zero" : ""}
      {cap ? <> · {cap}</> : null}
    </div>
  </div>;
}

/** Dashboard strip: only a firing CRITICAL earns space above the numbers.
 *  Warnings live in Ops and the morning brief; a dashboard that cries wolf
 *  about RAM teaches the owner to ignore the day the database is down. */
export function OpsStrip() {
  const [o, setO] = useState<any>(null);
  useEffect(() => { (async () => {
    const r = await api("/api/ops/overview"); if (r.ok) setO(r.data);
  })(); }, []);
  const crit = arr(o?.alerts?.firingNow).filter((a: any) => a.severity === "critical");
  if (!crit.length) return null;
  return <div className="opsstrip" role="alert">
    <span className="sev critical" aria-hidden="true" style={{ marginTop: 6 }} />
    <span style={{ minWidth: 0, flex: 1 }}>
      <b>The box needs you.</b>{" "}
      <span className="sub">{crit.map((a: any) => `${a.title} — ${a.message}`).join(" ")}</span>
    </span>
    <a className="btn" href="/ops#alerts" style={{ flex: "none" }}>Open Ops</a>
  </div>;
}

export const INSTALL: Record<string, string> = {
  pc: "the owner's PC", vps: "VPS", muse_vm: "Muse VM",
  docker: "Docker", demo_loopback_unknown_host: "Demo (local)",
  unknown: "Not declared",
};
export const CERT: Record<string, [string, string]> = {
  ok: ["Healthy", "ok"], expiring: ["Expiring", "warn"],
  expired: ["Expired", "bad"], unreachable: ["Unreachable", "bad"],
  not_configured: ["Not configured", ""], unavailable_demo: ["No certificate in demo", ""],
};
export const BACKUP_STATE: Record<string, [string, string]> = {
  ok: ["Fresh enough", "ok"], stale: ["Stale", "warn"], none: ["No backup found", "bad"],
  unknown: ["Unknown", "warn"], suspicious: ["Suspicious (empty)", "bad"],
};
