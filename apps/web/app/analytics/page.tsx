"use client";
import { useCallback, useEffect, useState } from "react";
import { api, arr, num, has, label, readable, when, nfmt, Shell, Loading, ErrBox, Empty } from "../ui";
import { TrackingSummary, TrackingDayChart, TrackingRows, RecentEvents, Definitions } from "../Tracking";

const STAGES: [string, string, string][] = [
  ["leads", "Prospects", "after cleaning"],
  ["audited", "Audited", "store checked"],
  ["queued", "Queued", "waiting to send"],
  ["sent", "Sent", "demo: Mailpit only"],
  ["replied", "Replied", "any human reply"],
  ["positive", "Positive", "interested"],
  ["booked", "Calls booked", "the goal"],
  ["won", "Won", "clients"],
];

// A rate without its denominator is a story, not a measurement.
function rate(n: number, d: number): string {
  if (!d) return "—";
  if (n > d) return `${n} of ${d} (different counts)`;
  const p = (n / d) * 100;
  const shown = `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)}%`;
  if (d < 30) return `${shown} of ${d} — too small`;
  if (d < 300) return `${shown} of ${d} — early`;
  return `${shown} of n=${d}`;
}

export default function Analytics() {
  const [a, setA] = useState<any>(undefined);
  const [err, setErr] = useState("");
  const [weekly, setWeekly] = useState<any>(undefined);
  const [events, setEvents] = useState<any[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [evTotal, setEvTotal] = useState<number | null>(null);
  const [evNote, setEvNote] = useState("");
  const [trk, setTrk] = useState<any>(undefined);
  const [trkDays, setTrkDays] = useState(30);
  const PAGE = 25;
  const loadEvents = useCallback(async (off: number) => {
    const r = await api(`/api/events?limit=${PAGE}&offset=${off}`);
    if (r.ok) {
      setEvents(arr(r.data?.events ?? r.data?.rows ?? r.data));
      setEvTotal(has(r.data?.total) ? num(r.data.total) : null); setOffset(off); setEvNote("");
      return;
    }
    // Older API: automation log only, no pagination — say so, show it anyway.
    const f = await api("/api/automation/actions");
    setEvents(f.ok ? arr(f.data?.actions ?? f.data).slice(0, PAGE) : []);
    setEvTotal(null); setOffset(0);
    setEvNote("Showing latest activity log.");
  }, []);
  const load = useCallback(async () => {
    setErr("");
    const r = await api("/api/analytics");
    if (!r.ok) { setA(null); setErr(r.error); return; }
    setA(r.data ?? {});
  }, []);
  useEffect(() => { setTrk(undefined);
    api(`/api/analytics/tracking?days=${trkDays}`).then((r) => setTrk(r.ok ? r.data : null));
  }, [trkDays]);
  useEffect(() => { load(); loadEvents(0);
    api("/api/reports/weekly").then((r) => setWeekly(r.ok ? r.data : null));
  }, [load, loadEvents]);

  const f = a?.funnel ?? {};
  const max = Math.max(1, ...STAGES.map(([k]) => num(f[k])));
  const sent = num(f.sent), leads = num(f.leads);
  const campaigns = arr(a?.byCampaign);

  return (
    <Shell active="/analytics" title="Analytics"
      sub="Counts with sample size. Demo numbers prove plumbing, not demand.">
      {a === undefined && <Loading what="analytics" />}
      <ErrBox error={err} onRetry={load} />
      {a && (
        <>
          <div className={`card ${sent < 300 ? "" : "okbox"}`} style={{ marginTop: 0 }}>
            <b style={{ fontSize: 16 }}>
              {leads === 0 ? "No data yet" : sent === 0 ? "Nothing sent yet" : sent < 30 ? "Not enough data"
                : sent < 300 ? "Early — direction only" : "Enough to decide"}
            </b>
            <p className="sub" style={{ marginBottom: 0 }}>
              {leads === 0
                ? "Upload a list to start."
                : sent < 300
                  ? `${sent} sent — too few to judge. Don't rewrite or kill anything yet. Rule: 300 real prospects, no positives → rethink offer/list.`
                  : `${sent} sent (demo = Mailpit, not market proof).`}
            </p>
            {a.note && <p className="sub" style={{ marginBottom: 0 }}>{readable(a.note)}</p>}
          </div>

          <h3>Funnel</h3>
          <div className="card">
            <div className="funnel" style={{ marginTop: 0 }}>
              {STAGES.map(([k, n, hint], i) => {
                const v = num(f[k]);
                const prev = i ? num(f[STAGES[i - 1][0]]) : 0;
                return (
                  <div key={k}>
                    <span>{n}<br /><b style={{ fontSize: 20, fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>{v}</b></span>
                    <span>
                      <span className={`bar${k === "booked" ? " lead" : ""}`} style={{ display: "block" }}><i style={{ width: `${Math.round((v / max) * 100)}%` }} /></span>
                      <small className="sub">{hint}</small>
                    </span>
                    <small className="sub">{i === 0 ? "starting point" : `${rate(v, prev)} of ${STAGES[i - 1][1].toLowerCase()}`}</small>
                  </div>
                );
              })}
            </div>
            <p className="sub small" style={{ marginBottom: 0 }}>
              Read counts, not bar shape. Opens/clicks below: human first, machines named.
            </p>
          </div>

          <h3>Rates</h3>
          <div className="kpis">
            {[["Reply rate", rate(num(f.replied), sent)],
              ["Positive rate", rate(num(f.positive), sent)],
              ["Positive → call", rate(num(f.booked), num(f.positive))],
              ["Call → client", rate(num(f.won), num(f.booked))]].map(([k, v]) => (
              <div className="kpi" key={k}><div className="k">{k}</div><div style={{ fontSize: 15, fontWeight: 500, lineHeight: 1.45, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>{v}</div></div>
            ))}
          </div>
          <p className="sub small">No industry benchmarks — your pilot is the benchmark.</p>

          {a.deliverability && (<>
            <h3>Reach inbox, last {num(a.deliverability.windowDays)} days</h3>
            <div className="kpis">
              {[["Hard bounces", a.deliverability.hardBounces], ["Soft bounces", a.deliverability.softBounces],
                ["Spam complaints", a.deliverability.complaints], ["Unsubscribes", a.deliverability.unsubscribes]].map(([k, r]: any) => (
                <div className="kpi" key={k}><div className="k">{k}</div>
                  <div style={{ fontSize: 15, fontWeight: 500, lineHeight: 1.45, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                    {r?.rate == null ? "Not measured" : `${num(r.count)} of ${num(r.denominator)} sent (${(num(r.rate) * 100).toFixed(1)}%)`}</div>
                  <small className="sub">{r?.note}</small></div>
              ))}
            </div>
            <p className="sub small">{readable(a.deliverability.note)} Stop rule: over 3% hard bounces after 100 sends = pause.</p>
          </>)}

          <h3 id="tracking">Opens &amp; clicks <span className="sub small">human first · off ≠ 0%</span></h3>
          <div className="card">
            <div className="row" style={{ marginBottom: 14 }}>
              <span className="seg" role="group" aria-label="Tracking window">
                {[7, 30, 90].map((n) => <button key={n} aria-pressed={trkDays === n}
                  onClick={() => setTrkDays(n)}>{n} days</button>)}
              </span>
              <span className="sub small">By send day. Demo/replies excluded.</span>
              <a href="/campaigns" style={{ marginLeft: "auto", fontSize: 13 }}>Campaign switches</a>
            </div>
            {trk === undefined ? <Loading what="opens and clicks" />
              : trk === null ? <p className="sub" style={{ margin: 0 }}>No tracking data. Nothing estimated.</p>
              : (<>
                <TrackingSummary t={{ ...trk, summary: trk.tracking }} demo={trk.demo} />
                <h4 className="subh">By day</h4>
                <TrackingDayChart rows={trk.byDay} />
                <div className="cols cols-1-1" style={{ marginTop: 4 }}>
                  <div><TrackingRows title="By campaign" rows={trk.byCampaign}
                    empty="No sends yet." /></div>
                  <div><TrackingRows title="By step" rows={trk.byStep}
                    empty="No sends yet." /></div>
                </div>
                <TrackingRows title="By mailbox" rows={trk.byMailbox}
                  empty="No sends yet." />
                <div className="cols cols-2-1" style={{ marginTop: 4 }}>
                  <div>
                    <h4 className="subh">Recent events</h4>
                    <RecentEvents rows={trk.recentEvents} limit={12} />
                    <p className="sub small" style={{ marginTop: 10 }}>Demo events labelled. Scanner = machine, not lost interest.</p>
                  </div>
                  <div>
                    <h4 className="subh">Definitions</h4>
                    <Definitions d={trk.definitions} />
                    {trk.config?.customDomainNote && <p className="sub small" style={{ marginTop: 12 }}>
                      <b>Before live:</b> {trk.config.customDomainNote}</p>}
                  </div>
                </div>
              </>)}
          </div>

          <h3>By campaign</h3>
          {campaigns.length === 0
            ? <Empty title="No campaigns yet">Needs a few hundred sends each to compare.</Empty>
            : (
              <div className="tablewrap"><table><thead><tr><th>Campaign</th><th>Prospects</th><th>Sent</th><th>Replied</th><th>Positive</th><th>Booked</th><th>Positive rate</th></tr></thead><tbody>
                {campaigns.map((c: any, i: number) => (
                  <tr key={c.id ?? c.campaignId ?? i}>
                    <td>{c.name ?? c.campaignName ?? c.campaign ?? `Campaign ${i + 1}`}
                      {c.status && <><br /><small className="sub">{label(c.status)}</small></>}</td>
                    <td>{num(c.leads ?? c.prospects ?? c.enrolled)}</td><td>{num(c.sent)}</td>
                    <td>{num(c.replied ?? c.replies)}</td><td>{num(c.positive)}</td><td>{num(c.booked ?? c.bookings)}</td>
                    <td><small className="sub">{rate(num(c.positive), num(c.sent))}</small></td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
          {a.byCampaignNote && <p className="sub small">{readable(a.byCampaignNote)}</p>}

          <h3>Weekly report <span className="sub small">draft, not sent</span></h3>
          {weekly === undefined ? <Loading what="report" />
            : weekly ? (
              <div className="card">
                <div className="panel-head"><h3>{weekly.title ?? "Weekly report (draft)"}</h3>
                  <span className="pill warn">Draft</span></div>
                <p className="pre" style={{ margin: 0, maxWidth: 760 }}>
                  {weekly.body ?? arr(weekly.lines).join("\n")}</p>
                {weekly.note && <p className="sub small" style={{ margin: "12px 0 0" }}>{readable(weekly.note)}</p>}
              </div>)
            : <Empty title="No report">Try again later.</Empty>}

          <h3 id="activity">Activity</h3>
          <div className="card">
            {evNote && <p className="sub small">{evNote}</p>}
            {events === null ? <Loading what="activity" />
              : events.length ? (<>
                <div className="list">
                  {events.map((x: any, i: number) => (
                    <div key={x.id ?? offset + i}><span style={{ minWidth: 0 }}>
                      <span className="li-t">{x.title ?? label(x.type ?? x.kind ?? x.action ?? "event")}</span>
                      <div className="li-m">{[x.actor === "owner" ? "You" : x.actor && label(x.actor),
                        x.detail ?? (x.data && readable(x.data) !== "—" ? readable(x.data) : null)].filter(Boolean).join(" · ") || "system"}</div></span>
                      <span className="li-n">{when(x.at ?? x.createdAt)}</span></div>))}
                </div>
                <div className="row" style={{ marginTop: 16 }}>
                  <button className="btn" disabled={offset === 0} onClick={() => loadEvents(Math.max(0, offset - PAGE))}>Newer</button>
                  <button className="btn" disabled={events.length < PAGE || (evTotal !== null && offset + PAGE >= evTotal)}
                    onClick={() => loadEvents(offset + PAGE)}>Older</button>
                  <span className="sub small">{nfmt(offset + 1)}–{nfmt(offset + events.length)}
                    {evTotal !== null ? ` of ${nfmt(evTotal)} events` : ""} · Dhaka time</span>
                </div></>)
              : <p className="sub" style={{ margin: 0 }}>No events yet.</p>}
          </div>
        </>
      )}
    </Shell>
  );
}
