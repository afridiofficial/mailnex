"use client";
// Reports, forecast, exports. Denominators everywhere, partial cost called
// partial, forecasts as ranges with their assumptions attached — the low
// end printed in the same size as the high end, because cash is planned
// on the low end.
import { useCallback, useEffect, useState } from "react";
import { api, arr, num, nfmt, label, Shell, Loading, ErrBox } from "../ui";
import { Estimate, DemoNote, RateCell, pc } from "../wave6";

const COUNTS: [string, string, string][] = [
  ["coldSent", "Cold sends", ""],
  ["otherOutbound", "Other sent", "replies/tests"],
  ["replies", "Replies", "demo: simulated"], ["positives", "Positives", ""],
  ["booked", "Calls booked", ""], ["hardBounces", "Hard bounces", ""],
  ["unsubscribes", "Unsubscribes", "do-not-email, forever"],
  ["complaints", "Complaints", "come to you"],
  ["ooo", "Out of office", "paused"],
  ["draftsWaiting", "Drafts waiting", "in Review"],
  ["openDeals", "Open deals", ""], ["wonDealsTotal", "Won total", ""],
  ["prospectsTotal", "Prospects total", ""], ["suppressionsTotal", "Do not email", "checked every send"],
];
const usd = (v: any) => v == null ? null : `$${Number(v).toFixed(2)}`;

export default function Reports() {
  const [kind, setKind] = useState<"weekly" | "monthly">("monthly");
  const [d, setD] = useState<any>(undefined); const [f, setF] = useState<any>(null);
  const [exports, setExports] = useState<any>(null); const [err, setErr] = useState("");
  const [days, setDays] = useState(30);
  const load = useCallback(async (k = kind, n = days) => {
    const [r, fc, ex] = await Promise.all([api(`/api/reports/period?kind=${k}`),
      api(`/api/reports/forecast?days=${n}`), api("/api/exports")]);
    if (r.ok) { setD(r.data); setErr(""); } else { setD(null); setErr(r.error); }
    setF(fc.ok ? fc.data : null); setExports(ex.ok ? ex.data : null);
  }, [kind, days]);
  useEffect(() => { load(); }, [load]);
  const c = d?.cost ?? {};
  const band = (title: string, r: any, max: number, hint: string) => r && <div className="range" key={title}>
    <span><b>{title}</b><div className="li-m">{hint}</div></span>
    <span className="band" role="img" aria-label={`${title}: between ${nfmt(r.low)} and ${nfmt(r.high)}`}>
      <i style={{ left: `${(num(r.low) / max) * 100}%`, width: `max(8px, ${((num(r.high) - num(r.low)) / max) * 100}%)` }} /></span>
    <span className="mono" style={{ fontSize: 16 }}><b>{nfmt(r.low)}</b> – <b>{nfmt(r.high)}</b></span>
  </div>;

  return <Shell active="/reports" title="Reports"
    sub="What happened, cost, forecast ranges. No promises.">
    {d === undefined && <Loading what="the report" />}
    <ErrBox error={err} onRetry={() => load()} />
    {d && <>
      <div className="quick no-print">
        <span className="seg" role="group" aria-label="Report period">
          {(["weekly", "monthly"] as const).map(k => <button key={k} aria-pressed={kind === k}
            onClick={() => { setKind(k); load(k); }}>{label(k)}</button>)}
        </span>
        <button className="btn" onClick={() => window.print()}>Print / save as PDF</button>
        <a className="btn quiet" href="/agent?new=1&ask=Monthly%20report">Ask agent</a>
        <span className="stamp">{label(d.kind)} · last {nfmt(d.days)} days · {d.timezone ?? "Asia/Dhaka"}</span>
      </div>
      <DemoNote>{d.demo ? d.demoNote : ""}</DemoNote>

      <h3>Counts</h3>
      <div className="ledger">
        {COUNTS.filter(([k]) => d.counts?.[k] !== undefined).map(([k, t, h]) => <div className="kpi" key={k}>
          <div className="k">{t}</div><div className={`stat-v${k === "coldSent" ? " lead" : ""}`}>{nfmt(d.counts[k])}</div>
          {h && <div className="hint">{h}</div>}</div>)}
      </div>

      <div className="cols cols-1-1">
        <section className="card" aria-label="Rates with denominators">
          <div className="panel-head"><h3>Rates</h3><span className="sub">with denominators</span></div>
          <div className="list">
            {[["Reply rate", d.rates?.reply, "cold sends"], ["Positive rate", d.rates?.positive, "cold sends"],
              ["Booked per positive", d.rates?.bookedPerPositive, "positives"], ["Bounce rate", d.rates?.bounce, "cold sends"],
            ].map(([t, r, u]: any) => <div key={t} style={{ display: "grid", gridTemplateColumns: "150px minmax(0,1fr)", gap: 14 }}>
              <span className="li-t">{t}</span><span style={{ minWidth: 0 }}><RateCell r={r} unit={u} /></span></div>)}
          </div>
          <p className="sub small" style={{ lineHeight: 1.65, marginTop: 12 }}>
            More replies than sends? No fake %.</p>
          {arr(d.notMeasured).length > 0 && <><h4 className="subh">Not measured</h4>
            <ul className="trace" style={{ marginTop: 0 }}>{arr(d.notMeasured).map((x: any, i: number) =>
              <li key={i}>{typeof x === "string" ? x : x.label ?? x.note ?? label(x.key)}</li>)}</ul></>}
        </section>

        <section className="card" aria-label="Cost">
          <div className="panel-head"><h3>Cost</h3>
            {c.partial && <span className="pill warn">partial</span>}</div>
          <div className="minis" style={{ marginTop: 0 }}>
            {[["AI cost (est.)", usd(c.aiSpendUsd) ?? "—", `${nfmt(c.aiRuns)} runs`],
              ["Email check cost", c.verificationSpendUsd == null ? "Not measured" : usd(c.verificationSpendUsd),
                `${nfmt(c.verificationChecks)} checks`],
              ["Cost / call", c.costPerCallUsd == null ? "Not measured" : usd(c.costPerCallUsd), "partial"],
              ["Cost / client", c.costPerClientUsd == null ? "Not measured" : usd(c.costPerClientUsd), "your time excluded"],
            ].map(([k, v, h]: any) => <div className="mini" key={k}><div className="k">{k}</div>
              <div className={`v${/Not measured/.test(v) ? " notmeasured" : ""}`}>{v}</div><div className="h">{h}</div></div>)}
          </div>
          <p className="sub small" style={{ lineHeight: 1.7, marginTop: 12 }}>{c.note}</p>
        </section>
      </div>

      <h3>Learning</h3>
      <div className="cols cols-3" style={{ marginTop: 0 }}>
        <Estimate title="Replies" e={d.learning?.reply} />
        <Estimate title="Positive replies" e={d.learning?.positive} />
        <Estimate title="Calls booked" e={d.learning?.booked} />
      </div>

      {f && <><h3>Forecast <span className="sub small">planning bands</span></h3>
      <section className="card" aria-label="Forecast">
        <div className="row no-print" style={{ marginBottom: 6 }}>
          <span className="seg" role="group" aria-label="Forecast window">
            {[30, 60, 90].map(n => <button key={n} aria-pressed={days === n}
              onClick={() => { setDays(n); load(kind, n); }}>Next {n} days</button>)}
          </span>
          <span className="sub small">{nfmt(f.sends)} sends at {nfmt(f.assumptions?.sendablePerDay)}/day{f.demo ? " (demo caps)" : ""}</span>
        </div>
        {band("Replies", f.replies, Math.max(1, num(f.replies?.high)), `${pc(f.assumptions?.replyRate?.low, 0)}–${pc(f.assumptions?.replyRate?.high, 0)} of sends`)}
        {band("Positives", f.positives, Math.max(1, num(f.replies?.high)), `${pc(f.assumptions?.positiveShareOfReplies?.low, 0)}–${pc(f.assumptions?.positiveShareOfReplies?.high, 0)} of replies`)}
        {band("Calls", f.calls, Math.max(1, num(f.replies?.high)), `${pc(f.assumptions?.bookedShareOfPositives?.low, 0)}–${pc(f.assumptions?.bookedShareOfPositives?.high, 0)} of positives`)}
        <div className="proof"><span className="node-sq" aria-hidden="true" />
          <span><b style={{ color: "var(--text)" }}>Based on:</b> {f.assumptions?.basis}</span></div>
        <p className="sub" style={{ lineHeight: 1.7, marginTop: 12, maxWidth: 820 }}>{f.note} {f.capacityNote}</p>
        <p className="sub small" style={{ lineHeight: 1.65 }}>
          No revenue forecast — price × guess = fiction.</p>
      </section></>}

      <h3>Exports</h3>
      <section className="card" aria-label="CSV exports">
        <div className="row">
          {arr(exports?.exports).map((x: any) => <a key={x.kind} className="btn" href={x.path} download>
            {label(x.kind)}.csv</a>)}
        </div>
        <p className="sub small" style={{ lineHeight: 1.7, marginTop: 12, marginBottom: 0, maxWidth: 820 }}>
          {exports?.note ?? "Login only. No secrets in exports."}</p>
      </section>
    </>}
  </Shell>;
}
