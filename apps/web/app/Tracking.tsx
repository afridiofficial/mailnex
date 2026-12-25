"use client";
// Opens/clicks UI, shared by dashboard + analytics so the definitions can
// never drift between pages. Definitions match docs/OPEN-TRACKING-ANALYSIS.md
// §8 and the API (code is source of truth):
//   headline = human-likely unique ÷ tracked sends (sends that actually
//   carried the pixel / rewritten links). Off or nothing tracked = state
//   words ("Tracking off" / "Not measured"), NEVER 0%. Raw is labelled raw.
//   Audit/booking views are stronger signals and exist without a pixel.
//   Demo test proof sits apart and never enters a prospect rate.
import React from "react";
import { arr, num, has, label, when, nfmt, pct } from "./ui";

export const stateWord = (r: any) =>
  r?.state === "tracking_off" ? "Tracking off" : "Not measured";

/** Human-likely headline for one RateBlock, or the honest state word. */
export const rateHeadline = (r: any) =>
  r && r.rate !== null && r.rate !== undefined && num(r.denominator)
    ? pct(r.rate, r.denominator) ?? stateWord(r) : stateWord(r);

export function RateCard({ title, r, noun, extra }: any) {
  if (!r) return (
    <div className="mini"><div className="k">{title}</div><div className="v txt">Not measured</div>
      <div className="h">no data — no number invented</div></div>);
  const measured = r.state === "measured" && num(r.denominator) > 0;
  const machines = Object.entries(r.machine?.byClass ?? {}).filter(([, v]: any) => num(v));
  return (
    <div className="mini">
      <div className="k">{title} · real people</div>
      <div className={`v${measured ? "" : " txt"}`}>{rateHeadline(r)}</div>
      <div className="h">
        {measured ? <>
          <b>{nfmt(r.humanLikely?.unique)}</b> of {nfmt(r.denominator)} tracked
          {num(r.denominator) < 30 ? " — small" : ""}<br />
          {nfmt(r.machine?.unique)} machine opens removed
          {machines.length ? ` (${machines.map(([k, v]: any) => `${label(k).toLowerCase()} ${nfmt(v)}`).join(", ")})` : ""}
          {num(r.unknown) ? <> · {nfmt(r.unknown)} unknown</> : null}<br />
          Raw {pct(r.rawRate, r.denominator) ?? "—"} ({nfmt(r.uniqueRaw)} people, {nfmt(r.total)} total)
          {extra}
        </> : <>{r.state === "tracking_off"
          ? <>Tracking off — {noun} not measured. Not 0%.</>
          : <>Nothing tracked sent yet. Not measured — not 0%.</>}{extra}</>}
      </div>
    </div>);
}

export const classPill = (c: any) =>
  c === "human_likely" ? "ok" : /scanner|too_fast|apple|gmail|proxy|machine/.test(String(c)) ? "warn" : "";
export const eventName = (e: any) => ({
  open: "Email opened", click: `Link clicked${e.linkKind ? ` · ${label(e.linkKind)}` : ""}`,
  audit_view: "Audit page viewed", booking_view: "Booking page viewed",
} as any)[e.type] ?? label(e.type);

export function RecentEvents({ rows, limit = 10 }: any) {
  const r = arr(rows).slice(0, limit);
  if (!r.length) return <p className="sub" style={{ margin: 0 }}>Nothing yet.</p>;
  return <div className="list">{r.map((e: any, i: number) => (
    <div key={e.id ?? i}><span style={{ minWidth: 0 }}>
      <span className="li-t">{eventName(e)}</span>{" "}
      <span className={`pill ${classPill(e.classification)}`}>
        {e.classification === "human_likely" ? "Real person" : `Machine · ${label(e.classification)}`}</span>
      {e.demo ? <span className="pill">test data</span> : null}
      <div className="li-m">{[e.campaignName, e.step ? `step ${e.step}` : null].filter(Boolean).join(" · ")}</div>
    </span><span className="li-n">{when(e.at)} Dhaka</span></div>))}</div>;
}

/** The explainer the owner asked for, in the product — not only in a doc. */
export function WhyOpensLie({ caveats, open }: any) {
  return (
    <details className="explain" {...(open ? { open: true } : {})}>
      <summary>Why opens can lie</summary>
      <div className="explain-body">
        <p>An &ldquo;open&rdquo; only means an image loaded. Often a computer did it.
          Some real readers block images and stay hidden.</p>
        <ul>
          <li><b>Apple</b> loads images for people, read or not.</li>
          <li><b>Gmail</b> hides time and place. Five reads can look like one.</li>
          <li><b>Security scanners</b> open mail and click links.</li>
          <li><b>Image blocking</b> hides real readers. So MailNex never stops
            emailing someone for &ldquo;not opening&rdquo;.</li>
          <li>Tracking pixels can also hurt inbox placement. Plain email is safer.</li>
        </ul>
        <p><b>Trust these instead:</b> replies, positive replies, page views,
          booked calls, bounces, complaints.</p>
        <p><b>Best use:</b> tracking <b>off</b> for normal sending. On only for a
          small test. Use your own tracking domain with HTTPS — never example.com.</p>
        {arr(caveats).length > 0 && <p className="sub small" style={{ marginBottom: 0 }}>
          {arr(caveats).join(" ")}</p>}
      </div>
    </details>);
}

/** Dashboard tracking section. `t` = summary.tracking (or the analytics
 *  payload reshaped: summary field named `tracking` there). */
export function TrackingSummary({ t, demo }: any) {
  if (!t) return <p className="sub" style={{ margin: 0 }}>Not measured — no data.
    <a href="/analytics"> Open numbers</a></p>;
  const s = t.summary ?? t.tracking ?? {}, dt = t.demoTest ?? {};
  const off = !num(s.campaignsWithOpens) && !num(s.campaignsWithClicks);
  return (<>
    <div className="row" style={{ marginBottom: 12 }}>
      <span className={`pill ${off ? "" : "warn"}`}>
        {off ? "Tracking off"
          : `Opens on: ${nfmt(s.campaignsWithOpens)} · clicks on: ${nfmt(s.campaignsWithClicks)} of ${nfmt(s.campaigns)} campaigns`}</span>
      <span className="sub small">{nfmt(s.coldSent)} sent · {nfmt(s.trackedOpenSends)} tracked opens
        · {nfmt(s.trackedClickSends)} tracked clicks</span>
    </div>
    <div className="minis trk-minis">
      <RateCard title="Open rate" noun="opens" r={t.opens} />
      <RateCard title="Click rate" noun="clicks" r={t.clicks}
        extra={t.clicks?.state === "measured" && t.clicks?.byLink
          ? <><br />By link: audit {nfmt(t.clicks.byLink.audit)} · booking {nfmt(t.clicks.byLink.booking)} · site {nfmt(t.clicks.byLink.site)}</> : null} />
      <div className="mini"><div className="k">Audit page views</div>
        <div className="v">{nfmt(t.auditViews?.humanLikely)}<span className="v-of"> real people</span></div>
        <div className="h">{nfmt(t.auditViews?.total)} total. Works with tracking off.</div></div>
      <div className="mini"><div className="k">Booking page views</div>
        <div className="v">{nfmt(t.bookingViews?.total)}</div>
        <div className="h">From campaign links only.</div></div>
    </div>
    {(num(dt.trackedSends) > 0 || demo) && (
      <div className="proof">
        <span className="node-sq" aria-hidden="true" />
        <span><b>Test data (demo), kept separate:</b> {nfmt(dt.trackedSends)} test sends ·{" "}
          {nfmt(dt.opens)} opens ({nfmt(dt.opensUnique)} people) · {nfmt(dt.clicks)} clicks.
          Never counted above.</span>
      </div>)}
    <WhyOpensLie caveats={t.caveats} />
  </>);
}

/** Per-day tracked sends vs human/machine opens. Honest empty state. */
export function TrackingDayChart({ rows }: any) {
  const r = arr(rows);
  const total = r.reduce((n: number, x: any) => n + num(x.trackedSent) + num(x.opensHuman) + num(x.opensMachine) + num(x.clicksHuman), 0);
  if (!r.length || !total) return (
    <div className="empty card" style={{ marginTop: 0 }}>
      <b>No tracked sends yet</b>
      <p className="sub" style={{ margin: "6px 0 0" }}>Tracking off, or nothing sent.
        Turn it on in <a href="/campaigns">Campaigns</a> for a test.</p>
    </div>);
  const max = Math.max(4, ...r.map((x: any) => Math.max(num(x.trackedSent), num(x.opensHuman) + num(x.opensMachine), num(x.clicksHuman))));
  const W = 820, H = 220, L = 36, R = 12, T = 24, B = 34, iw = W - L - R, ih = H - T - B, slot = iw / r.length;
  const y = (v: number) => T + ih - (v / max) * ih;
  const dl = (k: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })
    .format(new Date(k + "T12:00:00Z"));
  return (<>
    <div style={{ overflowX: "auto" }}><svg className="chart" style={{ minWidth: 560 }} viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Tracked sends, human-likely and machine opens per Dhaka day. ${r.reduce((n: number, x: any) => n + num(x.trackedSent), 0)} tracked sends.`}>
      {[...new Set([0, Math.ceil(max / 2), max])].map((t) => (<g key={t}>
        <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" />
        <text x={L - 8} y={y(t) + 3.5} textAnchor="end">{t}</text></g>))}
      {r.map((x: any, i: number) => {
        const cx = L + slot * i + slot / 2, w = Math.min(11, slot / 4);
        const h = num(x.opensHuman), m = num(x.opensMachine);
        return (<g key={String(x.date ?? i)}>
          {num(x.trackedSent) > 0 && <rect x={cx - w * 1.5 - 2} y={y(num(x.trackedSent))} width={w} height={T + ih - y(num(x.trackedSent))} rx="3" fill="var(--chart-3)" />}
          {h > 0 && <rect x={cx - w / 2} y={y(h)} width={w} height={T + ih - y(h)} rx="3" fill="var(--violet)" />}
          {m > 0 && <rect x={cx - w / 2} y={y(h + m)} width={w} height={Math.max(2, y(h) - y(h + m))} rx="3" fill="#C9BFFB" />}
          {num(x.clicksHuman) > 0 && <rect x={cx + w / 2 + 2} y={y(num(x.clicksHuman))} width={w} height={T + ih - y(num(x.clicksHuman))} rx="3" fill="var(--blue)" />}
          {(i === r.length - 1 || i % Math.ceil(r.length / 7) === 0) &&
            <text x={cx} y={H - 10} textAnchor="middle">{i === r.length - 1 ? "today" : dl(String(x.date))}</text>}
        </g>);
      })}
    </svg></div>
    <div className="legend" style={{ marginTop: 8 }}>
      <span><span className="sw" style={{ background: "var(--chart-3)" }} />Tracked sends</span>
      <span><span className="sw" style={{ background: "var(--violet)" }} />Real opens</span>
      <span><span className="sw" style={{ background: "#C9BFFB" }} />Machine opens</span>
      <span><span className="sw" style={{ background: "var(--blue)" }} />Real clicks</span>
      <span className="muted">Dhaka days</span>
    </div>
  </>);
}

/** byCampaign / byStep / byMailbox rows: counts, denominators, state words. */
export function TrackingRows({ title, rows, empty }: any) {
  const r = arr(rows);
  return (<>
    <h4 className="subh">{title}</h4>
    {r.length ? <div className="tablewrap trk-table"><table>
      <thead><tr><th>{title.replace(/^By /, "").replace(/^./, (c: string) => c.toUpperCase())}</th><th>Sent</th><th>Opens · real</th><th>Clicks · real</th></tr></thead>
      <tbody>{r.map((x: any, i: number) => (
        <tr key={x.id ?? i}>
          <td><span className="li-t">{x.label ?? "—"}</span>
            {x.trackOpens !== undefined && <><br /><small className="sub">opens {x.trackOpens ? "on" : "off"} · clicks {x.trackClicks ? "on" : "off"}</small></>}</td>
          <td>{nfmt(x.sent)}</td>
          <td>{num(x.trackedOpens)
            ? <>{pct(x.openRate, x.trackedOpens) ?? "Not measured"}<br /><small className="sub">{nfmt(x.opensUniqueHuman)} of {nfmt(x.trackedOpens)} tracked</small></>
            : <span className="muted">{x.trackOpens ? "Not measured yet" : "Tracking off"}</span>}</td>
          <td>{num(x.trackedClicks)
            ? <>{pct(x.clickRate, x.trackedClicks) ?? "Not measured"}<br /><small className="sub">{nfmt(x.clicksUniqueHuman)} of {nfmt(x.trackedClicks)} tracked</small></>
            : <span className="muted">{x.trackClicks ? "Not measured yet" : "Tracking off"}</span>}</td>
        </tr>))}</tbody></table></div>
      : <p className="sub" style={{ margin: 0 }}>{empty}</p>}
  </>);
}

export const Definitions = ({ d }: any) => !d ? null : (
  <dl className="kv" style={{ marginTop: 4, gridTemplateColumns: "104px minmax(0,1fr)" }}>
    {Object.entries(d).map(([k, v]: any) => (
      <div key={k} style={{ display: "contents" }}><dt>{label(k)}</dt><dd>{String(v)}</dd></div>))}
  </dl>);

export { has };
