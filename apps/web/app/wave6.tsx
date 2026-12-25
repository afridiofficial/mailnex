"use client";
// Wave 6 shared pieces. The rule for every number here: state + interval +
// n travel together, nulls stay null, and demo is named demo.
import React, { useState } from "react";
import { nfmt, num, has, label } from "./ui";

export const pc = (v: any, d = 1) => has(v) ? `${(Number(v) * 100).toFixed(d)}%` : "—";
export const STATE: Record<string, [string, string]> = {
  not_enough_data: ["Not enough data", "warn"],
  exploratory: ["Early — don't switch", "blue"],
  decision_ready: ["Ready", "ok"],
};
export const StatePill = ({ s }: { s: any }) => {
  const [t, c] = STATE[String(s)] ?? [String(s ?? "unknown"), ""];
  return <span className={`pill ${c}`}>{t}</span>;
};

/** 90% credible interval, drawn to a labelled scale. Teal square = shrunk
 *  estimate; the violet span is what the data can actually support. */
export function Interval({ e, scale }: { e: any; scale?: number }) {
  if (!e) return null;
  const lo = num(e.credible90?.low), hi = num(e.credible90?.high), mid = num(e.shrunkRate);
  const max = scale ?? Math.max(0.05, Math.ceil(hi * 1.35 * 20) / 20);
  const x = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  return <div>
    <div className="ci" role="img" aria-label={`Shrunk estimate ${pc(mid)}, 90 percent interval ${pc(lo)} to ${pc(hi)}, from ${nfmt(e.outcomes)} of ${nfmt(e.n)}`}>
      <span className="track" />
      <span className="span" style={{ left: x(lo), width: `max(6px, calc(${x(hi)} - ${x(lo)}))` }} />
      <span className="dotp" style={{ left: x(mid) }} />
    </div>
    <div className="ci-lab"><span>0%</span><span>90% interval {pc(lo)}–{pc(hi)}</span><span>{pc(max, 0)}</span></div>
  </div>;
}

export function Estimate({ title, e, unit = "cold sends" }: { title: string; e: any; unit?: string }) {
  if (!e) return <div className="card"><h4>{title}</h4><p className="sub" style={{margin:0}}>Not measured.</p></div>;
  return <section className="card est" aria-label={title}>
    <div className="row" style={{ justifyContent: "space-between" }}><h4 style={{ margin: 0 }}>{title}</h4><StatePill s={e.state} /></div>
    <div className="rate">{pc(e.shrunkRate)} <small>shrunk</small></div>
    <Interval e={e} />
    <div className="sub small" style={{ lineHeight: 1.65 }}>
      <b style={{ color: "var(--text)" }}>{nfmt(e.outcomes)} of {nfmt(e.n)}</b> {unit} ·
      raw {e.rawRate == null ? "not measured" : pc(e.rawRate)}<br />
      Base: {e.prior?.label ?? "—"}
    </div>
    <p className="sub small" style={{ margin: 0, lineHeight: 1.65 }}>{e.plain}</p>
  </section>;
}

export const DemoNote = ({ children }: { children: React.ReactNode }) => children
  ? <div className="proof" style={{ marginTop: 12 }}><span className="node-sq" aria-hidden="true" />
      <span><b style={{ color: "var(--text)" }}>Demo.</b> {children}</span></div> : null;

export function CopyBtn({ text, label = "Copy", done = "Copied" }: { text: string; label?: string; done?: string }) {
  const [s, setS] = useState("");
  return <button className="btn" disabled={!text} onClick={async () => {
    try { await navigator.clipboard.writeText(text); setS(done); }
    catch { setS("Copy blocked — copy manually"); }
    setTimeout(() => setS(""), 2600);
  }}>{s || label}</button>;
}

export function download(filename: string, content: string, type = "text/plain;charset=utf-8") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type })); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Rate with its denominator, or the honest words. Never a bare %. */
export const RateCell = ({ r, unit = "cold sends" }: { r: any; unit?: string }) => !r
  ? <span className="notmeasured">Not measured</span>
  : <span>{r.value == null ? <span className="notmeasured">Not a rate yet</span> : <b>{pc(r.value)}</b>}
      <div className="li-m">{nfmt(r.numerator)} of {nfmt(r.denominator)} {unit}{r.note ? ` — ${r.note}` : ""}</div></span>;

/** DMARC policy values arrive from other people's XML; only known words render. */
export const dmarcPolicy = (v: any) => {
  const m = String(v ?? "").match(/\b(none|quarantine|reject)\b/i);
  return m ? `p=${m[1].toLowerCase()}` : "policy unclear";
};

const SLA: Record<string, [string, string]> = {
  inside_5_min: ["Under 5 min — go", "ok"], same_morning: ["Same morning", "warn"],
  waiting_too_long: ["Waiting too long", "bad"],
};
export const SlaPill = ({ s }: any) => !s ? null
  : <span className={`pill ${(SLA[s.state] ?? ["", ""])[1]}`} title={s.stretchNote}>
      {(SLA[s.state] ?? [label(s.state)])[0]} · {num(s.ageMinutes) < 120 ? `${nfmt(s.ageMinutes)}m` : `${Math.round(num(s.ageMinutes) / 60)}h`}</span>;
