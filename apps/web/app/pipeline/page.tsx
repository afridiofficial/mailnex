"use client";
// Pipeline: deals by stage, upcoming calls, open tasks. Stage moves go
// through PATCH /api/deals/:id — marking a deal won suppresses that client
// (person + company domain) from cold email in the same request, and the
// page repeats the API's confirmation instead of assuming it happened.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, has, label, when, nfmt, ageText, ageHoursOf,
  Shell, Loading, ErrBox, Empty } from "../ui";

const STAGES = ["replied", "qualified", "call_booked", "call_done", "proposal_sent", "won", "lost", "nurture"];
const usd = (v: any) => has(v) && num(v)
  ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(num(v))
  : null;

export default function Pipeline() {
  const [deals, setDeals] = useState<any[] | null>(null);
  const [tasks, setTasks] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [leads, setLeads] = useState<Record<string, any>>({});
  const [err, setErr] = useState(""); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(""); const [taskTitle, setTaskTitle] = useState("");

  const load = useCallback(async () => {
    const [a, b, c, e] = await Promise.all([api("/api/pipeline"), api("/api/tasks"),
      api("/api/bookings"), api("/api/leads")]);
    if (!a.ok) { setDeals([]); setErr(a.error); return; }
    setErr(""); setDeals(arr(a.data?.deals ?? a.data));
    setTasks(b.ok ? arr(b.data?.tasks ?? b.data) : []);
    setBookings(c.ok ? arr(c.data?.bookings ?? c.data) : []);
    const map: Record<string, any> = {};
    arr(e.data?.leads ?? e.data).forEach((r: any) => { const l = r.lead ?? r; if (l?.id) map[l.id] = { ...l, company: r.company }; });
    setLeads(map);
  }, []);
  useEffect(() => { load(); }, [load]);

  const move = async (deal: any, stage: string) => {
    if (stage === deal.stage) return;
    if (stage === "won" && !window.confirm(
      "Mark won? They stop getting cold email at once.")) return;
    setBusy(deal.id); setNote(""); setErr("");
    const r = await patch(`/api/deals/${encodeURIComponent(deal.id)}`, { stage });
    setBusy("");
    if (!r.ok) { setErr(r.error); return; }
    setNote(r.data?.clientSuppression?.note
      ? `Won. ${r.data.clientSuppression.note}`
      : `Moved to ${label(stage)}.`);
    load();
  };
  const open = (deals ?? []).filter((d) => !/won|lost/.test(String(d.stage)));
  const value = open.reduce((s, d) => s + num(d.valueUsd), 0);
  const upcoming = bookings
    .filter((x) => new Date(x.startsAt).getTime() >= Date.now() - 3600e3 && x.status !== "cancelled")
    .sort((x, y) => +new Date(x.startsAt) - +new Date(y.startsAt));
  const openTasks = tasks.filter((t) => t.status !== "done")
    .sort((x, y) => (+new Date(x.dueAt ?? "2999-01-01")) - (+new Date(y.dueAt ?? "2999-01-01")));
  const who = (d: any) => {
    const l = leads[d.leadId];
    return d.companyName ?? d.title ?? l?.company?.name ?? l?.email ?? d.leadEmail ?? "Deal";
  };

  return (
    <Shell active="/pipeline" title="Pipeline"
      sub="Reply → call → proposal → won. Won = no more cold email.">
      <ErrBox error={err} onRetry={load} />
      {note && <div className="card okbox" style={{ marginTop: 0, marginBottom: 12 }}><p style={{ margin: 0 }}>{note}</p></div>}
      {deals === null && <Loading what="the pipeline" />}
      {deals && (<>
        <div className="ledger" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))" }}>
          {[["Open deals", nfmt(open.length), ""],
            ["Open value", usd(value) ?? "Not recorded", value ? "your numbers" : "none entered"],
            ["Won", nfmt(deals.filter((d) => d.stage === "won").length), "clients"],
            ["Lost", nfmt(deals.filter((d) => d.stage === "lost").length), ""],
            ["Upcoming calls", nfmt(upcoming.length), ""],
            ["Open tasks", nfmt(openTasks.length),
              openTasks.some((t) => t.dueAt && +new Date(t.dueAt) < Date.now()) ? "some overdue" : "none late"],
          ].map(([t, v, h]: any) => (
            <div className="kpi" key={t}><div className="k">{t}</div>
              <div className={`stat-v${/Not recorded/.test(v) ? " notmeasured" : ""}`}>{v}</div>
              <div className="hint">{h}</div></div>))}
        </div>

        <h3>Deals</h3>
        {deals.length ? (
          <div className="stagegrid">
            {[...STAGES, ...new Set(deals.map((d) => d.stage).filter((s) => !STAGES.includes(s)))].map((stage) => {
              const rows = deals.filter((d) => d.stage === stage);
              return (
                <div className="stagecol" key={stage}>
                  <h4>{stage === "call_booked" && <span className="node" aria-hidden="true"
                      style={{ display: "inline-block", width: 8, height: 8, background: "var(--teal)", borderRadius: 1 }} />}
                    {label(stage)}<span className="n">{rows.length}
                    {usd(rows.reduce((s, d) => s + num(d.valueUsd), 0)) ? ` · ${usd(rows.reduce((s, d) => s + num(d.valueUsd), 0))}` : ""}</span></h4>
                  {rows.length ? rows.map((d: any) => (
                    <div className="deal" key={d.id}>
                      <b style={{ fontSize: 14 }}>{who(d)}</b>
                      <div className="li-m">
                        {[leads[d.leadId]?.email, usd(d.valueUsd), d.createdAt && `since ${when(d.createdAt)}`,
                          d.createdAt && ageText(ageHoursOf(d.createdAt))].filter(Boolean).join(" · ")}
                      </div>
                      {d.notes && <p className="sub small" style={{ margin: "6px 0 0" }}>{d.notes}</p>}
                      <label className="field" style={{ marginTop: 10 }}>
                        <span className="muted small">Move to</span>
                        <select className="input" value={d.stage} disabled={busy === d.id}
                          onChange={(e) => move(d, e.target.value)}>
                          {STAGES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
                          {!STAGES.includes(d.stage) && <option value={d.stage}>{label(d.stage)}</option>}
                        </select>
                      </label>
                    </div>))
                    : <p className="sub small" style={{ margin: "8px 0 0" }}>
                        {stage === "won" ? "No clients yet." : "Empty."}</p>}
                </div>);
            })}
          </div>
        ) : <Empty title="No deals yet">A positive reply creates the first.</Empty>}

        <div className="cols cols-1-1">
          <section className="card">
            <div className="panel-head"><h3>Upcoming calls</h3>
              <a href="/book">Booking page</a></div>
            {upcoming.length ? <div className="list">
              {upcoming.slice(0, 8).map((x: any) => (
                <div key={x.id}><span style={{ minWidth: 0 }}>
                  <span className="li-t">{x.name ?? x.prospectName}</span>
                  <div className="li-m">{[x.email, x.timezone && x.timezone, label(x.status)].filter(Boolean).join(" · ")}</div></span>
                  <span className="row nowrap"><span className="li-n">{when(x.startsAt)}</span>
                  <input className="input" type="datetime-local" style={{width:190}} aria-label={`New time for ${x.name??"call"} (your browser time)`}
                    onChange={(e)=>{x._next=e.target.value;}} />
                  <button className="btn quiet" disabled={busy===x.id} onClick={async()=>{
                    if(!x._next){setErr("Pick a new date/time first.");return;}
                    if(!confirm(`Move call to ${new Date(x._next).toLocaleString()}?`))return;
                    setBusy(x.id); const r=await post(`/api/bookings/${x.id}/reschedule`,{startsAt:new Date(x._next).toISOString()}); setBusy("");
                    if(r.ok) load(); else setErr(r.status===409?`That slot is taken. ${r.error}`:r.error);}}>Reschedule</button></span></div>))}
            </div> : <p className="sub" style={{ margin: 0 }}>No calls booked. Reminders: 24h + 1h before.</p>}
          </section>
          <section className="card">
            <div className="panel-head"><h3>Tasks</h3></div>
            {openTasks.length ? <div className="list">
              {openTasks.slice(0, 10).map((t: any) => {
                const late = t.dueAt && +new Date(t.dueAt) < Date.now();
                return (<div key={t.id}><span style={{ minWidth: 0 }}>
                  <span className="li-t">{t.title}</span>
                  <div className="li-m">{t.dueAt ? `due ${when(t.dueAt)} Dhaka${late ? " — overdue" : ""}` : "no date"}
                    {leads[t.leadId] ? ` · ${leads[t.leadId].company?.name ?? leads[t.leadId].email}` : ""}</div></span>
                  <button className="btn quiet" disabled={busy === t.id} onClick={async () => {
                    setBusy(t.id); const r = await patch(`/api/tasks/${encodeURIComponent(t.id)}`, { status: "done" });
                    setBusy(""); if (r.ok) load(); else setErr(r.error);
                  }}>Done</button></div>);
              })}
            </div> : <p className="sub" style={{ margin: 0 }}>No open tasks.</p>}
            <form className="row" style={{ marginTop: 16 }} onSubmit={async (e) => {
              e.preventDefault(); if (taskTitle.trim().length < 2) return;
              const r = await post("/api/tasks", { title: taskTitle.trim() });
              if (r.ok) { setTaskTitle(""); load(); } else setErr(r.error);
            }}>
              <input className="input" style={{ flex: 1, minWidth: 180 }} value={taskTitle}
                placeholder="New task" onChange={(e) => setTaskTitle(e.target.value)} />
              <button className="btn primary" type="submit">Add</button>
            </form>
          </section>
        </div>
      </>)}
    </Shell>
  );
}
