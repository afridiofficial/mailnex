"use client";
// Copy lab. Deterministic checks with their reasons printed, a library that
// stays UNCONFIRMED until the owner confirms it, brackets where terms are his,
// and no reply-rate forecast anywhere — the learning engine speaks when real
// sends exist, and until then a checklist score is all anyone honestly has.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, post, patch, arr, num, label, nfmt, Shell, Loading, ErrBox } from "../ui";
import { Note, AiSource } from "../shared";
import { Tip } from "../wave7";
import { CopyBtn } from "../wave6";

function ScoreLine({ l, v, hint }: any) {
  return <div>
    <div className="row" style={{ justifyContent: "space-between" }}>
      <span className="sub small">{l}</span>
      <b className="mono" style={{ fontSize: 13 }}>{v == null ? "—" : `${nfmt(v)} / 100`}</b>
    </div>
    <div className="progress" style={{ marginTop: 6 }} role="img" aria-label={`${l} ${v ?? "not scored"} of 100`}>
      <i style={{ width: `${Math.max(0, Math.min(100, num(v)))}%` }} /></div>
    {hint && <p className="sub small" style={{ margin: "6px 0 0", lineHeight: 1.6 }}>{hint}</p>}
  </div>;
}

function Analysis({ a }: { a: any }) {
  if (!a) return <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}>
    Checks appear here, with reasons. No predictions.</p>;
  const issues = arr(a.lint?.issues);
  return <div style={{ display: "grid", gap: 18 }}>
    <div className="row" style={{ justifyContent: "space-between" }}>
      <b style={{ fontSize: 16 }}>{a.sendableShape ? "Looks clean" : "Fix first"}</b>
      <span className={`pill ${a.sendableShape ? "ok" : "bad"}`}>
        {a.sendableShape ? "checks pass" : "reasons below"}</span>
    </div>
    <ScoreLine l="Personalisation that can be checked" v={a.personalisation?.score}
      hint={a.personalisation?.note} />
    <div className="chips">
      {arr(a.personalisation?.signals).map((s: any) =>
        <span key={s.label} className={`pill ${s.present ? "ok" : "warn"}`}>
          {s.present ? "✓" : "missing"} {s.label} · {s.points} pts</span>)}
    </div>
    <ScoreLine l="Subject checklist" v={a.subject?.score} hint={a.subject?.note} />
    {(arr(a.subject?.issues).length > 0 || arr(a.subject?.good).length > 0) && <div className="sub small" style={{ lineHeight: 1.7 }}>
      {arr(a.subject.good).map((x: string, i: number) => <div key={`g${i}`}>✓ {x}</div>)}
      {arr(a.subject.issues).map((x: string, i: number) => <div key={`i${i}`}>— {x}</div>)}
      <div className="mono" style={{ marginTop: 4 }}>{nfmt(a.subject?.characters)} chars · {nfmt(a.subject?.words)} words</div>
    </div>}
    <div className="minis">
      <div className="mini"><div className="k">Words</div><div className="v">{nfmt(a.metrics?.words)}</div>
        <div className="h">{nfmt(a.reading?.sentences)} sentences</div></div>
      <div className="mini"><div className="k">Reading</div><div className="v">Flesch {a.reading?.flesch ?? "—"}</div>
        <div className="h">grade {a.reading?.grade ?? "—"} · {a.reading?.plain}</div></div>
      <div className="mini"><div className="k">Links / images</div>
        <div className="v">{nfmt(a.metrics?.links)} / {nfmt(a.metrics?.images)}</div>
        <div className="h">email 1: few links</div></div>
      <div className="mini"><div className="k">Questions</div><div className="v">{nfmt(a.metrics?.questions)}</div>
        <div className="h">one yes/no question is best</div></div>
      <div className="mini"><div className="k">Tags</div>
        <div className="v txt mono" style={{ fontSize: 12 }}>{arr(a.metrics?.mergeTags).join(" ") || "none"}</div>
        <div className="h">needs real audit behind it</div></div>
      <div className="mini"><div className="k">Spam words</div>
        <div className="v txt">{arr(a.metrics?.spamWords).join(", ") || "none found"}</div>
        <div className="h">{nfmt(a.spam?.metrics?.exclamations)} ! marks</div></div>
    </div>
    {issues.length > 0 && <div>
      <p className="subh" style={{ marginTop: 0 }}>Checks</p>
      <ul className="trace">{issues.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
    </div>}
    {(arr(a.spam?.blocks).length > 0 || arr(a.spam?.warnings).length > 0) && <div>
      <p className="subh" style={{ marginTop: 0 }}>Spam risk</p>
      <div className="chips">
        {arr(a.spam.blocks).map((x: string, i: number) => <span className="pill bad" key={`b${i}`}>{x}</span>)}
        {arr(a.spam.warnings).map((x: string, i: number) => <span className="pill warn" key={`w${i}`}>{x}</span>)}
      </div>
    </div>}
    {arr(a.suggestions).length > 0 && <div>
      <p className="subh" style={{ marginTop: 0 }}>Worth fixing</p>
      <ul className="trace">{arr(a.suggestions).map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
    </div>}
    <p className="sub small" style={{ margin: 0, lineHeight: 1.65 }}>{a.note}</p>
  </div>;
}

export default function Copy() {
  const [d, setD] = useState<any>(undefined);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const [kind, setKind] = useState("template"); const [cat, setCat] = useState("");
  const [item, setItem] = useState<any>(null);
  const [f, setF] = useState<any>({ name: "", category: "tracking", subject: "", body: "", notes: "", kind: "template" });
  const [a, setA] = useState<any>(null); const [coach, setCoach] = useState<any>(null);
  const [subjects, setSubjects] = useState("one tracking thing I could not observe\nquick question about {{company}}\nFREE GUARANTEED 10x REVENUE!!!");
  const [subOut, setSubOut] = useState<any>(null);

  const load = useCallback(async () => {
    const r = await api("/api/copy");
    if (r.ok) setD(r.data); else { setD(null); setErr(r.error); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const items = useMemo(() => arr(d?.items)
    .filter((x: any) => x.kind === kind && (!cat || x.category === cat)), [d, kind, cat]);
  const cats = [...new Set(arr(d?.items).filter((x: any) => x.kind === kind).map((x: any) => x.category))];
  const brackets = /\[|TBC|NOT confirmed/i.test(`${f.subject} ${f.body}`);

  const open = (x: any) => {
    setItem(x); setA(null); setCoach(null);
    setF({ name: x.name, category: x.category, subject: x.subject ?? "", body: x.body, notes: x.notes ?? "", kind: x.kind });
    document.getElementById("editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const analyse = async (what = "analyse") => {
    if (!f.body.trim()) { setErr("Write or open copy first."); return; }
    setBusy(what); setErr("");
    const r = await post(what === "coach" ? "/api/copy/coach" : "/api/copy/analyse",
      { subject: f.subject, body: f.body });
    setBusy("");
    if (!r.ok) { setErr(r.error); return; }
    if (what === "coach") { setCoach(r.data); setA(r.data.analysis); } else setA(r.data);
  };

  return <Shell active="/copy" title="Copy lab"
    sub="Short and honest. Templates are unconfirmed drafts. No reply-rate prediction.">
    <Tip id="copy-observation" title="Use what you saw." href="/help/email-opens-truth">One real finding beats a clever subject.</Tip>
    <ErrBox error={err} onRetry={load} />
    <Note>{msg}</Note>
    {d === undefined && <Loading what="copy" />}

    {d && <>
      <div className="proof" style={{ marginTop: 4 }}>
        <span className="node-sq" aria-hidden="true" />
        <span><b style={{ color: "var(--text)" }}>Unconfirmed until you confirm.</b> {d.note}</span>
      </div>

      <div className="cols cols-1-2" style={{ marginTop: 20 }}>
        <section className="card" aria-label="Copy library">
          <div className="panel-head"><h3>Library</h3>
            <div className="seg" role="group" aria-label="Kind" style={{ marginLeft: "auto" }}>
              {[["template", `Templates (${arr(d.items).filter((x: any) => x.kind === "template").length})`],
                ["snippet", `Snippets (${arr(d.items).filter((x: any) => x.kind === "snippet").length})`]]
                .map(([id, t]) => <button key={id} aria-pressed={kind === id}
                  onClick={() => { setKind(id); setCat(""); }}>{t}</button>)}
            </div></div>
          <div className="chips" role="group" aria-label="Categories">
            <button className="chip" aria-pressed={!cat} onClick={() => setCat("")}>All</button>
            {cats.map((c: string) => <button key={c} className="chip" aria-pressed={cat === c}
              style={cat === c ? { borderColor: "var(--violet)", background: "var(--accent-soft)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
              onClick={() => setCat(cat === c ? "" : c)}>{label(c)}</button>)}
          </div>
          <div className="list" style={{ marginTop: 10 }}>
            {items.map((x: any) => <div key={x.id} style={{ alignItems: "flex-start" }}>
              <span style={{ minWidth: 0 }}>
                <button className="textbtn" style={{ fontWeight: 600, color: "var(--text)", textAlign: "left" }}
                  onClick={() => open(x)}>{x.name}</button>
                <div className="li-m" style={{ lineHeight: 1.55 }}>
                  {x.subject ? <>Subject: “{x.subject}” · </> : null}
                  {String(x.body).slice(0, 110)}{String(x.body).length > 110 ? "…" : ""}</div>
                <div className="chips" style={{ marginTop: 7 }}>
                  <span className={`pill ${x.confirmed ? "ok" : "warn"}`}>
                    {x.confirmed ? "Confirmed" : "Unconfirmed draft"}</span>
                  <span className="pill">{label(x.category)}</span>
                  {x.seeded && <span className="pill">starter</span>}
                  {x.analysis && <span className="pill blue">{nfmt(x.analysis.words)} words · personal {nfmt(x.analysis.personalisation)} · subject {nfmt(x.analysis.subjectScore)}</span>}
                  {/\[|TBC/i.test(`${x.subject ?? ""} ${x.body}`) && <span className="pill bad">brackets — blocked</span>}
                </div>
              </span>
              <button className="btn quiet" style={{ marginLeft: "auto", flex: "none" }} onClick={() => open(x)}>Open</button>
            </div>)}
            {items.length === 0 && <p className="sub">Nothing here yet. Write and save.</p>}
          </div>
          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn" onClick={() => { setItem(null); setA(null); setCoach(null);
              setF({ name: "", category: kind === "snippet" ? "closers" : "tracking", subject: "", body: "", notes: "", kind }); }}>
              New {kind}</button>
          </div>
        </section>

        <div style={{ display: "grid", gap: 12, alignContent: "start", minWidth: 0 }}>
          <section className="card" id="editor" aria-label="Copy editor">
            <div className="panel-head">
              <h3>{item ? item.name : `New ${f.kind}`}</h3>
              {item && <span className={`pill ${item.confirmed ? "ok" : "warn"}`}>
                {item.confirmed ? "Confirmed" : "Unconfirmed draft"}</span>}
              {brackets && f.body && <span className="pill bad">Brackets remain</span>}
            </div>
            <div className="form" style={{ marginTop: 0 }}>
              <div className="form2">
                <label className="field">Name
                  <input className="input" value={f.name} onChange={e => setF({ ...f, name: e.target.value })}
                    placeholder="Tracking fix — first email, UK beauty" /></label>
                <label className="field">Category
                  <input className="input" value={f.category} onChange={e => setF({ ...f, category: e.target.value })} />
                  <small>tracking · cro · ai_agent · reactivation · referral · breakup · closers · honesty · objections</small></label>
              </div>
              {f.kind === "template" && <label className="field">Subject
                <input className="input" value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })}
                  placeholder="one tracking thing on {{company}}" />
                <small>Clear, no fake Re:, no shouting.</small></label>}
              <label className="field">Email text
                <textarea className="input" rows={11} value={f.body} onChange={e => setF({ ...f, body: e.target.value })}
                  placeholder={"Hi {{firstName}},\n\nI checked {{company}} and {{observation}}.\n\nWorth a two-line breakdown?\n\nthe owner\nNot relevant? Reply “stop” and I won't email you again."} />
                <small>50–90 words. Signature + unsubscribe added for you. [Brackets] block sending.</small>
              </label>
              <label className="field">Notes
                <input className="input" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })}
                  placeholder="When to use this" /></label>
              <div className="row">
                <button className="btn primary" disabled={!!busy} onClick={() => analyse()}>
                  {busy === "analyse" ? "Checking…" : "Analyse it"}</button>
                <button className="btn" disabled={!!busy} onClick={() => analyse("coach")}>
                  {busy === "coach" ? "Reading…" : "Ask the coach"}</button>
                <button className="btn" disabled={!!busy || !f.body.trim()} onClick={async () => {
                  setBusy("save"); setErr("");
                  const body = { kind: f.kind, name: f.name.trim() || "Untitled", category: f.category,
                    subject: f.kind === "template" ? f.subject : null, body: f.body, notes: f.notes };
                  const r = item ? await patch(`/api/copy/${item.id}`, body) : await post("/api/copy", body);
                  setBusy("");
                  if (r.ok) { setItem(r.data.item); if (r.data.analysis) setA(r.data.analysis);
                    setMsg(`Saved “${r.data.item.name}” — still ${r.data.item.confirmed ? "confirmed" : "unconfirmed"}. Nothing sent.`); load(); }
                  else setErr(r.error);
                }}>{busy === "save" ? "Saving…" : item ? "Save changes" : "Save to the library"}</button>
                {f.body && <CopyBtn text={f.subject ? `${f.subject}\n\n${f.body}` : f.body} label="Copy" />}
              </div>
              {item && <div className="row" style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}>
                {item.confirmed
                  ? <button className="btn quiet" disabled={!!busy} onClick={async () => {
                      const r = await patch(`/api/copy/${item.id}`, { confirmed: false });
                      if (r.ok) { setItem(r.data.item); setMsg("Back to unconfirmed."); load(); } else setErr(r.error);
                    }}>Un-confirm</button>
                  : <button className="btn" disabled={!!busy} onClick={async () => {
                      if (!confirm(`Confirm “${item.name}”?` + (brackets ? " Brackets remain — still blocked." : "") + " Terms are true and yours.")) return;
                      const r = await patch(`/api/copy/${item.id}`, { confirmed: true });
                      if (r.ok) { setItem(r.data.item); setMsg("Confirmed by you."); load(); } else setErr(r.error);
                    }}>Confirm</button>}
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  if (!confirm(`Delete “${item.name}”?`)) return;
                  const r = await api(`/api/copy/${item.id}`, { method: "DELETE" });
                  if (r.ok) { setItem(null); setF({ ...f, name: "", subject: "", body: "", notes: "" }); setA(null);
                    setMsg("Deleted from the library."); load(); } else setErr(r.error);
                }}>Delete</button>
                <span className="sub small">Only you can confirm.</span>
              </div>}
            </div>
          </section>

          <section className="card" aria-label="Analysis">
            <div className="panel-head"><h3>Analysis</h3><span className="sub">reasons, not predictions</span></div>
            <Analysis a={a} />
            {coach && <div style={{ marginTop: 20, borderTop: "1px solid var(--line)", paddingTop: 16 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b style={{ fontSize: 15 }}>The coach</b><AiSource ai={coach.ai} /></div>
              <p style={{ lineHeight: 1.7, marginTop: 10 }}>{coach.coach?.verdict}</p>
              {arr(coach.coach?.fixes).length > 0 && <ul className="trace">
                {[...new Set(arr(coach.coach.fixes))].slice(0, 10).map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>}
              {coach.coach?.rewrite
                ? <><p className="subh">Shorter version</p>
                    <div className="letter"><p className="pre" style={{ margin: 0 }}>{coach.coach.rewrite}</p></div>
                    <div className="row" style={{ marginTop: 12 }}>
                      <button className="btn" onClick={() => { setF({ ...f, body: coach.coach.rewrite });
                        setMsg("In editor, unsaved. Check it again."); }}>Use it</button>
                      <CopyBtn text={coach.coach.rewrite} label="Copy rewrite" /></div></>
                : <p className="sub small" style={{ marginTop: 10, lineHeight: 1.65 }}>
                    No rewrite. Use the fixes above.</p>}
              <p className="sub small" style={{ marginTop: 10 }}>{coach.note}</p>
            </div>}
          </section>
        </div>
      </div>

      <section className="card" style={{ marginTop: 28 }}>
        <div className="panel-head"><h3>Subject tester</h3><span className="sub">checklist only</span></div>
        <div className="cols cols-1-1" style={{ marginTop: 0 }}>
          <div className="form" style={{ marginTop: 0 }}>
            <label className="field">One subject per line
              <textarea className="input" rows={6} value={subjects} onChange={e => setSubjects(e.target.value)} />
              <small>Catches shouting, spam words, length.</small></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy} onClick={async () => {
                const list = subjects.split("\n").map(x => x.trim()).filter(Boolean);
                if (!list.length) { setErr("Add a subject."); return; }
                setBusy("subjects"); setErr("");
                const r = await post("/api/copy/subject-test", { subjects: list });
                setBusy("");
                if (r.ok) setSubOut(r.data); else setErr(r.error);
              }}>{busy === "subjects" ? "Checking…" : "Check these subjects"}</button>
              <a className="btn quiet" href="/insights">Insights</a>
            </div>
          </div>
          <div>
            {!subOut && <p className="sub" style={{ lineHeight: 1.7, margin: 0 }}>
              Example 3 should fail. Real results live in Insights.</p>}
            <div style={{ display: "grid", gap: 14 }}>
              {arr(subOut?.results).map((r: any, i: number) => <div key={i}
                style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 14 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <b style={{ minWidth: 0, overflowWrap: "anywhere" }}>“{r.subject}”</b>
                  <span className={`pill ${num(r.score) >= 80 ? "ok" : num(r.score) >= 60 ? "warn" : "bad"}`}>{nfmt(r.score)}/100</span>
                </div>
                <div className="sub small" style={{ marginTop: 8, lineHeight: 1.7 }}>
                  {arr(r.good).map((x: string, j: number) => <div key={`g${j}`}>✓ {x}</div>)}
                  {arr(r.issues).map((x: string, j: number) => <div key={`i${j}`}>— {x}</div>)}
                  <span className="mono">{nfmt(r.characters)} chars · {nfmt(r.words)} words</span>
                </div>
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn quiet" onClick={() => { setF({ ...f, subject: r.subject, kind: "template" });
                    document.getElementById("editor")?.scrollIntoView({ behavior: "smooth" }); }}>Use</button>
                </div>
              </div>)}
            </div>
          </div>
        </div>
      </section>
    </>}
  </Shell>;
}
