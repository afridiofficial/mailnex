"use client";
// Offers: what the owner sells, as a first-class editable thing. Every edit is
// versioned; campaigns/proposals snapshot the offer they used, so editing
// here never rewrites history. Price rule: cold email carries no price
// unless price visibility is deliberately set to "always" — preview shows
// exactly what a prospect/client would see, price rule included.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, label, when, Shell, Loading, ErrBox, Empty } from "../ui";
import { Note } from "../shared";

const KINDS = ["primary", "upsell", "downsell", "care", "other"];
const blank = () => ({ name: "", slug: "", tagline: "", description: "", status: "draft",
  kind: "primary", confirmed: false, niche: "", platform: "Shopify", tags: "",
  priceAmount: "", currency: "USD", billingType: "fixed", timelineDays: "", timelineText: "",
  deliverables: "", exclusions: "", guarantee: "", terms: "", paymentTerms: "", cta: "",
  proofLinks: [], upsellOfferId: "", downsellOfferId: "", carePlanOfferId: "",
  capacitySlotsPerMonth: "", validFrom: "", validUntil: "", sequenceAngles: [],
  bookingHeadline: "", bookingSub: "", bookingCopy: "", proposalIntro: "",
  priceVisibility: "after_reply_or_call", changeNote: "" });
const toForm = (o: any) => ({ ...blank(), ...o,
  tags: arr(o.tags).join(", "),
  priceAmount: o.priceAmountCents != null ? String(o.priceAmountCents / 100) : "",
  timelineDays: o.timelineDays ?? "", capacitySlotsPerMonth: o.capacitySlotsPerMonth ?? "",
  deliverables: arr(o.deliverables).join("\n"), exclusions: arr(o.exclusions).join("\n"),
  proofLinks: arr(o.proofLinks).map((p: any) => ({ ...p })),
  sequenceAngles: arr(o.sequenceAngles).map((a: any) => ({ ...a })),
  upsellOfferId: o.upsellOfferId ?? "", downsellOfferId: o.downsellOfferId ?? "",
  carePlanOfferId: o.carePlanOfferId ?? "",
  validFrom: o.validFrom ? String(o.validFrom).slice(0, 10) : "",
  validUntil: o.validUntil ? String(o.validUntil).slice(0, 10) : "",
  tagline: o.tagline ?? "", niche: o.niche ?? "", platform: o.platform ?? "",
  timelineText: o.timelineText ?? "", guarantee: o.guarantee ?? "", terms: o.terms ?? "",
  paymentTerms: o.paymentTerms ?? "", cta: o.cta ?? "", bookingHeadline: o.bookingHeadline ?? "",
  bookingSub: o.bookingSub ?? "", bookingCopy: o.bookingCopy ?? "",
  proposalIntro: o.proposalIntro ?? "", changeNote: "" });
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const payload = (f: any) => ({ name: f.name, slug: f.slug || undefined, tagline: f.tagline || null,
  description: f.description, status: f.status, kind: f.kind, confirmed: !!f.confirmed,
  niche: f.niche || null, platform: f.platform || null,
  tags: f.tags.split(",").map((x: string) => x.trim()).filter(Boolean),
  priceAmount: f.priceAmount === "" ? null : Number(f.priceAmount), currency: f.currency,
  billingType: f.billingType,
  timelineDays: f.timelineDays === "" ? null : Number(f.timelineDays),
  timelineText: f.timelineText || null, deliverables: lines(f.deliverables),
  exclusions: lines(f.exclusions), guarantee: f.guarantee || null, terms: f.terms || null,
  paymentTerms: f.paymentTerms || null, cta: f.cta || null,
  proofLinks: f.proofLinks.filter((p: any) => p.url?.trim())
    .map((p: any) => ({ label: p.label || p.url, url: p.url.trim(), permission: !!p.permission })),
  upsellOfferId: f.upsellOfferId || null, downsellOfferId: f.downsellOfferId || null,
  carePlanOfferId: f.carePlanOfferId || null,
  capacitySlotsPerMonth: f.capacitySlotsPerMonth === "" ? null : Number(f.capacitySlotsPerMonth),
  validFrom: f.validFrom || null, validUntil: f.validUntil || null,
  sequenceAngles: f.sequenceAngles.map((a: any, i: number) => ({ step: i + 1,
    delayDays: Number(a.delayDays ?? [0, 3, 7, 14][i] ?? i * 7), angle: a.angle ?? "",
    subject: a.subject ?? "", guidance: a.guidance ?? "", ...(a.body ? { body: a.body } : {}) })),
  bookingHeadline: f.bookingHeadline || null, bookingSub: f.bookingSub || null,
  bookingCopy: f.bookingCopy || null, proposalIntro: f.proposalIntro || null,
  priceVisibility: f.priceVisibility, changeNote: f.changeNote || undefined });

const Badges = ({ o }: any) => <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
  <span className={`pill ${o.status === "active" ? "ok" : o.status === "archived" ? "bad" : "warn"}`}>{label(o.status)}</span>
  <span className="pill blue">{label(o.kind)}</span>
  {o.isDefault && <span className="pill violet">Default</span>}
  <span className={`pill ${o.confirmed ? "ok" : "warn"}`}>{o.confirmed ? "Confirmed" : "Unconfirmed"}</span>
  <span className="pill">v{o.version}</span>
</span>;

export default function Offers() {
  const [offers, setOffers] = useState<any>(undefined);
  const [sel, setSel] = useState<any>(null);       // selected offer row
  const [f, setF] = useState<any>(null);           // editor form
  const [isNew, setIsNew] = useState(false);
  const [tab, setTab] = useState("edit");          // edit | preview | versions
  const [pvTab, setPvTab] = useState("email1");
  const [preview, setPreview] = useState<any>(null);
  const [versions, setVersions] = useState<any>(null);
  const [openVer, setOpenVer] = useState<any>(null);
  const [q, setQ] = useState(""); const [statusF, setStatusF] = useState("");
  const [kindF, setKindF] = useState(""); const [showArchived, setShowArchived] = useState(true);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");

  const load = useCallback(async (keepId?: string) => {
    const r = await api("/api/offers?includeArchived=1");
    if (!r.ok) { setOffers(null); setErr(r.error); return; }
    const list = arr(r.data.offers); setOffers(list);
    const id = keepId ?? new URLSearchParams(location.search).get("id");
    const pick = list.find((o: any) => o.id === id) ?? list.find((o: any) => o.isDefault) ?? list[0];
    if (pick && !isNew) { setSel(pick); setF(toForm(pick)); }
  }, []); // eslint-disable-line
  useEffect(() => { load(); }, [load]);

  const select = (o: any) => { setSel(o); setF(toForm(o)); setIsNew(false); setTab("edit");
    setPreview(null); setVersions(null); setOpenVer(null); setErr(""); setNote("");
    history.replaceState(null, "", `/offers?id=${o.id}`); };
  const act = async (k: string, fn: () => Promise<any>, done?: (d: any) => string) => {
    setBusy(k); setErr(""); setNote("");
    const r = await fn(); setBusy("");
    if (!r.ok) { setErr(r.error); return null; }
    if (done) setNote(done(r.data)); return r.data;
  };
  const loadPreview = async (id: string) => {
    const r = await api(`/api/offers/${id}/preview`);
    if (r.ok) setPreview(r.data); else setErr(r.error);
  };
  const loadVersions = async (id: string) => {
    const r = await api(`/api/offers/${id}/versions`);
    if (r.ok) setVersions(r.data); else setErr(r.error);
  };
  const save = async () => {
    if (!f.name.trim() || !f.description.trim()) return setErr("Need name + description.");
    if (f.confirmed && !sel?.confirmed && !confirm("Mark CONFIRMED? Price/guarantee/proof can be quoted. Only if true."))
      return;
    if (isNew) {
      const d = await act("save", () => post("/api/offers", payload(f)),
        () => "Offer created. Not default until you set it.");
      if (d?.id) { await load(d.id); setIsNew(false); }
    } else {
      const d = await act("save", () => patch(`/api/offers/${sel.id}`, payload(f)),
        (x) => `Saved as version ${x.version}. Old version kept.${arr(x.guaranteeLint).length ? " Guarantee warnings below." : ""}`);
      if (d?.id) { await load(d.id); setPreview(null); setVersions(null); }
    }
  };
  const shown = arr(offers).filter((o: any) =>
    (showArchived || o.status !== "archived") && (!statusF || o.status === statusF)
    && (!kindF || o.kind === kindF)
    && (!q || `${o.name} ${o.description} ${o.slug}`.toLowerCase().includes(q.toLowerCase())));
  const c = sel?.completeness;
  const F = (k: string, labelText: string, props: any = {}, hint?: string) => (
    <label className="field">{labelText}
      <input className="input" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />
      {hint && <small>{hint}</small>}</label>);
  const TA = (k: string, labelText: string, rows = 3, hint?: string) => (
    <label className="field">{labelText}
      <textarea className="input" rows={rows} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
      {hint && <small>{hint}</small>}</label>);
  const linkSel = (k: string, labelText: string, hint: string) => (
    <label className="field">{labelText}
      <select className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
        <option value="">None</option>
        {arr(offers).filter((o: any) => o.id !== sel?.id).map((o: any) =>
          <option key={o.id} value={o.id}>{o.name} — {o.priceText ?? "no price"} ({o.status})</option>)}
      </select><small>{hint}</small></label>);

  return <Shell active="/offers" title="Offers"
    sub="$499 fix · $500 upsell · $299/month care. Price after reply/call.">
    <ErrBox error={err} onRetry={() => load()} /><Note>{note}</Note>
    {offers === undefined && <Loading what="offers" />}
    {offers && <>
      <div className="quick no-print">
        <a className="btn" href="/assets">Assets</a>
        <a className="btn" href="/planning">Planning</a>
        <a className="btn" href="/campaigns/builder">Builder</a>
        <a className="btn" href="/pilot">Pilot</a>
        <button className="btn primary" onClick={() => { setIsNew(true); setSel(null); setF(blank());
          setTab("edit"); setErr(""); setNote("New offer: draft, unconfirmed, not default."); }}>
          Create new offer</button>
      </div>

      <div className="card" style={{ marginTop: 0 }}>
        <div className="form2" style={{ alignItems: "end" }}>
          <label className="field">Search<input className="input" value={q} placeholder="Search…"
            onChange={(e) => setQ(e.target.value)} /></label>
          <div className="form2">
            <label className="field">Status<select className="input" value={statusF} onChange={(e) => setStatusF(e.target.value)}>
              <option value="">All</option><option value="active">Active</option>
              <option value="draft">Draft</option><option value="archived">Archived</option></select></label>
            <label className="field">Kind<select className="input" value={kindF} onChange={(e) => setKindF(e.target.value)}>
              <option value="">All</option>{KINDS.map((k) => <option key={k} value={k}>{label(k)}</option>)}</select></label>
          </div>
        </div>
        <label className="row" style={{ gap: 7, marginTop: 10 }}>
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived</label>
        {shown.length === 0 ? <Empty title="No offers match">
          Clear search or create one.</Empty>
        : <div className="tablewrap" style={{ marginTop: 12 }}><table>
          <thead><tr><th>Offer</th><th>Price</th><th>Capacity</th><th>Used by</th><th>Complete</th><th /></tr></thead>
          <tbody>{shown.map((o: any) => <tr key={o.id} style={sel?.id === o.id ? { background: "var(--accent-soft)" } : undefined}>
            <td style={{ minWidth: 240 }}><span className="li-t">{o.name}</span>
              <div style={{ marginTop: 4 }}><Badges o={o} /></div>
              <div className="li-m">{o.tagline ?? o.description}</div></td>
            <td className="mono" style={{ whiteSpace: "nowrap" }}>{o.priceText ?? "Not set"}
              <div className="li-m">{o.priceVisibility === "always" ? "price in cold email"
                : o.priceVisibility === "never_in_email" ? "never in email" : "after reply / call"}</div></td>
            <td>{o.capacitySlotsPerMonth != null ? `${o.capacitySlotsPerMonth} slots/mo` : "Not set"}
              <div className="li-m">{o.timelineDays ? `${o.timelineDays} days` : "no time"}</div></td>
            <td>{o.usage ? `${o.usage.campaigns} campaigns · ${o.usage.proposals} proposals · ${o.usage.deals} deals` : "—"}
              <div className="li-m">{o.usage ? `${o.usage.carePlans} care · ${o.usage.meetingTypes} meetings · linked ${o.usage.linkedFromOffers}` : ""}</div></td>
            <td>{o.completeness?.launchable ? <span className="pill ok">Launchable</span>
              : <span className="pill warn">{o.completeness?.missing?.length ? `Missing ${o.completeness.missing.join(", ")}` : label(o.status)}</span>}</td>
            <td><button className="btn" onClick={() => select(o)}>{sel?.id === o.id ? "Editing" : "Open"}</button></td>
          </tr>)}</tbody></table></div>}
      </div>

      {f && (isNew || sel) && <>
      <h3 id="offer-editor">{isNew ? "New offer" : sel?.name} {!isNew && sel && <Badges o={sel} />}</h3>
      <div className="tabs no-print" role="tablist" aria-label="Offer sections">
        {[["edit", "Editor"], ["preview", "Preview — as they see it"], ["versions", "Version history"]].map(([k, t]) =>
          <button type="button" key={k} role="tab" aria-selected={tab === k}
            style={tab === k ? { borderColor: "var(--violet)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
            onClick={() => { setTab(k);
              if (!isNew && k === "preview" && !preview) loadPreview(sel.id);
              if (!isNew && k === "versions" && !versions) loadVersions(sel.id); }}>{t}</button>)}
      </div>
      {!isNew && <p className="sub" style={{ margin: "6px 0 0" }}><a href={`/assets?offerId=${sel.id}`}>Assets</a></p>}

      {tab === "edit" && <div className="cols cols-2-1" style={{ marginTop: 0 }}>
        <div className="card" style={{ marginTop: 0 }}><div className="form" style={{ marginTop: 0 }}>
          <div className="form2">
            {F("name", "Name")}
            {F("slug", "Slug", { className: "input mono" }, "In links.")}
          </div>
          {TA("tagline", "Tagline", 2)}
          {TA("description", "Description", 3)}
          <div className="form2">
            <label className="field">Status<select className="input" value={f.status}
              onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="archived">Archived</option></select></label>
            <label className="field">Kind<select className="input" value={f.kind}
              onChange={(e) => setF({ ...f, kind: e.target.value })}>
              {KINDS.map((k) => <option key={k} value={k}>{label(k)}</option>)}</select>
              <small>Primary = cold. Others on call/after.</small></label>
            {F("niche", "Niche")}
            {F("platform", "Platform")}
            {F("tags", "Tags")}
            <label className="field">Show price<select className="input" value={f.priceVisibility}
              onChange={(e) => setF({ ...f, priceVisibility: e.target.value })}>
              <option value="after_reply_or_call">After reply/call</option>
              <option value="always">Always</option>
              <option value="never_in_email">Never in email</option></select>
              <small>See Preview.</small></label>
          </div>
          <div className="form2">
            {F("priceAmount", "Price", { inputMode: "decimal", placeholder: "499" })}
            <div className="form2">
              <label className="field">Currency<input className="input" value={f.currency} maxLength={3}
                onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
              <label className="field">Billing<select className="input" value={f.billingType}
                onChange={(e) => setF({ ...f, billingType: e.target.value })}>
                <option value="fixed">Fixed</option><option value="monthly">Monthly</option></select></label>
            </div>
            {F("timelineDays", "Days", { inputMode: "numeric" })}
            {F("capacitySlotsPerMonth", "Slots / month", { inputMode: "numeric" },
              "True monthly limit.")}
          </div>
          {TA("timelineText", "Timeline words", 2, "Day 0 → Day 7 handover.")}
          {TA("deliverables", "Included — one per line", 5, "Shown in proposals/assets.")}
          {TA("exclusions", "Not included — one per line", 3)}
          {TA("guarantee", "Guarantee (if real)", 3, "Work/measurement, never revenue.")}
          <div className="form2">
            {TA("paymentTerms", "Payment terms", 2, "50% start, 50% handover.")}
            {TA("terms", "Other terms", 2)}
          </div>
          {F("cta", "CTA")}
          <div>
            <div className="field" style={{ marginBottom: 6 }}>Proof links</div>
            {f.proofLinks.length === 0 && <p className="sub small" style={{ margin: "0 0 8px" }}>
              None saved.</p>}
            <div className="stack" style={{ marginTop: 0 }}>{f.proofLinks.map((p: any, i: number) =>
              <div className="stepcard" key={i}><div className="form2">
                <label className="field">Label<input className="input" value={p.label ?? ""}
                  onChange={(e) => setF({ ...f, proofLinks: f.proofLinks.map((x: any, j: number) => j === i ? { ...x, label: e.target.value } : x) })} /></label>
                <label className="field">URL<input className="input mono" value={p.url ?? ""} placeholder="https://…"
                  onChange={(e) => setF({ ...f, proofLinks: f.proofLinks.map((x: any, j: number) => j === i ? { ...x, url: e.target.value } : x) })} /></label>
              </div>
              <div className="row" style={{ marginTop: 10, gap: 14 }}>
                <label className="row" style={{ gap: 7 }}><input type="checkbox" checked={!!p.permission}
                  onChange={(e) => setF({ ...f, proofLinks: f.proofLinks.map((x: any, j: number) => j === i ? { ...x, permission: e.target.checked } : x) })} />
                  <b>Can quote publicly</b></label>
                <span className="sub small">{p.permission ? "Shown." : "Private, never shown."}</span>
                <button className="btn quiet" onClick={() => setF({ ...f, proofLinks: f.proofLinks.filter((_: any, j: number) => j !== i) })}>Remove</button>
              </div></div>)}
            </div>
            <button className="btn" style={{ marginTop: 8 }}
              onClick={() => setF({ ...f, proofLinks: [...f.proofLinks, { label: "", url: "", permission: false }] })}>
              Add proof</button>
          </div>
          <div className="form2">
            {linkSel("upsellOfferId", "Upsell", "$500 AI agent.")}
            {linkSel("downsellOfferId", "Downsell", "")}
            {linkSel("carePlanOfferId", "Care plan", "Monthly after fix.")}
            <div className="form2">
              {F("validFrom", "Valid from", { type: "date" })}
              {F("validUntil", "Valid until", { type: "date" }, "Expired blocks launch.")}
            </div>
          </div>
          <div>
            <div className="field" style={{ marginBottom: 6 }}>Sequence angles (4 steps)</div>
            <div className="stack" style={{ marginTop: 0 }}>
              {(f.sequenceAngles.length ? f.sequenceAngles : [0, 1, 2, 3].map((i) =>
                ({ delayDays: [0, 3, 7, 14][i], angle: "", subject: "", guidance: "" }))).map((a: any, i: number) =>
                <div className="stepcard" key={i}>
                  <b>Step {i + 1} <span className="sub">· day {a.delayDays}</span></b>
                  <div className="form" style={{ marginTop: 10 }}><div className="form2">
                    <label className="field">Angle<input className="input" value={a.angle ?? ""} placeholder={["The finding", "The cost", "The teardown", "The close"][i]}
                      onChange={(e) => { const base = f.sequenceAngles.length ? f.sequenceAngles : [0, 1, 2, 3].map((j) => ({ delayDays: [0, 3, 7, 14][j], angle: "", subject: "", guidance: "" }));
                        setF({ ...f, sequenceAngles: base.map((x: any, j: number) => j === i ? { ...x, angle: e.target.value } : x) }); }} /></label>
                    <label className="field">Delay days<input className="input" inputMode="numeric" value={a.delayDays}
                      onChange={(e) => { const base = f.sequenceAngles.length ? f.sequenceAngles : [0, 1, 2, 3].map((j) => ({ delayDays: [0, 3, 7, 14][j], angle: "", subject: "", guidance: "" }));
                        setF({ ...f, sequenceAngles: base.map((x: any, j: number) => j === i ? { ...x, delayDays: e.target.value } : x) }); }} /></label>
                  </div>
                  <label className="field">Subject<input className="input" value={a.subject ?? ""} placeholder="{{store}} — purchase events"
                    onChange={(e) => { const base = f.sequenceAngles.length ? f.sequenceAngles : [0, 1, 2, 3].map((j) => ({ delayDays: [0, 3, 7, 14][j], angle: "", subject: "", guidance: "" }));
                      setF({ ...f, sequenceAngles: base.map((x: any, j: number) => j === i ? { ...x, subject: e.target.value } : x) }); }} /></label>
                  <label className="field">Guidance<input className="input" value={a.guidance ?? ""}
                    onChange={(e) => { const base = f.sequenceAngles.length ? f.sequenceAngles : [0, 1, 2, 3].map((j) => ({ delayDays: [0, 3, 7, 14][j], angle: "", subject: "", guidance: "" }));
                      setF({ ...f, sequenceAngles: base.map((x: any, j: number) => j === i ? { ...x, guidance: e.target.value } : x) }); }} />
                    <small>Not facts; no new claims.</small></label>
                  </div></div>)}
            </div>
          </div>
          <h4 className="subh">Booking / proposal</h4>
          <div className="form2">
            {F("bookingHeadline", "Booking headline", {}, "No price on /book.")}
            {F("bookingSub", "Booking sub")}
          </div>
          {TA("bookingCopy", "Booking copy", 2)}
          {TA("proposalIntro", "Proposal intro", 3)}
          <label className="row" style={{ gap: 7 }}>
            <input type="checkbox" checked={!!f.confirmed} onChange={(e) => setF({ ...f, confirmed: e.target.checked })} />
            <span><b>Confirmed</b> <span className="sub">— can quote price/guarantee/proof.</span></span></label>
          {!isNew && F("changeNote", "Change note")}
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button className="btn primary" disabled={!!busy} onClick={save}>
              {busy === "save" ? "Saving…" : isNew ? "Create offer" : `Save — creates version ${(sel?.version ?? 1) + 1}`}</button>
            {!isNew && <>
              <button className="btn" disabled={!!busy || sel.isDefault} onClick={async () => {
                const d = await act("def", () => post(`/api/offers/${sel.id}/set-default`, {}),
                  () => "Default set.");
                if (d) load(sel.id); }}>{sel.isDefault ? "Default" : "Set as default"}</button>
              <button className="btn" disabled={!!busy} onClick={async () => {
                const d = await act("dup", () => post(`/api/offers/${sel.id}/duplicate`, {}),
                  (x) => x.note ?? "Duplicated as a draft.");
                if (d?.id) load(d.id); }}>Duplicate</button>
              {sel.status !== "archived" && <button className="btn" disabled={!!busy} onClick={async () => {
                if (!confirm(`Archive “${sel.name}”?`)) return;
                const d = await act("arc", () => post(`/api/offers/${sel.id}/archive`, {}),
                  () => "Archived.");
                if (d) load(sel.id); }}>Archive</button>}
              <button className="btn danger" disabled={!!busy} onClick={async () => {
                if (!confirm(`Delete “${sel.name}” + history? If used, refused.`)) return;
                const d = await act("del", () => api(`/api/offers/${sel.id}`,
                  { method: "DELETE", body: JSON.stringify({ confirm: true }) }),
                  () => "Offer deleted.");
                if (d) { setSel(null); setF(null); load(); } }}>Delete…</button>
            </>}
          </div>
          <p className="sub small" style={{ margin: 0 }}>Saving sends nothing. Changes logged.</p>
        </div></div>

        <div>
          <div className="card" style={{ marginTop: 0 }}>
            <h4>Completeness</h4>
            {isNew || !c ? <p className="sub" style={{ margin: 0 }}>Save first. Need name, description, price, included, CTA.</p> : <>
              <p style={{ marginTop: 0 }}>{c.launchable
                ? <span className="pill ok">Launchable</span>
                : <span className="pill warn">Not launchable yet</span>}{" "}
                <span className="sub small">{c.complete ? "Complete." : `Missing: ${c.missing.join(", ")}.`}
                {c.expired ? " Expired." : ""}{c.notYetValid ? " Not yet valid." : ""}</span></p>
              {arr(c.launchBlockers).map((b: string) => <div className="check" key={b}>
                <span className="state blocking">Blocking</span><div>{b}</div></div>)}
              {arr(c.warnings).map((w: string) => <div className="check" key={w}>
                <span className="state warning">Warning</span><div>{w}</div></div>)}
              {!c.warnings?.length && !c.launchBlockers?.length &&
                <p className="sub small" style={{ margin: 0 }}>No warnings.</p>}
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn" disabled={!!busy} onClick={async () => {
                  const d = await act("val", () => post(`/api/offers/${sel.id}/validate`, {}),
                    (x) => x.launchable ? "Launchable." : `Validated: ${arr(x.launchBlockers).length} blocking.`);
                  if (d) load(sel.id); }}>Check</button>
                <a className="btn" href={`/assets?offerId=${sel.id}`}>Assets</a>
              </div></>}
          </div>
          <div className="card">
            <h4>Where this offer is used</h4>
            {isNew || !sel?.usage ? <p className="sub" style={{ margin: 0 }}>After save.</p>
            : <dl className="kv">
              {[["Campaigns", sel.usage.campaigns], ["Proposals", sel.usage.proposals],
                ["Deals", sel.usage.deals], ["Care plans", sel.usage.carePlans],
                ["Meetings", sel.usage.meetingTypes], ["Linked from", sel.usage.linkedFromOffers]]
                .map(([k, v]: any) => <div key={k} style={{ display: "contents" }}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>}
            <p className="sub small" style={{ margin: "10px 0 0" }}>In use = archive, not delete. Edits don't rewrite history.</p>
          </div>
        </div>
      </div>}

      {tab === "preview" && <div className="card" style={{ marginTop: 12 }}>
        {isNew ? <p className="sub" style={{ margin: 0 }}>Create first.</p>
        : !preview ? <Loading what="preview" /> : <>
          <div className="proof" style={{ marginTop: 0 }}><span className="node-sq" aria-hidden="true" />
            <span><b>Price rule:</b> {preview.note} Booking: no price.
              Proof: {preview.proposal.proofNote}</span></div>
          <div className="tabs" style={{ marginTop: 14 }} role="tablist" aria-label="Preview surfaces">
            {[...arr(preview.emails).map((e: any) => [`email${e.step}`, `Email ${e.step} · day ${e.delayDays}`]),
              ["booking", "Booking"], ["proposal", "Proposal"], ["invoice", "Invoice"]].map(([k, t]: any) =>
              <button type="button" key={k} role="tab" aria-selected={pvTab === k}
                style={pvTab === k ? { borderColor: "var(--violet)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
                onClick={() => setPvTab(k)}>{t}</button>)}
          </div>
          {arr(preview.emails).filter((e: any) => pvTab === `email${e.step}`).map((e: any) =>
            <div className="letter" key={e.step}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b>{e.angle} · day {e.delayDays}</b>
                <span className={`pill ${e.priceShown ? "warn" : "ok"}`}>
                  {e.priceShown ? "Price shown" : "No price in this email"}</span></div>
              <p style={{ margin: "12px 0 4px" }}><b>{e.subject}</b></p>
              <p className="pre sub" style={{ margin: 0 }}>{e.body}</p>
              {e.guidance && <p className="sub small" style={{ marginTop: 12 }}>
                <b>Guidance:</b> {e.guidance}</p>}
            </div>)}
          {pvTab === "booking" && <div className="letter">
            <p className="sub small" style={{ marginTop: 0 }}>MailNex Owner · example.com</p>
            <h3 style={{ margin: "4px 0 8px", fontSize: 22 }}>{preview.booking.headline}</h3>
            {preview.booking.sub && <p className="sub">{preview.booking.sub}</p>}
            {preview.booking.copy && <p>{preview.booking.copy}</p>}
            <p className="sub small" style={{ margin: 0 }}>{preview.booking.note} Live: <a href="/book">/book</a>.</p>
          </div>}
          {pvTab === "proposal" && <div className="letter">
            <h3 style={{ marginTop: 0, fontSize: 20 }}>{preview.offer.name}</h3>
            <p className="pre">{preview.proposal.intro}</p>
            <h4>Included</h4>
            <ul className="trace">{arr(preview.proposal.deliverables).map((d: string) => <li key={d}>{d}</li>)}</ul>
            {!!arr(preview.proposal.exclusions).length && <p className="sub">
              Not included: {preview.proposal.exclusions.join("; ")}.</p>}
            {preview.proposal.timeline && <p><b>Timeline.</b> {preview.proposal.timeline}</p>}
            {preview.proposal.guarantee && <p><b>Guarantee.</b> {preview.proposal.guarantee}</p>}
            <p className="price-line"><b>{preview.proposal.priceText ?? "Price not set"}</b>
              {preview.proposal.paymentTerms ? <span className="sub"> · {preview.proposal.paymentTerms}</span> : null}</p>
            <p className="sub small" style={{ margin: 0 }}>{preview.proposal.proofNote}
              {arr(preview.proposal.proof).map((p: any) => <span key={p.url}> <a href={p.url}>{p.label}</a></span>)}</p>
          </div>}
          {pvTab === "invoice" && <div className="letter">
            <div className="inv-head"><b>MailNex Owner</b><span className="sub small">example.com</span></div>
            <div className="items-row"><span>{preview.invoice.lineItem}
              <div className="li-m">{preview.invoice.description}</div></span>
              <b className="mono">{preview.invoice.amountCents != null
                ? `${preview.invoice.currency} ${(preview.invoice.amountCents / 100).toFixed(2)}${preview.invoice.billingType === "monthly" ? " / month" : ""}`
                : "Not set"}</b></div>
            <p className="sub small" style={{ margin: 0 }}>Real invoices in Clients. Revenue when paid.</p>
          </div>}
        </>}
      </div>}

      {tab === "versions" && <div className="card" style={{ marginTop: 12 }}>
        {isNew ? <p className="sub" style={{ margin: 0 }}>After creation.</p>
        : !versions ? <Loading what="version history" /> : <>
          <p className="sub" style={{ marginTop: 0 }}>Current version <b>v{versions.currentVersion}</b>.
            Old versions kept.</p>
          {arr(versions.versions).length === 0
            ? <p className="sub" style={{ margin: 0 }}>No old versions.</p>
            : <div className="list">{arr(versions.versions).map((v: any) => <div key={v.version}>
              <span><b>v{v.version}</b> <span className="sub small">
                {v.snapshot?.name} · {v.snapshot?.price ?? "no price"} · {label(v.snapshot?.status)}
                {v.changeNote ? ` · “${v.changeNote}”` : ""} · {when(v.createdAt)} Dhaka · {v.actor}</span></span>
              <button className="btn quiet" onClick={async () => {
                if (openVer?.version === v.version) return setOpenVer(null);
                const r = await api(`/api/offers/${sel.id}/versions/${v.version}`);
                if (r.ok) setOpenVer(r.data); else setErr(r.error); }}>
                {openVer?.version === v.version ? "Close" : "Compare"}</button>
            </div>)}</div>}
          {openVer && <div style={{ marginTop: 14 }}>
            <h4>v{openVer.version} vs v{sel.version}</h4>
            {(() => { const a = openVer.snapshot ?? {}; const diffs = ["name", "tagline", "description", "status",
              "kind", "price", "timelineText", "guarantee", "paymentTerms", "cta", "priceVisibility",
              "capacitySlotsPerMonth", "confirmed"].filter((k) => String(a[k] ?? "") !== String(sel[k] ?? ""));
              const listDiff = ["deliverables", "exclusions"].filter((k) =>
                JSON.stringify(arr(a[k])) !== JSON.stringify(arr(sel[k])));
              return diffs.length + listDiff.length === 0
                ? <p className="sub" style={{ margin: 0 }}>No differences.</p>
                : <div className="tablewrap"><table><thead><tr><th>Field</th><th>v{openVer.version}</th><th>Current</th></tr></thead>
                  <tbody>{[...diffs, ...listDiff].map((k) => <tr key={k}><td><b>{label(k)}</b></td>
                    <td className="pre">{Array.isArray(a[k]) ? arr(a[k]).join("\n") : String(a[k] ?? "—")}</td>
                    <td className="pre">{Array.isArray(sel[k]) ? arr(sel[k]).join("\n") : String(sel[k] ?? "—")}</td></tr>)}
                  </tbody></table></div>; })()}
          </div>}
        </>}
      </div>}
      </>}
    </>}
  </Shell>;
}
