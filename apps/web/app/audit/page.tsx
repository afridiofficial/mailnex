"use client";
// Audit pro. Same observations for everyone, "could not observe" never
// upgraded to "does not have", competitors chosen by the owner (one or two,
// never hunted), PageSpeed unavailable rather than invented, and a video
// slot for the Loom he recorded himself.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, label, nfmt, when, conf, Shell, Loading, ErrBox, Empty } from "../ui";
import { Note } from "../shared";
import { Tip, Pager, usePaged, useLeads, LeadPicker, leadName, dateOnly } from "../wave7";
import { DemoNote } from "../wave6";

const seen = (v: any) => v === true ? <span className="pill ok">Observed</span>
  : v === false ? <span className="pill warn">Could not observe</span>
  : <span className="pill">Not checked</span>;

function Diff({ d }: { d: any }) {
  if (!d) return null;
  return <div>
    <div className="minis">
      <div className="mini"><div className="k">Changes</div><div className="v">{nfmt(arr(d.changes).length)}</div>
        <div className="h">{nfmt(d.unchanged)} unchanged</div></div>
      <div className="mini"><div className="k">Platform</div>
        <div className="v txt">{d.platform?.before ?? "—"} → {d.platform?.after ?? "—"}</div></div>
      <div className="mini"><div className="k">Confidence</div>
        <div className="v txt">{conf(d.confidence?.before)} → {conf(d.confidence?.after)}</div>
        <div className="h">how sure we are</div></div>
      <div className="mini"><div className="k">Speed basics</div>
        <div className="v txt">{d.speedScore?.before ?? "not measured"} → {d.speedScore?.after ?? "not measured"}</div>
        <div className="h">not-Lighthouse</div></div>
    </div>
    {arr(d.changes).length === 0
      ? <p className="sub" style={{ marginTop: 14, lineHeight: 1.7 }}>
          No change between audits.</p>
      : <div className="tablewrap" style={{ marginTop: 14 }}><table>
          <thead><tr><th>Finding</th><th>Change</th><th>Before</th><th>After</th></tr></thead>
          <tbody>{arr(d.changes).map((x: any, i: number) => <tr key={i}>
            <td><span className="li-t">{x.label ?? label(x.id)}</span>
              {x.evidence && <div className="li-m">{String(x.evidence).slice(0, 180)}</div>}</td>
            <td><span className={`pill ${x.change === "now_observed" ? "ok" : x.change === "no_longer_observed" ? "warn" : "blue"}`}>
              {label(x.change)}</span></td>
            <td>{seen(x.before)}</td><td>{seen(x.after)}</td></tr>)}</tbody>
        </table></div>}
    {(arr(d.painPointsResolved).length > 0 || arr(d.painPointsNew).length > 0) && <div className="chips" style={{ marginTop: 12 }}>
      {arr(d.painPointsResolved).map((x: string) => <span className="pill ok" key={x}>Fixed: {label(x)}</span>)}
      {arr(d.painPointsNew).map((x: string) => <span className="pill warn" key={x}>New problem: {label(x)}</span>)}
    </div>}
    <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>{d.note}</p>
  </div>;
}

export default function AuditPro() {
  const leads = useLeads();
  const [leadId, setLeadId] = useState("");
  const [hist, setHist] = useState<any>(null); const [histErr, setHistErr] = useState("");
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const [comp1, setComp1] = useState(""); const [comp2, setComp2] = useState("");
  const [comp, setComp] = useState<any>(null); const [compErr, setCompErr] = useState("");
  const [past, setPast] = useState<any[]>([]);
  const [psUrl, setPsUrl] = useState(""); const [strategy, setStrategy] = useState("mobile");
  const [ps, setPs] = useState<any>(null); const [psErr, setPsErr] = useState("");
  const [video, setVideo] = useState<any>({}); const [enrich, setEnrich] = useState<any>(null);
  const [pair, setPair] = useState<any>({ before: "", after: "" }); const [pairDiff, setPairDiff] = useState<any>(null);

  const lead = arr(leads).find((l: any) => l.id === leadId);
  const loadHist = useCallback(async (id: string) => {
    if (!id) { setHist(null); return; }
    const r = await api(`/api/audit-pro/history?leadId=${encodeURIComponent(id)}`);
    if (r.ok) { setHist(r.data); setHistErr(""); } else { setHist(null); setHistErr(r.error); }
  }, []);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("lead") ?? "";
    if (id) setLeadId(id);
    (async () => { const r = await api("/api/audit-pro/competitors"); if (r.ok) setPast(arr(r.data?.comparisons)); })();
  }, []);
  useEffect(() => { loadHist(leadId); setComp(null); setCompErr(""); setEnrich(null); setPairDiff(null); }, [leadId, loadHist]);
  useEffect(() => {
    if (lead?.company?.domain && !/\.test$/.test(lead.company.domain)) setPsUrl(`https://${lead.company.domain}`);
  }, [leadId]); // eslint-disable-line
  const auditsPaged = usePaged(arr(hist?.audits), 6);

  return <Shell active="/audit" title="Audit"
    sub="Public pages only. “Not seen” ≠ missing.">
    <nav className="secnav" aria-label="Audit sections">
      {[["#store", "Store"], ["#history", "History & diff"], ["#competitors", "Competitors"],
        ["#pagespeed", "PageSpeed"], ["#video", "Video slot"]]
        .map(([h, t]) => <a key={h} href={h}>{t}</a>)}
    </nav>
    <Tip id="audit-not-observed" title="“Could not observe” ≠ missing." href="/help/deliverability-plain-english">Hidden tracking is common. Never claim it's absent.</Tip>
    <ErrBox error={err} />
    <Note>{msg}</Note>

    <section className="card" id="store">
      <div className="panel-head"><h3>Store</h3></div>
      <LeadPicker leads={leads} value={leadId} onChange={setLeadId}
        hint="Demo audits are labelled." />
      {lead && <div className="row" style={{ marginTop: 16, justifyContent: "space-between" }}>
        <div>
          <b style={{ fontSize: 16 }}>{lead.company?.name ?? lead.email}</b>
          <div className="li-m">{lead.company?.domain ?? "no domain"} · {lead.company?.platform ?? "platform unknown"} · score {lead.icpScore ?? "—"}</div>
        </div>
        <span className="row">
          <a className="btn quiet" href={`/touches?lead=${lead.id}`}>Loom script &amp; card</a>
          <button className="btn quiet" disabled={!!busy} onClick={async () => {
            setBusy("enrich"); setErr("");
            const r = await post(`/api/lists/leads/${lead.id}/enrich`, {});
            setBusy("");
            if (r.ok) setEnrich(r.data); else setErr(r.error);
          }}>{busy === "enrich" ? "Reading…" : "Extra info from audit"}</button>
        </span>
      </div>}
      {enrich && <div style={{ marginTop: 16, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
        <p className="sub small" style={{ lineHeight: 1.65 }}>{enrich.enrichment?.source}
          {enrich.enrichment?.demo ? " Demo audit." : ""}</p>
        <div className="chips" style={{ marginTop: 10 }}>
          <span className="pill">Platform: {enrich.enrichment?.platform ?? "not observed"}</span>
          {Object.entries(enrich.enrichment?.signals ?? {}).map(([k, v]: any) =>
            <span key={k} className={`pill ${v === true ? "ok" : v === false ? "warn" : ""}`}>
              {label(k)}: {v === true ? "observed" : v === false ? "could not observe" : "uncertain"}</span>)}
          {Object.entries(enrich.enrichment?.socialLinks ?? {}).filter(([, v]) => v)
            .map(([k, v]: any) => <a key={k} className="pill blue" href={v} target="_blank" rel="noreferrer noopener">{label(k)}</a>)}
          {enrich.enrichment?.contactPage && <span className="pill">Contact page</span>}
          {enrich.enrichment?.catalogue && <span className="pill">
            Products: {enrich.enrichment.catalogue.products ?? "—"}</span>}
        </div>
        <p className="sub small" style={{ marginTop: 10 }}>
          No bought data. Links are for you, not bots.</p>
      </div>}
      {!leadId && <p className="sub" style={{ marginTop: 14, lineHeight: 1.7 }}>
        Pick a prospect. Demo refuses live competitor/PageSpeed checks.</p>}
      {histErr && <div className="proof" role="status"><span className="node-sq" aria-hidden="true" />
        <span><b style={{ color: "var(--text)" }}>No history.</b> {histErr}</span></div>}
    </section>

    {hist && <section className="card" id="history" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>History &amp; diff</h3>
        <span className="sub">{nfmt(arr(hist.audits).length)} audit(s) · {hist.note}</span></div>
      {arr(hist.audits).length === 0
        ? <p className="sub" style={{ lineHeight: 1.7, margin: 0 }}>
            Not audited yet. Run audit from Prospects first.</p>
        : <>
          <div className="tablewrap"><table>
            <thead><tr><th>Audit</th><th>Platform</th><th>Confidence</th><th>Problems</th><th>Video</th></tr></thead>
            <tbody>{auditsPaged.slice.map((a: any, i: number) => <tr key={a.id}>
              <td><span className="li-t">{dateOnly(a.createdAt)}</span>
                <div className="li-m">{when(a.createdAt)} Dhaka · {label(a.status)}
                  {i === 0 && auditsPaged.page === 0 ? " · latest" : ""}</div>
                {a.demo && <span className="pill warn" style={{ marginTop: 5 }}>Demo audit</span>}</td>
              <td>{a.platform ?? "Not observed"}</td>
              <td>{a.confidence == null ? "Unknown" : conf(a.confidence)}</td>
              <td style={{ lineHeight: 1.6 }}>{arr(a.painPoints).length
                ? <>{(() => { const p = a.painPoints[0]; const t = typeof p === "string" ? p : p.label ?? label(p.id);
                    return t.length > 170 ? t.slice(0, 170) + "…" : t; })()}
                    {a.painPoints.length > 1 && <div className="fine">+ {a.painPoints.length - 1} more</div>}</>
                : "None found"}</td>
              <td>{a.videoUrl ? <a href={a.videoUrl} target="_blank" rel="noreferrer noopener">Loom</a>
                : a.hasVideoScript ? "Script saved" : "—"}</td></tr>)}</tbody>
          </table></div>
          <Pager s={auditsPaged} what="audits" />

          <p className="subh" style={{ marginTop: 24 }}>Latest vs previous</p>
          {hist.latestDiff ? <Diff d={hist.latestDiff} />
             : <p className="sub">{hist.note}</p>}

          {arr(hist.audits).length > 2 && <div className="form" style={{ borderTop: "1px solid var(--line)", paddingTop: 16, marginTop: 18 }}>
            <b>Compare any two</b>
            <div className="form2">
              {[["before", "Before"], ["after", "After"]].map(([k, l]) =>
                <label className="field" key={k}>{l}
                  <select className="input" value={pair[k]} onChange={e => setPair({ ...pair, [k]: e.target.value })}>
                    <option value="">Choose…</option>
                    {arr(hist.audits).map((a: any) => <option key={a.id} value={a.id}>
                      {dateOnly(a.createdAt)} · {when(a.createdAt)} · {label(a.status)}</option>)}
                  </select></label>)}
            </div>
            <div className="row">
              <button className="btn" disabled={!!busy || !pair.before || !pair.after || pair.before === pair.after}
                onClick={async () => {
                  setBusy("diff"); setErr("");
                  const r = await api(`/api/audit-pro/diff?before=${pair.before}&after=${pair.after}`);
                  setBusy("");
                  if (r.ok) setPairDiff(r.data); else setErr(r.error);
                }}>{busy === "diff" ? "Comparing…" : "Compare"}</button>
              {pair.before && pair.before === pair.after && <span className="sub small">Pick two different audits.</span>}
            </div>
            {pairDiff && <div style={{ marginTop: 6 }}>
              <p className="sub small">{dateOnly(pairDiff.before?.createdAt)} → {dateOnly(pairDiff.after?.createdAt)}</p>
              <Diff d={pairDiff.diff} /></div>}
          </div>}
        </>}
    </section>}

    <section className="card" id="competitors" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>Competitors</h3><span className="sub">max 2, chosen by you</span></div>
      <p className="sub" style={{ lineHeight: 1.7, maxWidth: 860 }}>
        You pick competitors. Same checks for all. Check before naming one in email.</p>
      <div className="form">
        <div className="form2">
          <label className="field">Competitor 1
            <input className="input" value={comp1} placeholder="https://the-store-they-watch.com"
              onChange={e => setComp1(e.target.value)} /></label>
          <label className="field">Competitor 2 (optional)
            <input className="input" value={comp2} placeholder="https://one-more.com"
              onChange={e => setComp2(e.target.value)} />
            <small>Max two.</small></label>
        </div>
        <div className="row">
          <button className="btn primary" disabled={!!busy || !leadId || !comp1.trim()} onClick={async () => {
            setBusy("comp"); setCompErr(""); setComp(null); setErr("");
            const r = await post("/api/audit-pro/competitors",
              { leadId, competitorUrls: [comp1.trim(), comp2.trim()].filter(Boolean) });
            setBusy("");
            if (r.ok) { setComp(r.data);
              const p = await api("/api/audit-pro/competitors"); if (p.ok) setPast(arr(p.data?.comparisons)); }
            else setCompErr(r.error);
          }}>{busy === "comp" ? "Checking…" : "Compare, like for like"}</button>
          {!leadId && <span className="sub small">Pick a prospect first</span>}
          <span className="pill warn">Untested live</span>
        </div>
        {compErr && <div className="proof" role="status"><span className="node-sq" aria-hidden="true" />
          <span><b style={{ color: "var(--text)" }}>Refused, plainly.</b> {compErr}</span></div>}
      </div>
      {comp && <div style={{ marginTop: 20 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <b style={{ fontSize: 16 }}>{comp.prospect?.label} vs {arr(comp.competitors).map((c: any) => c.label).join(" and ")}</b>
          <span className={`pill ${arr(comp.gaps).length ? "warn" : "ok"}`}>
            {nfmt(arr(comp.gaps).length)} gap(s)</span>
        </div>
        <div className="tablewrap" style={{ marginTop: 14 }}><table>
          <thead><tr><th>Finding</th><th>{comp.prospect?.label}</th>
            {arr(comp.competitors).map((c: any, i: number) => <th key={i}>{c.label}</th>)}<th>Reading</th></tr></thead>
          <tbody>{arr(comp.table).map((r: any, i: number) => <tr key={i} className={r.gap ? "gaprow" : undefined}>
            <td><span className="li-t">{label(r.observation)}</span></td>
            <td>{seen(r.prospect)}</td>
            {arr(r.competitors).map((v: any, j: number) => <td key={j}>{seen(v)}</td>)}
            <td className="sub small" style={{ lineHeight: 1.6 }}>{r.gap
              ? "Gap — ask, don't accuse" : "No gap"}</td></tr>)}</tbody>
        </table></div>
        <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>{comp.note}</p>
      </div>}
      {past.length > 0 && <>
        <p className="subh" style={{ marginTop: 22 }}>Past comparisons</p>
        <div className="list">{past.slice(0, 6).map((x: any) => <div key={x.id}>
          <span><span className="li-t">{arr(x.urls).join(" · ") || "Comparison"}</span>
            <div className="li-m">{nfmt(arr(x.result?.gaps).length)} gap(s) · {when(x.createdAt)} Dhaka</div></span>
          <button className="btn quiet" style={{ marginLeft: "auto" }} onClick={() => setComp(x.result)}>Open</button>
        </div>)}</div></>}
    </section>

    <div className="cols cols-1-1" style={{ marginTop: 28 }}>
      <section className="card" id="pagespeed">
        <div className="panel-head"><h3>PageSpeed</h3></div>
        <div className="form" style={{ marginTop: 0 }}>
          <label className="field">Store URL
            <input className="input" value={psUrl} placeholder="https://a-real-store.com"
              onChange={e => setPsUrl(e.target.value)} />
            <small>Public sites only. Cached 24h.</small></label>
          <div className="row">
            <div className="seg" role="group" aria-label="Strategy">
              {["mobile", "desktop"].map(x => <button key={x} aria-pressed={strategy === x}
                onClick={() => setStrategy(x)}>{label(x)}</button>)}
            </div>
            <button className="btn primary" disabled={!!busy || !psUrl.trim()} onClick={async () => {
              setBusy("ps"); setPsErr(""); setPs(null);
              const r = await post("/api/audit-pro/pagespeed",
                { url: psUrl.trim(), strategy, ...(lead?.companyId ? { companyId: lead.companyId } : {}) });
              setBusy("");
              if (r.ok) setPs(r.data); else setPsErr(r.error);
            }}>{busy === "ps" ? "Checking…" : "Run PageSpeed"}</button>
          </div>
          {psErr && <div className="proof" role="status"><span className="node-sq" aria-hidden="true" />
            <span><b style={{ color: "var(--text)" }}>Refused.</b> {psErr}</span></div>}
          {ps && <div>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>{ps.run?.url}</b>
              <span className="row" style={{ gap: 6 }}>
                <span className={`pill ${ps.run?.status === "ok" ? "ok" : "warn"}`}>
                  {ps.run?.status === "unavailable_demo" ? "Unavailable in demo" : label(ps.run?.status)}</span>
                {ps.cached && <span className="pill">Cached</span>}
                {ps.untestedLive && <span className="pill warn">Untested live</span>}
              </span>
            </div>
            {ps.run?.scores
              ? <div className="minis" style={{ marginTop: 14 }}>
                  {Object.entries(ps.run.scores).map(([k, v]: any) => <div className="mini" key={k}>
                    <div className="k">{label(k)}</div><div className="v">{v ?? "—"}</div>
                    <div className="h">{ps.run.strategy}, {dateOnly(ps.run.fetchedAt)}</div></div>)}
                  {Object.entries(ps.run.metrics ?? {}).filter(([, v]: any) => v && typeof v === "object")
                    .map(([k, v]: any) => <div className="mini" key={k}>
                      <div className="k">{label(k)}</div><div className="v txt">{v.display ?? v.value ?? "—"}</div></div>)}
                </div>
              : <p className="verdict" style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-.01em", margin: "16px 0 0" }}>
                  No score. On purpose.</p>}
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.7 }}>{ps.run?.note}{" "}
              Scores vary. Quote with date, never promise.</p>
          </div>}
          {!ps && !psErr && <p className="sub small" style={{ lineHeight: 1.7, margin: 0 }}>
            Our audit has speed basics (not-Lighthouse). PageSpeed is Google's check.</p>}
        </div>
      </section>

      <section className="card" id="video">
        <div className="panel-head"><h3>Video slot</h3><span className="sub">your recording</span></div>
        {!hist || arr(hist.audits).length === 0
          ? <p className="sub" style={{ lineHeight: 1.7, margin: 0 }}>
              Pick an audited store. We only save your link.</p>
          : <div style={{ display: "grid", gap: 14 }}>
              {arr(hist.audits).slice(0, 3).map((a: any) => <div key={a.id}
                style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 14 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <b>{dateOnly(a.createdAt)} audit</b>
                  <span className="pill">{a.videoUrl ? "Recording saved" : a.hasVideoScript ? "Script saved" : "No script"}</span>
                </div>
                {a.videoUrl && <p className="sub small" style={{ marginTop: 8, overflowWrap: "anywhere" }}>
                  <a href={a.videoUrl} target="_blank" rel="noreferrer noopener">{a.videoUrl}</a></p>}
                <div className="form" style={{ marginTop: 12 }}>
                  <label className="field">Recording URL
                    <input className="input" placeholder="https://www.loom.com/share/…"
                      value={video[a.id] ?? ""} onChange={e => setVideo({ ...video, [a.id]: e.target.value })} />
                    <small>Sharing = your manual choice.</small></label>
                  <div className="row">
                    <button className="btn" disabled={!!busy || !video[a.id]?.trim()} onClick={async () => {
                      setBusy("v" + a.id); setErr("");
                      const r = await patch(`/api/audit-pro/audits/${a.id}/video`, { videoUrl: video[a.id].trim() });
                      setBusy("");
                      if (r.ok) { setMsg(r.data.note); loadHist(leadId); } else setErr(r.error);
                    }}>Save</button>
                    <a className="btn quiet" href={`/touches?lead=${leadId}`}>Script</a>
                  </div>
                </div>
              </div>)}
            </div>}
        <DemoNote>Demo: live checks refused, not faked.</DemoNote>
      </section>
    </div>
    {leads === null && <Loading what="prospects" />}
    {leads?.length === 0 && <Empty title="No prospects yet"><a href="/lists">Add a list</a> first.</Empty>}
  </Shell>;
}
