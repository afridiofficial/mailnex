"use client";
// Public proposal page. MailNex Owner is the person making the offer and
// leads the page; MailNex is a quiet secondary mark. The token is the
// credential (hashed server-side): it is read from the URL, sent to the
// API, and never rendered, logged or stored. No payment, no analytics,
// no dark patterns — accept, decline and ask a question are equal citizens.
import { useEffect, useRef, useState } from "react";
import { api, post, arr, PublicHead, Loading } from "../../ui";

export default function PublicProposal({ params }: { params: Promise<{ token: string }> }) {
  const [p, setP] = useState<any>(undefined); const [state, setState] = useState("");
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(""); const [msg, setMsg] = useState("");
  const [mode, setMode] = useState<"" | "accept" | "decline" | "question">("");
  const token = useRef(""); const loaded = useRef(false);
  useEffect(() => { (async () => {
    if (loaded.current) return; loaded.current = true;   // one view, not two
    token.current = (await params).token;
    const r = await api(`/api/public/proposal/${encodeURIComponent(token.current)}`);
    if (r.ok) setP(r.data?.proposal ?? r.data);
    else { setP(null); setState(r.status === 410 ? "expired" : r.status === 404 ? "gone" : "error"); }
  })(); }, [params]);

  const decide = async (what: string) => {
    setBusy(what); setMsg("");
    const r = await post(`/api/public/proposal/${encodeURIComponent(token.current)}/${what}`,
      note.trim() ? { note: note.trim() } : {});
    setBusy("");
    if (!r.ok) { setMsg(r.status === 410 ? "This proposal has expired. Reply to my email for a new one."
      : "That did not go through. Try again, or reply to my email."); return; }
    setP(r.data?.proposal ?? p); setMode(""); setNote("");
    setMsg(r.data?.alreadyDecided ? "Already decided. Nothing changed."
      : what === "accept" ? "Thank you. I will reply with next steps and a start date. No payment was taken."
      : what === "decline" ? "Thank you. I will close this. No follow-up emails."
      : "Question sent. I will reply by email.");
  };
  const decided = ["accepted", "declined", "expired"].includes(p?.status);
  const date = (v: any) => v ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(v)) : "";

  return <div className="public"><main className="wide">
    <PublicHead />
    {p === undefined && <Loading what="your proposal" />}
    {p === null && <>
      <h2>{state === "expired" ? "This proposal has expired" : state === "gone" ? "This link is not valid" : "This page is not loading"}</h2>
      <p className="sub" style={{ maxWidth: 620, lineHeight: 1.75, marginTop: 12 }}>
        {state === "error" ? "Try again in a few minutes, or reply to my email."
          : "This private link is old. Reply to my email for the current version."}</p>
      <div className="row" style={{ marginTop: 18 }}>
        <a className="btn primary" href="/book">Book a call</a>
        <a className="btn" href="https://example.com">example.com</a></div>
    </>}
    {p && <article className="doc" style={{ maxWidth: 760 }}>
      <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Proposal
        {p.sentAt ? ` · sent ${date(p.sentAt)}` : ""}{p.expiresAt && !decided ? ` · open until ${date(p.expiresAt)}` : ""}</p>
      <h2 style={{ marginTop: 12 }}>{p.title}</h2>
      <p className="sub" style={{ marginTop: 10, lineHeight: 1.7 }}>
        From <b style={{ color: "var(--text)" }}>{p.from?.name ?? "MailNex Owner"}</b>.
        What I found, what I will do, and the exact price. {p.note ?? ""}</p>

      {decided && <div className={`card ${p.status === "accepted" ? "okbox" : ""}`} style={{ marginTop: 20 }}>
        <b style={{ fontSize: 17 }}>{p.status === "accepted" ? "Accepted — thank you."
          : p.status === "declined" ? "Declined. Thank you." : "This proposal has expired."}</b>
        <p className="sub" style={{ margin: "8px 0 0", lineHeight: 1.7 }}>
          {p.status === "accepted" ? "I will reply with next steps and a start date. No payment was taken."
            : "This page is the record of the offer. Reply to my email if timing changes."}</p>
      </div>}
      {msg && <div className="card okbox" role="status"><p style={{ margin: 0, lineHeight: 1.7 }}>{msg}</p></div>}

      {arr(p.sections).map((s: any, i: number) => <section key={s.id ?? i}>
        <h3>{s.heading}</h3><p className="body">{s.body}</p></section>)}

      <div className="gate-line" aria-hidden="true" style={{ margin: "32px 0 16px" }}><s /><i /><u /><i /><s /></div>
      <p className="eyebrow">Price</p>
      <p className="price-line" style={{ fontSize: 30, marginTop: 8 }}>{p.priceText}</p>
      <p className="sub" style={{ lineHeight: 1.7, maxWidth: 640 }}>No payment is taken here.
        Accept to start. Decline to close. Questions come to me.</p>

      {!decided && <section className="card" style={{ marginTop: 24 }} aria-label="Your decision">
        <h3 style={{ marginTop: 0 }}>Your decision</h3>
        <div className="row">
          <button className="btn primary" disabled={!!busy} onClick={() => setMode(mode === "accept" ? "" : "accept")}>Accept</button>
          <button className="btn" disabled={!!busy} onClick={() => setMode(mode === "question" ? "" : "question")}>Ask a question</button>
          <button className="btn quiet" disabled={!!busy} onClick={() => setMode(mode === "decline" ? "" : "decline")}>Decline</button>
        </div>
        {mode && <div className="form">
          <label className="field">{mode === "question" ? "What would you like to know?"
            : mode === "accept" ? "Anything I should know? (optional)" : "Anything to add? (optional)"}
            <textarea className="input" rows={4} autoFocus value={note} onChange={e => setNote(e.target.value)}
              placeholder={mode === "question" ? "Can you do this without touching our theme?" : ""} /></label>
          <div className="row">
            <button className={`btn ${mode === "decline" ? "" : "primary"}`}
              disabled={!!busy || (mode === "question" && !note.trim())} onClick={() => decide(mode)}>
              {busy ? "Sending…" : mode === "accept" ? "Yes, accept" : mode === "decline" ? "Decline" : "Send question"}</button>
            <button className="btn quiet" onClick={() => { setMode(""); setNote(""); }}>Not yet</button>
          </div>
          <p className="sub small" style={{ margin: 0 }}>This goes only to me, the owner.</p>
        </div>}
      </section>}

      <p className="sub small" style={{ marginTop: 32, lineHeight: 1.7 }}>
        MailNex Owner · <a href="https://example.com">example.com</a> · <a href="/book">book a call</a><br />
        Private page, not indexed. I can see if it was opened. No ad tracking.
      </p>
    </article>}
  </main></div>;
}
