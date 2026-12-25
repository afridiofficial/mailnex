"use client";
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, num, when, label, readable, nfmt, Shell, Loading, ErrBox, Empty } from "../ui";
import { AiSource } from "../shared";
import { SlaPill } from "../wave6";

// Signed links never render in the operator UI (screenshots included).
const redact = (v: any) => String(v ?? "").replace(/https?:\/\/\S*\/(?:a|u|t|api\/public\/unsubscribe)\/[A-Za-z0-9._~-]+/g, "[signed link hidden]")
  .replace(/\/(?:a|u|t)\/[A-Za-z0-9_-]{16,}/g, "[signed link hidden]");
const cls = (c: any) =>
  /interest|meeting|findings|positive/i.test(String(c)) ? "pill ok"
  : /complaint|unsubscribe|negative|bounce|legal/i.test(String(c)) ? "pill bad"
  : /office|auto|not_now|wrong/i.test(String(c)) ? "pill warn" : "pill";

const PRESETS: [string, string, string][] = [
  ["Interested", "Re: tracking on your store", "Thanks — this sounds relevant. What did you actually find?"],
  ["Asks for findings", "Re: tracking on your store", "Sure, send the findings over and I'll take a look."],
  ["Out of office", "Automatic reply", "I am out of the office and will return next week."],
  ["Not now", "Re: tracking on your store", "Not a priority this quarter. Try me again in a few months."],
  ["Unsubscribe", "Re: tracking on your store", "Please unsubscribe me and do not contact us again."],
];

export default function Inbox() {
  const [threads, setThreads] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<"all" | "me" | "unread">("all");
  const [unread, setUnread] = useState({ messages: 0, threads: 0 });
  const [open, setOpen] = useState<any>(null); // {id, thread, messages} | {id, error}
  const [opening, setOpening] = useState("");
  const [sim, setSim] = useState({ from: "", to: "", subject: "", body: "" });
  const [simMsg, setSimMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState(""); const [replyAi, setReplyAi] = useState<any>(null);
  const [replyNote, setReplyNote] = useState(""); const [rBusy, setRBusy] = useState("");
  const [intel, setIntel] = useState<any>(null);   // wave 6: SLA/urgency by thread, rules not a model

  const load = useCallback(async () => {
    setErr("");
    const r = await api("/api/inbox");
    if (!r.ok) { setThreads([]); setErr(r.error); return; }
    setThreads(arr(r.data?.threads ?? r.data));
    setUnread({ messages: num(r.data?.unreadMessages), threads: num(r.data?.unreadThreads) });
    const i = await api("/api/replies/intelligence?limit=60"); if (i.ok) setIntel(i.data);
  }, []);
  useEffect(() => { load(); }, [load]);

  const openThread = async (id: string) => {
    setOpening(id); setOpen(null);
    const r = await api(`/api/inbox/${encodeURIComponent(id)}`);
    setOpening("");
    setOpen(r.ok ? { id, thread: r.data?.thread ?? {}, messages: arr(r.data?.messages) } : { id, error: r.error });
    if (r.ok) {
      // Opening is reading: real read_at flags, then the badges tell the truth.
      const was = num((threads ?? []).find((t: any) => t.id === id)?.unread);
      if (was) { await post(`/api/inbox/${encodeURIComponent(id)}/read`, { read: true }); await load(); }
    }
  };

  const simulate = async (e: React.FormEvent) => {
    e.preventDefault(); setSimMsg("");
    if (!sim.from.trim() || !sim.body.trim()) { setSimMsg("Add a From address and a message."); return; }
    setBusy(true);
    const r = await post("/api/inbox/simulate", {
      from: sim.from.trim(), subject: sim.subject.trim() || "Re: your email", body: sim.body,
      ...(sim.to.trim() ? { to: sim.to.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) { setSimMsg(r.error); return; }
    const c = r.data?.classification ?? r.data?.thread?.classification ?? r.data?.class;
    setSimMsg(`Demo reply added${c ? ` — “${label(c)}”` : ""}. No real mailbox touched.`);
    setSim((s) => ({ ...s, body: "" }));
    await load();
  };

  const shown = (threads ?? []).filter((t) =>
    filter === "all" || (filter === "me" ? t.needsthe owner : num(t.unread) > 0))
    // Unread money first, then newest — a badge buried at the bottom is no badge.
    .sort((a: any, b: any) => (num(b.unread) > 0 ? 1 : 0) - (num(a.unread) > 0 ? 1 : 0)
      || +new Date(b.lastAt ?? 0) - +new Date(a.lastAt ?? 0));
  const readAll = async () => {
    if (!window.confirm(`Mark all ${unread.messages} unread as read?`)) return;
    const r = await post("/api/inbox/read-all", {});
    if (!r.ok) { setErr(r.error); return; }
    await load();
  };
  const mine = (threads ?? []).filter((t) => t.needsthe owner).length;
  const intelBy = Object.fromEntries(arr(intel?.threads).map((t: any) => [t.threadId, t]));

  return (
    <Shell active="/inbox" title="Inbox"
      sub="All replies in one place. Important ones come to you.">
      <ErrBox error={err} onRetry={load} />
      <div className="row" style={{ marginTop: 16 }}>
        <span className="seg" role="group" aria-label="Filter threads">
          <button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All{threads ? ` (${threads.length})` : ""}</button>
          <button aria-pressed={filter === "me"} onClick={() => setFilter("me")}>Needs you ({mine})</button>
          <button aria-pressed={filter === "unread"} onClick={() => setFilter("unread")}>
            Unread ({nfmt(unread.messages)})</button>
        </span>
        {unread.messages > 0 && <span className="pill violet">
          {nfmt(unread.messages)} unread in {nfmt(unread.threads)} thread{unread.threads === 1 ? "" : "s"}</span>}
        <button className="btn" onClick={load}>Refresh</button>
        {unread.messages > 0 && <button className="btn quiet" onClick={readAll}>Mark all read</button>}
        <a className="btn quiet" href="/replies">Replies help</a>
      </div>
      {intel?.sla && (num(intel.sla.positiveWaiting) > 0 ? (
        <div className="proof" role="status"><span className="node-sq" aria-hidden="true" />
          <span><b style={{ color: "var(--text)" }}>{nfmt(intel.sla.positiveWaiting)} positive
            {num(intel.sla.positiveWaiting) === 1 ? " reply" : " replies"} waiting</b>
            {num(intel.sla.waitingTooLong) ? ` — ${nfmt(intel.sla.waitingTooLong)} too long` : ""}
            {num(intel.sla.inside5Min) ? ` — ${nfmt(intel.sla.inside5Min)} inside 5 minutes` : ""}. Drafts ready. Price/complaints need your exact words.</span></div>
      ) : null)}

      {threads === null && <Loading what="threads" />}
      {threads?.length === 0 && !err && (
        <Empty title="No replies yet">
          Demo mode: no real replies arrive. Try the demo reply below.
        </Empty>
      )}
      {threads && threads.length > 0 && shown.length === 0 && (
        <Empty title={filter === "unread" ? "All read" : "Nothing needs you"}>
          {filter === "unread" ? "New replies will show here." : "Autopilot handled the rest."}</Empty>)}

      {shown.length > 0 && (
        <div className="split">
          <div className="thread-list">
            {shown.map((t: any) => (
              <button key={t.id} className={`card clickable ${open?.id === t.id ? "sel" : ""}${num(t.unread) ? " unread" : ""}`}
                onClick={() => openThread(t.id)}>
                <div className="row">
                  {num(t.unread) > 0 && <span className="unread-dot" aria-hidden="true" />}
                  {t.classification && <span className={cls(t.classification)}>{label(t.classification)}</span>}
                  {t.needsthe owner && <span className="pill hot">Needs you</span>}
                  <SlaPill s={intelBy[t.id]?.waiting ? intelBy[t.id]?.sla : null} />
                  {intelBy[t.id]?.waiting && num(intelBy[t.id]?.urgency) >= 80 && <span className="pill bad">urgent {nfmt(intelBy[t.id].urgency)}</span>}
                  {/office|ooo/i.test(String(t.classification)) && <span className="pill blue">paused (away)</span>}
                  {num(t.unread) > 0 && <span className="pill violet" style={{ marginLeft: "auto" }}>{nfmt(t.unread)} unread</span>}
                </div>
                <b style={{ fontSize: 15, marginTop: 8 }}>{t.subject || "(no subject)"}</b>
                <small className="sub">{t.companyName ?? "Unknown brand"} · {t.leadEmail ?? "unknown sender"} · {when(t.lastAt)}</small>
                {t.lastMessage && <p className="sub" style={{ margin: "8px 0 0" }}>{redact(readable(t.lastMessage)).slice(0, 180)}</p>}
                {opening === t.id && <p className="sub small">Opening…</p>}
              </button>
            ))}
          </div>
          <section className="card">
            {!open && <p className="sub" style={{ margin: 0 }}>Pick a thread. Price, complaint and unsure replies are never auto-sent.</p>}
            {open?.error && <ErrBox error={open.error} onRetry={() => openThread(open.id)} />}
            {open && !open.error && (
              <>
                <div className="row">
                  <h3 style={{ margin: 0, fontSize: 18 }}>{open.thread.subject || "(no subject)"}</h3>
                  {open.thread.classification && <span className={cls(open.thread.classification)}>{label(open.thread.classification)}</span>}
                  {open.thread.needsthe owner && <span className="pill hot">Needs the owner</span>}
                </div>
                <p className="sub small">{open.thread.companyName ?? ""} {open.thread.leadEmail ? `· ${open.thread.leadEmail}` : ""}</p>
                {open.messages.length === 0 && <p className="sub">No messages yet.</p>}
                {open.messages.map((m: any) => (
                  <div key={m.id} className={`msg ${/out|sent/i.test(String(m.direction)) ? "out" : "in"}`}>
                    <div className="row">
                      <span className="pill">{/out|sent/i.test(String(m.direction)) ? "You → them" : "Them → you"}</span>
                      {m.status && <span className="pill warn">{label(m.status)}</span>}
                      <span className="sub small">{m.fromEmail ?? "—"} → {m.toEmail ?? "—"} · {when(m.createdAt)}</span>
                    </div>
                    {m.subject && <b style={{ fontSize: 14, marginTop: 8 }}>{m.subject}</b>}
                    <p className="pre" style={{ margin: "6px 0 0" }}>{redact(m.bodyText) || "(no text)"}</p>
                  </div>
                ))}
                <h4 className="subh" id="reply">Reply — exact words</h4>
                <div className="form" style={{marginTop:0}}>
                  <div className="row">
                    <button className="btn" disabled={!!rBusy} onClick={async()=>{setRBusy("d");setReplyNote("");
                      const r=await post(`/api/inbox/${open.id}/draft-reply`,{}); setRBusy("");
                      if(!r.ok){setErr(r.error);return;} const dr=r.data.draft??r.data;
                      setReply(dr.body??""); setReplyAi(r.data.ai);
                      setReplyNote("Draft ready (also in Review). Only this exact text sends.");}}>
                      {rBusy==="d"?"Drafting…":"Draft a reply"}</button>
                    <AiSource ai={replyAi}/>
                  </div>
                  <label className="field">Reply text
                    <textarea className="input" rows={7} value={reply} placeholder="Answer their question. One clear next step."
                      onChange={(e)=>setReply(e.target.value)} />
                    <small>Price/complaint/legal: use your own words. People on the do-not-email list can't be replied to.</small></label>
                  {replyNote && <p className="sub small" style={{margin:0}}>{replyNote}</p>}
                  <div className="row">
                    <button className="btn primary" disabled={!reply.trim()||!!rBusy} onClick={async()=>{
                      if(!confirm(`Send this exact text?\n\nDemo: Mailpit only, no real inbox.\n\n${reply.slice(0,600)}`))return;
                      setRBusy("s"); const r=await post(`/api/inbox/${open.id}/reply`,{body:reply}); setRBusy("");
                      if(!r.ok){setErr(r.error);return;} setReply(""); setReplyAi(null);
                      setReplyNote("Sent as written (demo: Mailpit)."); openThread(open.id);}}>
                      {rBusy==="s"?"Sending…":"Send — demo"}</button>
                    <a className="btn quiet" href="/review">Review</a>
                  </div>
                </div>
                <p className="sub small" style={{ marginTop: 14 }}>
                  A reply stops their sequence. Auto-replies pause it. Drafts wait in <a href="/review">Review</a>.
                </p>
              </>
            )}
          </section>
        </div>
      )}

      <h3>Demo reply <span className="pill warn">demo only</span></h3>
      <div className="card">
        <p className="sub" style={{ marginTop: 0 }}>
          Test how replies are handled. Use a <code>.test</code> demo address. Careful: Unsubscribe adds them to the do-not-email list for good.
        </p>
        <div className="row">
          {PRESETS.map(([n, s, b]) => (
            <button key={n} className="btn" onClick={() => setSim((x) => ({ ...x, subject: s, body: b }))}>{n}</button>
          ))}
        </div>
        <form className="form" onSubmit={simulate}>
          <div className="form2">
            <label className="field">From
              <input className="input" placeholder="founder@brand.test" value={sim.from}
                onChange={(e) => setSim({ ...sim, from: e.target.value })} /></label>
            <label className="field">To (optional)
              <input className="input" placeholder="blank = demo mailbox" value={sim.to}
                onChange={(e) => setSim({ ...sim, to: e.target.value })} /></label>
          </div>
          <label className="field">Subject
            <input className="input" value={sim.subject} onChange={(e) => setSim({ ...sim, subject: e.target.value })} /></label>
          <label className="field">Message
            <textarea className="input" rows={4} value={sim.body} onChange={(e) => setSim({ ...sim, body: e.target.value })} /></label>
          <div className="row"><button className="btn primary" disabled={busy}>{busy ? "Adding…" : "Add demo reply"}</button></div>
        </form>
        {simMsg && <p className="sub" style={{ marginBottom: 0 }}>{simMsg}</p>}
      </div>
    </Shell>
  );
}
