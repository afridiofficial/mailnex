"use client";
// Prospects: search/filter the real list, open one lead in full.
// GET /api/leads?q&status&niche&country&minScore (backend wave) — older API
// ignored the params and returned [{lead,company}], so we ALSO filter what
// came back. Either way the table shows only rows that match, and says how
// many it is hiding. Detail: GET /api/leads/:id, falling back to the row.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, post, patch, arr, num, has, label, when, readable, nfmt, conf, Shell, Loading, ErrBox, Empty } from "../ui";

const norm = (r: any) => r?.lead ? { ...r.lead, company: r.company ?? null }
  : { ...r, company: r?.company ?? (r?.companyName ? { name: r.companyName, domain: r.companyDomain, industry: r.niche } : null) };
const nicheOf = (l: any) => l.niche ?? l.company?.industry ?? l.industry ?? "";
const countryOf = (l: any) => l.country ?? l.company?.country ?? "";
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort();

function Detail({ lead, data, note, onClose }: any) {
  const d = data ?? {};
  const l = { ...lead, ...(d.lead ?? {}) };
  const c = d.company ?? lead.company ?? {};
  const sections: [string, any[], (x: any) => string][] = [
    ["Audit findings", arr(d.observations ?? d.audit?.observations ?? d.audits),
      (x) => x.painPoints ? `${label(x.status ?? "audit")} · ${arr(x.painPoints).join(" · ") || "no problems found"}${has(x.confidence) ? ` · ${conf(x.confidence)} confident` : ""}`
        : readable(x.finding ?? x.observation ?? x.title ?? x)],
    ["Drafts", arr(d.drafts), (x) => `${x.subject ?? "(no subject)"} — ${label(x.status)}${has(x.confidence) ? `, ${conf(x.confidence)} confident` : ""}${x.stepNumber ? `, step ${x.stepNumber}` : ""}`],
    ["Messages", arr(d.messages), (x) => `${label(x.direction ?? "message")} · ${x.subject ?? ""} · ${when(x.sentAt ?? x.createdAt)}`],
    ["Threads", arr(d.threads), (x) => `${x.subject ?? "Thread"} — ${label(x.classification ?? x.status ?? "")}`],
    ["In sequence", arr(d.enrollments), (x) => `Step ${x.currentStep ?? "—"} · ${label(x.status)}${x.nextSendAt ? ` · next ${when(x.nextSendAt)} Dhaka` : ""}${x.lane ? ` · ${x.lane} lane` : ""}`],
    ["Bookings", arr(d.bookings), (x) => `${when(x.startsAt)} Dhaka · ${label(x.status)}${x.timezone ? ` · booked in ${x.timezone}` : ""}`],
    ["Deals and tasks", [...arr(d.deals), ...arr(d.tasks)],
      (x) => x.title ?? `${label(x.stage)}${has(x.valueUsd) && num(x.valueUsd) ? ` · $${nfmt(x.valueUsd)}` : ""}${x.notes ? ` · ${x.notes}` : ""}`],
    ["Opens, clicks and page views", arr(d.tracking),
      (x) => `${({ open: "Email opened", click: `Link clicked${x.linkKind ? ` (${x.linkKind})` : ""}`,
        audit_view: "Audit page viewed", booking_view: "Booking page viewed" } as any)[x.type] ?? label(x.type)} · ${when(x.at)} Dhaka · ${
        x.classification === "human_likely" ? "looks human (not proof)"
        : `likely machine: ${label(x.classification).toLowerCase()}${x.uaClass ? ` · ${x.uaClass}` : ""}`}${x.demo ? " · demo" : ""}`],
    ["Timeline", arr(d.timeline ?? d.events ?? d.activity),
      (x) => `${x.title && !/[._]/.test(String(x.title)) ? x.title : label(x.title ?? x.type ?? x.kind ?? "event")} · ${when(x.at ?? x.createdAt)}${x.detail ? ` · ${x.detail}` : ""}`],
  ];
  const kv: [string, any][] = [
    ["Email", l.email], ["Person", [l.firstName, l.lastName].filter(Boolean).join(" ") || null],
    ["Title", l.title], ["Brand", c.name], ["Website", c.domain ?? c.website],
    ["Niche", nicheOf(l) || null], ["Country", countryOf(l) || null], ["Timezone", l.timezone],
    ["Status", l.status && label(l.status)],
    ["Fit", has(l.icpScore) ? `${nfmt(l.icpScore)}/100` : null],
    ["Why this score", l.scoreReasons ? readable(l.scoreReasons) : null],
    ["Email check", (d.verification?.status ?? l.verificationStatus ?? l.verification)
      ? label(d.verification?.status ?? l.verificationStatus ?? l.verification) : null],
    ["Source", l.source && label(l.source)], ["Legal reason", l.legalBasis],
    ["Added", l.createdAt && when(l.createdAt)],
    ["Do not email", d.suppressed === true ? "Yes — never email" : d.suppressed === false ? "No" : null],
  ];
  return (
    <section className="card" style={{ marginTop: 12, borderColor: "var(--violet)" }} aria-label="Lead detail">
      <div className="panel-head">
        <h3>{c.name ?? l.email}</h3>
        <span className="sub">{l.email}{c.domain ? ` · ${c.domain}` : ""}</span>
        <span style={{ marginLeft: "auto" }}><button className="btn quiet" onClick={onClose}>Close</button></span>
      </div>
      {note && <p className="sub small">{note}</p>}
      <dl className="kv">
        {kv.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([t, v]) => (
          <div key={t} style={{ display: "contents" }}><dt>{t}</dt><dd>{String(v)}</dd></div>))}
      </dl>
      {d.audit && !Array.isArray(d.audit) && (
        <p className="sub small" style={{ marginTop: 12 }}>Last audit: {readable(d.audit.summary ?? d.audit.platform ?? d.audit)}</p>)}
      {sections.filter(([, rows]) => rows.length).map(([t, rows, f]) => (
        <div key={t}><h4 className="subh">{t} <span className="muted">· {rows.length}</span></h4>
          <ul className="trace">{rows.slice(0, 12).map((x: any, i: number) => <li key={x.id ?? i}>{f(x)}</li>)}</ul>
          {rows.length > 12 && <p className="sub small">…and {rows.length - 12} more.</p>}</div>
      ))}
      {!sections.some(([, r]) => r.length) && (
        <p className="sub" style={{ margin: "14px 0 0" }}>Nothing yet — no audit, draft or message.</p>)}
    </section>
  );
}

function Actions({lead,data,refresh}:any){
  const [tags,setTags]=useState(arr((data?.lead??lead)?.tags).join(", "));
  const [msg,setMsg]=useState(""); const [busy,setBusy]=useState(""); const [audit,setAudit]=useState<any>(null);
  const auditId=audit?.audit?.id??data?.audit?.id??arr(data?.audits)[0]?.id;
  const domain=data?.company?.domain??lead.company?.domain;
  const run=async(k:string,fn:()=>Promise<any>,done:(x:any)=>string)=>{setBusy(k);setMsg("");
    const r=await fn(); setBusy(""); setMsg(r.ok?done(r.data):r.error); return r.ok?r.data:null;};
  return <div className="card" style={{marginTop:12}}>
    <div className="panel-head"><h3>Act on {lead.company?.name??lead.email}</h3><span className="sub">tags help pick campaign groups</span></div>
    <div className="form2">
      <label className="field">Tags (comma separated)<input className="input" value={tags} placeholder="pilot, beauty, high-ad-spend" onChange={e=>setTags(e.target.value)}/></label>
      <div className="row" style={{alignItems:"end",paddingBottom:2}}>
        <button className="btn" disabled={!!busy} onClick={async()=>{await run("t",()=>patch(`/api/leads/${lead.id}/tags`,{tags:tags.split(",").map((x:string)=>x.trim()).filter(Boolean)}),()=>"Tags saved.");}}>Save tags</button>
        <button className="btn" disabled={!!busy} onClick={async()=>{const d=await run("s",()=>post(`/api/leads/${lead.id}/recompute-score`,{}),
          (x)=>`Score: ${x.score??x.lead?.icpScore??"see record"}/100${x.reasons?` — ${readable(x.reasons)}`:""}. Score = order, not a verdict.`); if(d)refresh();}}>Update score</button>
        <button className="btn" disabled={!!busy||!domain} onClick={async()=>{const d=await run("a",()=>post("/api/audit/full",{url:String(domain).startsWith("http")?domain:`https://${domain}`}),
          (x)=>`Audit done${x.cached?" (saved copy)":""} — score ${x.score??"—"}. “Not seen” ≠ missing.`); if(d)setAudit(d);}}>Audit site</button>
      </div>
    </div>
    {!domain && <p className="sub small">No website — can't audit.</p>}
    {String(domain??"").endsWith(".test") && <p className="sub small">Demo: .test stores can't be audited live. No fake results.</p>}
    {audit?.audit?.analysis && <p className="sub" style={{marginTop:10}}>{readable(audit.audit.analysis)}</p>}
    {auditId && <div className="row" style={{marginTop:10}}>
      <a className="btn quiet" href={`/api/audits/${auditId}/export?format=md`}>Export (.md)</a>
      <a className="btn quiet" href={`/api/audits/${auditId}/export?format=html`} target="_blank" rel="noreferrer">Export (HTML)</a>
      <span className="sub small">Proof included.</span></div>}
    {msg && <p className="sub" role="status" style={{margin:"12px 0 0"}}>{msg}</p>}
  </div>;
}

export default function Prospects() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ q: "", status: "", niche: "", country: "", minScore: "" });
  const [applied, setApplied] = useState(f);
  const [sel, setSel] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [note, setNote] = useState("");

  const load = useCallback(async (x = applied) => {
    setErr("");
    const q = new URLSearchParams({ meta: "1", ...Object.fromEntries(Object.entries(x).filter(([, v]) => v !== "")) });
    const r = await api(`/api/leads${q.toString() ? `?${q}` : ""}`);
    if (!r.ok) { setRows([]); setErr(r.error); return; }
    const list = arr(r.data?.leads ?? r.data?.rows ?? r.data).map(norm);
    setRows(list); setTotal(has(r.data?.total) ? num(r.data.total) : null);
  }, [applied]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (rows ?? []).filter((l) => {
    const q = applied.q.toLowerCase();
    return (!q || [l.email, l.company?.name, l.company?.domain, l.firstName, l.lastName, l.title]
        .some((v) => String(v ?? "").toLowerCase().includes(q)))
      && (!applied.status || String(l.status) === applied.status)
      && (!applied.niche || nicheOf(l) === applied.niche)
      && (!applied.country || countryOf(l) === applied.country)
      && (!applied.minScore || num(l.icpScore, -1) >= num(applied.minScore));
  }), [rows, applied]);
  const opts = (g: (l: any) => string) => uniq((rows ?? []).map(g));

  const open = async (l: any) => {
    setSel(l); setDetail(null); setNote("Loading…");
    const r = await api(`/api/leads/${encodeURIComponent(l.id)}`);
    if (r.ok && r.data) { setDetail(r.data); setNote(""); }
    else setNote(r.status === 404
      ? "Full record not ready — showing list info."
      : `Can't load full record (${r.error}) — showing list info.`);
  };
  const field = (t: string, key: string, node: React.ReactNode) => (
    <label className="field" key={key}>{t}{node}</label>);
  const select = (key: keyof typeof f, values: string[], any_: string) => (
    <select className="input" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })}>
      <option value="">{any_}</option>
      {values.map((v) => <option key={v} value={v}>{key === "status" ? label(v) : v}</option>)}
    </select>);

  return (
    <Shell active="/prospects" title="Prospects"
      sub="Your uploaded people, best fit first. Demo brands end in .test.">
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setApplied(f); load(f); }}>
        {field("Search", "q",
          <input className="input" value={f.q} placeholder="e.g. velvet, founder@, skincare"
            onChange={(e) => setF({ ...f, q: e.target.value })} />)}
        {field("Status", "status", select("status", opts((l) => l.status), "Any status"))}
        {field("Niche", "niche", select("niche", opts(nicheOf), "Any niche"))}
        {field("Country", "country", select("country", opts(countryOf), "Any country"))}
        {field("Min. fit", "minScore",
          <input className="input" type="number" min={0} max={100} placeholder="60" value={f.minScore}
            onChange={(e) => setF({ ...f, minScore: e.target.value })} />)}
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <button className="btn primary" type="submit">Filter</button>
          <button className="btn quiet" type="button" onClick={() => {
            const z = { q: "", status: "", niche: "", country: "", minScore: "" };
            setF(z); setApplied(z); load(z);
          }}>Clear</button>
        </div>
      </form>
      <ErrBox error={err} onRetry={() => load()} />
      {rows === null && <Loading what="prospects" />}
      {rows && !rows.length && !err && (
        <Empty title="No prospects yet"><a href="/upload">Upload a list</a> — only email is required. Duplicates and do-not-email addresses are skipped.</Empty>)}
      {rows && rows.length > 0 && (<>
        <p className="sub small" style={{ margin: "0 0 8px" }}>
          {nfmt(shown.length)} shown{total !== null ? ` of ${nfmt(total)} matching` : ` of ${nfmt(rows.length)} loaded`}
          {shown.length < rows.length ? " — rest hidden by filters" : ""}. Click a row for details.</p>
        {shown.length ? <div className="tablewrap"><table>
          <thead><tr><th>Brand</th><th>Contact</th><th>Niche</th><th>Country</th><th>Fit</th><th>Email check</th><th>Status</th></tr></thead>
          <tbody>{shown.slice(0, 100).map((l: any) => (
            <tr key={l.id} onClick={() => open(l)} style={{ cursor: "pointer" }}
              aria-selected={sel?.id === l.id}>
              <td><span className="li-t">{l.company?.name ?? "Unknown brand"}</span>
                <br /><small className="sub">{l.company?.domain ?? "no website"}</small></td>
              <td>{l.email}{(l.title || l.firstName) && <><br /><small className="sub">{[l.firstName, l.title].filter(Boolean).join(" · ")}</small></>}</td>
              <td>{nicheOf(l) || "—"}</td><td>{countryOf(l) || "—"}</td>
              <td className="mono">{has(l.icpScore) ? nfmt(l.icpScore) : "—"}</td>
              <td>{(l.verificationStatus ?? l.verification) ? label(l.verificationStatus ?? l.verification) : <span className="muted" >Not checked</span>}</td>
              <td><span className={`pill ${/repl|positive|booked|client/i.test(String(l.status)) ? "ok" : /unsub|suppress|bounce|invalid/i.test(String(l.status)) ? "bad" : ""}`}>{label(l.status)}</span></td>
            </tr>))}</tbody></table>
          {shown.length > 100 && <p className="sub small" style={{ margin: 0, padding: "10px 16px", borderTop: "1px solid var(--line)" }}>
            First 100 of {nfmt(shown.length)}. Use filters to narrow.</p>}
        </div> : <Empty title="No matches">Clear a filter. Fit below 60 waits.</Empty>}
      </>)}
      {sel && <><Actions key={sel.id} lead={sel} data={detail} refresh={()=>load()} /><Detail lead={sel} data={detail} note={note} onClose={() => setSel(null)} /></>}
    </Shell>
  );
}
