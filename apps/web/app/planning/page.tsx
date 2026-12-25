"use client";
// Capacity, forecast and goal — arithmetic on the owner's stated assumptions,
// never a prediction. Prices come from the saved offers ($499 fix, $500
// upsell, $299/mo care); goal progress counts real won deals only.
import { useCallback, useEffect, useState } from "react";
import { api, arr, money, nfmt, Shell, Loading, ErrBox } from "../ui";
import { Note } from "../shared";

export default function Planning() {
  const [d, setD] = useState<any>(undefined);
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await api("/api/planning");
    if (r.ok) { setD(r.data); setF({ ...r.data.planner }); }
    else { setD(null); setErr(r.error); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    setBusy(true); setErr(""); setNote("");
    const r = await api("/api/planning", { method: "PUT", body: JSON.stringify({
      hoursPerClient: Number(f.hoursPerClient), hoursAvailablePerMonth: Number(f.hoursAvailablePerMonth),
      clientsPerMonth: Number(f.clientsPerMonth), careAttachPct: Number(f.careAttachPct),
      upsellAttachPct: Number(f.upsellAttachPct), forecastMonths: Number(f.forecastMonths),
      goalClients: Number(f.goalClients), goalDate: f.goalDate || "" }) });
    setBusy(false);
    if (r.ok) { setD(r.data); setF({ ...r.data.planner });
      setNote("Saved. Forecast updated."); }
    else setErr(r.error);
  };
  const num = (k: string, t: string, hint?: string) => (
    <label className="field">{t}<input className="input" inputMode="decimal" value={f?.[k] ?? ""}
      onChange={(e) => setF({ ...f, [k]: e.target.value })} />{hint && <small>{hint}</small>}</label>);
  const goalPct = d && d.goal.clients > 0 ? Math.min(100, (d.goal.wonDeals / d.goal.clients) * 100) : 0;

  return <Shell active="/planning" title="Planning"
    sub="Capacity, forecast, goal. Real won deals only.">
    <ErrBox error={err} onRetry={load} /><Note>{note}</Note>
    {d === undefined && <Loading what="planning" />}
    {d && f && <>
      <div className="kpis" style={{ marginTop: 0 }}>
        {[[d.offer?.name ?? "Default offer", d.offer?.priceText ?? "Not set",
            d.offer?.timelineDays ? `${d.offer.timelineDays} days · price after reply` : "set in Offers"],
          ["Upsell", d.upsell?.priceText ?? "—", d.upsell?.name ?? "link in Offers"],
          ["Care plan", d.carePlan?.priceText ?? "—", d.carePlan?.name ?? "link one in Offers"],
          ["Capacity", d.capacity.clientsByHours != null ? `${d.capacity.clientsByHours} clients/mo` : "—",
            d.capacity.slotsPerMonth != null ? `slots: ${d.capacity.slotsPerMonth}/mo` : "slots not set"],
        ].map(([k, v, h]: any) => <div className="kpi" key={k}><div className="k">{k}</div>
          <div className={`stat-v${String(v).length > 12 ? " sm" : ""}`}>{v}</div><div className="hint">{h}</div></div>)}
      </div>

      <div className="cols cols-1-1">
        <div className="card" style={{ marginTop: 0 }}><div className="form" style={{ marginTop: 0 }}>
          <h4 style={{ margin: 0 }}>Capacity planner</h4>
          <div className="form2">
            {num("hoursPerClient", "Hours / client", "Audit, fix, report.")}
            {num("hoursAvailablePerMonth", "Hours / month")}
            {num("clientsPerMonth", "New clients / month")}
          </div>
          <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}>{d.capacity.note}
            {d.capacity.clientsByHours != null && Number(f.clientsPerMonth) > d.capacity.clientsByHours &&
              <b style={{ color: "var(--warn)" }}> Pace past your hours — 7-day promise breaks.</b>}</p>
          <h4 className="subh">Forecast</h4>
          <div className="form2">
            {num("careAttachPct", "Care %", "$299/mo after fix.")}
            {num("upsellAttachPct", "Upsell %", "$500 agent.")}
            {num("forecastMonths", "Months (1–24)")}
          </div>
          <h4 className="subh">Goal</h4>
          <div className="form2">
            {num("goalClients", "Goal clients")}
            <label className="field">By date<input className="input" type="date" value={f.goalDate ?? ""}
              onChange={(e) => setF({ ...f, goalDate: e.target.value })} /></label>
          </div>
          <div className="row"><button className="btn primary" disabled={busy} onClick={save}>
            {busy ? "Saving…" : "Save"}</button>
            <a className="btn" href="/offers">Offers</a></div>
        </div></div>

        <div>
          <div className="card" style={{ marginTop: 0 }}>
            <h4>Goal tracker</h4>
            <p style={{ marginTop: 0 }}><span className="bigcount">{nfmt(d.goal.wonDeals)}</span>
              <span className="sub"> of {nfmt(d.goal.clients)} clients{d.goal.date ? ` by ${d.goal.date}` : ""}
                {" "}· {nfmt(d.goal.remaining)} to go</span></p>
            <div className="progress" role="img" aria-label={`${d.goal.wonDeals} of ${d.goal.clients} clients`}>
              <i style={{ width: `${goalPct}%` }} /></div>
            <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>{d.goal.wonNote}
              {" "}<a href="/pipeline">Pipeline</a>.</p>
          </div>
          <div className="card">
            <h4>Revenue forecast</h4>
            <p className="sub small" style={{ marginTop: 0, lineHeight: 1.7 }}>
              {nfmt(d.planner.clientsPerMonth)} clients/mo × {d.offer?.priceText ?? "fix price"}
              {" "}+ {d.planner.upsellAttachPct}% × {d.upsell?.priceText ?? "upsell"}
              {" "}+ care {d.planner.careAttachPct}% × {d.carePlan?.priceText ?? "care"}.
              {" "}{d.forecastNote}</p>
            <div className="tablewrap"><table className="forecast-table" style={{ fontSize: 13 }}>
              <thead><tr><th>Month</th><th>Upsell</th><th>Care</th><th>Total</th><th>Total so far</th></tr></thead>
              <tbody>{arr(d.forecast).map((r: any) => <tr key={r.month}>
                <td className="mono">{r.month}</td>
                <td className="mono">{money(r.upsellCents)}</td>
                <td className="mono">{money(r.careCents)}<div className="li-m">{r.careClients} care</div></td>
                <td className="mono" style={{ whiteSpace: "nowrap" }}><b>{money(r.totalCents)}</b></td>
                <td className="mono" style={{ whiteSpace: "nowrap" }}>{money(r.cumulativeCents)}</td></tr>)}</tbody>
            </table></div>
            <p className="sub small" style={{ marginTop: 10 }}>Math, not a promise. See <a href="/insights">Insights</a>.</p>
          </div>
        </div>
      </div>
    </>}
  </Shell>;
}
