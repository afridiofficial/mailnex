"use client";
// Reply intelligence: who is waiting and for how long, the objection
// library in the owner's own words, referrals that wait for a human yes, and
// out-of-office pauses with real resume dates. Rules, labelled as rules —
// urgency here is arithmetic, not a model pretending to feel.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, nfmt, label, when, Shell, Loading, ErrBox } from "../ui";
import { Note } from "../shared";
import { DemoNote, SlaPill } from "../wave6";

export default function Replies() {
  const [d, setD] = useState<any>(undefined); const [lib, setLib] = useState<any[]>([]);
  const [sug, setSug] = useState<any[]>([]); const [err, setErr] = useState(""); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(""); const [edit, setEdit] = useState<any>(null);
  const [draft, setDraft] = useState<any>(null); const [ooo, setOoo] = useState(""); const [oooOut, setOooOut] = useState<any>(null);
  const load = useCallback(async () => {
    const [i, o, s] = await Promise.all([api("/api/replies/intelligence?limit=30"),
      api("/api/replies/objections"), api("/api/replies/suggestions")]);
    if (i.ok) { setD(i.data); setErr(""); } else { setD(null); setErr(i.error); }
    setLib(arr(o.data?.library)); setSug(arr(s.data?.suggestions ?? s.data));
  }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (k: string, fn: () => Promise<any>, ok: (d: any) => string) => {
    setBusy(k); setErr(""); setNote(""); const r = await fn(); setBusy("");
    if (!r.ok) { setErr(r.error); return null; } if (ok(r.data)) setNote(ok(r.data)); return r.data;
  };
  const threads = arr(d?.threads);
  const waiting = threads.filter((t: any) => t.waiting);

  return <Shell active="/replies" title="Replies"
    sub="Answer fast. Never add people without your OK.">
    {d === undefined && <Loading what="who is waiting" />}
    <ErrBox error={err} onRetry={load} /><Note>{note}</Note>
    {d && <>
      <section className="hero" style={{ marginTop: note ? 12 : 0 }} aria-label="Positive reply SLA">
        <div className="eyebrow"><span className="node-sq" aria-hidden="true" /> The five-minute rule</div>
        <p className="verdict">{num(d.sla?.positiveWaiting)
          ? `${nfmt(d.sla.positiveWaiting)} positive ${num(d.sla.positiveWaiting) === 1 ? "reply is" : "replies are"} waiting for you.`
          : "No positive replies waiting."}</p>
        <p className="plain">{d.sla?.playbook}</p>
        <div className="minis" style={{ marginTop: 18 }}>
          {[["Positive waiting", nfmt(d.sla?.positiveWaiting), "drafts ready"],
            ["Inside 5 minutes", nfmt(d.sla?.inside5Min), "best time to book calls"],
            ["Waiting too long", nfmt(d.sla?.waitingTooLong), "answer these first"],
            ["Threads scored", nfmt(threads.length), "by simple rules, not AI"],
          ].map(([k, v, h]: any) => <div className="mini" key={k}><div className="k">{k}</div>
            <div className="v">{v}</div><div className="h">{h}</div></div>)}
        </div>
        <DemoNote>{d.demo ? (d.note ?? "Demo replies. The timing maths is real.") : ""}</DemoNote>
      </section>

      <h3>Waiting on you</h3>
      <section className="card" style={{ paddingTop: 6, paddingBottom: 6 }} aria-label="Waiting threads">
        {waiting.length === 0
          ? <p className="sub" style={{ margin: "14px 0", lineHeight: 1.7 }}>Nothing waiting. New positive replies get a draft for you — never auto-sent.</p>
          : waiting.slice(0, 12).map((t: any) => <div className="check" key={t.threadId}>
              <span className={`sev ${num(t.urgency) >= 80 ? "high" : num(t.urgency) >= 50 ? "medium" : "low"}`} aria-hidden="true" />
              <span style={{ minWidth: 0, flex: 1 }}>
                <span className="li-t">{t.lead?.email ?? "Unknown sender"}</span>{" "}
                <span className={`pill ${t.sentiment === "positive" ? "ok" : t.sentiment === "negative" ? "bad" : ""}`}>{label(t.classification)}</span>{" "}
                <SlaPill s={t.sla} /> <span className="pill">{label(t.urgencyLabel)} · urgency {nfmt(t.urgency)}</span>
                <div className="li-m">{t.subject} · {when(t.lastAt)} Dhaka · {arr(t.reasons).join(" · ") || t.method}</div>
              </span>
              <span className="row no-print">
                <a className="btn primary" href="/inbox">Answer</a>
                <button className="btn" disabled={!!busy} onClick={async () => {
                  const x = await run("s" + t.threadId, () => post("/api/replies/suggested", { threadId: t.threadId }), () => "");
                  if (x) setDraft({ ...x, who: t.lead?.email }); }}>Suggest reply</button>
              </span>
            </div>)}
      </section>
      {draft && <section className="card" style={{ marginTop: 12, borderColor: "var(--violet)" }} aria-label="Suggested reply">
        <div className="panel-head"><h3>Suggested reply{draft.who ? ` — ${draft.who}` : ""}</h3>
          <span className="pill warn">{label(draft.approvalTier)}</span><span className="sub">{draft.label}</span></div>
        <p className="sub small" style={{ lineHeight: 1.65 }}>{draft.guidance}</p>
        <div className="letter"><p className="pre" style={{ margin: 0 }}>{draft.draft}</p></div>
        <p className="sub small" style={{ marginTop: 10, lineHeight: 1.65 }}>{draft.note ??
          "Fill the [brackets]. Edit and approve in Inbox."}</p>
        <div className="row"><a className="btn primary" href="/inbox">Edit in Inbox</a>
          <button className="btn quiet" onClick={() => setDraft(null)}>Close</button></div>
      </section>}

      <h3 id="referrals">Suggested people <span className="sub small">— never added</span></h3>
      <section className="card" aria-label="Referral suggestions">
        {sug.length === 0
          ? <p className="sub" style={{ margin: 0, lineHeight: 1.7, maxWidth: 760 }}>None. If a reply names another person, they appear here. Nothing happens until you confirm. Even then, they are not in a sequence.</p>
          : sug.map((s: any) => <div className="check" key={s.id}>
              <span style={{ minWidth: 0, flex: 1 }}><b>{s.name ?? s.email ?? "Suggested person"}</b>{" "}
                <span className="pill warn">{label(s.status ?? "pending")}</span>
                <div className="li-m">{[s.email, s.role, s.company, s.evidence ?? s.quote].filter(Boolean).join(" · ")}</div></span>
              <span className="row">
                <button className="btn primary" disabled={!!busy || !s.email} title={!s.email ? "No email given — we won't invent one" : ""}
                  onClick={async () => { if (await run("c" + s.id, () => post(`/api/replies/suggestions/${s.id}/confirm`, {}),
                    () => "Added, not in a sequence.")) load(); }}>Add person</button>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  if (await run("r" + s.id, () => post(`/api/replies/suggestions/${s.id}/reject`, {}), () => "Rejected. Nobody contacted.")) load(); }}>Reject</button>
              </span></div>)}
      </section>

      <h3 id="objections">Objection library</h3>
      <p className="sub" style={{ maxWidth: 820, lineHeight: 1.7, marginTop: -4 }}>
        Ready replies you can edit. Price and complaints always need your exact OK.</p>
      <div className="cols cols-1-1" style={{ marginTop: 0 }}>
        {lib.map((o: any) => <section className="card" key={o.key} aria-label={o.label}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h4 style={{ margin: 0 }}>{o.label}</h4>
            <span className={`pill ${/owner/.test(String(o.approvalTier)) ? "warn" : "blue"}`}>{label(o.approvalTier)}</span></div>
          <p className="sub small" style={{ lineHeight: 1.65, marginTop: 8 }}>{o.guidance}</p>
          {edit?.key === o.key ? <div className="form">
            <label className="field">Your guidance
              <textarea className="input" rows={3} value={edit.guidance} onChange={e => setEdit({ ...edit, guidance: e.target.value })} /></label>
            <label className="field">Draft template
              <textarea className="input" rows={6} value={edit.draftTemplate} onChange={e => setEdit({ ...edit, draftTemplate: e.target.value })} />
              <small>Keep [brackets] for facts only you know.</small></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy} onClick={async () => {
                if (await run("e" + o.key, () => patch(`/api/replies/objections/${o.key}`,
                  { guidance: edit.guidance, draftTemplate: edit.draftTemplate, active: edit.active }),
                  () => `“${o.label}” saved.`)) { setEdit(null); load(); }
              }}>Save</button>
              <button className="switch" aria-pressed={!!edit.active} onClick={() => setEdit({ ...edit, active: !edit.active })}>
                <i />{edit.active ? "In use" : "Parked"}</button>
              <button className="btn quiet" onClick={() => setEdit(null)}>Cancel</button></div>
          </div> : <>
            <div className="letter" style={{ marginTop: 10 }}><p className="pre" style={{ margin: 0, fontSize: 14 }}>{o.draftTemplate}</p></div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={() => setEdit({ ...o })}>Edit</button>
              {!o.active && <span className="pill">parked</span>}
              <code className="muted" style={{ fontSize: 11 }}>{o.key}</code></div>
          </>}
        </section>)}
      </div>

      <h3>Out of office</h3>
      <section className="card" aria-label="Out of office handling">
        <p className="sub" style={{ marginTop: 0, lineHeight: 1.7, maxWidth: 800 }}>
          Auto-replies pause the sequence until return date <b style={{ color: "var(--text)" }}>+ 2 days</b>, or 7 days if no date. Try it:</p>
        <div className="form" style={{ marginTop: 0 }}>
          <label className="field">Paste auto-reply
            <textarea className="input" rows={3} value={ooo} onChange={e => setOoo(e.target.value)}
              placeholder="Thanks for your email. I am out of the office until 5 January and will reply on my return." /></label>
          <div className="row">
            <button className="btn primary" disabled={!!busy || !ooo.trim()} onClick={async () => {
              const x = await run("ooo", () => post("/api/replies/ooo/parse", { text: ooo }), () => "");
              if (x) setOooOut(x); }}>Parse return date</button>
            <button className="btn" disabled={!!busy} onClick={async () => {
              if (await run("resume", () => post("/api/replies/ooo/resume-due", {}),
                x => `${nfmt(x.resumed ?? arr(x.enrollments).length ?? 0)} resumed. Safety checks still run before sending.`)) load();
            }}>Resume due pauses</button>
          </div>
          {oooOut && <div className="proof" style={{ marginTop: 0 }}><span className="node-sq" aria-hidden="true" />
            <span>{oooOut.date
              ? <><b style={{ color: "var(--text)" }}>Back {when(oooOut.date)} Dhaka</b> ({label(oooOut.rule)},
                  confidence {typeof oooOut.confidence === "number" ? `${Math.round(oooOut.confidence * (oooOut.confidence <= 1 ? 100 : 1))}%` : label(oooOut.confidence)}).
                  Resume <b style={{ color: "var(--text)" }}>{when(oooOut.resumeAt)} Dhaka</b> (back + 2 days).</>
              : <><b style={{ color: "var(--text)" }}>No date found</b> ({label(oooOut.rule ?? "no rule matched")}).
                  Pause 7 days, resume {when(oooOut.resumeAt)} Dhaka. No guessing.</>}</span></div>}
        </div>
      </section>
    </>}
  </Shell>;
}
