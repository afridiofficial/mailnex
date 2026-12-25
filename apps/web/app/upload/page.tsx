"use client";
// List upload. Same two endpoints as before (preview-csv, upload-csv); the
// result is now read as a report instead of raw JSON, with the raw response
// kept underneath for when something looks wrong.
import { useEffect, useState } from "react";
import { Shell, Stat, arr, num, api, post, label, when, nfmt } from "../ui";

function ImportHistory(){
  const [rows,setRows]=useState<any[]|null>(null); const [msg,setMsg]=useState(""); const [busy,setBusy]=useState("");
  const load=async()=>{const r=await api("/api/imports"); setRows(r.ok?arr(r.data?.imports??r.data):[]);};
  useEffect(()=>{load();},[]);
  return <><h3>Past imports</h3><div className="card" style={{marginTop:0}}>
    {rows===null && <p className="sub">Loading…</p>}
    {rows?.length===0 && <p className="sub" style={{margin:0}}>None yet. Previews are saved here too.</p>}
    {rows && rows.length>0 && <div className="tablewrap"><table>
      <thead><tr><th>Import</th><th>Status</th><th>Rows</th><th>When</th><th></th></tr></thead>
      <tbody>{rows.slice(0,12).map((x:any)=>{const c=x.report?.counts??{}; return <tr key={x.id}>
        <td><span className="li-t">{x.report?.listName??x.filename??"Untitled"}</span><br/><small className="sub">{label(x.report?.format??"csv")} </small></td>
        <td><span className={`pill ${x.status==="committed"?"ok":"warn"}`}>{label(x.status)}</span></td>
        <td>{nfmt(c.valid)} valid · {nfmt(c.invalid)} invalid · {nfmt(c.duplicateInFile)} duplicate · {nfmt(c.suppressed)} do-not-email</td>
        <td>{when(x.createdAt)} Dhaka</td>
        <td>{x.status!=="committed" && <button className="btn quiet" disabled={!!busy} onClick={async()=>{
          if(!confirm("Import this preview? Do-not-email is re-checked. Twice = no duplicates."))return;
          setBusy(x.id); const r=await post(`/api/imports/${x.id}/commit`,{}); setBusy("");
          setMsg(r.ok?(r.data.alreadyCommitted?"Already imported — no duplicates.":"Imported. Autopilot will work on it."):r.error); load();}}>Commit</button>}</td>
      </tr>;})}</tbody></table></div>}
    {msg && <p className="sub" role="status">{msg}</p>}
  </div></>;
}

export default function Upload() {
  const [csv, setCsv] = useState("");
  const [name, setName] = useState("My list");
  const [filename, setFilename] = useState("");
  const [out, setOut] = useState<any>(null);
  const [kind, setKind] = useState<"preview" | "import" | "">("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [xlsx, setXlsx] = useState(""); // base64, when an .xlsx is chosen

  const call = async (what: "preview" | "import") => {
    if (!xlsx && !csv.trim()) { setErr("Paste CSV or pick a file. Only email is required."); return; }
    setBusy(what); setErr(""); setOut(null);
    try {
      const r = await fetch(xlsx
        ? (what === "preview" ? "/api/imports/preview-file" : "/api/imports/commit")
        : (what === "preview" ? "/api/leads/preview-csv" : "/api/leads/upload-csv"), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(xlsx
          ? { format: "xlsx", base64: xlsx, listName: name, ...(filename ? { filename } : {}) }
          : what === "preview" ? { csv } : { csv, listName: name, ...(filename ? { filename } : {}) }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) setErr(typeof d?.error === "string" ? d.error : `Refused (HTTP ${r.status}). Check for a header row + email column.`);
      else { // XLSX pipeline nests counts; flatten to the report shape below
        setOut(d?.counts ? { ...d, duplicates: (d.counts.duplicateInFile ?? 0) + (d.counts.alreadyKnown ?? 0),
          suppressed: d.counts.suppressed, invalid: d.counts.invalid, invalidRows: d.problems,
          preview: what === "preview" ? [] : d.preview } : d); setKind(what); }
    } catch { setErr("Can't reach MailNex. Nothing imported."); }
    setBusy("");
  };
  const rows = csv.trim() ? Math.max(0, csv.trim().split(/\r?\n/).length - 1) : 0;

  return (
    <Shell active="/upload" title="Upload"
      sub="Add your list. Only email is required. Duplicates and do-not-email are skipped.">
      <div className="cols cols-2-1" style={{ marginTop: 0 }}>
        <section className="card">
          <div className="form" style={{ marginTop: 0 }}>
            <div className="form2">
              <label className="field">List name
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
                <small>e.g. “UK beauty, December”</small>
              </label>
              <label className="field">File (CSV/XLSX)
                <input className="input" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return; setFilename(f.name); setOut(null); setErr("");
                  if (/\.xlsx$/i.test(f.name)) { const b = new Uint8Array(await f.arrayBuffer());
                    let t = ""; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode(...b.subarray(i, i + 32768));
                    setXlsx(btoa(t)); setCsv(""); }
                  else if (/\.xls$/i.test(f.name)) setErr("Old .xls not supported. Save as .xlsx or CSV.");
                  else { setXlsx(""); setCsv(await f.text()); }
                }} />
                <small>{xlsx ? `${filename} ready.` : filename ? `${filename} loaded below.` : "Or paste CSV below."}</small>
              </label>
            </div>
            <label className="field">CSV {rows ? <span className="muted" style={{ fontWeight: 400 }}>· {rows} data row{rows === 1 ? "" : "s"}</span> : null}
              <textarea className="input mono" value={csv} onChange={(e) => setCsv(e.target.value)} rows={12}
                spellCheck={false} style={{ fontSize: 13 }}
                placeholder={"email,first_name,company,website,country\nfounder@brand.test,Demo,Brand,brand.test,US"} />
            </label>
            <div className="row">
              <button className="btn" disabled={!!busy} onClick={() => call("preview")}>
                {busy === "preview" ? "Reading…" : "Preview"}</button>
              <button className="btn primary" disabled={!!busy} onClick={() => call("import")}>
                {busy === "import" ? "Importing…" : "Import"}</button>
              <span className="sub small">Demo: no real email sent</span>
            </div>
          </div>
          {err && <div className="card errbox" role="alert"><p style={{ margin: 0 }}>{err}</p></div>}
        </section>

        <section className="card">
          <div className="panel-head"><h3>Next steps</h3></div>
          <div className="gate-line" aria-hidden="true"><s /><i /><u /><i /><s /></div>
          <div className="list" style={{ marginTop: 12 }}>
            {[
              ["Clean", "Bad + duplicate + do-not-email removed"],
              ["Score", "Fit check. No website = lower score"],
              ["Audit", "Store checked. “Not seen” ≠ missing"],
              ["Draft", "Facts need proof, or it waits in Review"],
              ["Checks", "Limits + do-not-email checked before sending"],
            ].map(([t, m]) => (
              <div key={t}><span><span className="li-t">{t}</span><div className="li-m">{m}</div></span></div>
            ))}
          </div>
          <p className="sub small" style={{ margin: "16px 0 0" }}>
            Good list beats big list. US + UK first.</p>
        </section>
      </div>

      {out && kind === "preview" && (
        <section style={{ marginTop: 32 }}>
          <h3 style={{ marginTop: 0 }}>Preview <span className="sub small">{num(out.total)} rows · not imported</span></h3>
          {out.counts && <p className="sub small">{num(out.counts.valid)} valid · {num(out.counts.invalid)} invalid · {num(out.suppressed)} do-not-email · {num(out.duplicates)} duplicates or already known. Nothing imported yet.</p>}
          <p className="sub small">Columns: {arr(out.headers).map(String).join(", ") || "none — header row missing?"}</p>
          {arr(out.preview).length > 0 && (
            <div className="tablewrap"><table>
              <thead><tr>{arr(out.headers).map((h: any) => <th key={String(h)}>{String(h)}</th>)}</tr></thead>
              <tbody>{arr(out.preview).map((r: any, i: number) => (
                <tr key={i}>{arr(out.headers).map((h: any) => <td key={String(h)}>{String(r?.[h] ?? "—")}</td>)}</tr>
              ))}</tbody>
            </table></div>)}
        </section>
      )}

      {out && kind === "import" && (
        <section style={{ marginTop: 32 }}>
          <h3 style={{ marginTop: 0 }}>Import report <span className="sub small">{name}</span></h3>
          <div className="kpis">
            <Stat k="Rows" v={num(out.total)} />
            <Stat k="Imported" v={num(out.inserted)} lead hint="New prospects" />
            <Stat k="Duplicates" v={num(out.duplicates)} hint="Already in the system" />
            <Stat k="Do not email" v={num(out.suppressed)} hint="Unsubscribed / bounced" />
            <Stat k="Invalid" v={num(out.invalid)} hint="Bad email" />
          </div>
          <p className="sub" style={{ marginTop: 16 }}>
            {out.autopilotJob
              ? <>Autopilot started. Watch <a href="/today">Today</a> and <a href="/review">Review</a>.</>
              : num(out.inserted)
                ? "Imported, but Autopilot didn't start. Check the top bar."
                : "Nothing new — likely the same list again. Safe."}
          </p>
          {arr(out.invalidRows).length > 0 && (
            <>
              <h3>Skipped rows</h3>
              <div className="tablewrap"><table>
                <thead><tr><th>Row</th><th>Reason</th></tr></thead>
                <tbody>{arr(out.invalidRows).map((r: any, i: number) => (
                  <tr key={i}><td className="mono">{r.row ?? "—"}</td><td>{r.reason ?? "invalid"}</td></tr>
                ))}</tbody>
              </table></div>
              <p className="sub small" style={{ marginTop: 8 }}>Fix these in your list. Don't guess emails.</p>
            </>
          )}
          <details style={{ marginTop: 20 }}>
            <summary className="sub small" style={{ cursor: "pointer" }}>Raw data</summary>
            <pre className="card out" style={{ marginTop: 12 }}>{JSON.stringify(out, null, 2)}</pre>
          </details>
        </section>
      )}
      <ImportHistory />
    </Shell>
  );
}
