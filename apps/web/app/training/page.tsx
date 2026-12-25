"use client";
// Reply training mode: a practice inbox. Every person is simulated (.test),
// feedback is a deterministic rules rubric, progress is stored, and there is
// no send button anywhere on this page — by design. In the real inbox the
// rule stays exact-text approval.
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, Shell, Loading, ErrBox } from "../ui";
import { Note } from "../shared";

export default function Training() {
  const [d, setD] = useState<any>(undefined);
  const [sel, setSel] = useState<any>(null);
  const [choice, setChoice] = useState("");
  const [text, setText] = useState("");
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await api("/api/training");
    if (r.ok) { setD(r.data); setSel((s: any) => s ?? arr(r.data.scenarios)[0]); }
    else { setD(null); setErr(r.error); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const progressOf = (id: string) => arr(d?.progress).find((p: any) => p.scenarioId === id);
  const pick = (s: any) => { setSel(s); setChoice(""); setText(""); setResult(null); setErr(""); };
  const submit = async () => {
    if (!choice && !text.trim()) return setErr("Pick or write a reply.");
    setBusy(true); setErr("");
    const r = await post(`/api/training/${sel.id}/submit`,
      text.trim() ? { text } : { choiceId: choice });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setResult(r.data); load();
  };

  return <Shell active="/training" title="Training"
    sub="Practice inbox. Simulated. Nothing sends.">
    <ErrBox error={err} onRetry={load} />
    {d === undefined && <Loading what="practice" />}
    {d && <>
      <div className="proof" style={{ marginTop: 0 }}><span className="node-sq" aria-hidden="true" />
        <span><b>Simulated.</b> {d.note} Progress: {d.summary.attempted} of {d.summary.total} tried, {d.summary.mastered} mastered (85+), {d.summary.attempts} attempts.</span></div>
      <div className="cols cols-1-2" style={{ marginTop: 12 }}>
        <div className="card" style={{ marginTop: 0 }}>
          <h4>Practice inbox</h4>
          <div className="list">{arr(d.scenarios).map((s: any) => { const p = progressOf(s.id); return (
            <div key={s.id} style={{ display: "block", padding: "10px 8px",
              ...(sel?.id === s.id ? { background: "var(--accent-soft)", borderRadius: 8 } : {}) }}>
              <button className="btn quiet" style={{ padding: "2px 4px", textAlign: "left", whiteSpace: "normal", lineHeight: 1.45, border: "none", background: "transparent", boxShadow: "none" }}
                onClick={() => pick(s)}><b>{s.kind}</b> — {s.title}</button>
              <div className="row" style={{ justifyContent: "space-between", gap: 8, marginTop: 2 }}>
                <span className="li-m">{s.from}</span>
                <span className={`pill ${p?.best >= 85 ? "ok" : p?.attempts ? "warn" : ""}`} style={{ whiteSpace: "nowrap" }}>
                  {p?.attempts ? `best ${p.best} · ${p.attempts}×` : "not tried"}</span></div>
            </div>); })}</div>
          <p className="sub small" style={{ margin: "12px 0 0" }}>85+ = mastered. Retry free.</p>
        </div>

        {sel && <div>
          <div className="card" style={{ marginTop: 0 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>{sel.subject}</b><span className="pill warn">simulated</span></div>
            <p className="sub small" style={{ margin: "6px 0 0" }}>From {sel.from}</p>
            <div className="letter" style={{ marginTop: 12 }}>
              <p className="pre" style={{ margin: 0 }}>{sel.body}</p></div>
            <p className="sub" style={{ marginTop: 14, lineHeight: 1.7 }}><b style={{ color: "var(--text)" }}>Context:</b> {sel.context}</p>
            <p className="sub" style={{ lineHeight: 1.7 }}><b style={{ color: "var(--text)" }}>Goal:</b> {sel.goal}</p>

            <h4 style={{ marginTop: 18 }}>Pick or write</h4>
            <div className="stack" style={{ marginTop: 0 }}>{arr(sel.choices).map((c: any) =>
              <label className="pick" key={c.id} style={{ alignItems: "flex-start" }}>
                <input type="radio" name="choice" checked={choice === c.id && !text.trim()}
                  onChange={() => { setChoice(c.id); setText(""); setResult(null); }} />
                <span><b>{c.label}</b><br /><span className="pre sub small">{c.text}</span></span>
              </label>)}</div>
            <label className="field" style={{ marginTop: 14 }}>Your reply
              <textarea className="input" rows={6} value={text}
                placeholder="Write exact words…"
                onChange={(e) => { setText(e.target.value); setResult(null); }} />
              <small>Overrides pick. Nothing sent.</small></label>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn primary" disabled={busy} onClick={submit}>
                {busy ? "Scoring…" : "Score my reply"}</button>
              <span className="sub small">No AI, no cost, no send button.</span>
            </div>
          </div>

          {result && <div className="card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
              <h4 style={{ margin: 0 }}>Score {result.score} / 100</h4>
              <span className={`pill ${result.score >= 85 ? "ok" : result.score >= 60 ? "blue" : "warn"}`}>{result.grade}</span>
            </div>
            <div className="progress" style={{ margin: "12px 0" }} role="img"
              aria-label={`Score ${result.score} of 100`}>
              <i style={{ width: `${result.score}%` }} /></div>
            {result.choiceWhy && <p className="sub" style={{ lineHeight: 1.7 }}><b style={{ color: "var(--text)" }}>Why:</b> {result.choiceWhy}</p>}
            <div>{arr(result.feedback).map((x: any, i: number) => <div className="check" key={i}>
              <span className={`state ${x.ok ? "ok" : x.points < 0 ? "blocking" : "warning"}`}>
                {x.ok ? `+${x.points}` : x.points < 0 ? x.points : "Missed"}</span>
              <div>{x.label}{x.hint ? <><br /><small className="sub">{x.hint}</small></> : null}</div>
            </div>)}</div>
            <h4 style={{ marginTop: 16 }}>Best reply</h4>
            <div className="letter" style={{ marginTop: 0 }}>
              <b>{result.bestChoice.label}</b>
              <p className="pre sub" style={{ margin: "8px 0 0" }}>{result.bestChoice.text}</p>
              <p className="sub small" style={{ marginTop: 10 }}>{result.bestChoice.why}</p></div>
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.7 }}>{result.principle}<br />{result.source}</p>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={() => { setResult(null); setText(""); setChoice(""); }}>Try again</button>
              {(() => { const idx = arr(d.scenarios).findIndex((s: any) => s.id === sel.id);
                const next = arr(d.scenarios)[idx + 1];
                return next ? <button className="btn primary" onClick={() => pick(next)}>Next: {next.kind}</button>
                  : <a className="btn primary" href="/inbox">Real inbox</a>; })()}
            </div>
          </div>}
        </div>}
      </div>
    </>}
  </Shell>;
}
