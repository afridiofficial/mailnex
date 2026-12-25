"use client";
// MailNex dashboard — all stats, one screen, no invented numbers.
// Source: GET /api/dashboard/summary (one contract, see docs/DESIGN.md) plus
// GET /api/analytics/series?days=14|28 for the main chart. Defensive by
// design: a missing field renders "not recorded / not measured" with its
// denominator, never a fake 0 or 0%. If the summary endpoint is not up yet
// (parallel backend work), we fall back to /api/stats + /api/analytics and
// SAY so at the top instead of silently showing a thinner dashboard.
// Demo residue is real test history: labelled demo, never hidden.
import React, { useCallback, useEffect, useState } from "react";
import Controls from "./Controls";
import { TrackingSummary } from "./Tracking";
import { SetupBanner } from "./wave7";
import { OpsStrip } from "./ops/parts";
import { api, arr, num, has, label, when, readable, nfmt, money, pct, rateText,
  rateHint, ageText, entries, conf, Shell, Loading, ErrBox } from "./ui";

const TZ = "Asia/Dhaka";
const dayLabel = (k: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })
    .format(new Date(k + "T12:00:00Z"));

/* ---------------- small, shared dashboard pieces ---------------- */
const Panel = ({ id, title, sub, href, hrefText, children, style, fold }: any) => fold ? (
  <details className="card panel-fold" id={id} style={style}>
    <summary><h3>{title}</h3>{sub ? <span className="sub">{sub}</span> : null}
      <span className="fold-hint" aria-hidden="true">Show</span></summary>
    <div className="fold-body">
      {href ? <p style={{ margin: "0 0 12px" }}><a href={href}>{hrefText ?? "Open"}</a></p> : null}
      {children}
    </div>
  </details>
) : (
  <section className="card" id={id} style={style}>
    <div className="panel-head"><h3>{title}</h3>
      {sub ? <span className="sub">{sub}</span> : null}
      {href ? <a href={href}>{hrefText ?? "Open"}</a> : null}</div>
    {children}
  </section>
);
const None = ({ children }: any) => <p className="sub" style={{ margin: 0 }}>{children}</p>;
const Mini = ({ k, v, h, txt }: any) => (
  <div className="mini"><div className="k">{k}</div>
    <div className={`v${txt || (typeof v === "string" && v.length > 9) ? " txt" : ""}`}>{v ?? "—"}</div>
    {h ? <div className="h">{h}</div> : null}</div>
);
const Minis = ({ children }: any) => <div className="minis">{children}</div>;

/** Label/count bars. Counts first; bar is only a shape. */
function Bars({ rows, colour = "violet", empty, limit = 8, keepOrder, stacked }: any) {
  const r = (keepOrder && Array.isArray(rows)
    ? rows.map((x: any) => ({ label: String(x.label ?? x.key ?? ""), count: has(x.count) ? Number(x.count) : null }))
    : entries(rows)).slice(0, limit);
  if (!r.length) return <None>{empty}</None>;
  const max = Math.max(1, ...r.map((x: any) => x.count ?? 0));
  return <div className="bars">{r.map((x: any, i: number) => (
    <div className={`brow${stacked ? " stacked" : ""}`} key={x.label + i}>
      <span className="bl">{/^[A-Z]{2,3}$/.test(x.label) || x.label.includes(" ") ? x.label : label(x.label)}</span>
      <span className={`bar ${colour}`} style={{ display: "block" }}>
        <i style={{ width: `${x.count ? Math.max(3, Math.round((x.count / max) * 100)) : 0}%` }} /></span>
      <span className="n">{x.count === null ? "—" : nfmt(x.count)}</span>
    </div>))}</div>;
}
const pillFor = (s: any) => {
  const t = String(s ?? "").toLowerCase();
  return /healthy|active|confirmed|ok|won|valid|positive|booked|running|up/.test(t) ? "ok"
    : /burn|fail|dead|disconnect|invalid|complaint|lost|no_show|down|error/.test(t) ? "bad"
    : /warm|rest|pause|risk|catch|pending|waiting|slow/.test(t) ? "warn" : "";
};
const Pill = ({ v }: any) => v === null || v === undefined || v === ""
  ? <span className="muted">—</span> : <span className={`pill ${pillFor(v)}`}>{label(v)}</span>;
const svc = (v: any) => v === true ? "Up" : v === false ? "Down"
  : v && typeof v === "object" ? readable(v.status ?? v.ok ?? v) : typeof v === "string" && v ? label(v) : "Not checked";

/* ---------------- the one main chart ---------------- */
function ActivityChart({ series, days, demo }: { series: any[]; days: number; demo: boolean }) {
  const rows = series;
  // Cold + follow-up is the outreach number (messages.kind, migration 0003).
  // Booking/test mail used to inflate "sent" — it is counted in the line
  // above the chart, never drawn as outreach.
  const a = rows.map((r) => num(r.coldSent ?? r.sent)), b = rows.map((r) => num(r.replies));
  const total = [...a, ...b].reduce((s, n) => s + n, 0);
  if (!rows.length || !total) return (
    <div className="empty card" style={{ marginTop: 0 }}>
      <b>No sends or replies in the last {days} days</b>
      <p className="sub" style={{ margin: "6px 0 0" }}>Upload a list to start. No sample data.</p>
    </div>);
  const max = Math.max(4, ...a, ...b);
  const W = 820, H = 262, L = 36, R = 12, T = 32, B = 36;
  const iw = W - L - R, ih = H - T - B, slot = iw / rows.length;
  const y = (v: number) => T + ih - (v / max) * ih;
  const ticks = [...new Set([0, Math.ceil(max / 2), max])];
  const lastSent = a.map((v, i) => (v ? i : -1)).filter((i) => i >= 0).pop();
  return (<>
    <div style={{ overflowX: "auto" }}><svg className="chart" style={{ minWidth: 560 }} viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Cold sends and replies, last ${days} Dhaka days. ${a.reduce((s, n) => s + n, 0)} cold sent, ${b.reduce((s, n) => s + n, 0)} replies.`}>
      {ticks.map((t) => (<g key={t}>
        <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" />
        <text x={L - 8} y={y(t) + 3.5} textAnchor="end">{t}</text></g>))}
      {rows.map((r, i) => {
        const cx = L + slot * i + slot / 2, w = Math.min(13, slot / 3.4);
        const today = i === rows.length - 1;
        return (<g key={String(r.date ?? i)}>
          {today && <rect x={L + slot * i + 2} y={T - 8} width={slot - 4} height={ih + 8} rx="6" fill="var(--accent-soft)" />}
          {a[i] > 0 && <rect x={cx - w - 1.5} y={y(a[i])} width={w} height={T + ih - y(a[i])} rx="3" fill="var(--violet)" />}
          {b[i] > 0 && <rect x={cx + 1.5} y={y(b[i])} width={w} height={T + ih - y(b[i])} rx="3" fill="var(--blue)" />}
          {/* the Nexus node: latest day that actually sent — the next step, not decoration */}
          {i === lastSent && <rect x={cx - w / 2 - 5.5} y={y(a[i]) - 16} width="8" height="8" rx="1" fill="var(--teal)" />}
          {a[i] > 0 && <text x={cx - w / 2 - 1.5} y={y(a[i]) - (i === lastSent ? 22 : 6)} textAnchor="middle">{a[i]}</text>}
          {b[i] > 0 && <text x={cx + w / 2 + 1.5} y={y(b[i]) - 6} textAnchor="middle">{b[i]}</text>}
          {(today || i % (days > 14 ? 4 : 2) === 1) &&
            <text x={cx} y={H - 12} textAnchor="middle">{today ? "today" : dayLabel(String(r.date))}</text>}
        </g>);
      })}
    </svg></div>
    <div className="legend" style={{ marginTop: 8 }}>
      <span><span className="sw" style={{ background: "var(--violet)" }} />Sent{demo ? " (demo)" : ""}</span>
      <span><span className="sw" style={{ background: "var(--blue)" }} />Replies</span>
      <span className="muted">Dhaka days</span>
    </div>
  </>);
}

/* Fallback only while /api/dashboard/summary is missing: real old endpoints,
   clearly flagged. Sections with no source stay empty and say why. */
async function fallback() {
  const [s, a] = await Promise.all([api("/api/stats"), api("/api/analytics")]);
  if (!s.ok && !a.ok) return null;
  const f = a.data?.funnel ?? {}, st = s.data ?? {};
  return { _partial: true, demoMode: true, externalSending: false,
    kpis: { prospects: st.leads ?? f.leads, brands: st.companies, sentTotal: f.sent,
      replies: f.replied, positive: f.positive, callsBooked: f.booked, won: f.won,
      reviewWaiting: st.draftsPending, suppressed: st.suppressions,
      replyRate: { value: num(f.sent) ? num(f.replied) / num(f.sent) : null, numerator: f.replied, denominator: f.sent } },
    funnel: [["prospects", "People", f.leads], ["audited", "Checked", f.audited], ["queued", "Queued", f.queued],
      ["sent", "Sent", f.sent], ["replied", "Replied", f.replied], ["positive", "Positive", f.positive],
      ["booked", "Calls booked", f.booked], ["won", "Won", f.won]]
      .map(([key, l, count]) => ({ key, label: l, count, conversionFromPrevious: null })),
    deliverability: a.data?.deliverability ?? {}, needsYou: [] };
}

export default function Dashboard() {
  const [d, setD] = useState<any>(undefined);
  const [err, setErr] = useState("");
  const [days, setDays] = useState(14);
  const [series, setSeries] = useState<any[] | null>(null);

  const load = useCallback(async () => {
    setErr("");
    const r = await api("/api/dashboard/summary");
    if (r.ok && r.data) { setD(r.data); return; }
    const f = r.status === 404 || r.status === 0 ? await fallback().catch(() => null) : null;
    if (f) { setD(f); return; }
    setD(null); setErr(r.error);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setSeries(null);
    api(`/api/analytics/series?days=${days}`).then((r) => setSeries(r.ok ? arr(r.data?.series ?? r.data) : []));
  }, [days]);

  const title = new Intl.DateTimeFormat("en-GB",
    { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const k = d?.kpis ?? {}, del = d?.deliverability ?? {}, leads = d?.leads ?? {},
    ai = d?.auditAi ?? {}, camp = d?.campaigns ?? {}, boxes = d?.mailboxes ?? {},
    inbox = d?.inbox ?? {}, bp = d?.bookingPipeline ?? {}, sys = d?.system ?? {};
  const demo = d?.demoMode !== false, cur = k.currency ?? "USD";
  const funnel = arr(d?.funnel), fmax = Math.max(1, ...funnel.map((x: any) => num(x.count)));
  const cap = del.caps ?? {}, capacity = del.capacity ?? {};
  const ver = leads.verification ?? {};
  const kpi = (t: string, v: any, hint?: string, lead = false) => (
    <div className="kpi" key={t}><div className="k">{lead && <span className="node" aria-hidden="true" />}{t}</div>
      <div className={`stat-v${lead ? " lead" : ""}${typeof v === "string" && v.length > 8 ? " sm" : ""}${/Not (measured|enough|recorded)/.test(String(v)) ? " notmeasured" : ""}`}>{v ?? "—"}</div>
      {hint ? <div className="hint">{hint}</div> : null}</div>);

  return (
    <Shell active="/" title={title} sub={demo
      ? "Demo — test data only. External sending off."
      : d?.externalSending ? "External sending is on." : "External sending is off."}>
      {/* Only a firing critical earns space here; warnings live in Ops and
          the morning brief, so this strip still means something. */}
      <OpsStrip />
      <SetupBanner />
      {d === undefined && <Loading what="numbers" />}
      <ErrBox error={err} onRetry={load} />
      {d && (<>
        {d._partial && <div className="card" style={{ marginBottom: 12, borderColor: "#EAD9AE", background: "var(--warn-bg)" }}>
          <p style={{ margin: 0 }}><b>Some numbers are missing.</b> <span className="sub">The main
          summary did not answer. Missing parts say so — no fake zeroes.</span></p></div>}

        <div className="quick">
          <a className="btn primary" href="/agent">Ask agent</a>
          <a className="btn" href="/upload">Upload list</a>
          <a className="btn" href="/review">Review drafts{num(k.reviewWaiting) ? ` · ${nfmt(k.reviewWaiting)}` : ""}</a>
          <a className="btn" href="/inbox">Open inbox{num(inbox.unread) ? ` · ${nfmt(inbox.unread)} new` : ""}</a>
          <button className="btn quiet" onClick={load}>Refresh</button>
          <span className="stamp">{d.generatedAt ? when(d.generatedAt) : "Just now"} Dhaka
            {" · "}{d.paused ? "Paused" : label(d.automationMode ?? "autopilot")}
            {" · "}{d.externalSending ? "Sending on" : "Sending off"}</span>
        </div>

        <div id="overview" className="anchor">
          <div className="ledger">
            {kpi("Sent today", has(k.coldSentToday ?? k.sentToday) ? nfmt(k.coldSentToday ?? k.sentToday) : "—",
              has(cap.limit) ? `of ${nfmt(cap.limit)} max today` : "Dhaka day")}
            {kpi("Replies", nfmt(k.replies))}
            {kpi("Reply rate", rateText(k.replyRate), rateHint(k.replyRate))}
            {kpi("Positive", nfmt(k.positive), "Interested")}
            {kpi("Calls booked", nfmt(k.callsBooked), undefined, true)}
            {kpi("Review drafts", nfmt(k.reviewWaiting),
              num(k.reviewWaiting) ? "Waiting for you" : "Clear")}
          </div>
          <details className="more-numbers">
            <summary>More numbers</summary>
            <div className="ledger">
              {kpi("People", nfmt(k.prospects), `${nfmt(k.brands)} brands`)}
              {kpi("Brands", nfmt(k.brands))}
              {kpi("Sent total", nfmt(k.coldSentTotal ?? k.sentTotal),
                k.sentByKind
                  ? `cold ${nfmt(k.sentByKind.cold)} + follow-up ${nfmt(k.sentByKind.followup)} · booking ${nfmt(k.sentByKind.booking)}, test ${nfmt(k.sentByKind.test)} apart${demo ? " · demo" : ""}`
                  : demo ? "Demo — test data" : "All time")}
              {kpi("Open deals value", num(k.pipelineValueCents) ? money(k.pipelineValueCents, cur) : "Not recorded",
                num(k.pipelineValueCents) ? undefined : "No value entered")}
              {kpi("Won", nfmt(k.won), "Clients")}
              {kpi("Do not email", nfmt(k.suppressed), "Never emailed")}
            </div>
          </details>
        </div>

        <div className="cols cols-1-2">
          <Panel title="Needs you" sub="Oldest first" href="/today" hrefText="Open today">
            {arr(d.needsYou).length ? <div className="list">
              {arr(d.needsYou).map((x: any, i: number) => (
                <a key={i} href={x.href ?? "/today"}>
                  <span className={`sev ${String(x.severity ?? "").toLowerCase()}`} aria-hidden="true" />
                  <span style={{ minWidth: 0 }}><span className="li-t">{x.title ?? label(x.kind)}</span>
                    <div className="li-m">{[x.kind && label(x.kind), x.detail].filter(Boolean).join(" · ")}</div></span>
                  {has(x.ageHours) && <span className={`li-n age${num(x.ageHours) >= 24 ? " old" : ""}`}>{ageText(x.ageHours)}</span>}
                </a>))}
            </div> : <None>Nothing waiting. You are clear.</None>}
          </Panel>
        <Panel title="Sends and replies" sub={`Last ${days} days`}
            href="/analytics" hrefText="Open numbers">
            <div className="row" style={{ margin: "-4px 0 12px" }}>
              <span className="seg" role="group" aria-label="Chart range">
                {[14, 28].map((n) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n} days</button>)}
              </span>
              {series && <span className="sub small">
                {nfmt(series.reduce((s, r) => s + num(r.coldSent ?? r.sent), 0))} sent ·{" "}
                {nfmt(series.reduce((s, r) => s + num(r.replies), 0))} replies ·{" "}
                {nfmt(series.reduce((s, r) => s + num(r.positive), 0))} positive ·{" "}
                {nfmt(series.reduce((s, r) => s + num(r.booked), 0))} booked ·{" "}
                {nfmt(series.reduce((s, r) => s + num(r.blocked), 0))} blocked ·{" "}
                {nfmt(series.reduce((s, r) => s + num(r.draftsCreated), 0))} drafts</span>}
            </div>
            {series === null ? <Loading what="the chart" /> : <ActivityChart series={series} days={days} demo={demo} />}
          </Panel>

        </div>

        {arr(d.notes).length > 0 && <p className="sub small" style={{ margin: "10px 2px 0" }}>
          {arr(d.notes).filter((n: any) => /sent includes|real database/i.test(String(n))).join(" ")}</p>}
        <Controls paused={!!d.paused} mode={d.automationMode ?? "autopilot"} />

        {d.offers?.default && <Panel title="What you are selling"
          sub="Price only after a reply or on the call"
          href="/offers" hrefText="Open offers">
          <div className="minis" style={{ marginTop: 0 }}>
            {[[d.offers.default.name, d.offers.default.priceText ?? "Price not set",
                `${label(d.offers.default.status)} · default${d.offers.default.confirmed ? " · confirmed" : " · unconfirmed"}${d.offers.default.timelineDays ? ` · ${d.offers.default.timelineDays} days` : ""}`],
              [d.offers.upsell?.name ?? "Upsell", d.offers.upsell?.priceText ?? "—",
                d.offers.upsell ? "Offer on the call" : "Add in Offers"],
              [d.offers.carePlan?.name ?? "Care plan", d.offers.carePlan?.priceText ?? "—",
                d.offers.carePlan ? "After the fix" : "Add in Offers"],
              ["Capacity", d.offers.default.capacitySlotsPerMonth != null
                  ? `${d.offers.default.capacitySlotsPerMonth} slots/mo` : "Not set",
                d.offers.default.capacitySlotsPerMonth != null ? "Max per month" : "Set in Offers"],
            ].map(([k, v, h]: any) => <div className="mini" key={k}><div className="k">{k}</div>
              <div className="v txt">{v}</div><div className="h">{h}</div></div>)}
          </div>
          <div className="row" style={{ marginTop: 12, gap: 8 }}>
            <a className="btn" href="/offers">Edit offers</a>
            <a className="btn" href="/pilot">Open pilot</a>
            <span className="sub small">{nfmt(d.offers.total)} offers</span>
          </div>
        </Panel>}

        <div className="cols cols-2-1">
          <Panel fold id="funnel" title="From list to call" sub="All time"
            href="/analytics" hrefText="Open numbers">
            {funnel.length ? <>
              <div className="funnel" style={{ marginTop: 0 }}>
                {funnel.map((x: any, i: number) => {
                  const v = num(x.count), prev = i ? num(funnel[i - 1].count) : 0;
                  const c = x.conversionFromPrevious;
                  const p = pct(c?.value ?? c, c?.denominator ?? (i ? prev : undefined));
                  return (<div key={x.key ?? i}>
                    <span>{x.label ?? label(x.key)}<br />
                      <b style={{ fontSize: 20, fontVariantNumeric: "tabular-nums" }}>{nfmt(v)}</b></span>
                    <span className={`bar ${/book/.test(String(x.key ?? x.label)) ? "violet" : /repl|positive/.test(String(x.key)) ? "blue" : ""}`}
                      style={{ display: "block" }}><i style={{ width: `${v ? Math.max(2, Math.round((v / fmax) * 100)) : 0}%` }} /></span>
                    <small className="sub">{i === 0 ? "start"
                      : p ? `${p} of last step (n=${nfmt(prev)}${prev < 30 ? ", small" : ""})`
                      : v > prev ? "no rate — different counts"
                      : x.note ?? (prev ? "not enough data" : "no data yet")}</small>
                  </div>);
                })}
              </div>
              <p className="sub small" style={{ margin: "12px 0 0" }}>Opens are not here — most are
                Apple or scanners, not people.</p>
            </> : <None>No data yet. <a href="/upload">Upload list</a></None>}
          </Panel>

          <Panel fold id="deliverability" title="Will emails reach inbox?"
            sub={has(del.windowDays) ? `Last ${nfmt(del.windowDays)} days` : "Bounces and blocks"}
            href="/analytics" hrefText="Open numbers">
            <Minis>
              {[["Hard bounces", del.hardBounces], ["Soft bounces", del.softBounces],
                ["Spam complaints", del.complaints], ["Unsubscribes", del.unsubscribes]].map(([t, r]: any) => (
                <Mini key={t} k={t} v={r ? rateText(r) : "Not measured"}
                  h={r ? `${nfmt(r.count)} of ${nfmt(r.denominator)} sent` : "no data yet"} />))}
            </Minis>
            {demo && <p className="sub small" style={{ margin: "10px 0 0" }}>
              Demo never bounces. This proves nothing yet.</p>}
            <h4 className="subh">Today</h4>
            <Minis>
              <Mini k="Sent / max today" v={has(cap.usedToday) || has(cap.limit) ? `${nfmt(cap.usedToday)} / ${nfmt(cap.limit)}` : "—"}
                h={num(cap.limit) ? `${Math.round((num(cap.usedToday) / num(cap.limit)) * 100)}% used` : "no max set"} />
              <Mini k="New people / day" v={nfmt(capacity.newProspectsPerDay)} />
              <Mini k="Follow-ups due" v={nfmt(capacity.followupsDue)} h="sent first" />
            </Minis>
            {num(cap.limit) > 0 &&
              <div className="capbar" aria-hidden="true"><i style={{ width: `${Math.min(100, (num(cap.usedToday) / num(cap.limit)) * 100)}%` }} /></div>}
            {capacity.notes ? <p className="sub small" style={{ margin: "10px 0 0" }}>{readable(capacity.notes)}</p> : null}
            <h4 className="subh">Blocked sends</h4>
            <Bars rows={del.blockedByReason} colour="blue" empty="Nothing blocked." />
          </Panel>
        </div>

        <Panel fold id="tracking" title="Opens and clicks" sub="Last 30 days"
          href="/analytics#tracking" hrefText="Open detail" style={{ marginTop: 12 }}>
          <TrackingSummary t={d.tracking} demo={demo} />
        </Panel>

        <div className="cols cols-2-1">
          <Panel fold id="campaigns" title="Campaigns"
            sub={`${nfmt(camp.active)} on · ${nfmt(camp.paused)} paused`}
            href="/campaigns" hrefText="Open campaigns">
            {arr(camp.rows).length ? <div className="tablewrap"><table>
              <thead><tr><th>Campaign</th><th>People</th><th>Sent</th><th>Replies</th><th>Positive</th><th>Booked</th><th>Bounces</th></tr></thead>
              <tbody>{arr(camp.rows).map((c: any, i: number) => (
                <tr key={c.id ?? i}>
                  <td><span className="li-t">{c.name ?? `Campaign ${i + 1}`}</span><br />
                    <small className="sub"><Pill v={c.status} />{c.mode ? ` ${label(c.mode)}` : ""}
                      {c.trackOpens !== undefined ? <> · opens {c.trackOpens ? "on" : "off"} / clicks {c.trackClicks ? "on" : "off"}</> : null}</small></td>
                  <td>{nfmt(c.prospects)}</td><td>{nfmt(c.sent)}</td><td>{nfmt(c.replies)}</td>
                  <td>{nfmt(c.positive)}</td><td><b>{nfmt(c.booked)}</b></td><td>{nfmt(c.bounces)}</td>
                </tr>))}</tbody></table></div>
              : <None>No campaigns yet. <a href="/campaigns">Preview a campaign</a></None>}
            {camp.attributionNote ? <p className="sub small" style={{ margin: "10px 0 0" }}>{camp.attributionNote}</p> : null}
          </Panel>
          <Panel fold title="Replies by email step" sub="Day 0 · 3 · 7 · 14">
            {arr(camp.stepPerformance).length ? <div className="tablewrap"><table style={{ minWidth: 260 }}>
              <thead><tr><th>Step</th><th>Sent</th><th>Replies</th><th>Reply rate</th></tr></thead>
              <tbody>{arr(camp.stepPerformance).map((s: any, i: number) => (
                <tr key={s.step ?? i}><td style={{ whiteSpace: "nowrap" }}><b>{s.step ?? i + 1}</b> <small className="sub">{num(s.step) > 1 ? "follow-up" : "opener"}</small></td>
                  <td>{nfmt(s.sent)}</td><td>{nfmt(s.replies)}</td>
                  <td>{num(s.sent) >= 30 ? pct(num(s.replies) / num(s.sent), s.sent)
                    : num(s.sent) ? <span className="muted">small n={nfmt(s.sent)}</span> : <span className="muted">not sent</span>}</td></tr>))}
              </tbody></table></div>
              : <None>No sends yet.</None>}
            {camp.stepNote && <p className="sub small" style={{ margin: "10px 0 0" }}>{camp.stepNote}</p>}
          </Panel>
        </div>

        <Panel fold id="mailboxes" title="Mailboxes" style={{ marginTop: 12 }}
          sub={Array.isArray(boxes.domains) ? `${boxes.domains.length} domain${boxes.domains.length === 1 ? "" : "s"}` : has(boxes.domains) ? `${nfmt(boxes.domains)} domains` : "Health and DNS"}
          href="/settings" hrefText="Open settings">
          {arr(boxes.rows).length ? <div className="tablewrap"><table>
            <thead><tr><th>Mailbox</th><th>State</th><th>Health</th><th>Sent / max</th><th>DNS</th></tr></thead>
            <tbody>{arr(boxes.rows).map((m: any, i: number) => (
              <tr key={m.id ?? m.email ?? i}>
                <td><span className="li-t">{m.email}</span>{m.domain && <><br /><small className="sub">{m.domain}</small></>}</td>
                <td><Pill v={m.state ?? m.status} /></td>
                <td>{has(m.healthScore) ? `${nfmt(m.healthScore)}/100` : <span className="muted">not scored</span>}</td>
                <td>{nfmt(m.sentToday)} / {nfmt(m.cap)}
                  {num(m.cap) > 0 && <div className="capbar"><i style={{ width: `${Math.min(100, (num(m.sentToday) / num(m.cap)) * 100)}%` }} /></div>}</td>
                <td><span className="dns">{["spf", "dkim", "dmarc"].map((x) => {
                  const v = m.dns?.[x];
                  return <span key={x} className={v === true ? "ok" : v === false ? "no" : ""}
                    title={`${x.toUpperCase()} ${v === true ? "passing" : v === false ? "failing" : "not checked"}`}>
                    {x.toUpperCase()}{v === true ? " ✓" : v === false ? " ✕" : " ?"}</span>;
                })}</span></td>
              </tr>))}</tbody></table></div>
            : <None>No mailboxes yet. Demo mail goes to Mailpit.</None>}
          {Array.isArray(boxes.domains) && boxes.domains.length > 0 && (
            <p className="sub small" style={{ margin: "10px 0 0" }}>
              Domains: {boxes.domains.map((x: any) => typeof x === "string" ? x
                : `${x.domain ?? x.name}${x.checked === false ? " (DNS never checked)" : ""}`).join(" · ")}
              {boxes.note ? ` — ${boxes.note}` : ""}</p>)}
        </Panel>

        <div className="cols cols-1-1">
          <Panel fold id="leads" title="People and lists"
            href="/prospects" hrefText="Search people">
            <Minis>
              <Mini k="Lists" v={Array.isArray(leads.lists) ? leads.lists.length : nfmt(leads.lists)} />
              <Mini k="Do not email" v={nfmt(leads.suppressions ?? k.suppressed)} />
              <Mini k="Last import" txt
                v={leads.lastImport ? (typeof leads.lastImport === "string" ? when(leads.lastImport)
                  : leads.lastImport.name ?? leads.lastImport.filename ?? when(leads.lastImport.createdAt ?? leads.lastImport.at)) : "None yet"}
                h={leads.lastImport && typeof leads.lastImport === "object"
                  ? [(leads.lastImport.at ?? leads.lastImport.createdAt) && when(leads.lastImport.at ?? leads.lastImport.createdAt),
                     has(leads.lastImport.rowsInserted ?? leads.lastImport.inserted) && `${nfmt(leads.lastImport.rowsInserted ?? leads.lastImport.inserted)} kept`,
                     has(leads.lastImport.rowsTotal ?? leads.lastImport.total) && `of ${nfmt(leads.lastImport.rowsTotal ?? leads.lastImport.total)} rows`]
                    .filter(Boolean).join(" · ") || undefined
                  : "CSV or XLSX"} />
            </Minis>
            <h4 className="subh">Email check</h4>
            <Minis>
              <Mini k="Valid" v={nfmt(ver.valid)} /><Mini k="Risky" v={nfmt(ver.risky)} h="slow" />
              <Mini k="Catch-all" v={nfmt(ver.catchAll)} h="slow" /><Mini k="Invalid" v={nfmt(ver.invalid)} h="never sent" />
              <Mini k="Unchecked" v={nfmt(ver.unchecked)} />
            </Minis>
            {demo && <p className="sub small" style={{ margin: "10px 0 0" }}>Demo check — test data.
              {leads.verificationNote ? ` ${leads.verificationNote}` : ""}</p>}
            <h4 className="subh">Fit score</h4>
            <Bars rows={leads.scoreBands} keepOrder limit={6} empty="No scores yet." />
          </Panel>
          <Panel fold title="Niches and countries" href="/upload" hrefText="Upload list">
            <h4 className="subh" style={{ marginTop: 0 }}>Niches</h4>
            <Bars rows={leads.niches} empty="No niches yet." />
            <h4 className="subh">Countries</h4>
            <Bars rows={leads.countries} colour="blue" empty="No countries yet." />
          </Panel>
        </div>

        <div className="cols cols-2-1">
          <Panel fold id="ai" title="Store checks and AI" href="/review" hrefText="Review drafts">
            <Minis>
              <Mini k="Stores checked" v={nfmt(ai.audits)} />
              <Mini k="Check confidence" v={has(ai.avgConfidence) ? conf(ai.avgConfidence) : "—"} />
              <Mini k="AI runs" v={nfmt(ai.aiRuns)} h={demo ? "demo AI" : undefined} />
              <Mini k="AI cost" v={money(ai.aiCostCents, cur) ?? "—"} h={num(ai.aiCostCents) === 0 ? "demo — no key" : undefined} />
              <Mini k="Draft confidence" v={has(ai.avgDraftConfidence) ? conf(ai.avgDraftConfidence) : "—"} />
              <Mini k="Unsure drafts" v={nfmt(ai.lowConfidenceWaiting)} h="waiting for you" />
              <Mini k="Proof for each claim" v={ai.claimTraceCoverage ? rateText(ai.claimTraceCoverage, "claims") : "Not measured"}
                h={ai.claimTraceCoverage ? rateHint(ai.claimTraceCoverage, "drafts") : "no claims yet"} />
            </Minis>
            {(ai.avgConfidenceNote || ai.aiNote) && <p className="sub small" style={{ margin: "10px 0 0" }}>
              {[ai.avgConfidenceNote, ai.aiNote, has(ai.unscoredWaiting) && num(ai.unscoredWaiting)
                ? `${nfmt(ai.unscoredWaiting)} waiting drafts have no confidence recorded.` : null].filter(Boolean).join(" ")}</p>}
            <h4 className="subh">Drafts</h4>
            <Bars rows={ai.draftsByStatus} colour="blue" keepOrder empty="No drafts yet." />
          </Panel>
          <Panel fold title="Common store problems">
            <Bars rows={ai.commonPainPoints} limit={10} stacked empty="No findings yet." />
          </Panel>
        </div>

        <div className="cols cols-1-1">
          <Panel fold id="inbox" title="Inbox" href="/inbox" hrefText="Open inbox">
            <Minis>
              <Mini k="New replies" v={has(inbox.unread) ? nfmt(inbox.unread) : "Not tracked"}
                h={has(inbox.unread) ? `${nfmt(inbox.unreadThreads)} chats` : undefined} /><Mini k="Chats" v={nfmt(inbox.total)} />
              <Mini k="Positive waiting" v={nfmt(inbox.positiveWaiting)}
                h={has(inbox.oldestPositiveAgeHours) && num(inbox.positiveWaiting)
                  ? `oldest ${ageText(inbox.oldestPositiveAgeHours)}` : undefined} />
              <Mini k="Reply speed" v={has(inbox.speedToReplyHours) ? ageText(inbox.speedToReplyHours) : "Not measured"} />
              <Mini k="Out of office" v={nfmt(inbox.ooo)} h="paused" />
              <Mini k="Wrong person" v={nfmt(inbox.wrongPerson)} />
              <Mini k="Objections" v={nfmt(inbox.objections)} />
            </Minis>
            <h4 className="subh">Reply types</h4>
            <Bars rows={inbox.byClassification} colour="blue" empty="No replies yet." />
          </Panel>

          <Panel fold id="pipeline" title="Calls and deals" href="/pipeline" hrefText="Open deals">
            <Minis>
              <Mini k="Calls this week" v={nfmt(bp.bookingsThisWeek)} />
              <Mini k="No-shows" v={nfmt(bp.noShows)} />
              <Mini k="Tasks due" v={nfmt(bp.tasksDue)} />
              <Mini k="Late" v={nfmt(bp.overdue)} h={num(bp.overdue) ? "do first" : undefined} />
            </Minis>
            <h4 className="subh">Next calls</h4>
            {arr(bp.upcoming).length ? <div className="list">
              {arr(bp.upcoming).slice(0, 5).map((x: any, i: number) => (
                <div key={x.id ?? i}>
                  <span style={{ minWidth: 0 }}><span className="li-t">{x.prospectName ?? x.name ?? "Booked call"}</span>
                    <div className="li-m">{[x.meetingType, x.prospectTimezone && `booked in ${x.prospectTimezone}`, x.status && label(x.status)].filter(Boolean).join(" · ")}</div></span>
                  <span className="li-n">{when(x.startsAt)}</span>
                </div>))}
              {arr(bp.upcoming).length > 5 && <p className="sub small" style={{ margin: "8px 0 0" }}>
                +{arr(bp.upcoming).length - 5} more in <a href="/pipeline">Deals</a>.</p>}
            </div> : <None>No calls booked.</None>}
            <h4 className="subh">Deals</h4>
            {arr(bp.dealsByStage).length ? <div className="bars">
              {arr(bp.dealsByStage).map((s: any, i: number) => (
                <div className="brow" key={i} style={{ gridTemplateColumns: "minmax(96px,160px) minmax(0,1fr) 110px" }}>
                  <span>{label(s.label ?? s.stage ?? s.key)}</span>
                  <span className="bar violet" style={{ display: "block" }}>
                    <i style={{ width: `${num(s.count) ? Math.max(3, (num(s.count) / Math.max(1, ...arr(bp.dealsByStage).map((y: any) => num(y.count)))) * 100) : 0}%` }} /></span>
                  <span className="n">{nfmt(s.count)}{num(s.valueCents) ? ` · ${money(s.valueCents, cur)}` : ""}</span>
                </div>))}
            </div> : <None>No deals yet.</None>}
            {arr(bp.agenda).length > 0 && (<><h4 className="subh">Agenda</h4><div className="list">
              {arr(bp.agenda).slice(0, 6).map((x: any, i: number) => (
                <div key={x.id ?? i}><span style={{ minWidth: 0 }}>
                  <span className="li-t">{x.title ?? x.name ?? label(x.kind ?? "Item")}</span>
                  {x.detail && <div className="li-m">{x.detail}</div>}</span>
                  <span className="li-n">{when(x.at ?? x.startsAt ?? x.dueAt)}</span></div>))}
            </div></>)}
          </Panel>
        </div>

        <div className="cols cols-2-1">
          <Panel fold id="system" title="System" href="/settings" hrefText="Open settings">
            <Minis>
              <Mini k="Database" txt v={svc(sys.services?.db)} />
              <Mini k="Redis" txt v={svc(sys.services?.redis)} />
              <Mini k="Mailpit" txt v={sys.services?.mailpitState === "not_applicable" ? "Not applicable" : svc(sys.services?.mailpit)}
                h={sys.services?.mailpitNote ?? "demo mail"} />
              {sys.transactionalMail && <Mini k="Booking email" txt
                v={sys.transactionalMail.ready ? `${sys.transactionalMail.provider} — ready` : `${sys.transactionalMail.provider ?? "none"} — not ready`}
                h={sys.transactionalMail.ready ? (sys.transactionalMail.note ?? "confirmations only") : (sys.transactionalMail.problem ?? sys.transactionalMail.note ?? "confirmations wait")} />}
              <Mini k="Worker last seen" txt v={sys.workerHeartbeatAt ? when(sys.workerHeartbeatAt) : "Not seen"} />
              <Mini k="Last clean-up" txt v={sys.lastSweeperAt ? when(sys.lastSweeperAt) : "—"} />
              <Mini k="Last health check" txt v={sys.lastHealthCheckAt ? when(sys.lastHealthCheckAt) : "—"} />
              <Mini k="Waiting to send" v={nfmt(sys.outboxPending)} />
              <Mini k="Failed jobs" v={nfmt(sys.deadLetters)} h={num(sys.deadLetters) ? "check these" : undefined} />
              <Mini k="Auto actions today" v={has(sys.automationToday) ? nfmt(sys.automationToday)
                : sys.automationToday ? nfmt(entries(sys.automationToday).reduce((s: number, x: any) => s + (x.count ?? 0), 0)) : "—"} />
            </Minis>
            {sys.automationToday && typeof sys.automationToday === "object" && (<>
              <h4 className="subh">Auto work today</h4>
              <Bars rows={sys.automationToday} colour="blue" empty="Nothing yet today." /></>)}
            <h4 className="subh">Job queues</h4>
            {arr(sys.queues).length ? <div className="tablewrap"><table style={{ minWidth: 380 }}>
              <thead><tr><th>Queue</th><th>Waiting</th><th>Active</th><th>Failed</th></tr></thead>
              <tbody>{arr(sys.queues).map((q: any, i: number) => (
                <tr key={q.name ?? i}><td className="mono" style={{ fontSize: 13 }}>{q.name ?? `queue ${i + 1}`}</td>
                  <td>{nfmt(q.waiting)}</td><td>{nfmt(q.active)}</td>
                  <td>{num(q.failed) ? <b style={{ color: "var(--bad)" }}>{nfmt(q.failed)}</b> : nfmt(q.failed)}</td></tr>))}
              </tbody></table></div>
              : <None>Not measured.</None>}
            {sys.queuesNote && <p className="sub small" style={{ margin: "10px 0 0" }}>{sys.queuesNote}</p>}
          </Panel>
          <Panel fold title="Recent activity" href="/analytics#activity" hrefText="See all">
            {arr(sys.recentActivity).length ? <div className="list">
              {arr(sys.recentActivity).slice(0, 10).map((x: any, i: number) => (
                <div key={i}><span style={{ minWidth: 0 }}>
                  <span className="li-t">{/[._]/.test(String(x.title ?? "")) ? label(x.title) : x.title ?? label(x.kind ?? x.action ?? x.type)}</span>
                  <div className="li-m">{x.detail || "system"}</div></span>
                  <span className="li-n">{when(x.at ?? x.createdAt)}</span></div>))}
            </div> : <None>Nothing yet.</None>}
          </Panel>
        </div>
      </>)}
    </Shell>
  );
}
