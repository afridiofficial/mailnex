"use client";
// Calls & closing: the part of the funnel where money is actually decided.
// Briefs before, notes after, proposals that cannot send without the owner
// approving the exact words and price, onboarding when someone says yes.
// Booking plumbing (reminders, .ics, embed, Google status) lives at the
// bottom, where plumbing belongs.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, nfmt, label, when, Shell, Loading, ErrBox, Empty } from "../ui";
import { Note } from "../shared";
import { CopyBtn, download } from "../wave6";

const STATUS: Record<string, string> = { confirmed: "ok", no_show: "bad", cancelled: "", completed: "blue",
  draft: "warn", approved: "blue", sent: "violet", viewed: "violet", accepted: "ok", declined: "bad", expired: "" };
const Pill = ({ s }: any) => <span className={`pill ${STATUS[String(s)] ?? ""}`}>{label(s)}</span>;
const inTz = (v: any, tz: string) => { try { return new Intl.DateTimeFormat("en-GB", { timeZone: tz,
  weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(v)); }
  catch { return when(v); } };

export default function Calls() {
  const [bookings, setBookings] = useState<any>(undefined); const [props, setProps] = useState<any[]>([]);
  const [deals, setDeals] = useState<any[]>([]); const [leads, setLeads] = useState<any[]>([]);
  const [rem, setRem] = useState<any>(null); const [seq, setSeq] = useState<any[]>([]);
  const [google, setGoogle] = useState<any>(null); const [embed, setEmbed] = useState<any>(null);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const [openId, setOpenId] = useState(""); const [mnotes, setMnotes] = useState("");
  const [leadId, setLeadId] = useState(""); const [title, setTitle] = useState("");
  const [offerId, setOfferId] = useState(""); const [offers, setOffers] = useState<any[]>([]);
  const [dealId, setDealId] = useState(""); const [onb, setOnb] = useState<any>(null);

  const load = useCallback(async () => {
    const [b, p, d, r, g, e] = await Promise.all([api("/api/bookings"), api("/api/closing/proposals"),
      api("/api/pipeline"), api("/api/booking-pro/reminders"), api("/api/booking-pro/google"), api("/api/booking-pro/embed")]);
    if (!b.ok) { setBookings(null); setErr(b.error); return; }
    setBookings(arr(b.data?.bookings ?? b.data)); setProps(arr(p.data?.proposals));
    setDeals(arr(d.data?.deals ?? d.data));
    if (r.ok) { setRem(r.data); setSeq(arr(r.data.sequence)); }
    setGoogle(g.ok ? g.data : null); setEmbed(e.ok ? e.data : null);
    const of = await api("/api/campaigns/builder-data");
    if (of.ok) { setOffers(arr(of.data.offers)); setOfferId((x: string) => x || of.data.defaultOfferId || ""); }
    const l = await api("/api/leads"); if (l.ok) setLeads(arr(l.data?.leads ?? l.data?.rows ?? l.data).map((x:any)=>({...(x.lead??x), company:x.company})).slice(0, 80));
  }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (k: string, fn: () => Promise<any>, ok: (d: any) => string) => {
    setBusy(k); setNote(""); setErr(""); const r = await fn(); setBusy("");
    if (!r.ok) { setErr(r.error); return null; } setNote(ok(r.data)); return r.data;
  };
  const now = Date.now();
  const upcoming = arr(bookings).filter((b: any) => +new Date(b.startsAt) >= now - 3600e3 && b.status !== "cancelled")
    .sort((a: any, b: any) => +new Date(a.startsAt) - +new Date(b.startsAt));
  const past = arr(bookings).filter((b: any) => !upcoming.includes(b)).slice(0, 8);
  const stale = props.filter((p: any) => ["sent", "viewed"].includes(p.status) && p.sentAt
    && now - +new Date(p.sentAt) > 4 * 86400e3);
  const won = deals.filter((d: any) => /won/.test(String(d.stage)));

  const loadOnb = async (id: string) => {
    setDealId(id); setOnb(null); if (!id) return;
    const r = await api(`/api/closing/deals/${encodeURIComponent(id)}/onboarding`);
    if (r.ok) setOnb(r.data); else setErr(r.error);
  };
  const saveOnb = async (items: any[]) => {
    setOnb((o: any) => ({ ...o, checklist: { ...(o.checklist ?? {}), items }, items }));
    const r = await api(`/api/closing/deals/${encodeURIComponent(dealId)}/onboarding`,
      { method: "PUT", body: JSON.stringify({ items }) });
    if (r.ok) setOnb(r.data); else setErr(r.error);
  };

  const bookingRow = (b: any) => <div key={b.id} style={{ borderBottom: "1px solid var(--line)", padding: "14px 0" }}>
    <div className="row" style={{ alignItems: "flex-start" }}>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span className="li-t">{b.name || b.email}</span> <Pill s={b.status} />{" "}
        {/\.test$/i.test(String(b.email)) && <span className="pill warn">demo</span>}
        <div className="li-m">{b.email} · <b style={{ color: "var(--text2)" }}>{inTz(b.startsAt, "Asia/Dhaka")} Dhaka</b>
          {b.timezone && b.timezone !== "Asia/Dhaka" ? ` · ${inTz(b.startsAt, b.timezone)} for them (${b.timezone})` : ""}
          {b.meetingNotes ? " · notes saved" : ""}</div>
      </span>
      <span className="row no-print">
        <a className="btn primary" href={`/calls/brief?id=${b.id}`}>Call brief</a>
        <button className="btn" disabled={!!busy} onClick={async () => {
          const d = await act("ics" + b.id, () => api(`/api/booking-pro/bookings/${b.id}/ics`),
            () => "Calendar file downloaded.");
          if (d?.ics) download(d.filename || "mailnex-call.ics", d.ics, "text/calendar;charset=utf-8");
        }}>.ics</button>
        <button className="btn" onClick={() => { setOpenId(openId === b.id ? "" : b.id); setMnotes(b.meetingNotes ?? ""); }}>
          {openId === b.id ? "Close" : "Notes"}</button>
      </span>
    </div>
    {openId === b.id && <div className="form" style={{ marginTop: 12 }}>
      <label className="field">Meeting notes
        <textarea className="input" rows={4} value={mnotes} onChange={e => setMnotes(e.target.value)}
          placeholder={"They agreed the tracking pass matters.\nConcern: timing before launch.\nTodo: send the proposal tomorrow."} />
        <small>Write what they said.</small></label>
      <div className="row">
        <button className="btn primary" disabled={!!busy} onClick={async () => {
          if (await act("n" + b.id, () => patch(`/api/booking-pro/bookings/${b.id}/notes`, { meetingNotes: mnotes }),
            () => "Notes saved.")) load(); }}>Save notes</button>
        <a className="btn" href={`/calls/brief?id=${b.id}#after`}>Make tasks</a>
        {b.status !== "no_show" && <button className="btn danger" disabled={!!busy} onClick={async () => {
          if (!window.confirm(`Mark ${b.name || b.email} no-show? A rebook draft + task are made. Nothing sends.`)) return;
          if (await act("ns" + b.id, () => post(`/api/booking-pro/bookings/${b.id}/no-show`, {}),
            d => `No-show saved. ${d.draft ? "Rebook draft in Review" : "Task made"}. Nothing sent.`)) load();
        }}>Mark no-show</button>}
        {b.status === "no_show" && <span className="sub small">No-show: draft + task made. Chase once, kindly.</span>}
      </div>
    </div>}
  </div>;

  return <Shell active="/calls" title="Calls & closing"
    sub="Brief before, notes after. Prices need your exact OK.">
    {bookings === undefined && <Loading what="calls" />}
    <ErrBox error={err} onRetry={load} /><Note>{note}</Note>
    {bookings && <>
      <div className="kpis" style={{ marginTop: note ? 12 : 0 }}>
        {[["Upcoming calls", nfmt(upcoming.length), "demo labelled"],
          ["Proposals", nfmt(props.length), `${nfmt(props.filter((p: any) => p.status === "draft").length)} draft · ${nfmt(props.filter((p: any) => ["sent","viewed"].includes(p.status)).length)} out`],
          ["Waiting proposals", nfmt(stale.length), "4+ days, no answer"],
          ["Won", nfmt(won.length), ""],
          ["No-shows", nfmt(arr(bookings).filter((b: any) => b.status === "no_show").length), ""],
        ].map(([k, v, h]: any) => <div className="kpi" key={k}><div className="k">{k}</div>
          <div className="stat-v">{v}</div><div className="hint">{h}</div></div>)}
      </div>

      <h3>Upcoming calls</h3>
      <section className="card" style={{ paddingTop: 6, paddingBottom: 6 }} aria-label="Upcoming calls">
        {upcoming.length ? upcoming.slice(0, 6).map(bookingRow)
          : <p className="sub" style={{ margin: "14px 0", lineHeight: 1.7, maxWidth: 700 }}>No calls booked. Briefs use your audit + sent emails.</p>}
        {upcoming.length > 6 && <p className="sub small">Next 6 of {nfmt(upcoming.length)}.</p>}
      </section>
      {past.length > 0 && <details className="explain"><summary>Past calls ({nfmt(past.length)})</summary>
        <section className="card" style={{ marginTop: 12, paddingTop: 6, paddingBottom: 6 }}>{past.map(bookingRow)}</section></details>}

      <h3 id="proposals">Proposals</h3>
      {stale.length > 0 && <div className="card" style={{ borderColor: "var(--warn)", marginBottom: 12 }} role="status">
        <p style={{ margin: 0, lineHeight: 1.65 }}><b>{nfmt(stale.length)} proposal{stale.length > 1 ? "s have" : " has"} gone quiet.</b>{" "}
          <span className="sub">One nudge draft for Review. Never auto-sent.</span></p>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn" disabled={!!busy} onClick={async () => {
            const d = await act("nudge", () => post("/api/closing/proposals/nudges", { days: 4 }),
              x => `${nfmt(arr(x.drafts ?? x.nudges).length || x.created || 0)} nudge draft(s) in Review. Nothing sent.`);
            if (d) load(); }}>Draft nudges</button>
          <a className="btn quiet" href="/review">Review</a></div>
      </div>}
      <section className="card" aria-label="Proposals">
        {props.length === 0
          ? <p className="sub" style={{ marginTop: 0, lineHeight: 1.7, maxWidth: 720 }}>None yet. You approve exact text + price, then send a private link. No payment in MailNex.</p>
          : <div className="tablewrap"><table>
              <thead><tr><th>Proposal</th><th>Status</th><th>Price</th><th>Views</th><th>Dates</th><th /></tr></thead>
              <tbody>{props.map((p: any) => <tr key={p.id}>
                <td><span className="li-t">{p.title}</span>
                  <div className="li-m">{p.hasLink ? "Private link sent" : "No link yet"}
                    {p.decisionNote ? ` · they said: “${p.decisionNote}”` : ""}</div></td>
                <td><Pill s={p.status} /></td>
                <td>{p.priceText || <span className="pill warn">price not set</span>}</td>
                <td className="mono">{nfmt(p.views)}<div className="li-m">page views</div></td>
                <td className="sub small">{p.sentAt ? <>sent {when(p.sentAt)}<br /></> : null}
                  {p.firstViewedAt ? <>viewed {when(p.firstViewedAt)}<br /></> : null}
                  {p.expiresAt ? <>expires {when(p.expiresAt)}</> : null}</td>
                <td><a className="btn" href={`/calls/proposal?id=${p.id}`}>{p.status === "draft" ? "Edit & approve" : "Open"}</a></td>
              </tr>)}</tbody></table></div>}
        <form className="form" onSubmit={async e => {
          e.preventDefault();
          const d = await act("new", () => post("/api/closing/proposals",
            { ...(leadId ? { leadId } : {}), ...(offerId ? { offerId } : {}),
              ...(title.trim() ? { title: title.trim() } : {}) }),
            () => "Draft created. No price invented.");
          const id = d?.proposal?.id; if (id) window.location.href = `/calls/proposal?id=${id}`; else if (d) load();
        }}>
          <div className="form2">
            <label className="field">Prospect
              <select className="input" value={leadId} onChange={e => setLeadId(e.target.value)}>
                <option value="">None yet</option>
                {leads.map((l: any) => <option key={l.id} value={l.id}>
                  {l.company?.name ?? l.companyName ?? l.email}{l.email ? ` — ${l.email}` : ""}</option>)}
              </select><small>Uses their saved audit, if any.</small></label>
            <label className="field">Offer
              <select className="input" value={offerId} onChange={e => setOfferId(e.target.value)}>
                <option value="">Default offer</option>
                {offers.map((o: any) => <option key={o.id} value={o.id}>
                  {o.name} — {o.priceText ?? "no price"} ({o.status}{o.isDefault ? ", default" : ""})</option>)}
              </select><small>Copied from offer. <a href="/offers">Edit offers</a></small></label>
            <label className="field">Title
              <input className="input" value={title} onChange={e => setTitle(e.target.value)}
                placeholder="Shopify tracking + CRO fix — first pass" /></label>
          </div>
          <div className="row"><button className="btn primary" disabled={!!busy}>{busy === "new" ? "Creating…" : "Create proposal draft"}</button>
            <span className="sub small">Approval can't be skipped.</span></div>
        </form>
      </section>

      <h3 id="onboarding">Onboarding</h3>
      <section className="card" aria-label="Onboarding">
        {won.length === 0
          ? <p className="sub" style={{ margin: 0, lineHeight: 1.7, maxWidth: 720 }}>No won deals yet. A yes brings a 10-step checklist here. Client leaves cold email for good.</p>
          : <>
            <label className="field" style={{ maxWidth: 560 }}>Won deal
              <select className="input" value={dealId} onChange={e => loadOnb(e.target.value)}>
                <option value="">Choose…</option>
                {won.map((d: any, i: number) => <option key={d.id} value={d.id}>
                  {d.company?.name ?? d.companyName ?? d.lead?.email ?? `Won deal ${i + 1}`} — {label(d.stage)}
                  {num(d.valueUsd) ? ` · $${nfmt(d.valueUsd)}` : ""}</option>)}
              </select></label>
            {onb && <div style={{ marginTop: 14 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b>{nfmt(onb.done ?? arr(onb.checklist?.items ?? onb.items).filter((i: any) => i.done).length)} of {nfmt(onb.total ?? arr(onb.checklist?.items ?? onb.items).length)} done</b>
                <span className="sub small">auto-saves</span></div>
              <div className="progress" style={{ margin: "8px 0 6px" }}>
                <i style={{ width: `${(num(onb.done) / Math.max(1, num(onb.total, 10))) * 100}%` }} /></div>
              {arr(onb.checklist?.items ?? onb.items).map((i: any) => <label className="checkline" key={i.id}>
                <input type="checkbox" checked={!!i.done} onChange={e => saveOnb(
                  arr(onb.checklist?.items ?? onb.items).map((x: any) => x.id === i.id ? { ...x, done: e.target.checked } : x))} />
                <span style={i.done ? { color: "var(--muted)" } : undefined}>{i.label}
                  {i.note ? <div className="li-m">{i.note}</div> : null}</span></label>)}
            </div>}
          </>}
      </section>

      <h3>Booking settings</h3>
      <div className="cols cols-1-1" style={{ marginTop: 0 }}>
        <section className="card" aria-label="Reminder sequence">
          <div className="panel-head"><h3>Reminder sequence</h3></div>
          {seq.map((s: any, i: number) => <div className="check" key={i}>
            <span style={{ flex: 1, minWidth: 0 }}><b>{label(s.kind)}</b>
              <div className="li-m">{nfmt(s.offsetHours)} hour{num(s.offsetHours) === 1 ? "" : "s"} before · {label(s.channel)}</div></span>
            <select className="input" style={{ width: 130 }} value={s.channel} aria-label={`${s.kind} channel`}
              onChange={e => setSeq(seq.map((x, j) => j === i ? { ...x, channel: e.target.value } : x))}>
              <option value="both">Email + in-app</option><option value="email">Email</option><option value="in_app">In-app</option></select>
            <button className="switch" aria-pressed={!!s.enabled}
              onClick={() => setSeq(seq.map((x, j) => j === i ? { ...x, enabled: !x.enabled } : x))}>
              <i />{s.enabled ? "On" : "Off"}</button>
          </div>)}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" disabled={!!busy} onClick={async () => {
              const d = await act("rem", () => api("/api/booking-pro/reminders",
                { method: "PUT", body: JSON.stringify({ sequence: seq }) }),
                () => "Reminders saved. Demo: Mailpit only.");
              if (d) load(); }}>Save reminders</button></div>
          {rem?.note && <p className="sub small" style={{ lineHeight: 1.65 }}>{rem.note}</p>}
          <p className="sub small" style={{ lineHeight: 1.65, marginBottom: 0 }}>Two reminders is enough. Booking page shows their time + Dhaka.</p>
        </section>
        <section className="card" aria-label="Calendar and embed">
          <div className="panel-head"><h3>Calendar &amp; embed</h3>
            <span className={`pill ${google?.connected ? "ok" : "warn"}`}>{google?.connected ? "Google connected" : "Google not connected"}</span></div>
          <p className="sub" style={{ marginTop: 0, lineHeight: 1.7 }}>{google?.note ??
            "Booking works without Google (.ics files)."}</p>
          {google?.untestedLive && <p className="sub small" style={{ lineHeight: 1.65 }}>
            <b style={{ color: "var(--text)" }}>Untested live:</b> no Google sync has run. No fake “connected”.</p>}
          {embed && <div className="form" style={{ marginTop: 10 }}>
            <label className="field">Embed code
              <textarea className="input mono" rows={3} readOnly value={embed.iframe ?? ""} style={{ fontSize: 12 }} />
              <small>{embed.note} Only example.com can embed <code>/book</code>.</small></label>
            <div className="row"><CopyBtn text={embed.iframe ?? ""} label="Copy embed" />
              <CopyBtn text={embed.button ?? ""} label="Copy link" />
              <a className="btn quiet" href="/book">Booking page</a></div>
          </div>}
        </section>
      </div>
    </>}
    {bookings === null && !err && <Empty title="Calls didn't load">Try again.</Empty>}
  </Shell>;
}
