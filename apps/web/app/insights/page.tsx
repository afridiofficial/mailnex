"use client";
// Learning, rendered honestly. At solo scale the most useful sentence this
// page can say for months is "not enough data — here is exactly how much
// more, and what to do meanwhile". So that is the hero, designed, not an
// empty chart with an apology. No leaderboard: every rate carries its n,
// its interval and its state, and a winner needs 200+ sends, 10+ outcomes
// on both sides and >=95% posterior probability.
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, num, nfmt, label, Shell, Loading, ErrBox } from "../ui";
import { Estimate, Interval, StatePill, DemoNote, pc } from "../wave6";

const DIMS: [string, string, string][] = [
  ["angle", "Angle", ""], ["subjectStyle", "Subject", ""],
  ["variant", "A/B", ""],
  ["step", "Email step", ""],
  ["painPoint", "Problem found", ""],
  ["niche", "Niche", ""], ["country", "Country", "US vs UK"],
  ["scoreBand", "Fit score", ""], ["mailbox", "Mailbox", ""],
  ["sendHour", "Send hour", "their time"], ["campaign", "Campaign", ""],
  ["offer", "Offer", ""],
];

export default function Insights() {
  const [d, setD] = useState<any>(undefined); const [err, setErr] = useState("");
  const [days, setDays] = useState(90); const [dim, setDim] = useState("angle");
  const [campaigns, setCampaigns] = useState<any[]>([]); const [camp, setCamp] = useState("");
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async (n = days) => {
    const r = await api(`/api/learning/insights?days=${n}`);
    if (r.ok) { setD(r.data); setErr(""); } else { setD(null); setErr(r.error); }
  }, [days]);
  useEffect(() => { load(); api("/api/campaigns").then(r => { if (r.ok) setCampaigns(arr(r.data?.campaigns ?? r.data)); }); }, [load]);

  const sends = num(d?.overall?.sends);
  const th = d?.thresholds ?? {};
  const expl = num(th.exploratory?.minSends, 50), dec = num(th.decisionReady?.minSends, 200);
  const pos = d?.overall?.positive;
  const rows = arr(d?.dimensions?.[dim]);
  const ready = pos?.state === "decision_ready";

  const variants = async () => {
    if (!camp) { setNote("Pick a campaign first."); return; }
    setBusy(true); setNote("");
    const r = await post(`/api/learning/campaigns/${encodeURIComponent(camp)}/variants`, {});
    setBusy(false);
    setNote(r.ok ? `A/B assigned: ${nfmt(r.data.created)} new, ${nfmt(r.data.total)} total`
      + `${r.data.balance ? ` (A ${nfmt(r.data.balance.A)} · B ${nfmt(r.data.balance.B)})` : ""}. `
      + `${r.data.note ?? "Same person = same side, always."}`
      : r.error);
    if (r.ok) load();
  };

  return <Shell active="/insights" title="Insights"
    sub="What works — only when data is enough.">
    {d === undefined && <Loading what="insights" />}
    <ErrBox error={err} onRetry={() => load()} />
    {d && <>
      <div className="quick no-print">
        <span className="seg" role="group" aria-label="Time window">
          {[30, 90, 180, 365].map(n => <button key={n} aria-pressed={days === n}
            onClick={() => { setDays(n); load(n); }}>{n} days</button>)}
        </span>
        <a className="btn" href="/agent?new=1&ask=What%20is%20working%3F">Ask agent</a>
        <a className="btn quiet" href="/reports">Reports</a>
        <span className="stamp">{nfmt(sends)} sends · demo ≠ performance</span>
      </div>

      <section className="hero" aria-label="The honest verdict">
        <div className="eyebrow"><span className="node-sq" aria-hidden="true" /> Verdict</div>
        <p className="verdict">{ready ? "Enough data to decide. Carefully."
          : sends === 0 ? "Nothing sent yet."
          : "Not enough data yet."}</p>
        <p className="plain">{d.whatIsWorking}</p>
        <div className="cols cols-1-1" style={{ marginTop: 20 }}>
          <div>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>First look</b><span className="mono sub small">{nfmt(sends)} / {nfmt(expl)} sends · {nfmt(pos?.outcomes)} / {nfmt(th.exploratory?.minOutcomes ?? 3)} positives</span></div>
            <div className="progress blue" style={{ margin: "8px 0 6px" }}><i style={{ width: `${Math.min(100, (sends / expl) * 100)}%` }} /></div>
            <p className="sub small" style={{ margin: 0, lineHeight: 1.65 }}>
              {sends >= expl ? "Volume reached."
                : <><b style={{ color: "var(--text)" }}>{nfmt(expl - sends)} more cold sends</b> for a first look.</>}</p>
          </div>
          <div>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>Real decision</b><span className="mono sub small">{nfmt(sends)} / {nfmt(dec)} sends · {nfmt(pos?.outcomes)} / {nfmt(th.decisionReady?.minOutcomes ?? 10)} positives</span></div>
            <div className="progress" style={{ margin: "8px 0 6px" }}><i style={{ width: `${Math.min(100, (sends / dec) * 100)}%` }} /></div>
            <p className="sub small" style={{ margin: 0, lineHeight: 1.65 }}>
              {sends >= dec ? "Volume reached. Winner needs 10+ outcomes/side + 95% certainty."
                : <><b style={{ color: "var(--text)" }}>{nfmt(dec - sends)} more</b> per side + 10 outcomes each. Weeks, not days.</>}</p>
          </div>
        </div>
        <DemoNote>{d.demo ? d.demoNote : ""}</DemoNote>
      </section>

      <h3>Key numbers</h3>
      <div className="cols cols-3" style={{ marginTop: 0 }}>
        <Estimate title="Replies" e={d.overall?.reply} />
        <Estimate title="Positive replies" e={d.overall?.positive} />
        <Estimate title="Calls booked" e={d.overall?.booked} />
      </div>
      <p className="sub small" style={{ maxWidth: 860, lineHeight: 1.7, marginTop: 12 }}>
        <b>Shrunk</b> = pulled down for small samples. <b>90% interval</b> = likely range. Wide range = send more, don't rewrite. {th.note}
      </p>

      <h3>Breakdown</h3>
      <div className="tabs no-print" role="group" aria-label="Dimension">
        {DIMS.map(([k, t]) => <button type="button" key={k} aria-pressed={dim === k} aria-current={dim === k || undefined}
          style={dim === k ? { borderColor: "var(--violet)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
          onClick={() => setDim(k)}>{t}</button>)}
      </div>
      <section className="card" style={{ marginTop: 12 }} aria-label={`${label(dim)} breakdown`}>
        <div className="panel-head"><h3>{DIMS.find(x => x[0] === dim)?.[1]}</h3>
          <span className="sub">{DIMS.find(x => x[0] === dim)?.[2]} · sorted by sends</span></div>
        {rows.length === 0
          ? <p className="sub" style={{ margin: 0, maxWidth: 700, lineHeight: 1.7 }}>No sends tagged yet. Fills during pilot.</p>
          : <div className="tablewrap"><table>
              <thead><tr><th>{DIMS.find(x => x[0] === dim)?.[1]}</th><th>Sends</th><th>Positive (shrunk)</th>
                <th>Reply</th><th>Booked</th><th>Bounce / unsub.</th><th>State</th></tr></thead>
              <tbody>{[...rows].sort((a: any, b: any) => num(b.sends) - num(a.sends)).map((r: any, i: number) => <tr key={i}>
                <td><span className="li-t">{/^[0-9a-f-]{30,}$/i.test(String(r.key)) ? "Campaign" : label(r.key)}</span>
                  <div className="li-m">{r.positive?.plain}</div></td>
                <td className="mono">{nfmt(r.sends)}</td>
                <td style={{ minWidth: 230 }}><b>{pc(r.positive?.shrunkRate)}</b> <span className="sub small">shrunk · raw {r.positive?.rawRate == null ? "—" : pc(r.positive.rawRate)} · {nfmt(r.positive?.outcomes)} of {nfmt(r.positive?.n)}</span>
                  <Interval e={r.positive} /></td>
                <td className="mono" style={{ whiteSpace: "nowrap" }}>{pc(r.reply?.shrunkRate)}<div className="li-m">{nfmt(r.reply?.outcomes)} of {nfmt(r.reply?.n)}</div></td>
                <td className="mono" style={{ whiteSpace: "nowrap" }}>{pc(r.booked?.shrunkRate)}<div className="li-m">{nfmt(r.booked?.outcomes)} of {nfmt(r.booked?.n)}</div></td>
                <td className="mono" style={{ whiteSpace: "nowrap" }}>{nfmt(r.bounce?.outcomes)} / {nfmt(r.unsubscribe?.outcomes)}<div className="li-m">counts</div></td>
                <td><StatePill s={r.positive?.state} /></td></tr>)}</tbody>
            </table></div>}
      </section>

      <div className="cols cols-1-1">
        <section className="card" aria-label="A B variants">
          <div className="panel-head"><h3>A/B test</h3><span className="sub">nobody switches sides</span></div>
          {d.variantComparison
            ? <><p style={{ lineHeight: 1.7 }}>{typeof d.variantComparison === "string" ? d.variantComparison
                : d.variantComparison.plain ?? d.variantComparison.note ?? "See agent for details."}</p>
                {d.variantComparison.winner
                  ? <span className="pill ok">Winner: {String(d.variantComparison.winner)} (≥95% sure)</span>
                  : <span className="pill warn">No winner yet</span>}</>
            : <p className="sub" style={{ marginTop: 0 }}><b style={{ color: "var(--text)" }}>No winner yet.</b> Needs 200+ sends + 10 outcomes each side + 95% certainty.</p>}
          <div className="form" style={{ marginTop: 14 }}>
            <label className="field">Campaign
              <select className="input" value={camp} onChange={e => setCamp(e.target.value)}>
                <option value="">Choose…</option>
                {campaigns.map((c: any) => <option key={c.id} value={c.id}>{c.name} — {label(c.status)}</option>)}
              </select>
              <small>Stable: same person, same side.</small></label>
            <div className="row"><button className="btn primary" disabled={busy || !camp} onClick={variants}>
              {busy ? "Assigning…" : "Assign A/B"}</button></div>
            {note && <p className="sub small" role="status" style={{ margin: 0, lineHeight: 1.65 }}>{note}</p>}
          </div>
        </section>
        <section className="card" aria-label="What would change this">
          <div className="panel-head"><h3>What helps</h3></div>
          <ul className="trace" style={{ marginTop: 0 }}>
            <li><b>Clean volume.</b> {sends < expl ? `${nfmt(expl - sends)} more sends to first look. ` : ""}Good lists only.</li>
            <li><b>Replies, not opens.</b> Opens are mostly machines.</li>
            <li><b>One change at a time.</b></li>
            <li><b>Answer positives fast.</b> <a href="/replies">Replies</a></li>
            <li><b>Time.</b> Estimates start sceptical ({d.priors?.positive?.label}).</li>
          </ul>
          {d.attribution && <p className="sub small" style={{ lineHeight: 1.65, marginTop: 12 }}>
            Credit: {typeof d.attribution === "string" ? d.attribution : d.attribution.note ?? "first email in thread. Unknown stays unknown."}</p>}
        </section>
      </div>
    </>}
  </Shell>;
}
