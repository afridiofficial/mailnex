"use client";
// Clients + money lite. No payment processing anywhere, no card fields, no
// invented amount: an invoice is lines the owner priced himself, integer cents,
// an exact-total confirmation before a private link is minted once, and
// revenue is paid invoices only — never pipeline, never a forecast, never
// demo smoke wearing a suit.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, label, nfmt, when, Shell, Loading, ErrBox, Empty } from "../ui";
import { Note } from "../shared";
import { Tip, OnceBox, Md, centsOf, dateOnly, useLeads, leadName } from "../wave7";
import { DemoNote } from "../wave6";

const exact = (cents: any, cur = "USD") => cents == null || !Number.isFinite(Number(cents)) ? "—"
  : `${cur} ${(Number(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS: Record<string, string> = { paid: "ok", sent: "blue", draft: "warn", void: "bad", active: "ok", paused: "warn", done: "ok", finished: "", cancelled: "bad", approved: "ok" };

export default function Clients() {
  const [d, setD] = useState<any>(undefined); const [rev, setRev] = useState<any>(null);
  const [cases, setCases] = useState<any[]>([]); const [deals, setDeals] = useState<any[]>([]);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const [sel, setSel] = useState("");
  const leads = useLeads();
  const [nc, setNc] = useState<any>({ dealId: "", name: "", companyName: "", email: "", notes: "" });
  const [proj, setProj] = useState<any>({ name: "", template: "tracking_fix", dueAt: "" });
  const [newDel, setNewDel] = useState<any>({});
  const [inv, setInv] = useState<any>(null);            // editor, or null
  const [confirmTotal, setConfirmTotal] = useState<any>({});
  const [once, setOnce] = useState<any>(null);          // {path, number} — memory only
  const [care, setCare] = useState<any>({ name: "", amount: "", currency: "USD", cadence: "monthly" });
  const [proof, setProof] = useState<any>({ title: "", claim: "", metric: "", permission: false, permissionNote: "" });
  const [caseSel, setCaseSel] = useState<any>(null); const [caseBody, setCaseBody] = useState("");
  const [caseConfirm, setCaseConfirm] = useState(false);

  const load = useCallback(async () => {
    const [a, b, c, e] = await Promise.all([api("/api/clients"), api("/api/clients/revenue"),
      api("/api/clients/case-studies"), api("/api/pipeline")]);
    if (a.ok) { setD(a.data); setSel(v => v || arr(a.data.clients)[0]?.id || ""); }
    else { setD(null); setErr(a.error); }
    if (b.ok) setRev(b.data);
    if (c.ok) setCases(arr(c.data?.caseStudies));
    if (e.ok) setDeals(arr(e.data?.deals ?? e.data));
  }, []);
  useEffect(() => { load(); }, [load]);

  const clients = arr(d?.clients);
  const c = clients.find((x: any) => x.id === sel) ?? clients[0];
  const demo = !!d?.demo;
  const won = deals.filter((x: any) => ["won", "won_pending_onboarding", "client"].includes(x.stage));
  const leadOf = (id: string) => arr(leads).find((l: any) => l.id === id);

  const totals = (x: any) => {
    const lines = arr(x?.items).map((i: any) => ({ ...i, unitCents: centsOf(i.unit) || 0,
      lineCents: Math.round((Number(i.quantity) || 0) * (centsOf(i.unit) || 0)) }));
    const sub = lines.reduce((s: number, l: any) => s + l.lineCents, 0);
    const disc = Math.max(0, Math.min(sub, centsOf(x?.discount) || 0));
    const taxBps = Math.max(0, Math.min(5000, Math.round((Number(x?.taxPercent) || 0) * 100)));
    const tax = Math.round(((sub - disc) * taxBps) / 10000);
    return { lines, sub, disc, taxBps, tax, total: sub - disc + tax };
  };
  const openInvoice = (x?: any) => setInv(x ? {
    id: x.id, number: x.number, status: x.status, currency: x.currency, projectId: x.projectId ?? "",
    items: arr(x.items).map((i: any) => ({ label: i.label, quantity: i.quantity, unit: (i.unitCents / 100).toFixed(2) })),
    taxPercent: (num(x.taxBps) / 100).toString(), discount: (num(x.discountCents) / 100).toFixed(2),
    dueAt: x.dueAt ? String(x.dueAt).slice(0, 10) : "", notes: x.notes ?? "",
    paymentInstructions: x.paymentInstructions ?? "",
  } : { currency: "USD", projectId: "", items: [{ label: "", quantity: 1, unit: "" }],
    taxPercent: "0", discount: "0", dueAt: "", notes: "", paymentInstructions: "" });

  return <Shell active="/clients" title="Clients"
    sub="Work, invoices, proof. No payment taken here.">
    <nav className="secnav" aria-label="Client sections">
      {[["#revenue", "Revenue"], ["#clients", "Clients"], ["#projects", "Projects"],
        ["#invoices", "Invoices"], ["#proof", "Proof vault"], ["#cases", "Case studies"]]
        .map(([h, t]) => <a key={h} href={h}>{t}</a>)}
    </nav>
    <Tip id="clients-paid-only" title="Paid is the only revenue." href="/help/proposals-and-clients">Pipeline ≠ money.</Tip>
    <ErrBox error={err} onRetry={load} />
    <Note>{msg}</Note>
    {d === undefined && <Loading what="clients" />}

    {d && rev && <section className="hero" id="revenue" aria-label="Revenue">
      <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Revenue = paid invoices only
        {demo ? " · demo mode" : ""}</p>
      <p className="verdict">{demo
        ? "Demo money is not revenue."
        : num(rev.paidInvoices)
          ? `${Object.entries(rev.paidCentsByCurrency ?? {}).map(([k, v]: any) => exact(v, k)).join(" · ")} paid, across ${nfmt(rev.paidInvoices)} invoice${rev.paidInvoices === 1 ? "" : "s"}.`
          : "No paid invoice yet."}</p>
      <p className="plain">{rev.note}</p>
      <div className="minis" style={{ marginTop: 18 }}>
        <div className="mini"><div className="k">{demo ? "Paid (demo)" : "Paid"}</div>
          <div className="v txt">{Object.keys(rev.paidCentsByCurrency ?? {}).length
            ? Object.entries(rev.paidCentsByCurrency).map(([k, v]: any) => exact(v, k)).join(" · ") : "Nothing paid yet"}</div>
          <div className="h">{nfmt(rev.paidInvoices)} paid invoice(s)</div></div>
        <div className="mini"><div className="k">Outstanding</div>
          <div className="v txt">{Object.keys(rev.outstandingCentsByCurrency ?? {}).length
            ? Object.entries(rev.outstandingCentsByCurrency).map(([k, v]: any) => exact(v, k)).join(" · ") : "Nothing outstanding"}</div>
          <div className="h">{nfmt(rev.outstandingInvoices)} sent · {nfmt(rev.drafts)} draft(s)</div></div>
        <div className="mini"><div className="k">Overdue</div><div className="v">{nfmt(arr(rev.overdue).length)}</div>
          <div className="h">{arr(rev.overdue).length
            ? arr(rev.overdue).map((o: any) => `${o.number} due ${dateOnly(o.dueAt)}`).join(" · ")
            : "none overdue"}</div></div>
        <div className="mini"><div className="k">Clients</div><div className="v">{nfmt(rev.clients)}</div>
          <div className="h">{nfmt(rev.activeClients)} active{demo ? " · demo rows" : ""}</div></div>
        <div className="mini"><div className="k">Care plans</div><div className="v">{nfmt(rev.carePlansActive)}</div>
          <div className="h">tracker only — never charges</div></div>
        <div className="mini"><div className="k">Paid by month</div>
          <div className="v txt mono" style={{ fontSize: 13 }}>{Object.entries(rev.byMonthPaidCents ?? {})
            .map(([k, v]: any) => `${k} ${exact(v)}`).join(" · ") || "none yet"}</div>
          <div className="h">{demo ? "demo months" : "when money arrived"}</div></div>
      </div>
      {demo && <DemoNote>Demo amounts are not your prices.</DemoNote>}
    </section>}

    {d && <div className="cols cols-1-2" style={{ marginTop: 28 }} id="clients">
      <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
        <section className="card" aria-label="Clients">
          <div className="panel-head"><h3>Clients</h3><span className="sub">{nfmt(clients.length)}</span></div>
          {clients.length === 0 && <p className="sub" style={{ lineHeight: 1.7, margin: 0 }}>
            No client yet. Win a deal, or add one below. Clients leave cold email at once.</p>}
          <div className="steps">
            {clients.map((x: any) => <button key={x.id} className={`stepbtn${x.id === c?.id ? " sel" : ""}`}
              aria-current={x.id === c?.id ? "true" : undefined}
              onClick={() => { setSel(x.id); setInv(null); setOnce(null); }}>
              <span style={{ minWidth: 0 }}>
                <span className="li-t">{x.companyName ?? x.name}</span>
                <span className="li-m" style={{ display: "block", lineHeight: 1.55 }}>
                  {x.name}{x.email ? ` · ${x.email}` : ""} · since {dateOnly(x.startedAt)}<br />
                  {nfmt(arr(x.projects).length)} project(s) · {nfmt(arr(x.invoices).length)} invoice(s) ·
                  {" "}{demo ? "demo paid " : "paid "}{exact(x.paidCents)}</span>
              </span>
              <span className={`pill ${STATUS[x.status] ?? ""}`} style={{ marginLeft: "auto", flex: "none" }}>{label(x.status)}</span>
            </button>)}
          </div>
          <p className="sub small" style={{ margin: "14px 0 0", lineHeight: 1.65 }}>{d.note}</p>
        </section>

        <section className="card" aria-label="Open a client">
          <div className="panel-head"><h3>New client</h3></div>
          <div className="form" style={{ marginTop: 0 }}>
            <label className="field">Won deal
              <select className="input" value={nc.dealId} onChange={e => setNc({ ...nc, dealId: e.target.value })}>
                <option value="">{won.length ? "Choose…" : "No won deal yet"}</option>
                {won.map((x: any) => <option key={x.id} value={x.id}>
                  {leadOf(x.leadId) ? leadName(leadOf(x.leadId)) : "Won deal"} · {label(x.stage)}</option>)}
              </select>
              <small>Only won deals. Or fill fields below.</small></label>
            <div className="form2">
              <label className="field">Person
                <input className="input" value={nc.name} onChange={e => setNc({ ...nc, name: e.target.value })} /></label>
              <label className="field">Company
                <input className="input" value={nc.companyName} onChange={e => setNc({ ...nc, companyName: e.target.value })} /></label>
            </div>
            <label className="field">Email
              <input className="input" type="email" value={nc.email} onChange={e => setNc({ ...nc, email: e.target.value })} />
              <small>Records + do-not-email. Never cold-mailed.</small></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy || (!nc.dealId && !nc.name.trim())} onClick={async () => {
                setBusy("client"); setErr("");
                const r = await post("/api/clients", {
                  ...(nc.dealId ? { dealId: nc.dealId } : {}),
                  ...(nc.name.trim() ? { name: nc.name.trim() } : {}),
                  ...(nc.companyName.trim() ? { companyName: nc.companyName.trim() } : {}),
                  ...(nc.email.trim() ? { email: nc.email.trim() } : {}) });
                setBusy("");
                if (r.ok) { setMsg(r.data.alreadyClient ? "Already a client — opened existing."
                  : `Client opened. ${r.data.note}`); setSel(r.data.client.id); setNc({ dealId: "", name: "", companyName: "", email: "", notes: "" }); load(); }
                else setErr(r.error);
              }}>{busy === "client" ? "Adding…" : "Add client"}</button>
            </div>
          </div>
        </section>
      </div>

      <div style={{ display: "grid", gap: 12, alignContent: "start", minWidth: 0 }}>
        {!c && <Empty title="No client">Add a client to start.</Empty>}
        {c && <>
          <section className="card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 20 }}>{c.companyName ?? c.name}</h3>
                <p className="sub small" style={{ margin: "6px 0 0", lineHeight: 1.65 }}>
                  {c.name}{c.email ? ` · ${c.email}` : ""} · client since {dateOnly(c.startedAt)} ·
                  no cold email (person + domain){c.notes ? <><br />{c.notes}</> : null}</p>
              </div>
              <div className="seg" role="group" aria-label="Client status">
                {["active", "paused", "finished"].map(s => <button key={s} aria-pressed={c.status === s}
                  onClick={async () => { const r = await patch(`/api/clients/${c.id}`, { status: s });
                    if (r.ok) load(); else setErr(r.error); }}>{label(s)}</button>)}
              </div>
            </div>
          </section>

          <section className="card" id="projects">
            <div className="panel-head"><h3>Projects &amp; deliverables</h3></div>
            {arr(c.projects).length === 0 && <p className="sub">No project yet. Pick a checklist below.</p>}
            <div style={{ display: "grid", gap: 16 }}>
              {arr(c.projects).map((p: any) => {
                const ds = arr(p.deliverables), done = ds.filter((x: any) => x.done).length;
                const save = async (deliverables: any[], extra: any = {}) => {
                  const r = await patch(`/api/clients/projects/${p.id}`, { deliverables, ...extra });
                  if (r.ok) load(); else setErr(r.error);
                };
                return <article key={p.id} style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 16 }}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <b style={{ fontSize: 15 }}>{p.name}</b>
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`pill ${STATUS[p.status] ?? ""}`}>{label(p.status)}</span>
                      <span className="pill">{nfmt(done)} of {nfmt(ds.length)} deliverables</span>
                      {p.dueAt && <span className="pill">due {dateOnly(p.dueAt)}</span>}
                    </span>
                  </div>
                  <div className="progress" style={{ marginTop: 12 }} role="img"
                    aria-label={`${done} of ${ds.length} deliverables done`}>
                    <i style={{ width: `${ds.length ? (done / ds.length) * 100 : 0}%` }} /></div>
                  <div style={{ marginTop: 8 }}>
                    {ds.map((x: any) => <label className="checkline" key={x.id}>
                      <input type="checkbox" checked={!!x.done}
                        onChange={() => save(ds.map((y: any) => y.id === x.id ? { ...y, done: !y.done } : y))} />
                      <span style={{ minWidth: 0 }}>
                        <span style={x.done ? { color: "var(--muted)" } : undefined}>{x.label}</span>
                        {(x.note || x.doneAt || x.dueAt) && <div className="li-m">
                          {x.doneAt ? `done ${dateOnly(x.doneAt)}` : x.dueAt ? `due ${dateOnly(x.dueAt)}` : ""}
                          {x.note ? ` · ${x.note}` : ""}</div>}
                      </span>
                    </label>)}
                  </div>
                  <div className="row" style={{ marginTop: 12 }}>
                    <input className="input" style={{ flex: "1 1 240px", width: "auto" }}
                      aria-label={`New deliverable for ${p.name}`} placeholder="New deliverable…"
                      value={newDel[p.id] ?? ""} onChange={e => setNewDel({ ...newDel, [p.id]: e.target.value })}
                      onKeyDown={e => { if (e.key === "Enter" && newDel[p.id]?.trim()) {
                        save([...ds, { id: `d${Date.now().toString(36)}`, label: newDel[p.id].trim(), done: false }]);
                        setNewDel({ ...newDel, [p.id]: "" }); } }} />
                    <button className="btn quiet" disabled={!newDel[p.id]?.trim()} onClick={() => {
                      save([...ds, { id: `d${Date.now().toString(36)}`, label: newDel[p.id].trim(), done: false }]);
                      setNewDel({ ...newDel, [p.id]: "" }); }}>Add</button>
                    <select className="input" style={{ width: "auto" }} aria-label="Project status" value={p.status}
                      onChange={e => save(ds, { status: e.target.value })}>
                      {["active", "paused", "done", "cancelled"].map(s => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                    <button className="btn quiet" disabled={!!busy} onClick={async () => {
                      setBusy("case" + p.id);
                      const r = await post(`/api/clients/projects/${p.id}/case-study`, {});
                      setBusy("");
                      if (r.ok) { setMsg(`Case study drafted. ${r.data.note}`);
                        setCaseSel(r.data.caseStudy); setCaseBody(r.data.caseStudy.body); load();
                        setTimeout(() => document.getElementById("cases")?.scrollIntoView({ behavior: "smooth" }), 250); }
                      else setErr(r.error);
                    }}>Draft case study</button>
                  </div>
                </article>;
              })}
            </div>
            <div className="form" style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
              <b>New project</b>
              <div className="form2">
                <label className="field">Name
                  <input className="input" value={proj.name} placeholder="Tracking fix — first pass"
                    onChange={e => setProj({ ...proj, name: e.target.value })} /></label>
                <label className="field">Template
                  <select className="input" value={proj.template} onChange={e => setProj({ ...proj, template: e.target.value })}>
                    <option value="tracking_fix">Tracking fix</option>
                    <option value="cro">CRO</option>
                    <option value="ai_agent">AI agent</option>
                    <option value="">Blank</option>
                  </select>
                  <small>No price or promise included.</small></label>
                <label className="field">Due
                  <input className="input" type="date" value={proj.dueAt} onChange={e => setProj({ ...proj, dueAt: e.target.value })} /></label>
              </div>
              <div className="row">
                <button className="btn primary" disabled={!!busy || !proj.name.trim()} onClick={async () => {
                  setBusy("proj"); setErr("");
                  const r = await post("/api/clients/projects", { clientId: c.id, name: proj.name.trim(),
                    ...(proj.template ? { template: proj.template } : {}),
                    ...(proj.dueAt ? { dueAt: new Date(proj.dueAt).toISOString() } : {}) });
                  setBusy("");
                  if (r.ok) { setMsg(`Project opened, ${nfmt(r.data.progress.total)} deliverables.`);
                    setProj({ ...proj, name: "" }); load(); }
                  else setErr(r.error);
                }}>Add project</button>
              </div>
            </div>
          </section>

          <section className="card" id="invoices">
            <div className="panel-head"><h3>Invoices</h3>
              <span className="sub">no payment taken here</span>
              <button className="btn quiet" style={{ marginLeft: "auto" }} onClick={() => openInvoice()}>New invoice</button></div>
            {arr(c.invoices).length === 0 && !inv && <p className="sub" style={{ lineHeight: 1.7 }}>
              No invoice yet. Type agreed amounts yourself — nothing invented.</p>}
            <div style={{ display: "grid", gap: 12 }}>
              {arr(c.invoices).map((x: any) => <article key={x.id}
                style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 16 }}>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div>
                    <b className="mono" style={{ fontSize: 14 }}>{x.number}</b>
                    <div className="li-m">issued {dateOnly(x.issuedAt)} · due {dateOnly(x.dueAt)}
                      {x.sentAt ? ` · sent ${dateOnly(x.sentAt)}` : ""}{x.paidAt ? ` · paid ${dateOnly(x.paidAt)}` : ""}
                      {x.hasLink ? " · link sent" : ""}</div>
                  </div>
                  <span className="row" style={{ gap: 6 }}>
                    {demo && <span className="pill warn">Demo</span>}
                    <span className={`pill ${STATUS[x.status] ?? ""}`}>{label(x.status)}</span>
                    <b style={{ fontSize: 17 }}>{x.total ?? exact(x.totalCents, x.currency)}</b>
                  </span>
                </div>
                <div className="list" style={{ marginTop: 8 }}>
                  {arr(x.items).map((i: any, j: number) => <div key={j}>
                    <span>{i.label}<div className="li-m">{i.quantity} × {exact(i.unitCents, x.currency)}</div></span>
                    <span className="li-n">{exact(i.lineCents, x.currency)}</span></div>)}
                </div>
                <p className="sub small" style={{ margin: "10px 0 0" }}>
                  Subtotal {exact(x.subtotalCents, x.currency)}
                  {num(x.discountCents) ? ` · discount −${exact(x.discountCents, x.currency)}` : ""}
                  {num(x.taxBps) ? ` · tax ${num(x.taxBps) / 100}% ${exact(x.taxCents, x.currency)}` : " · no tax"}
                  {x.notes ? ` · ${x.notes}` : ""}</p>
                {["draft", "sent"].includes(x.status) && <div className="form" style={{ marginTop: 12 }}>
                  <label className="checkline" style={{ border: 0, padding: 0 }}>
                    <input type="checkbox" checked={!!confirmTotal[x.id]}
                      onChange={e => setConfirmTotal({ ...confirmTotal, [x.id]: e.target.checked })} />
                    <span>I confirm the exact total: <b>{x.total ?? exact(x.totalCents, x.currency)}</b> ({x.number}).</span></label>
                  <div className="row">
                    <button className="btn primary" disabled={!!busy || !confirmTotal[x.id]} onClick={async () => {
                      setBusy("send" + x.id); setErr("");
                      const r = await post(`/api/clients/invoices/${x.id}/send`, { confirmExactTotal: true });
                      setBusy("");
                      if (r.ok) { setOnce({ path: r.data.publicPath, number: x.number, note: `${r.data.tokenNote} ${r.data.note}` });
                        setMsg(`${x.number} sent. You share the link; nothing emailed.`); load(); }
                      else setErr(r.error);
                    }}>{x.status === "sent" ? "New link" : "Confirm total & mint the private link"}</button>
                    <button className="btn" onClick={() => openInvoice(x)}>Edit</button>
                    <button className="btn good" disabled={!!busy} onClick={async () => {
                      if (!confirm(`Mark ${x.number} paid — ${x.total}? Only if money arrived.`)) return;
                      const r = await post(`/api/clients/invoices/${x.id}/paid`, {});
                      if (r.ok) { setMsg(`${x.number} paid.`); load(); } else setErr(r.error);
                    }}>Mark paid</button>
                    <button className="btn quiet" disabled={!!busy} onClick={async () => {
                      if (!confirm(`Void ${x.number}?`)) return;
                      const r = await post(`/api/clients/invoices/${x.id}/void`, {});
                      if (r.ok) { setMsg(`${x.number} void.`); load(); } else setErr(r.error);
                    }}>Void</button>
                  </div>
                  {x.status === "sent" && <p className="sub small" style={{ margin: 0 }}>
                    Editing a sent invoice = back to draft, old link dead.</p>}
                </div>}
                {["paid", "void"].includes(x.status) && <p className="sub small" style={{ margin: "10px 0 0" }}>
                  Final. Fix with a new invoice, never edit history.</p>}
              </article>)}
            </div>
            {once && <OnceBox title={`Private invoice link — ${once.number}, this once`}
              value={typeof window !== "undefined" ? window.location.origin + once.path : once.path}
              masked="/i/••••••••••••••••  (hidden on screen)"
              note={once.note} copyLabel="Copy link" onDone={() => setOnce(null)} />}

            {inv && <div className="exactbox" style={{ marginTop: 18 }}>
              <b style={{ fontSize: 16 }}>{inv.id ? `Edit ${inv.number}` : "New invoice"}</b>
              <p className="sub small" style={{ margin: "8px 0 0", lineHeight: 1.65 }}>
                {demo ? "Demo: label lines as demo. " : ""}You set every amount.</p>
              <div className="form">
                {arr(inv.items).map((i: any, j: number) => <div className="items-row" key={j}>
                  <label className="field">{j === 0 ? "Line" : `Line ${j + 1}`}
                    <input className="input" value={i.label} placeholder="Tracking fix — first pass, as agreed in writing"
                      onChange={e => setInv({ ...inv, items: inv.items.map((y: any, k: number) => k === j ? { ...y, label: e.target.value } : y) })} /></label>
                  <label className="field">Qty
                    <input className="input" inputMode="decimal" value={i.quantity}
                      onChange={e => setInv({ ...inv, items: inv.items.map((y: any, k: number) => k === j ? { ...y, quantity: e.target.value } : y) })} /></label>
                  <label className="field">Unit amount
                    <input className="input" inputMode="decimal" value={i.unit} placeholder="0.00"
                      onChange={e => setInv({ ...inv, items: inv.items.map((y: any, k: number) => k === j ? { ...y, unit: e.target.value } : y) })} /></label>
                  <span className="mono small" style={{ paddingBottom: 12 }}>
                    {exact(Math.round((Number(i.quantity) || 0) * (centsOf(i.unit) || 0)), inv.currency)}</span>
                  <button className="btn quiet" disabled={inv.items.length === 1} aria-label={`Remove line ${j + 1}`}
                    onClick={() => setInv({ ...inv, items: inv.items.filter((_: any, k: number) => k !== j) })}>Remove</button>
                </div>)}
                <div className="row">
                  <button className="btn quiet" onClick={() => setInv({ ...inv, items: [...inv.items, { label: "", quantity: 1, unit: "" }] })}>
                    Add line</button>
                </div>
                <div className="form2">
                  <label className="field">Currency
                    <select className="input" value={inv.currency} onChange={e => setInv({ ...inv, currency: e.target.value })}>
                      {["USD", "GBP", "EUR", "BDT"].map(x => <option key={x}>{x}</option>)}</select>
                    <small>No currency conversion.</small></label>
                  <label className="field">Tax %
                    <input className="input" inputMode="decimal" value={inv.taxPercent}
                      onChange={e => setInv({ ...inv, taxPercent: e.target.value })} />
                    <small>0–50%, your call.</small></label>
                  <label className="field">Discount
                    <input className="input" inputMode="decimal" value={inv.discount}
                      onChange={e => setInv({ ...inv, discount: e.target.value })} /></label>
                  <label className="field">Due
                    <input className="input" type="date" value={inv.dueAt}
                      onChange={e => setInv({ ...inv, dueAt: e.target.value })} />
                    <small>Blank = 14 days.</small></label>
                  <label className="field">Project
                    <select className="input" value={inv.projectId} onChange={e => setInv({ ...inv, projectId: e.target.value })}>
                      <option value="">No project</option>
                      {arr(c.projects).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select></label>
                </div>
                <label className="field">How to pay
                  <textarea className="input" rows={3} value={inv.paymentInstructions}
                    onChange={e => setInv({ ...inv, paymentInstructions: e.target.value })}
                    placeholder="Bank transfer to the account we agreed by email. Please quote the invoice number." />
                  <small>Shown as written. No card asked. Keep bank details private.</small></label>
                <label className="field">Notes
                  <input className="input" value={inv.notes} onChange={e => setInv({ ...inv, notes: e.target.value })} /></label>
                {(() => { const t = totals(inv); return <div className="money-tot" aria-live="polite">
                  <div><span className="sub">Subtotal</span><span className="mono">{exact(t.sub, inv.currency)}</span></div>
                  {t.disc > 0 && <div><span className="sub">Discount</span><span className="mono">−{exact(t.disc, inv.currency)}</span></div>}
                  {t.taxBps > 0 && <div><span className="sub">Tax {t.taxBps / 100}%</span><span className="mono">{exact(t.tax, inv.currency)}</span></div>}
                  <div className="grand"><span>Exact total</span><span className="mono">{exact(t.total, inv.currency)}</span></div>
                </div>; })()}
                <div className="row">
                  <button className="btn primary" disabled={!!busy} onClick={async () => {
                    const t = totals(inv);
                    const items = t.lines.filter((l: any) => l.label?.trim() && Number(l.quantity) > 0)
                      .map((l: any) => ({ label: l.label.trim(), quantity: Number(l.quantity), unitCents: l.unitCents }));
                    if (!items.length) { setErr("Add at least one priced line."); return; }
                    setBusy("inv"); setErr("");
                    const body: any = { clientId: c.id, items, currency: inv.currency,
                      taxPercent: Number(inv.taxPercent) || 0, discountCents: centsOf(inv.discount) || 0,
                      ...(inv.projectId ? { projectId: inv.projectId } : {}),
                      ...(inv.dueAt ? { dueAt: new Date(inv.dueAt).toISOString() } : {}),
                      notes: inv.notes || null, paymentInstructions: inv.paymentInstructions || null };
                    const r = inv.id ? await patch(`/api/clients/invoices/${inv.id}`, body)
                      : await post("/api/clients/invoices", body);
                    setBusy("");
                    if (r.ok) { setMsg(`${r.data.invoice.number} saved — ${r.data.invoice.total}. ${r.data.note}`);
                      setInv(null); load(); }
                    else setErr(r.error);
                  }}>{busy === "inv" ? "Saving…" : inv.id ? "Save invoice" : "Create the draft invoice"}</button>
                  <button className="btn quiet" onClick={() => setInv(null)}>Cancel</button>
                </div>
              </div>
            </div>}
          </section>

          <div className="cols cols-1-1" style={{ marginTop: 0 }}>
            <section className="card">
              <div className="panel-head"><h3>Care plans</h3><span className="sub">tracker only</span></div>
              {arr(c.carePlans).map((p: any) => <div className="check" key={p.id}>
                <span style={{ minWidth: 0 }}><b>{p.name}</b>
                  <div className="li-m">{exact(p.amountCents, p.currency)} {label(p.cadence)} · next {dateOnly(p.nextDueAt)}
                    {demo ? " · demo" : ""}</div></span>
                <span className={`pill ${STATUS[p.status] ?? ""}`} style={{ marginLeft: "auto" }}>{label(p.status)}</span>
              </div>)}
              {arr(c.carePlans).length === 0 && <p className="sub small" style={{ lineHeight: 1.65 }}>
                None. Reminders only — never auto-charged.</p>}
              <div className="form">
                <label className="field">Plan name
                  <input className="input" value={care.name} placeholder="Tracking care — monthly check"
                    onChange={e => setCare({ ...care, name: e.target.value })} /></label>
                <div className="form2">
                  <label className="field">Amount
                    <input className="input" inputMode="decimal" value={care.amount} placeholder="0.00"
                      onChange={e => setCare({ ...care, amount: e.target.value })} /></label>
                  <label className="field">Cadence
                    <select className="input" value={care.cadence} onChange={e => setCare({ ...care, cadence: e.target.value })}>
                      {["monthly", "quarterly", "yearly"].map(x => <option key={x} value={x}>{label(x)}</option>)}</select></label>
                </div>
                <div className="row"><button className="btn" disabled={!!busy || !care.name.trim()} onClick={async () => {
                  const r = await post("/api/clients/care-plans", { clientId: c.id, name: care.name.trim(),
                    amountCents: centsOf(care.amount) || 0, currency: care.currency, cadence: care.cadence });
                  if (r.ok) { setMsg(r.data.note); setCare({ ...care, name: "", amount: "" }); load(); } else setErr(r.error);
                }}>Track it</button></div>
              </div>
            </section>

            <section className="card" id="proof">
              <div className="panel-head"><h3>Proof vault</h3><span className="sub">permission or private</span></div>
              {arr(c.proof).map((p: any) => <div className="check" key={p.id} style={{ alignItems: "flex-start" }}>
                <span style={{ minWidth: 0 }}><b>{p.title}</b>
                  <div className="li-m" style={{ lineHeight: 1.6 }}>{p.claim}{p.metric ? ` (${p.metric})` : ""}
                    {p.permissionNote ? ` · ${p.permissionNote}` : ""}</div>
                  <div className="chips" style={{ marginTop: 6 }}>
                    <span className={`pill ${p.permission ? "ok" : "warn"}`}>
                      {p.permission ? "Permissioned" : "Not permissioned — private"}</span>
                  </div></span>
                <button className="btn quiet" style={{ marginLeft: "auto", flex: "none" }} onClick={async () => {
                  if (!p.permission && !confirm("Did the client really say yes?")) return;
                  const r = await patch(`/api/clients/proof/${p.id}`, { permission: !p.permission });
                  if (r.ok) { setMsg(r.data.note); load(); } else setErr(r.error);
                }}>{p.permission ? "Withdraw" : "They said yes"}</button>
              </div>)}
              {arr(c.proof).length === 0 && <p className="sub small" style={{ lineHeight: 1.65 }}>
                No proof yet. Never borrow results.</p>}
              <div className="form">
                <label className="field">Title
                  <input className="input" value={proof.title} onChange={e => setProof({ ...proof, title: e.target.value })} /></label>
                <label className="field">Claim
                  <textarea className="input" rows={3} value={proof.claim}
                    onChange={e => setProof({ ...proof, claim: e.target.value })}
                    placeholder="Browser and server purchase events agreed with Shopify orders after the fix, checked together." />
                  <small>Never invented.</small></label>
                <label className="field">Metric + how measured
                  <input className="input" value={proof.metric} onChange={e => setProof({ ...proof, metric: e.target.value })} /></label>
                <label className="checkline" style={{ border: 0, padding: 0 }}>
                  <input type="checkbox" checked={proof.permission}
                    onChange={e => setProof({ ...proof, permission: e.target.checked })} />
                  <span>Client gave permission</span></label>
                {proof.permission && <label className="field">Permission note
                  <input className="input" value={proof.permissionNote} placeholder="Yes by email, 12 Dec, name and store may be used"
                    onChange={e => setProof({ ...proof, permissionNote: e.target.value })} /></label>}
                <div className="row"><button className="btn" disabled={!!busy || !proof.title.trim() || !proof.claim.trim()}
                  onClick={async () => {
                    const r = await post("/api/clients/proof", { clientId: c.id, title: proof.title.trim(),
                      claim: proof.claim.trim(), ...(proof.metric ? { metric: proof.metric } : {}),
                      permission: proof.permission, ...(proof.permissionNote ? { permissionNote: proof.permissionNote } : {}) });
                    if (r.ok) { setMsg(r.data.note); setProof({ title: "", claim: "", metric: "", permission: false, permissionNote: "" }); load(); }
                    else setErr(r.error);
                  }}>Save proof</button></div>
              </div>
            </section>
          </div>
        </>}
      </div>
    </div>}

    {d && <section className="card" id="cases" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>Case studies</h3><span className="sub">[brackets] block approval</span></div>
      {cases.length === 0 && <p className="sub" style={{ lineHeight: 1.7, margin: 0 }}>
        None yet. Draft from a project above.</p>}
      <div className="cols cols-1-2" style={{ marginTop: 0 }}>
        <div className="steps">
          {cases.map((x: any) => <button key={x.id} className={`stepbtn${caseSel?.id === x.id ? " sel" : ""}`}
            onClick={() => { setCaseSel(x); setCaseBody(x.body); setCaseConfirm(false); }}>
            <span style={{ minWidth: 0 }}><span className="li-t">{x.title}</span>
              <span className="li-m" style={{ display: "block" }}>
                {/\[[^\]]+\]/.test(x.body) ? "brackets remain" : "ready"}
                {" · "}{dateOnly(x.updatedAt)}</span></span>
            <span className={`pill ${STATUS[x.status] ?? ""}`} style={{ marginLeft: "auto", flex: "none" }}>{label(x.status)}</span>
          </button>)}
        </div>
        <div style={{ minWidth: 0 }}>
          {!caseSel && cases.length > 0 && <p className="sub">Pick one. Editing approved text = back to draft.</p>}
          {caseSel && <>
            <div className="cols cols-1-1" style={{ marginTop: 0 }}>
              <label className="field">Write it
                <textarea className="input mono" rows={18} style={{ fontSize: 13 }} value={caseBody}
                  onChange={e => { setCaseBody(e.target.value); setCaseConfirm(false); }} />
                <small>Fill every [bracket]. Results need permission.</small></label>
              <div>
                <p className="subh" style={{ marginTop: 0 }}>Preview</p>
                <div className="letter" style={{ marginTop: 8 }}><Md text={caseBody} /></div>
              </div>
            </div>
            <div className="form">
              <label className="checkline" style={{ border: 0, padding: 0 }}>
                <input type="checkbox" checked={caseConfirm} onChange={e => setCaseConfirm(e.target.checked)} />
                <span>True, permissioned, publishable by me.</span></label>
              <div className="row">
                <button className="btn" disabled={!!busy} onClick={async () => {
                  const r = await patch(`/api/clients/case-studies/${caseSel.id}`, { body: caseBody });
                  if (r.ok) { setCaseSel(r.data.caseStudy); setMsg("Saved draft."); load(); }
                  else setErr(r.error);
                }}>Save draft</button>
                <button className="btn primary" disabled={!!busy || !caseConfirm} onClick={async () => {
                  const r = await patch(`/api/clients/case-studies/${caseSel.id}`,
                    { body: caseBody, approve: true, confirmExactText: true });
                  if (r.ok) { setCaseSel(r.data.caseStudy); setMsg(r.data.note); load(); } else setErr(r.error);
                }}>Approve the exact text</button>
                {/\[[^\]]+\]/.test(caseBody) && <span className="pill bad">Brackets remain</span>}
              </div>
            </div>
          </>}
        </div>
      </div>
    </section>}
  </Shell>;
}
