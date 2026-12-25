"use client";
// Deliverability lab. The discipline of this page: "unknown" is a real
// answer and gets its own colour. A failed blocklist check is not clean,
// a Mailpit seed is not inbox placement, a .test domain has no DNS to
// tick green, and DMARC numbers come from reports the owner uploaded.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, nfmt, label, when, readable, Shell, Loading, ErrBox } from "../ui";
import { Note } from "../shared";
import { DemoNote, pc, dmarcPolicy } from "../wave6";

const PLACE: Record<string, [string, string]> = {
  inbox: ["Inbox", "ok"], spam: ["Spam", "bad"], promotions: ["Promotions", "warn"],
  missing: ["Missing", "bad"], unknown: ["Unknown — not a result", ""],
  not_sent_demo: ["Not sent (demo) — not a result", "warn"],
};
const Place = ({ v }: any) => { const [t, c] = PLACE[String(v)] ?? [label(v), ""]; return <span className={`pill ${c}`}>{t}</span>; };

export default function Lab() {
  const [seeds, setSeeds] = useState<any>(undefined); const [dns, setDns] = useState<any[]>([]);
  const [dmarc, setDmarc] = useState<any>(null); const [boxes, setBoxes] = useState<any[]>([]);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const [seed, setSeed] = useState({ email: "", provider: "gmail", label: "" });
  const [domain, setDomain] = useState(""); const [bl, setBl] = useState<any>(null);
  const [lint, setLint] = useState({ subject: "", body: "" }); const [lintOut, setLintOut] = useState<any>(null);
  const [ramp, setRamp] = useState<any>(null); const [boxId, setBoxId] = useState("");
  const load = useCallback(async () => {
    const [s, d, m, b] = await Promise.all([api("/api/lab/seeds"), api("/api/lab/dns"),
      api("/api/lab/dmarc"), api("/api/mailboxes")]);
    if (s.ok) { setSeeds(s.data); setErr(""); } else { setSeeds(null); setErr(s.error); }
    setDns(arr(d.data?.snapshots)); setDmarc(m.ok ? m.data : null);
    setBoxes(arr(b.data?.mailboxes ?? b.data));
  }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (k: string, fn: () => Promise<any>, ok: (d: any) => string) => {
    setBusy(k); setErr(""); setNote(""); const r = await fn(); setBusy("");
    if (!r.ok) { setErr(r.error); return null; } if (ok(r.data)) setNote(ok(r.data)); return r.data;
  };
  const ownDomains = [...new Set([...boxes.map((b: any) => String(b.email ?? "").split("@")[1]).filter(Boolean),
    ...dns.map((d: any) => d.domain)])];

  const uploadDmarc = async (f: File) => {
    if (f.size > 5 * 1024 * 1024) { setErr("File over 5 MB. Wrong attachment?"); return; }
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = ""; for (let i = 0; i < buf.length; i += 32768) bin += String.fromCharCode(...buf.subarray(i, i + 32768));
    const d = await run("dmarc", () => post("/api/lab/dmarc", { filename: f.name, base64: btoa(bin) }),
      x => `DMARC report read: ${nfmt(x.parsed?.summary?.messages)} messages from ${x.parsed?.orgName ?? "the reporter"}, `
         + `${nfmt(x.parsed?.summary?.alignedPass)} pass, ${nfmt(x.parsed?.summary?.alignedFail)} fail.`);
    if (d) load();
  };

  return <Shell active="/deliverability" title="Reach inbox"
    sub="Seeds, DNS, DMARC, blocklists. “Unknown” is an answer.">
    {seeds === undefined && <Loading what="the lab" />}
    <ErrBox error={err} onRetry={load} /><Note>{note}</Note>
    {seeds && <>
      <div className="tabs no-print" style={{ marginTop: note ? 12 : 0 }}>
        {[["#seeds", "Seeds"], ["#dns", "DNS"], ["#dmarc", "DMARC"], ["#blocklists", "Blocklists"],
          ["#lint", "Spam check"], ["#ramp", "Ramp"]].map(([h, t]) => <a key={h} href={h}>{t}</a>)}
        <a href="/mailboxes">Mailboxes</a>
      </div>
      <DemoNote>{seeds.demo ? `${seeds.note} Demo: real seeds never contacted.` : ""}</DemoNote>

      <h3 id="seeds">Seed tests</h3>
      <div className="cols cols-2-1" style={{ marginTop: 0 }}>
        <section className="card" aria-label="Seed test history">
          <div className="panel-head"><h3>History</h3><span className="sub">{nfmt(arr(seeds.tests).length)} tests</span>
            <button className="btn primary no-print" style={{ marginLeft: "auto" }} disabled={!!busy || !arr(seeds.seeds).length}
              onClick={async () => { if (await run("test", () => post("/api/lab/seed-tests", {}),
                x => x.note ?? "Seed test made. Demo: real addresses not contacted.")) load(); }}>
              {busy === "test" ? "Running…" : "Run seed test"}</button></div>
          {arr(seeds.tests).length === 0
            ? <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}>No tests yet. Add your own inboxes, test, record where mail landed.</p>
            : arr(seeds.tests).slice(0, 4).map((t: any) => <div key={t.id} style={{ padding: "12px 0", borderBottom: "1px solid var(--line)" }}>
                <div className="row"><b>{t.subject}</b><span className="pill">{label(t.mode)}</span>
                  <span className="sub small">{when(t.createdAt)} Dhaka</span></div>
                {t.note && <p className="sub small" style={{ margin: "5px 0 0" }}>{t.note}</p>}
                {arr(t.results).map((r: any) => <div className="check" key={r.id}>
                  <span style={{ minWidth: 0, flex: 1 }}><span className="li-t">{r.email}</span> <Place v={r.placement} />
                    <div className="li-m">{label(r.provider)} · {r.detail}</div></span>
                  {r.placement !== "not_sent_demo" && <select className="input no-print" style={{ width: 168 }}
                    aria-label={`Where it landed: ${r.email}`} value=""
                    onChange={async e => { if (!e.target.value) return;
                      if (await run("p" + r.id, () => patch(`/api/lab/seed-results/${r.id}`, { placement: e.target.value }),
                        () => "Saved.")) load(); }}>
                    <option value="">Landed in…</option>
                    {["inbox", "spam", "promotions", "missing", "unknown"].map(x => <option key={x} value={x}>{label(x)}</option>)}
                  </select>}
                </div>)}
              </div>)}
          {arr(seeds.byProvider).length > 0 && <><h4 className="subh">By provider</h4>
            <div className="list">{arr(seeds.byProvider).map((x: any, i: number) => <div key={i}>
              <span style={{ minWidth: 0 }}><span className="li-t">{label(x.provider)}</span>
                <div className="li-m">{readable(x)}</div></span></div>)}</div></>}
        </section>
        <section className="card" aria-label="Seed inboxes">
          <div className="panel-head"><h3>Seed inboxes</h3><span className="sub">yours only</span></div>
          {arr(seeds.seeds).length === 0 ? <p className="sub" style={{ marginTop: 0 }}>None yet.</p>
            : <div className="list">{arr(seeds.seeds).map((s: any) => <div key={s.id}>
                <span style={{ minWidth: 0 }}><span className="li-t">{s.email}</span>
                  <div className="li-m">{label(s.provider)}{s.label ? ` · ${s.label}` : ""}{/\.test$/i.test(s.email) ? " · demo" : ""}</div></span>
                <button className="btn quiet no-print" disabled={!!busy} onClick={async () => {
                  if (await run("d" + s.id, () => api(`/api/lab/seeds/${s.id}`, { method: "DELETE" }), () => "Seed removed.")) load();
                }}>Remove</button></div>)}</div>}
          <form className="form" onSubmit={async e => { e.preventDefault();
            if (await run("seed", () => post("/api/lab/seeds", { email: seed.email.trim(), provider: seed.provider, ...(seed.label ? { label: seed.label } : {}) }),
              () => /\.test$/i.test(seed.email) ? "Demo seed added." : "Seed saved. Not contacted in demo."))
              { setSeed({ ...seed, email: "", label: "" }); load(); } }}>
            <label className="field">Your seed email
              <input className="input" type="email" required value={seed.email} onChange={e => setSeed({ ...seed, email: e.target.value })}
                placeholder="you+seed@gmail.com" /></label>
            <div className="form2">
              <label className="field">Provider
                <select className="input" value={seed.provider} onChange={e => setSeed({ ...seed, provider: e.target.value })}>
                  {["gmail", "outlook", "yahoo", "google-workspace", "microsoft-365", "mailpit-demo", "other"].map(x =>
                    <option key={x} value={x}>{label(x)}</option>)}</select></label>
              <label className="field">Label <input className="input" value={seed.label}
                onChange={e => setSeed({ ...seed, label: e.target.value })} placeholder="personal Gmail" /></label>
            </div>
            <div className="row"><button className="btn" disabled={!!busy}>Add seed</button></div>
            <p className="sub small" style={{ margin: 0, lineHeight: 1.65 }}>1 seed/provider = smoke alarm, not stats.</p>
          </form>
        </section>
      </div>

      <h3 id="dns">DNS</h3>
      <section className="card" aria-label="DNS snapshots">
        <div className="row no-print" style={{ marginBottom: 10 }}>
          <button className="btn primary" disabled={!!busy} onClick={async () => {
            if (await run("dns", () => post("/api/lab/dns/run", {}),
              x => `DNS checked: ${nfmt(arr(x.snapshots ?? x.results).length || x.checked || 0)} domain(s). .test = not checked.`)) load();
          }}>{busy === "dns" ? "Checking…" : "Check DNS"}</button>
          <span className="sub small">Sending domains + example.com.</span>
        </div>
        {dns.length === 0 ? <p className="sub" style={{ margin: 0 }}>No checks yet.</p>
          : <div className="tablewrap"><table>
              <thead><tr><th>Domain</th><th>Checked</th><th>Changed?</th><th>Records</th><th>When</th></tr></thead>
              <tbody>{dns.slice(0, 10).map((d: any) => <tr key={d.id}>
                <td><span className="li-t mono" style={{ fontSize: 13 }}>{d.domain}</span></td>
                <td>{d.checked ? <span className="pill ok">checked</span> : <span className="pill warn">not checked</span>}</td>
                <td>{d.changed ? <span className="pill bad">changed</span> : <span className="sub small">same</span>}</td>
                <td className="sub small" style={{ maxWidth: 460 }}>{d.report?.note ?? readable(
                  Object.fromEntries(Object.entries(d.report ?? {}).filter(([k]) => !/fingerprint|raw/i.test(k)).slice(0, 6)))}</td>
                <td className="sub small">{when(d.createdAt)} Dhaka</td></tr>)}</tbody></table></div>}
      </section>

      <h3 id="dmarc">DMARC</h3>
      <section className="card" aria-label="DMARC">
        <div className="file no-print">
          <label className="field">Upload report (XML/.gz/.zip, ≤5 MB)
            <input className="input" type="file" accept=".xml,.gz,.zip,application/xml,text/xml,application/gzip,application/zip"
              onChange={e => { const f = e.target.files?.[0]; if (f) uploadDmarc(f); e.target.value = ""; }} />
            <small>You upload it. File goes nowhere.</small></label>
        </div>
        {arr(dmarc?.reports).length === 0
          ? <p className="sub" style={{ lineHeight: 1.7, maxWidth: 760 }}>No reports yet. DMARC reports show who sends as you.</p>
          : arr(dmarc.reports).slice(0, 2).map((r: any) => <div key={r.id} style={{ marginTop: 18 }}>
              <div className="row"><b>{r.domain}</b><span className="pill blue">{r.orgName}</span>
                <span className="pill">{dmarcPolicy(r.summary?.policy?.p)}</span>
                {/example|test|smoke/i.test(`${r.domain} ${r.filename}`) && <span className="pill warn">demo</span>}
                <span className="sub small">{when(r.periodStart)} → {when(r.periodEnd)} Dhaka · {r.filename}</span></div>
              <div className="minis" style={{ marginTop: 10 }}>
                {[["Messages", nfmt(r.summary?.messages), ""],
                  ["Pass", nfmt(r.summary?.alignedPass), "DKIM/SPF ok"],
                  ["Fail", nfmt(r.summary?.alignedFail), "check these"],
                  ["Pass rate", r.summary?.passRate == null ? "—" : pc(r.summary.passRate, 0),
                    `${nfmt(r.summary?.alignedPass)} of ${nfmt(r.summary?.messages)} messages`],
                ].map(([k, v, h]: any) => <div className="mini" key={k}><div className="k">{k}</div>
                  <div className="v">{v}</div><div className="h">{h}</div></div>)}
              </div>
              {arr(r.summary?.sources).length > 0 && <div className="tablewrap" style={{ marginTop: 10 }}><table>
                <thead><tr><th>IP</th><th>Messages</th><th>DKIM</th><th>SPF</th><th>Result</th></tr></thead>
                <tbody>{arr(r.summary.sources).map((s: any, i: number) => <tr key={i}>
                  <td className="mono">{s.ip}</td><td className="mono">{nfmt(s.count)}</td>
                  <td><span className={`pill ${s.dkim === "pass" ? "ok" : "bad"}`}>{label(s.dkim)}</span></td>
                  <td><span className={`pill ${s.spf === "pass" ? "ok" : "bad"}`}>{label(s.spf)}</span></td>
                  <td>{label(s.disposition)}</td></tr>)}</tbody></table></div>}
              <p className="sub small" style={{ marginTop: 8, lineHeight: 1.65 }}>{r.summary?.note}</p>
            </div>)}
        {arr(dmarc?.reports).length > 2 && <p className="sub small" style={{ marginTop: 12 }}>{nfmt(arr(dmarc.reports).length - 2)} older report(s) stored.</p>}
        {dmarc?.note && <p className="sub small">{dmarc.note}</p>}
      </section>

      <div className="cols cols-1-1">
        <section className="card" id="blocklists" aria-label="Blocklists">
          <div className="panel-head"><h3>Blocklists</h3><span className="sub">your domains only</span></div>
          <p className="sub small" style={{ lineHeight: 1.65, marginTop: 0 }}>Your domains only. Failed check = <b style={{ color: "var(--text)" }}>unknown</b>, never “clean”.</p>
          <div className="form" style={{ marginTop: 0 }}>
            <label className="field">Your domain
              <select className="input" value={domain} onChange={e => setDomain(e.target.value)}>
                <option value="">Choose…</option>
                {ownDomains.map((d: string) => <option key={d} value={d}>{d}</option>)}
                <option value="example.com">example.com</option>
              </select></label>
            <div className="row"><button className="btn primary" disabled={!!busy || !domain} onClick={async () => {
              const x = await run("bl", () => post("/api/lab/blocklist", { domain }), () => "");
              if (x) setBl(x); }}>{busy === "bl" ? "Checking…" : "Check blocklists"}</button>
              <span className="sub small">cached 6h</span></div>
          </div>
          {bl && <div style={{ marginTop: 14 }}>
            <span className={`pill ${bl.status === "listed" ? "bad" : bl.status === "not_listed_where_checked" ? "ok" : "warn"}`}>
              {label(bl.status)}</span>
            <p className="sub small" style={{ lineHeight: 1.65, marginTop: 8 }}>{bl.note ??
              (bl.status === "not_checked_demo" ? "Demo domain: nothing checked." : "Not listed where checked.")}</p>
            {arr(bl.lists ?? bl.results).map((l: any, i: number) => <div className="check" key={i}>
              <span style={{ flex: 1 }}>{l.list ?? l.name ?? label(l.zone)}</span>
              <span className={`pill ${l.state === "listed" ? "bad" : l.state === "not_listed" ? "ok" : "warn"}`}>
                {l.state === "check_failed" ? "unknown — check failed" : label(l.state)}</span></div>)}
          </div>}
        </section>

        <section className="card" id="ramp" aria-label="Mailbox ramp">
          <div className="panel-head"><h3>Ramp</h3><span className="sub">grow slowly</span></div>
          <div className="form" style={{ marginTop: 0 }}>
            <label className="field">Mailbox
              <select className="input" value={boxId} onChange={e => { setBoxId(e.target.value); setRamp(null); }}>
                <option value="">Choose…</option>
                {boxes.map((b: any) => <option key={b.id} value={b.id}>{b.email} — max {nfmt(b.dailyCap)}/day</option>)}
              </select></label>
            <div className="row">
              <button className="btn" disabled={!!busy || !boxId} onClick={async () => {
                const x = await run("ramp", () => api(`/api/lab/mailboxes/${boxId}/ramp-review`), () => "");
                if (x) setRamp(x); }}>Review</button>
              {ramp && <button className="btn primary" disabled={!!busy} onClick={async () => {
                if (!window.confirm(`Apply? ${label(ramp.action)}, max ${ramp.nextCap}/day.`)) return;
                const x = await run("apply", () => post(`/api/lab/mailboxes/${boxId}/ramp-apply`, {}),
                  y => y.applied ? `Applied: max ${nfmt(y.nextCap)}/day.` : `Not applied — ${y.reason ?? "hold."}`);
                if (x) { setRamp(x); load(); } }}>Apply</button>}
            </div>
          </div>
          {ramp && <div style={{ marginTop: 14 }}>
            <div className="row"><span className={`pill ${ramp.action === "advance" ? "ok" : ramp.action === "step_back" ? "bad" : "warn"}`}>
              {label(ramp.action)}</span><b>Next max {nfmt(ramp.nextCap)}/day</b></div>
            <dl className="kv compact">
              <dt>Sent (7d)</dt><dd>{nfmt(ramp.sent7d)} (demo ≠ reputation)</dd>
              <dt>Bounces</dt><dd>{ramp.bounceRate == null ? "Not measured" : pc(ramp.bounceRate)}</dd>
              <dt>Why</dt><dd>{ramp.reason}</dd>
            </dl>
          </div>}
          <p className="sub small" style={{ lineHeight: 1.65 }}>Grow slowly. Step back on bounces/complaints.</p>
        </section>
      </div>

      <h3 id="lint">Spam check</h3>
      <section className="card" aria-label="Spam lint">
        <div className="cols cols-1-1" style={{ marginTop: 0 }}>
          <div className="form" style={{ marginTop: 0 }}>
            <label className="field">Subject
              <input className="input" value={lint.subject} onChange={e => setLint({ ...lint, subject: e.target.value })}
                placeholder="Meta events on your store" /></label>
            <label className="field">Body
              <textarea className="input" rows={7} value={lint.body} onChange={e => setLint({ ...lint, body: e.target.value })}
                placeholder={"Hi Sara — I looked at your store and could not observe server-side Meta events on the product page…"} /></label>
            <div className="row"><button className="btn primary" disabled={!!busy || (!lint.subject && !lint.body)}
              onClick={async () => { const x = await run("lint", () => post("/api/lab/spam-lint", lint), () => "");
                if (x) setLintOut(x); }}>{busy === "lint" ? "Checking…" : "Lint this copy"}</button></div>
          </div>
          <div>
            {!lintOut ? <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}>Block = never send. Warning = your call. No fake score.</p>
              : <>
                <div className="row"><span className={`pill ${lintOut.clean ? "ok" : arr(lintOut.blocks).length ? "bad" : "warn"}`}>
                  {lintOut.clean ? "Clean" : `${nfmt(arr(lintOut.blocks).length)} blocks · ${nfmt(arr(lintOut.warnings).length)} warnings`}</span>
                  <span className="sub small">rules only</span></div>
                {arr(lintOut.blocks).map((x: any, i: number) => <div className="check blocking-row" key={"b" + i}>
                  <span className="state blocking">Block</span><span>{readable(x)}</span></div>)}
                {arr(lintOut.warnings).map((x: any, i: number) => <div className="check" key={"w" + i}>
                  <span className="state warning">Warning</span><span>{readable(x)}</span></div>)}
                {lintOut.metrics && <dl className="kv compact" style={{ marginTop: 12 }}>
                  {Object.entries(lintOut.metrics).filter(([, v]) => typeof v !== "object").map(([k, v]: any) =>
                    <div key={k} style={{ display: "contents" }}><dt>{label(k)}</dt><dd className="mono">{String(v)}</dd></div>)}
                </dl>}
              </>}
          </div>
        </div>
      </section>
    </>}
  </Shell>;
}
