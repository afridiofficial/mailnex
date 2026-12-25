"use client";
// Setup guide. Evidence outranks checkboxes: a step reads "proven" only
// when the database proves it, "marked done" is the owner's word labelled as
// such, and skipping the offer is a first-class choice — proposals and
// invoices simply keep refusing to invent a price. Reopenable forever;
// dismissing hides the dashboard banner, never the truth.
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, num, nfmt, when, Shell, Loading, ErrBox } from "../ui";
import { Note } from "../shared";

const STATE: Record<string, [string, string]> = {
  done: ["Proven", "ok"],
  marked_done: ["Marked done", "blue"],
  skipped: ["Skipped on purpose", "warn"],
  todo: ["Still to do", ""],
};
const GUIDE: Record<string, [string, string]> = {
  profile: ["/help/getting-started", "Getting started"],
  offer: ["/help/proposals-and-clients", "Proposals and clients"],
  mailbox: ["/help/choosing-mailboxes", "Choosing mailboxes"],
  dns: ["/help/dns-records-step-by-step", "DNS step by step"],
  ai: ["/help/deepseek-key-safely", "DeepSeek key safely"],
  list: ["/help/your-first-list", "Your first list"],
  pilot: ["/help/pilot-day-by-day", "Pilot day by day"],
};

export default function Start() {
  const [s, setS] = useState<any>(undefined);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const [sel, setSel] = useState(""); const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(async () => {
    const r = await api("/api/onboarding");
    if (r.ok) { setS(r.data); setErr(""); setSel(v => v || r.data?.next?.id || arr(r.data?.steps)[0]?.id || ""); }
    else { setS(null); setErr(r.error); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const steps = arr(s?.steps);
  const step = steps.find((x: any) => x.id === sel) ?? steps[0];
  const idx = Math.max(0, steps.findIndex((x: any) => x.id === step?.id));
  const act = async (what: string, body: any, done: string) => {
    setBusy(what); setMsg(""); setErr("");
    const r = what === "dismiss" || what === "undismiss"
      ? await post("/api/onboarding/dismiss", body)
      : await post(`/api/onboarding/steps/${encodeURIComponent(step.id)}`, body);
    setBusy("");
    if (r.ok) { setS(r.data); setMsg(done); setNote(""); }
    else setErr(r.error);
  };

  return <Shell active="/start" title="Setup"
    sub="Safe order. Nothing here turns sending on.">
    {s === undefined && <Loading what="setup" />}
    <ErrBox error={err} onRetry={load} />
    {s && <>
      <section className="hero" aria-label="Setup progress">
        <p className="eyebrow"><span className="node-sq" aria-hidden="true" />
          {s.demo ? "Demo · sending off" : "Your MailNex"} · proof, not ticks</p>
        <p className="verdict">{num(s.percent) >= 100
          ? "Setup done. Pilot next."
          : `${nfmt(s.done)} of ${nfmt(s.total)} steps proven${num(s.skipped) ? `, ${nfmt(s.skipped)} skipped on purpose` : ""}.`}</p>
        <p className="plain">{s.note}</p>
        {s.demo && <div className="demonote" style={{ marginTop: 12 }}><b>Demo.</b> Test rows may show “proven”. Pilot re-checks DNS, address, caps, do-not-email.</div>}
        <div className="progress" style={{ marginTop: 18, maxWidth: 560 }} role="img"
          aria-label={`Setup ${num(s.percent)} percent proven`}><i style={{ width: `${num(s.percent)}%` }} /></div>
        <div className="row" style={{ marginTop: 16 }}>
          {s.next && <button className="btn primary" onClick={() => setSel(s.next.id)}>Next — {s.next.label}</button>}
          <a className="btn" href="/help">Help</a>
          <a className="btn" href="/pilot">Pilot</a>
          {s.dismissed
            ? <button className="btn quiet" disabled={!!busy}
                onClick={() => act("undismiss", { dismissed: false }, "Banner back.")}>
                Show banner</button>
            : <button className="btn quiet" disabled={!!busy}
                onClick={() => act("dismiss", { dismissed: true }, "Banner hidden.")}>
                Hide banner</button>}
        </div>
        {s.dismissed && <p className="sub small" style={{ margin: "12px 0 0" }}>
          The banner is hidden{s.dismissedAt ? ` since ${when(s.dismissedAt)} Dhaka` : ""} </p>}
      </section>
      <Note>{msg}</Note>

      <div className="cols cols-1-2">
        <section className="card" aria-label="Setup steps">
          <div className="panel-head"><h3>Steps</h3><span className="sub">safe order</span></div>
          <div className="steps">
            {steps.map((x: any, i: number) => {
              const [t, c] = STATE[x.status] ?? [x.status, ""];
              return <button key={x.id} className={`stepbtn${x.id === step?.id ? " sel" : ""}`}
                aria-current={x.id === step?.id ? "step" : undefined} onClick={() => { setSel(x.id); setNote(""); }}>
                <span className={`mark${x.status === "done" || x.status === "marked_done" ? " yes" : x.status === "skipped" ? " skip-m" : ""}`} aria-hidden="true">
                  {x.status === "done" || x.status === "marked_done"
                    ? <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5l3.2 3.2L13 4.5" /></svg>
                    : x.status === "skipped" ? "—" : i + 1}</span>
                <span style={{ minWidth: 0 }}>
                  <span className="li-t">{x.label}</span>
                  <span className="li-m" style={{ display: "block" }}>{t}{x.skippable ? "" : " · cannot be skipped"}</span>
                </span>
                <span className={`pill ${c}`} style={{ marginLeft: "auto", flex: "none" }}>{x.status === "todo" ? "To do" : x.status === "skipped" ? "Skipped" : "Done"}</span>
              </button>;
            })}
          </div>
          <p className="sub small" style={{ margin: "16px 0 0", lineHeight: 1.65 }}>
            Proven = database shows it. Marked done = your word.</p>
        </section>

        {step && <section className="card" aria-label={step.label}>
          <p className="eyebrow">Step {idx + 1} of {steps.length} · {(STATE[step.status] ?? [step.status])[0]}</p>
          <h3 style={{ margin: "10px 0 0", fontSize: 22, letterSpacing: "-.01em" }}>{step.label}</h3>
          <p className="sub" style={{ marginTop: 10, lineHeight: 1.75, maxWidth: 680 }}>{step.why}</p>

          <div className="proof">
            <span className="node-sq" aria-hidden="true" />
            <span><b style={{ color: "var(--text)" }}>Proof:</b> {step.evidence}
              {step.note ? <> Note: “{step.note}”{step.at ? ` (${when(step.at)} Dhaka)` : ""}.</> : null}
              {step.status === "marked_done" && !step.evidenceDone
                ? " Marked done, not proven yet. Pilot may block." : ""}
              {step.id === "offer" && step.status === "skipped"
                ? " Skipped: no price invented. Proposals need exact price." : ""}
            </span>
          </div>

          <div className="row" style={{ marginTop: 20 }}>
            <a className="btn primary" href={step.href}>Do it</a>
            {GUIDE[step.id] && <a className="btn" href={GUIDE[step.id][0]}>Guide: {GUIDE[step.id][1]}</a>}
            <a className="btn quiet" href={`/agent?new=1&ask=${encodeURIComponent(`Help me with setup step: ${step.label}`)}`}>Ask agent</a>
          </div>

          <div className="form">
            <label className="field">Note (optional)
              <input className="input" value={note} onChange={e => setNote(e.target.value)}
                placeholder={step.id === "offer" ? "Decide later" : "Decision / missing…"} />
              <small>No passwords/keys here or in chat.</small>
            </label>
            <div className="row">
              {step.status !== "done" && step.status !== "marked_done" &&
                <button className="btn" disabled={!!busy}
                  onClick={() => act("done", { status: "done", ...(note.trim() ? { note: note.trim() } : {}) },
                    "Marked done.")}>
                  {busy === "done" ? "Saving…" : "Mark done"}</button>}
              {step.skippable && step.status !== "skipped" &&
                <button className="btn quiet" disabled={!!busy}
                  onClick={() => act("skipped", { status: "skipped", ...(note.trim() ? { note: note.trim() } : {}) },
                    step.id === "offer"
                      ? "Offer skipped. Nothing invented."
                      : "Skipped.")}>
                  {busy === "skipped" ? "Saving…" : step.id === "offer" ? "Skip the offer" : "Skip for now"}</button>}
              {!step.skippable && step.status === "todo" &&
                <span className="pill warn">cannot be skipped</span>}
              {(step.status === "skipped" || step.status === "marked_done") &&
                <button className="btn quiet" disabled={!!busy}
                  onClick={() => act("todo", { status: "todo" }, "Back on list.")}>
                  Put it back on the list</button>}
            </div>
          </div>

          <div className="row" style={{ marginTop: 24, justifyContent: "space-between", borderTop: "1px solid var(--line)", paddingTop: 16 }}>
            <button className="btn quiet" disabled={idx === 0} onClick={() => setSel(steps[idx - 1].id)}>← Previous</button>
            <span className="sub small">{idx + 1} of {steps.length}</span>
            <button className="btn quiet" disabled={idx >= steps.length - 1} onClick={() => setSel(steps[idx + 1].id)}>Next →</button>
          </div>
        </section>}
      </div>

      <section className="card" style={{ marginTop: 12 }}>
        <div className="panel-head"><h3>Still needed</h3>
          <span className="sub"></span>
          <a href="/help/getting-started">Guide</a></div>
        <div className="minis">
          {[["Outreach domains", "Never example.com. DNS green first."],
            ["Mailboxes", "You choose provider/count."],
            ["Business address", "Needed in footer before sending."],
            ["Offer and price", "Wait is fine."],
            ["First real list", "Yours, checked, US/UK first."],
            ["PC or VPS", "DeepSeek key optional, private, never chat."]]
            .map(([k, h]) => <div className="mini" key={k}><div className="k">{k}</div>
              <div className="h" style={{ fontSize: 13, marginTop: 6 }}>{h}</div></div>)}
        </div>
      </section>
    </>}
  </Shell>;
}
