"use client";
// Campaigns + the S3-8 preview: exactly who would get what, when (Dhaka,
// UTC and the prospect's own clock), from which mailbox, in which lane —
// and who was skipped, in plain words. Same planSends() the worker runs, so
// preview and reality share logic, not good intentions. Preview sends nothing.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, label, when, readable, nfmt, pct, Shell, Loading, ErrBox, Empty } from "../ui";
import { WhyOpensLie } from "../Tracking";

const utc = (v: any) => v ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric",
  month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(v)) + " UTC" : "—";

export default function Campaigns() {
  const [camps, setCamps] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState("");            // "" = whole scheduler
  const [includeNew, setIncludeNew] = useState(true);
  const [override, setOverride] = useState(false);
  const [plan, setPlan] = useState<any>(undefined);
  const [planErr, setPlanErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [trkBusy, setTrkBusy] = useState("");
  const [trkNote, setTrkNote] = useState<any>(null); const [q,setQ]=useState(""); const [showArchived,setShowArchived]=useState(false);

  const loadCamps = useCallback(async () => {
    const r = await api("/api/campaigns");
    if (r.ok) setCamps(arr(r.data?.campaigns ?? r.data)); else { setCamps([]); setErr(r.error); }
  }, []);
  useEffect(() => { loadCamps(); }, [loadCamps]);

  const flip = async (c: any, k: "trackOpens" | "trackClicks") => {
    const next = !c[k];
    if (next && !window.confirm(
      `Turn ${k === "trackOpens" ? "the open pixel" : "click rewriting"} ON for "${c.name}"?\n\n` +
      (k === "trackOpens"
        ? "Apple/Gmail/scanners inflate opens. We report human-likely separately. Can hurt reaching the inbox. Best for pilot/seed test only."
        : "Links go through a tracking domain. Scanners click too, so clicks are sorted.") +
      "\n\nFuture sends only. Replies/booking never tracked.")) return;
    setTrkBusy(c.id + k); setErr("");
    const r = await patch(`/api/campaigns/${encodeURIComponent(c.id)}/tracking`, { [k]: next });
    setTrkBusy("");
    if (!r.ok) { setErr(r.error); return; }
    setTrkNote({ id: c.id, text: `${k === "trackOpens" ? "Opens" : "Clicks"} ${next ? "on" : "off"} for "${c.name}". ${r.data?.note ?? ""}` });
    await loadCamps();
  };
  const testSend = async (c: any) => {
    setTrkBusy(c.id + "test"); setErr("");
    const r = await post(`/api/campaigns/${encodeURIComponent(c.id)}/test-send`, {});
    setTrkBusy("");
    if (!r.ok) { setErr(r.error); return; }
    // Signed pixel/click URLs come back owner-only; we deliberately do not
    // print tokens on screen — Mailpit is where the test is opened.
    setTrkNote({ id: c.id, mailpit: r.data?.mailpit,
      text: `Demo test sent to ${r.data?.to ?? "a .test address"}. ${r.data?.note ?? ""} Open in Mailpit, load images, click a link, check Analytics.` });
    await loadCamps();
  };

  const preview = useCallback(async (id = pick, fresh = includeNew, ov = override) => {
    setBusy(true); setPlanErr("");
    const q = new URLSearchParams({ includeNew: String(fresh), demoWindowOverride: String(ov) });
    const r = await api(`${id ? `/api/campaigns/${encodeURIComponent(id)}/preview` : "/api/scheduler/preview"}?${q}`);
    setBusy(false);
    if (r.ok) setPlan(r.data); else { setPlan(null); setPlanErr(r.error); }
  }, [pick, includeNew, override]);
  useEffect(() => { preview("", true, false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const planned = arr(plan?.planned), skipped = arr(plan?.skipped), s = plan?.summary ?? {};
  return (
    <Shell active="/campaigns" title="Campaigns"
      sub="4 emails: day 0, 3, 7, 14. Preview sends nothing.">
      <div className="row" style={{margin:"14px 0 4px"}}>
        <a className="btn primary" href="/campaigns/builder">New campaign</a>
        <a className="btn" href="/pilot">Pilot</a>
        <a className="btn quiet" href="/mailboxes">Mailboxes</a>
        <input className="input" style={{maxWidth:280}} placeholder="Search campaigns" value={q} onChange={(e)=>setQ(e.target.value)} />
        <label className="row" style={{gap:6}}><input type="checkbox" checked={showArchived} onChange={(e)=>setShowArchived(e.target.checked)} /> Show archived</label>
      </div>
      <ErrBox error={err} />
      {camps === null && <Loading what="campaigns" />}
      {camps && (camps.length ? (
        <>
        <div className="proof" style={{ margin: "0 0 12px" }}>
          <span className="node-sq" aria-hidden="true" />
          <span><b>Tracking off by default.</b> Opens ≠ reading (Apple/Gmail/scanners). Turn on only for a pilot test, then off.</span>
        </div>
        <div className="tablewrap camp-table"><table>
          <thead><tr><th>Campaign</th><th>Status</th><th>Sent</th><th>Opens (human)</th>
            <th>Clicks (human)</th><th>Tracking</th><th></th></tr></thead>
          <tbody>{[...camps].filter((c:any)=>(showArchived||!c.archivedAt)&&String(c.name).toLowerCase().includes(q.toLowerCase())).sort((a: any, b: any) =>
              num(b.sent) - num(a.sent) || num(b.prospects ?? b.enrolled) - num(a.prospects ?? a.enrolled)
              || String(a.name).localeCompare(String(b.name))).map((c: any) => {
            const t = c.tracking;
            const cell = (on: boolean, tracked: any, human: any, rate: any) => num(tracked)
              ? <>{pct(rate, tracked) ?? "Not measured"}<br /><small className="sub">{nfmt(human)} of {nfmt(tracked)} tracked</small></>
              : <span className="muted">{on ? "Not measured yet" : "Tracking off"}</span>;
            return (
            <tr key={c.id}>
              <td><a className="li-t" href={`/campaigns/builder?id=${c.id}`}>{c.name}</a>{c.archivedAt && <span className="pill" style={{marginLeft:6}}>archived</span>}{c.isPilot && <span className="pill violet" style={{marginLeft:6}}>pilot {c.pilotSize??""}</span>}
                <br /><small className="sub">{nfmt(c.prospects ?? c.enrolled)} prospects · max {c.dailyCap ?? "—"}/day
                  {c.mode ? ` · ${label(c.mode)}` : ""}{c.icp ? ` · ${c.icp}` : ""}</small></td>
              <td><span className={`pill ${/active|running/i.test(String(c.status)) ? "ok" : /pause/i.test(String(c.status)) ? "warn" : ""}`}>{label(c.status)}</span></td>
              <td>{nfmt(c.sent)}<br /><small className="sub">{nfmt(c.replies)} replies · {nfmt(c.booked)} booked</small></td>
              <td>{cell(!!c.trackOpens, t?.trackedOpens, t?.opensUniqueHuman, t?.openRate)}</td>
              <td>{cell(!!c.trackClicks, t?.trackedClicks, t?.clicksUniqueHuman, t?.clickRate)}</td>
              <td><div className="row nowrap" style={{ gap: 6 }}>
                <button className="switch" aria-pressed={!!c.trackOpens} disabled={!!trkBusy}
                  aria-label={`Opens ${c.trackOpens ? "on" : "off"} — open tracking for ${c.name}`}
                  onClick={() => flip(c, "trackOpens")}><i />Opens {c.trackOpens ? "on" : "off"}</button>
                <button className="switch" aria-pressed={!!c.trackClicks} disabled={!!trkBusy}
                  aria-label={`Clicks ${c.trackClicks ? "on" : "off"} — click tracking for ${c.name}`}
                  onClick={() => flip(c, "trackClicks")}><i />Clicks {c.trackClicks ? "on" : "off"}</button>
              </div></td>
              <td style={{ textAlign: "right" }}><div className="row nowrap" style={{ justifyContent: "flex-end", gap: 6 }}>
                <a className="btn quiet" href={`/campaigns/builder?id=${c.id}#checklist`}>Edit</a>
                <button className="btn quiet" disabled={!!trkBusy} onClick={() => testSend(c)}
                  title="Demo test to Mailpit">
                  {trkBusy === c.id + "test" ? "Sending…" : "Test send"}</button>
                <button className={`btn ${pick === c.id ? "primary" : ""}`} disabled={busy}
                  onClick={() => { setPick(c.id); preview(c.id); }}>Preview</button>
              </div></td>
            </tr>); })}</tbody></table></div>
        {trkNote && <div className="card okbox" style={{ marginTop: 12 }} role="status">
          <p style={{ margin: 0 }}>{trkNote.text}
            {trkNote.mailpit ? <> <a href={trkNote.mailpit} target="_blank" rel="noreferrer">Open Mailpit</a>.</> : null}</p>
        </div>}
        <div className="card" style={{ marginTop: 12, paddingTop: 6 }}><WhyOpensLie /></div>
        </>
      ) : <Empty title="No campaigns yet">Add a list to a campaign to start.</Empty>)}

      <h3>{pick ? "Preview" : "Send plan preview"}</h3>
      <div className="card">
        <div className="row" style={{ gap: 16 }}>
          <label className="row" style={{ gap: 7 }}>
            <input type="checkbox" checked={includeNew} onChange={(e) => { setIncludeNew(e.target.checked); preview(pick, e.target.checked, override); }} />
            Include new prospects</label>
          <label className="row" style={{ gap: 7 }}>
            <input type="checkbox" checked={override} onChange={(e) => { setOverride(e.target.checked); preview(pick, includeNew, e.target.checked); }} />
            Ignore send times (demo only)</label>
          {pick && <button className="btn quiet" onClick={() => { setPick(""); preview(""); }}>All campaigns</button>}
          <button className="btn" disabled={busy} onClick={() => preview()}>{busy ? "Planning…" : "Refresh plan"}</button>
        </div>
        <ErrBox error={planErr} onRetry={() => preview()} />
        {plan === undefined && <Loading what="the plan" />}
        {plan && (<>
          <div className="minis" style={{ marginTop: 16 }}>
            {[["Planned", s.planned ?? planned.length], ["Follow-ups", s.followUps],
              ["New", s.newProspects], ["Slow lane", s.slowLane],
              ["Skipped", s.skipped ?? skipped.length]].map(([t, v]: any) => (
              <div className="mini" key={t}><div className="k">{t}</div><div className="v">{nfmt(v)}</div></div>))}
            <div className="mini"><div className="k">Mode</div>
              <div className="v txt">{label(plan.sendingMode ?? "demo")}{plan.demoWindowOverride ? " · windows ignored" : ""}</div>
              <div className="h">demo: no real sending</div></div>
          </div>
          {s.note && <p className="sub small" style={{ margin: "10px 0 0" }}>{readable(s.note)}</p>}
          {s.capacity && <p className="sub small" style={{ margin: "4px 0 0" }}>
            Today: max {nfmt(s.capacity.totalCap)} · {nfmt(s.capacity.followUpReserved)} follow-ups saved · {nfmt(s.capacity.newProspectsToday)} new can start.
            {s.capacity.note ? ` ${s.capacity.note}` : ""}</p>}

          <h4 className="subh">Would send {planned.length ? `· ${planned.length}` : ""}</h4>
          {planned.length ? <div className="tablewrap"><table>
            <thead><tr><th>Who</th><th>What</th><th>Dhaka time</th><th>Their time</th><th>Mailbox</th><th>Lane</th></tr></thead>
            <tbody>{planned.slice(0, 60).map((p: any, i: number) => (
              <tr key={p.idempotencyKey ?? i}>
                <td><span className="li-t">{p.email}</span>{p.timezone && <><br /><small className="sub">{p.timezone}</small></>}</td>
                <td>Step {p.step}{p.isFollowUp ? <small className="sub"> follow-up</small> : <small className="sub"> opener</small>}
                  <br /><small className="sub">{p.subject ?? "no subject yet"}</small></td>
                <td className="mono" style={{ fontSize: 13 }}>{when(p.sendAt)}<br /><small className="sub">{utc(p.sendAt)}</small></td>
                <td><small>{p.sendAtProspectLocal ?? "—"}</small></td>
                <td><small>{p.mailboxEmail ?? "—"}</small></td>
                <td><span className={`pill ${p.lane === "slow" ? "warn" : ""}`}>{label(p.lane ?? "normal")}</span></td>
              </tr>))}</tbody></table>
            {planned.length > 60 && <p className="sub small" style={{ margin: 0, padding: "10px 16px", borderTop: "1px solid var(--line)" }}>
              First 60 of {nfmt(planned.length)}.</p>}
          </div> : <p className="sub" style={{ margin: 0 }}>Nothing to send now. Reasons below.</p>}

          <h4 className="subh">Skipped {skipped.length ? `· ${skipped.length}` : ""}</h4>
          {skipped.length ? <div className="list">
            {skipped.slice(0, 40).map((x: any, i: number) => (
              <div key={i}><span style={{ minWidth: 0 }}>
                <span className="li-t">{x.email}</span>
                <div className="li-m">{x.reason ?? label(x.code)}</div></span>
                <span className="li-n mono" style={{ fontSize: 11 }}>{x.code}</span></div>))}
            {skipped.length > 40 && <p className="sub small">…and {skipped.length - 40} more.</p>}
          </div> : <p className="sub" style={{ margin: 0 }}>Nobody skipped.</p>}
          <div className="gate-line" aria-hidden="true" style={{ margin: "20px 0 10px" }}><s /><i /><u /><i /><s /></div>
          <p className="sub small" style={{ margin: 0 }}>Plan ≠ permission. Final checks run at send time.</p>
        </>)}
      </div>
    </Shell>
  );
}
