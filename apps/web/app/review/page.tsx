"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, post, patch, arr, conf, when, label, readable, ageText, ageHoursOf, Shell, Loading, ErrBox, Empty } from "../ui";
import { AiSource } from "../shared";

function Trace({ trace }: { trace: any }) {
  const items = Array.isArray(trace) ? trace
    : trace && typeof trace === "object" ? (arr(trace.claims).length ? trace.claims : Object.entries(trace).map(([k, v]) => ({ [k]: v })))
    : trace ? [trace] : [];
  if (!items.length)
    return <p className="sub small" style={{ margin: "8px 0 0" }}>
      No proof recorded. Check each fact yourself.</p>;
  return (
    <ul className="trace">
      {items.map((t: any, i: number) => {
        if (!t || typeof t !== "object") return <li key={i}>{String(t)}</li>;
        const claim = t.claim ?? t.statement ?? t.text ?? t.label;
        const src = t.evidence ?? t.source ?? t.observation ?? t.observationId ?? t.observation_id ?? t.basis;
        return (
          <li key={i}>
            {claim ? <>“{String(claim)}”</> : readable(t)}
            {src ? <span className="sub"> — proof: {readable(src)}</span> : claim ? <span className="sub"> — no proof</span> : null}
            {t.confidence !== undefined ? <span className="sub"> · {conf(t.confidence)} confident</span> : null}
            {t.supported === false ? <span className="pill bad" style={{ marginLeft: 6 }}>unsupported</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

export default function Review() {
  const [drafts, setDrafts] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [sel, setSel] = useState<string>("");
  const [edit, setEdit] = useState<{ id: string; subject: string; body: string } | null>(null);
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const [picked, setPicked] = useState<string[]>([]); const [skipped, setSkipped] = useState<any[]>([]);
  const [regen, setRegen] = useState<any>(null); const [guidance, setGuidance] = useState("");
  const state = useRef<any>({});
  state.current = { drafts, sel, busy, editing: !!edit || !!rejecting };

  const load = useCallback(async () => {
    setErr("");
    const r = await api("/api/review");
    if (!r.ok) { setDrafts([]); setErr(r.error); return; }
    // Oldest first: a draft held for a day is a sequence already slipping.
    const d = arr(r.data?.drafts ?? r.data).sort((x: any, y: any) =>
      (+new Date(x.createdAt ?? 0)) - (+new Date(y.createdAt ?? 0)));
    setDrafts(d); setSel((s) => (d.some((x) => x.id === s) ? s : d[0]?.id ?? ""));
  }, []);
  useEffect(() => { load(); }, [load]);

  const drop = (id: string, msg: string) => {
    setDrafts((d) => {
      const next = (d ?? []).filter((x) => x.id !== id);
      setSel(next[0]?.id ?? ""); return next;
    });
    setEdit(null); setRejecting(null); setNote(msg);
  };

  const act = useCallback(async (id: string, kind: "approve" | "reject", reason?: string) => {
    if (!id || state.current.busy) return;
    setBusy(id); setErr(""); setNote("");
    const r = await post(`/api/drafts/${encodeURIComponent(id)}/${kind}`,
      kind === "reject" && reason?.trim() ? { reason: reason.trim() } : {});
    setBusy("");
    if (r.ok) drop(id, kind === "approve"
      ? "Approved. Final safety checks still run before sending. Demo: no real email leaves."
      : "Rejected. It will not send.");
    else setErr(r.error);
  }, []);

  // a = approve selected, r = open reject, j/k = move. Never while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || state.current.editing) return;
      if (/INPUT|TEXTAREA|SELECT/.test(t?.tagName ?? "") || t?.isContentEditable) return;
      const d = state.current.drafts ?? []; if (!d.length) return;
      const i = Math.max(0, d.findIndex((x: any) => x.id === state.current.sel));
      if (e.key === "a") act(d[i].id, "approve");
      else if (e.key === "r") setRejecting({ id: d[i].id, reason: "" });
      else if (e.key === "j") setSel(d[Math.min(d.length - 1, i + 1)].id);
      else if (e.key === "k") setSel(d[Math.max(0, i - 1)].id);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act]);

  const saveEdit = async () => {
    if (!edit) return;
    if (!edit.subject.trim() || !edit.body.trim()) { setErr("Subject and body can't be empty."); return; }
    setBusy(edit.id); setErr("");
    const r = await patch(`/api/drafts/${encodeURIComponent(edit.id)}`, { subject: edit.subject, body: edit.body });
    setBusy("");
    if (!r.ok) { setErr(r.error); return; }
    setDrafts((d) => (d ?? []).map((x) => (x.id === edit.id ? { ...x, subject: edit.subject, body: edit.body } : x)));
    setEdit(null); setNote("Saved. Still in queue — approve when ready. Facts you added are yours to check.");
  };

  return (
    <Shell active="/review" title="Review"
      sub={<>Drafts that need your OK. Keys: <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>a</kbd> approve · <kbd>r</kbd> reject.</>}>
      <ErrBox error={err} onRetry={load} />
      {note && <div className="card okbox"><p style={{ margin: 0 }}>{note}</p></div>}
      {drafts === null && <Loading what="the queue" />}
      {drafts?.length === 0 && !err && (
        <Empty title="Queue is clear">
          Nothing waiting. <a href="/upload">Upload a list</a> to start.
        </Empty>
      )}
      {drafts && drafts.length > 0 && (() => {
        const ages = drafts.map((d: any) => d.ageHours ?? ageHoursOf(d.createdAt)).filter((x: any) => x !== null);
        const oldest = ages.length ? Math.max(...ages) : null;
        const late = ages.filter((x: number) => x >= 24).length;
        return <p className="sub" style={{ marginTop: 16 }}>
          {drafts.length} waiting, oldest first
          {oldest !== null && <> · oldest <b className={oldest >= 24 ? "age old" : ""}>{ageText(oldest)}</b></>}
          {late > 0 && <> · <b style={{ color: "var(--bad)" }}>{late} over a day</b></>}
          {" "}· aim: same day</p>;
      })()}
      {drafts && drafts.length > 0 && <div className="card" style={{marginTop:12}}>
        <div className="row" style={{justifyContent:"space-between"}}>
          <span><b>Bulk review</b> <span className="sub">· {picked.length} of {drafts.length} picked. Each is checked alone. Replies can't bulk-approve.</span></span>
          <span className="row">
            <button className="btn quiet" onClick={()=>setPicked(picked.length===drafts.length?[]:drafts.map((d:any)=>d.id))}>{picked.length===drafts.length?"Clear":"Select all"}</button>
            {[["approve","Approve selected"],["reject","Reject selected"]].map(([a,t])=>
              <button key={a} className={`btn ${a==="approve"?"good":"danger"}`} disabled={!picked.length||!!busy} onClick={async()=>{
                if(!confirm(`${t} — ${picked.length} draft(s)? Each is checked alone. Demo: Mailpit only.`))return;
                setBusy("bulk"); setErr(""); const r=await post("/api/review/bulk",{action:a,draftIds:picked}); setBusy("");
                if(!r.ok){setErr(r.error);return;} setSkipped(arr(r.data.skipped)); setPicked([]);
                setNote(`${r.data.done??arr(r.data.drafts).length} ${a==="approve"?"approved":"rejected"}, ${arr(r.data.skipped).length} skipped — reasons below.`); load();}}>{t}</button>)}
          </span></div>
        {skipped.length>0 && <ul className="trace">{skipped.map((x:any,i:number)=><li key={i}><b>Skipped:</b> {x.reason}</li>)}</ul>}
        {regen && <p className="sub" style={{margin:"10px 0 0"}}>New <b>version {regen.draft?.version}</b>. Old version {regen.previous?.version} kept. <AiSource ai={regen.ai}/> {regen.note}</p>}
      </div>}
      <div className="stack">
        {(drafts ?? []).map((d: any) => (
          <article key={d.id} className={`card ${sel === d.id ? "sel" : ""}`} onClick={() => setSel(d.id)}>
            <div className="row">
              <label className="row" style={{gap:6}} onClick={(e)=>e.stopPropagation()}>
                <input type="checkbox" aria-label={`Select draft for ${d.companyName??d.leadEmail}`} checked={picked.includes(d.id)}
                  onChange={(e)=>setPicked(e.target.checked?[...picked,d.id]:picked.filter(x=>x!==d.id))}/></label>
              <span className="pill warn">{label(d.status ?? "needs review")}</span>
              <span className="pill">v{d.version??1}{d.parentDraftId?" · regenerated, earlier version kept":""}</span>
              {d.stepNumber && <span className="pill">step {d.stepNumber}</span>}
              {d.kind && <span className="pill">{label(d.kind)}</span>}
              <span className={`pill ${Number(d.confidence) >= (Number(d.confidence) <= 1 ? 0.85 : 85) ? "ok" : "hot"}`}>
                {d.confidence == null ? "confidence unknown" : `confidence ${conf(d.confidence)}`}</span>
              {(() => { const h = d.ageHours ?? ageHoursOf(d.createdAt); return h === null ? null : (
                <span className={`pill ${h >= 24 ? "bad" : h >= 8 ? "warn" : ""}`}
                  title={d.createdAt ? `Written ${when(d.createdAt)} Dhaka` : undefined}>
                  waiting {ageText(h)}{h >= 24 ? " — over a day" : ""}</span>); })()}
              <span className="sub small">{d.companyName ?? "Unknown brand"} · {d.leadEmail ?? "no lead email"} · {when(d.createdAt)} Dhaka</span>
            </div>
            {d.reviewReason && <p style={{ margin: "10px 0 0" }}><strong>Why:</strong> <span className="sub">{readable(d.reviewReason)}</span></p>}

            {edit?.id === d.id ? (
              <div className="form">
                <label className="field">Subject
                  <input className="input" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></label>
                <label className="field">Body
                  <textarea className="input" rows={12} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></label>
                <div className="row">
                  <button className="btn primary" disabled={busy === d.id} onClick={saveEdit}>{busy === d.id ? "Saving…" : "Save edit"}</button>
                  <button className="btn" onClick={() => setEdit(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <>
                <div className="letter">
                  <h3 style={{ margin: "0 0 12px", fontSize: 17 }}>{d.subject || "(no subject)"}</h3>
                  <p className="pre" style={{ margin: 0, maxWidth: 680 }}>{d.body || "(empty body)"}</p>
                </div>
              </>
            )}

            <h4 className="trace-h">Facts &amp; proof</h4>
            <Trace trace={d.claimTrace} />

            {rejecting?.id === d.id ? (
              <div className="form">
                <label className="field">Why? (optional)
                  <input className="input" autoFocus placeholder="e.g. too strong, wrong angle"
                    value={rejecting.reason} onChange={(e) => setRejecting({ ...rejecting, reason: e.target.value })} /></label>
                <div className="row">
                  <button className="btn danger" disabled={busy === d.id} onClick={() => act(d.id, "reject", rejecting.reason)}>
                    {busy === d.id ? "Rejecting…" : "Confirm reject"}</button>
                  <button className="btn" onClick={() => setRejecting(null)}>Cancel</button>
                </div>
              </div>
            ) : edit?.id !== d.id && (
              <div className="row" style={{ marginTop: 18 }}>
                <button className="btn good" disabled={!!busy} onClick={() => act(d.id, "approve")}>
                  {busy === d.id ? "Working…" : "Approve"}</button>
                <button className="btn" disabled={!!busy}
                  onClick={() => setEdit({ id: d.id, subject: d.subject ?? "", body: d.body ?? "" })}>Edit</button>
                <button className="btn danger" disabled={!!busy} onClick={() => setRejecting({ id: d.id, reason: "" })}>Reject</button>
                <input className="input" style={{maxWidth:300}} placeholder="New angle (not new facts)"
                  value={sel===d.id?guidance:""} onFocus={()=>setSel(d.id)} onChange={(e)=>setGuidance(e.target.value)} />
                <button className="btn quiet" disabled={!!busy} onClick={async()=>{setBusy(d.id);setErr("");
                  const r=await post(`/api/drafts/${d.id}/regenerate`,{guidance:guidance||undefined}); setBusy("");
                  if(!r.ok){setErr(r.error);return;} setRegen(r.data); setGuidance(""); load();}}>Regenerate</button>
              </div>
            )}
          </article>
        ))}
      </div>
    </Shell>
  );
}
