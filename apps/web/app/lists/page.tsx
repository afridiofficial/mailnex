"use client";
// List superpowers. A list is the whole game, so this page is built around
// refusing bad ones politely: health with its formula BEFORE import,
// presets that only recognise header shapes (no broker logins, ever),
// mapping memory, fuzzy dedupe that suggests and never merges alone,
// suppressions in and out, saved segments counted by the real gate, and a
// data-quality view where "unchecked" is a fact, not a zero.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, label, nfmt, when, Shell, Loading, ErrBox, Empty, entries } from "../ui";
import { Note, csv as csvList } from "../shared";
import { Health, Tip, Pager, usePaged, dateOnly } from "../wave7";
import { DemoNote } from "../wave6";

const FIELDS: [string, string][] = [["email", "Email (required)"], ["firstName", "First name"],
  ["lastName", "Last name"], ["title", "Title"], ["company", "Company"], ["website", "Website"],
  ["country", "Country"], ["industry", "Industry"], ["platform", "Platform"], ["notes", "Notes"]];
const DEMO_CSV = `Email,First Name,Last Name,Title,Company Name,Website,Country,Industry
sara@demo-linen.test,Sara,Khan,Founder,Demo Linen,demo-linen.test,US,fashion
mia@demo-glow.test,Mia,Rahman,Owner,Demo Glow,demo-glow.test,GB,beauty
info@demo-linen.test,,,,Demo Linen,demo-linen.test,US,fashion
not-an-address,No,,Founder,Broken Row,broken.test,US,beauty
sara@demo-linen.test,Sara,Khan,Founder,Demo Linen,demo-linen.test,US,fashion
lena@gmial.com,Lena,,Founder,Demo Typo,demo-typo.test,GB,fashion
ava@demo-silk.test,Ava,Chen,Founder,Demo Silk,demo-silk.test,US,fashion
noor@demo-balm.test,Noor,Islam,Owner,Demo Balm,demo-balm.test,GB,beauty`;

export default function Lists() {
  const [dq, setDq] = useState<any>(undefined);
  const [presets, setPresets] = useState<any>(null);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  // preview
  const [text, setText] = useState(""); const [xlsx, setXlsx] = useState(""); const [filename, setFilename] = useState("");
  const [preset, setPreset] = useState(""); const [prev, setPrev] = useState<any>(null);
  const [mapping, setMapping] = useState<any>({}); const [remember, setRemember] = useState(true);
  const [listName, setListName] = useState(""); const [sourceLabel, setSourceLabel] = useState("");
  const [sheet, setSheet] = useState(""); const [sheetMsg, setSheetMsg] = useState("");
  // dedupe / segments / suppressions
  const [dedupe, setDedupe] = useState<any[] | null>(null); const [keeper, setKeeper] = useState<any>({});
  const [segs, setSegs] = useState<any>(null);
  const [seg, setSeg] = useState<any>({ name: "", countries: "US, GB", minScore: 60, niche: "", platform: "shopify", listTag: "", description: "" });
  const [supText, setSupText] = useState(""); const [supOut, setSupOut] = useState<any>(null);

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([api("/api/lists/data-quality"), api("/api/lists/presets"),
      api("/api/lists/dedupe?status=pending"), api("/api/lists/segments")]);
    if (a.ok) setDq(a.data); else { setDq(null); setErr(a.error); }
    if (b.ok) setPresets(b.data);
    setDedupe(c.ok ? arr(c.data?.suggestions) : []);
    if (d.ok) setSegs(d.data);
  }, []);
  useEffect(() => { load(); }, [load]);
  const paged = usePaged(arr(dedupe), 6);
  const listsPaged = usePaged(arr(dq?.lists), 8);

  const preview = async (withMapping?: any) => {
    if (!xlsx && !text.trim()) { setErr("Paste CSV, pick a file, or load the demo."); return; }
    setBusy("preview"); setErr(""); setMsg("");
    const r = await post("/api/lists/preview", {
      ...(xlsx ? { base64: xlsx, format: "xlsx" } : { csv: text }),
      ...(preset ? { preset } : {}),
      ...(withMapping && Object.keys(withMapping).length ? { mapping: withMapping } : {}),
      remember: false, ...(sourceLabel ? { sourceLabel } : {}),
    });
    setBusy("");
    if (!r.ok) { setErr(r.error); return; }
    setPrev(r.data); setMapping(r.data.mapping ?? {});
    setMsg(`Preview only — nothing imported. ${r.data.rememberedApplied ? "Saved column match used." : `Type: ${r.data.preset?.label ?? "generic"}.`} Check the health score.`);
  };
  const commit = async () => {
    if (!prev) return;
    if (!listName.trim()) { setErr("Name the list, e.g. “UK beauty, December”."); return; }
    if (!confirm(`Import “${listName.trim()}”?\n\nHealth ${prev.health?.score ?? "—"}/100 — ${prev.health?.verdict ?? ""}\n` +
      `${nfmt(prev.counts?.valid)} valid · ${nfmt(prev.counts?.suppressed)} do-not-email · ${nfmt(prev.counts?.invalid)} invalid.\n\n` +
      `Do-not-email is re-checked. Importing ≠ sending.`)) return;
    setBusy("commit"); setErr("");
    if (remember) await post("/api/lists/mapping-memory",
      { headers: prev.headers, mapping, preset: prev.preset?.id, ...(sourceLabel ? { sourceLabel } : {}) });
    const r = await post("/api/imports/commit", {
      ...(xlsx ? { base64: xlsx, format: "xlsx" } : { csv: text }),
      listName: listName.trim(), mapping, ...(filename ? { filename } : {}),
    });
    setBusy("");
    if (!r.ok) { setErr(r.error); return; }
    setMsg(`Imported “${listName.trim()}”: ${nfmt(r.data?.inserted ?? r.data?.counts?.valid)} new prospects${remember ? ". Column match saved" : ""}. Next: email check + audit.`);
    setPrev(null); load();
  };

  return <Shell active="/lists" title="Lists"
    sub="Check a list before import. 50 right stores beat 5,000 wrong ones.">
    <nav className="secnav" aria-label="List sections">
      {[["#quality", "Data quality"], ["#preview", "Preview & health"], ["#sheets", "Google Sheets"],
        ["#dedupe", "Duplicates"], ["#segments", "Groups"], ["#suppressions", "Do not email"]]
        .map(([h, t]) => <a key={h} href={h}>{t}</a>)}
    </nav>
    <Tip id="lists-health-first" title="Score before you import." href="/help/your-first-list">Read the score first.</Tip>
    <ErrBox error={err} />
    <Note>{msg}</Note>
    {dq === undefined && <Loading what="your lists" />}

    {dq && <section className="hero" id="quality" aria-label="Data quality">
      <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Everything in MailNex today
        {dq.demo ? " · demo rows included" : ""}</p>
      <div style={{ marginTop: 18 }}><Health h={dq.health} compact /></div>
      <div className="minis" style={{ marginTop: 20 }}>
        <div className="mini"><div className="k">Prospects</div><div className="v">{nfmt(dq.prospects)}</div>
          <div className="h">{nfmt(dq.companies)} brands</div></div>
        <div className="mini"><div className="k">Do not email</div><div className="v">{nfmt(dq.suppressions)}</div>
          <div className="h">checked before every send</div></div>
        <div className="mini"><div className="k">Possible duplicates</div><div className="v">{nfmt(dq.dedupePending)}</div>
          <div className="h">you decide</div></div>
        <div className="mini"><div className="k">No audit yet</div><div className="v">{nfmt(dq.missing?.audit)}</div>
          <div className="h">no findings to write about</div></div>
        <div className="mini"><div className="k">Email unchecked</div><div className="v">{nfmt(dq.missing?.verification)}</div>
          <div className="h">unchecked, not zero</div></div>
        <div className="mini"><div className="k">Missing first name</div><div className="v">{nfmt(dq.missing?.firstName)}</div>
          <div className="h">can't personalise</div></div>
      </div>
      <div className="cols cols-1-1" style={{ marginTop: 8 }}>
        <div>
          <p className="subh">Email check</p>
          <div className="bars">{entries(dq.byVerification).map((x: any) => <div className="brow" key={x.label}>
            <span className="bl">{label(x.label)}</span>
            <span className={`bar ${/invalid/i.test(x.label) ? "bad" : /valid/i.test(x.label) ? "good" : "blue"}`} style={{ display: "block" }}>
              <i style={{ width: `${dq.prospects ? Math.max(2, (num(x.count) / dq.prospects) * 100) : 0}%` }} /></span>
            <span className="n">{nfmt(x.count)}</span></div>)}</div>
          <p className="sub small" style={{ marginTop: 10, lineHeight: 1.65 }}>
            Catch-all = server accepts all, so we can't prove it. Slow lane only.{dq.demo ? " Demo check is fake; nothing spent." : ""}</p>
        </div>
        <div>
          <p className="subh">By status · missing info</p>
          <div className="chips">
            {entries(dq.byStatus).map((x: any) => <span className="pill" key={x.label}>{label(x.label)}: {nfmt(x.count)}</span>)}
          </div>
          <dl className="kv compact" style={{ marginTop: 14 }}>
            {[["company", "No company"], ["website", "No website"], ["country", "No country"],
              ["title", "No title"], ["firstName", "No first name"]]
              .map(([k, l]) => <div key={k} style={{ display: "contents" }}>
                <dt>{l}</dt><dd>{nfmt(dq.missing?.[k])} of {nfmt(dq.prospects)}</dd></div>)}
          </dl>
        </div>
      </div>
      {dq.demo && <DemoNote>{dq.note} Demo rows; maths is real.</DemoNote>}
    </section>}

    <section className="card" id="preview" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>Preview a file</h3><a href="/upload">Simple upload</a></div>
      <p className="sub" style={{ lineHeight: 1.7, maxWidth: 820 }}>{presets?.boundary ??
        "File upload only. No broker logins, ever."}</p>
      <div className="provider-cards" style={{ marginTop: 14 }}>
        <button className="provider" aria-pressed={!preset} onClick={() => setPreset("")}>
          <b>Detect for me</b><span className="sub small">Saved match wins.</span></button>
        {arr(presets?.presets).map((p: any) => <button key={p.id} className="provider"
          aria-pressed={preset === p.id} onClick={() => setPreset(preset === p.id ? "" : p.id)}>
          <b>{p.label}</b><span className="sub small" style={{ lineHeight: 1.6 }}>{p.note}</span></button>)}
      </div>
      <div className="form">
        <div className="form2">
          <label className="field">File (CSV/XLSX)
            <input className="input" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={async e => {
                const f = e.target.files?.[0]; if (!f) return;
                setFilename(f.name); setPrev(null); setErr("");
                if (/\.xlsx$/i.test(f.name)) {
                  const b = new Uint8Array(await f.arrayBuffer()); let t = "";
                  for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode(...b.subarray(i, i + 32768));
                  setXlsx(btoa(t)); setText("");
                } else if (/\.xls$/i.test(f.name)) setErr("Old .xls not supported. Save as .xlsx or CSV.");
                else { setXlsx(""); setText(await f.text()); }
              }} />
            <small>{xlsx ? `${filename} ready.` : filename ? `${filename} loaded below.` : "Or paste CSV. Only email required."}</small>
          </label>
          <label className="field">List source
            <input className="input" value={sourceLabel} placeholder="My Apollo export, December · UK beauty"
              onChange={e => setSourceLabel(e.target.value)} />
            <small>Saved with the column match.</small>
          </label>
        </div>
        <label className="field">CSV
          <textarea className="input mono" rows={8} spellCheck={false} style={{ fontSize: 13 }}
            value={text} onChange={e => { setText(e.target.value); setXlsx(""); }}
            placeholder={"Email,First Name,Company Name,Website,Country\nfounder@brand.test,Demo,Brand,brand.test,US"} />
        </label>
        <div className="row">
          <button className="btn primary" disabled={!!busy} onClick={() => preview()}>
            {busy === "preview" ? "Reading…" : "Preview and score it"}</button>
          <button className="btn quiet" onClick={() => { setText(DEMO_CSV); setXlsx(""); setFilename(""); setPreset("apollo"); setPrev(null);
            setMsg("Demo loaded. Nothing imported."); }}>
            Load a demo example</button>
          <span className="sub small">Importing ≠ sending.</span>
        </div>
      </div>

      {prev && <div style={{ marginTop: 26, borderTop: "1px solid var(--line)", paddingTop: 20 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h4 style={{ margin: 0, fontSize: 17 }}>{prev.preset?.label} · {nfmt(prev.total)} rows</h4>
          <span className="row" style={{ gap: 6 }}>
            {prev.rememberedApplied && <span className="pill violet">Saved match used</span>}
            {prev.detected && <span className="pill">Looks like {label(prev.detected.id)}
              {prev.detected.confidence != null ? ` (${Math.round(num(prev.detected.confidence) * 100)}%)` : ""}</span>}
            <span className="pill warn">Dry run — not imported</span>
          </span>
        </div>
        <p className="sub small" style={{ marginTop: 8, lineHeight: 1.65 }}>{prev.preset?.note} {prev.note} {prev.boundary}</p>
        <div style={{ marginTop: 18 }}><Health h={prev.health} /></div>

        <p className="subh" style={{ marginTop: 24 }}>Column mapping</p>
        <div className="form2">
          {FIELDS.map(([f, l]) => <label className="field" key={f}>{l}
            <select className="input" value={mapping[f] ?? ""}
              onChange={e => setMapping({ ...mapping, [f]: e.target.value || undefined })}>
              <option value="">Not in this file</option>
              {arr(prev.headers).map((h: string) => <option key={h} value={h}>{h}</option>)}
            </select></label>)}
        </div>
        {arr(prev.unmappedColumns).length > 0 && <p className="sub small" style={{ marginTop: 10 }}>
          Extra columns kept: {arr(prev.unmappedColumns).join(", ")}.</p>}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn" disabled={!!busy} onClick={() => preview(mapping)}>Re-score</button>
          <button className="btn quiet" disabled={!!busy} onClick={async () => {
            const r = await post("/api/lists/mapping-memory",
              { headers: prev.headers, mapping, preset: prev.preset?.id, ...(sourceLabel ? { sourceLabel } : {}) });
            setMsg(r.ok ? "Mapping remembered." : "");
            if (!r.ok) setErr(r.error);
          }}>Remember this mapping</button>
        </div>

        {arr(prev.sample).length > 0 && <>
          <p className="subh" style={{ marginTop: 24 }}>Sample <span className="sub small">first {arr(prev.sample).length} valid rows</span></p>
          <div className="tablewrap"><table>
            <thead><tr><th>Person</th><th>Store</th><th>Country</th><th>Title</th></tr></thead>
            <tbody>{arr(prev.sample).map((r: any, i: number) => <tr key={i}>
              <td><span className="li-t">{[r.firstName, r.lastName].filter(Boolean).join(" ") || "No name"}</span>
                <div className="li-m">{r.email}</div></td>
              <td>{r.company ?? "—"}<div className="li-m">{r.website ?? "no website"}</div></td>
              <td>{r.country ?? "—"}</td><td>{r.title ?? "—"}</td></tr>)}</tbody>
          </table></div></>}
        {arr(prev.problems).length > 0 && <>
          <p className="subh" style={{ marginTop: 20 }}>Skipped rows</p>
          <div className="list">{arr(prev.problems).slice(0, 12).map((p: any, i: number) =>
            <div key={i}><span className="mono sub small">row {p.row}</span>
              <span><span className="li-t">{label(p.reason)}</span><div className="li-m">{p.email ?? "no email in row"}</div></span></div>)}</div>
          <p className="sub small" style={{ marginTop: 8 }}>Fix in your list. Don't guess emails.</p></>}

        <div className="exactbox" style={{ marginTop: 24 }}>
          <b>Import</b>
          <p className="sub small" style={{ margin: "8px 0 0", lineHeight: 1.65 }}>
            Health {prev.health?.score ?? "—"}/100. {prev.health?.verdict} Do-not-email, duplicates and bad rows are skipped.</p>
          <div className="form">
            <label className="field">List name
              <input className="input" value={listName} onChange={e => setListName(e.target.value)}
                placeholder="UK beauty, Shopify, December" /></label>
            <label className="checkline" style={{ border: 0, padding: 0 }}>
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
              <span>Remember this column match</span></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy || !mapping.email} onClick={commit}>
                {busy === "commit" ? "Importing…" : `Import ${nfmt(prev.counts?.valid)} prospects`}</button>
              {!mapping.email && <span className="pill bad">No email column — can't import</span>}
              <button className="btn quiet" onClick={() => setPrev(null)}>Discard</button>
            </div>
          </div>
        </div>
      </div>}
    </section>

    <section className="card" id="sheets" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>Google Sheets</h3><span className="sub">untested live</span></div>
      <p className="sub" style={{ lineHeight: 1.7, maxWidth: 820 }}>
        Link-shared sheets only. Private sheet? Download CSV instead.{dq?.demo ? " Demo: fetch refused." : ""}</p>
      <div className="form">
        <label className="field">Sheet link
          <input className="input" value={sheet} onChange={e => setSheet(e.target.value)}
            placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=0" />
          <small>docs.google.com links only.</small>
        </label>
        <div className="row">
          <button className="btn" disabled={!!busy || !sheet.trim()} onClick={async () => {
            setBusy("sheet"); setSheetMsg(""); setErr("");
            const r = await post("/api/lists/google-sheet", { url: sheet.trim(), includeCsv: true });
            setBusy("");
            if (!r.ok) { setSheetMsg(r.error); return; }
            setPrev(r.data); setMapping(r.data.mapping ?? {});
            if (r.data.csvForCommit) setText(r.data.csvForCommit);
            setSheetMsg(`${r.data.note ?? "Previewed."} Import from above.`);
            document.getElementById("preview")?.scrollIntoView({ behavior: "smooth" });
          }}>{busy === "sheet" ? "Loading…" : "Preview this sheet"}</button>
          <span className="pill warn">Untested live</span>
        </div>
        {sheetMsg && <div className="proof" role="status"><span className="node-sq" aria-hidden="true" />
          <span><b style={{ color: "var(--text)" }}>Sheets:</b> {sheetMsg}</span></div>}
      </div>
    </section>

    <section className="card" id="dedupe" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>Possible duplicates</h3>
        <span className="sub">never auto-merged</span>
        <button className="btn quiet" disabled={!!busy} onClick={async () => {
          setBusy("scan"); const r = await post("/api/lists/dedupe/scan", {}); setBusy("");
          if (r.ok) { setMsg(`Scan done: ${nfmt(r.data?.created ?? r.data?.suggestions ?? r.data?.found)} new. Nothing merged.`); load(); }
          else setErr(r.error);
        }}>{busy === "scan" ? "Scanning…" : "Scan again"}</button></div>
      {dedupe === null && <Loading what="duplicate suggestions" />}
      {dedupe?.length === 0 && <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}>
        No pending pairs. Scan again after big imports.</p>}
      {arr(dedupe).length > 0 && <>
        <p className="sub" style={{ lineHeight: 1.7, maxWidth: 840 }}>
          {nfmt(arr(dedupe).length)} pairs. You decide. If either said stop, merged person stays do-not-email.</p>
        <div style={{ display: "grid", gap: 14, marginTop: 16 }}>
          {paged.slice.map((d: any) => {
            const keepId = keeper[d.id] ?? d.keep?.id;
            const side = (l: any, role: string) => <div className={`side${keepId === l?.id ? " keep" : ""}`}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="pill">{role}</span>
                {keepId === l?.id ? <span className="pill violet">Keeper</span>
                  : <button className="btn quiet" onClick={() => setKeeper({ ...keeper, [d.id]: l.id })}>Keep this one</button>}
              </div>
              <b style={{ display: "block", marginTop: 10 }}>{[l?.firstName, l?.lastName].filter(Boolean).join(" ") || "No name"}</b>
              <div className="li-m" style={{ fontSize: 13 }}>{l?.email}</div>
              <div className="li-m">{label(l?.status)} · score {l?.score ?? "—"}{l?.listTag ? ` · ${l.listTag}` : ""}</div>
            </div>;
            return <article key={d.id} style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 16 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b>{label(d.kind)}</b>
                <span className="pill warn">{nfmt(d.score)}% alike — similarity, not a verdict</span>
              </div>
              <ul className="trace" style={{ marginTop: 10 }}>
                {arr(d.reasons).map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>
              <div className="vs" style={{ marginTop: 14 }}>
                {side(d.keep, "Suggested")}<span className="mid">same<br />person?</span>{side(d.drop, "Other")}
              </div>
              <div className="row" style={{ marginTop: 14 }}>
                <button className="btn" disabled={!!busy} onClick={async () => {
                  const k = keepId === d.keep?.id ? d.keep : d.drop, o = keepId === d.keep?.id ? d.drop : d.keep;
                  if (!confirm(`Merge into ${k.email}? History moves. Do-not-email stays.`)) return;
                  setBusy(d.id); const r = await post(`/api/lists/dedupe/${d.id}/confirm`, { keepLeadId: keepId }); setBusy("");
                  if (r.ok) { setMsg(`Merged into ${k.email}.`); load(); } else setErr(r.error);
                }}>Merge</button>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  setBusy(d.id); const r = await post(`/api/lists/dedupe/${d.id}/reject`, {}); setBusy("");
                  if (r.ok) { setMsg("Kept apart."); load(); } else setErr(r.error);
                }}>Different people</button>
              </div>
            </article>;
          })}
        </div>
        <Pager s={paged} what="duplicate pairs" />
      </>}
    </section>

    <div className="cols cols-1-1" style={{ marginTop: 28 }}>
      <section className="card" id="segments">
        <div className="panel-head"><h3>Saved groups</h3><span className="sub">real counts</span></div>
        <p className="sub small" style={{ lineHeight: 1.65 }}>{segs?.note ??
          "Live counts. Do-not-email and bad emails never count."}</p>
        {arr(segs?.segments).length === 0 && <p className="sub">No groups yet. Save a filter you reuse.</p>}
        <div className="list" style={{ marginTop: 8 }}>
          {arr(segs?.segments).map((x: any) => <div key={x.id} style={{ alignItems: "flex-start" }}>
            <span style={{ minWidth: 0 }}>
              <span className="li-t">{x.name}</span>
              <div className="li-m">{Object.entries(x.criteria ?? {}).map(([k, v]: any) =>
                `${label(k)}: ${Array.isArray(v) ? v.join(", ") : v}`).join(" · ") || "everyone allowed"}
                {x.description ? ` — ${x.description}` : ""}</div>
              <div className="chips" style={{ marginTop: 7 }}>
                <span className="pill ok">{nfmt(x.eligibleCount)} eligible</span>
                <span className="pill">{nfmt(x.matched)} matched</span>
                {num(x.slowLane) > 0 && <span className="pill warn">{nfmt(x.slowLane)} catch-all (slow)</span>}
                {Object.entries(x.excluded ?? {}).filter(([, v]: any) => num(v) > 0)
                  .map(([k, v]: any) => <span className="pill warn" key={k}>{label(k)}: {nfmt(v)} excluded</span>)}
              </div>
            </span>
            <span className="row" style={{ marginLeft: "auto", flex: "none" }}>
              <a className="btn quiet" href="/campaigns/builder">Campaign</a>
              <button className="btn quiet" disabled={!!busy} onClick={async () => {
                if (!confirm(`Delete “${x.name}”? Only the saved filter goes.`)) return;
                const r = await api(`/api/lists/segments/${x.id}`, { method: "DELETE" });
                if (r.ok) { setMsg(r.data?.note ?? "Segment deleted."); load(); } else setErr(r.error);
              }}>Delete</button>
            </span>
          </div>)}
        </div>
        <div className="form" style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
          <b>New group</b>
          <label className="field">Name
            <input className="input" value={seg.name} placeholder="UK beauty, Shopify, picky"
              onChange={e => setSeg({ ...seg, name: e.target.value })} /></label>
          <div className="form2">
            <label className="field">Countries
              <input className="input" value={seg.countries} onChange={e => setSeg({ ...seg, countries: e.target.value })} />
              <small>US + UK first.</small></label>
            <label className="field">Min. fit score
              <input className="input" inputMode="numeric" value={seg.minScore} onChange={e => setSeg({ ...seg, minScore: e.target.value })} />
              <small>60 is usual.</small></label>
            <label className="field">Niche
              <input className="input" value={seg.niche} placeholder="beauty" onChange={e => setSeg({ ...seg, niche: e.target.value })} /></label>
            <label className="field">Platform
              <input className="input" value={seg.platform} onChange={e => setSeg({ ...seg, platform: e.target.value })} /></label>
          </div>
          <label className="field">List tag (optional)
            <input className="input" value={seg.listTag} onChange={e => setSeg({ ...seg, listTag: e.target.value })} /></label>
          <div className="row">
            <button className="btn primary" disabled={!!busy || !seg.name.trim()} onClick={async () => {
              setBusy("seg"); setErr("");
              const criteria: any = {
                ...(csvList(seg.countries).length ? { countries: csvList(seg.countries).map((x: string) => x.toUpperCase()) } : {}),
                ...(seg.minScore !== "" ? { minScore: Number(seg.minScore) } : {}),
                ...(seg.niche.trim() ? { niche: seg.niche.trim() } : {}),
                ...(seg.platform.trim() ? { platform: seg.platform.trim() } : {}),
                ...(seg.listTag.trim() ? { listTag: seg.listTag.trim() } : {}),
              };
              const r = await post("/api/lists/segments", { name: seg.name.trim(), criteria });
              setBusy("");
              if (r.ok) { setMsg(`“${r.data.segment.name}” saved — ${nfmt(r.data.segment.eligibleCount)} eligible of ${nfmt(r.data.segment.matched)} matched.`);
                setSeg({ ...seg, name: "" }); load(); }
              else setErr(r.error);
            }}>{busy === "seg" ? "Counting…" : "Save and count it"}</button>
          </div>
        </div>
      </section>

      <section className="card" id="suppressions">
        <div className="panel-head"><h3>Do not email list</h3><span className="sub">wins over every list</span></div>
        <p className="sub" style={{ lineHeight: 1.7 }}>
          {nfmt(dq?.suppressions)} rows. Import old unsubscribes <b style={{ color: "var(--text)" }}>before</b> prospects. These rows can't be removed.</p>
        <div className="row" style={{ marginTop: 14 }}>
          <a className="btn" href="/api/lists/suppressions.csv" download>Export CSV</a>
          <span className="sub small">Your data, with reasons.</span>
        </div>
        <div className="form">
          <label className="field">Add to list (CSV)
            <textarea className="input mono" rows={6} spellCheck={false} style={{ fontSize: 13 }}
              value={supText} onChange={e => setSupText(e.target.value)}
              placeholder={"email,reason\nsomeone@brand.test,unsubscribed\nold-store.test,do_not_contact"} />
            <small>Emails or domains. Applies at once, everywhere.</small>
          </label>
          <div className="row">
            <button className="btn primary" disabled={!!busy || !supText.trim()} onClick={async () => {
              setBusy("sup"); setErr("");
              const r = await post("/api/lists/suppressions/import", { csv: supText });
              setBusy("");
              if (r.ok) { setSupOut(r.data); setSupText(""); load(); } else setErr(r.error);
            }}>{busy === "sup" ? "Adding…" : "Import and bind"}</button>
          </div>
          {supOut && <div className="proof" role="status"><span className="node-sq" aria-hidden="true" />
            <span><b style={{ color: "var(--text)" }}>{nfmt(supOut.added)} added · {nfmt(supOut.already)} already there · {nfmt(supOut.invalid)} invalid.</b>{" "}
              {supOut.note}
              {arr(supOut.problems).length > 0 && <> Problems: {arr(supOut.problems).slice(0, 5)
                .map((p: any) => typeof p === "string" ? p : `row ${p.row} ${p.reason ?? ""}`).join(" · ")}</>}</span></div>}
        </div>
        <p className="subh" style={{ marginTop: 22 }}>Extra info — free</p>
        <p className="sub small" style={{ lineHeight: 1.65 }}>
          From your own audit of their homepage. No bought data. “Not seen” ≠ missing. <a href="/audit">Audit</a></p>
      </section>
    </div>

    {dq && arr(dq.lists).length > 0 && <section className="card" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>Imported lists</h3><span className="sub">newest first</span></div>
      <div className="tablewrap"><table>
        <thead><tr><th>List</th><th>Rows</th><th>Added</th><th>Skipped</th><th>Invalid</th><th>When</th></tr></thead>
        <tbody>{listsPaged.slice.map((l: any) => <tr key={l.id}>
          <td><span className="li-t">{l.name}</span>
            <div className="li-m">{label(l.source)}{l.filename ? ` · ${l.filename}` : ""}</div></td>
          <td>{nfmt(l.rowsTotal)}</td><td>{nfmt(l.rowsInserted)}</td>
          <td>{nfmt(l.rowsSkipped)}</td><td>{nfmt(l.rowsInvalid)}</td>
          <td>{dateOnly(l.createdAt)}<div className="li-m">{when(l.createdAt)} Dhaka</div></td></tr>)}</tbody>
      </table></div>
      <Pager s={listsPaged} what="lists" />
    </section>}
    {dq && arr(dq.lists).length === 0 && <Empty title="No lists yet">Preview a file above. <a href="/help/your-first-list">Guide</a></Empty>}
  </Shell>;
}
