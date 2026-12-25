"use client";
// Sales assets, generated from the saved offer: edit the offer in Offers and
// every asset follows. Proof only with permission; the landing HTML is a
// download for the owner to review and paste — MailNex deploys nothing.
import { useCallback, useEffect, useState } from "react";
import { api, arr, Shell, Loading, ErrBox } from "../ui";
import { Note } from "../shared";
import { CopyBtn, download } from "../wave6";

const TABS: [string, string][] = [["sheet", "One-page offer sheet"], ["audit", "Audit template"],
  ["proposal", "Proposal"], ["case", "Case study"],
  ["signature", "Email signature"], ["embed", "Booking"], ["landing", "Landing section HTML"]];

export default function Assets() {
  const [d, setD] = useState<any>(undefined);
  const [offers, setOffers] = useState<any[]>([]);
  const [offerId, setOfferId] = useState("");
  const [tab, setTab] = useState("sheet");
  const [sig, setSig] = useState<any>(null);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async (id?: string) => {
    const r = await api(`/api/assets${id ? `?offerId=${id}` : ""}`);
    if (r.ok) { setD(r.data); setOfferId(r.data.offer.id); setSig(r.data.signatureSettings); }
    else { setD(null); setErr(r.error); }
  }, []);
  useEffect(() => { load(new URLSearchParams(location.search).get("offerId") ?? undefined);
    api("/api/offers?includeArchived=1").then((r) => { if (r.ok) setOffers(arr(r.data.offers)); }); }, [load]);
  const o = d?.offerSheet;
  const sections = (list: any[]) => arr(list).map((s: any) => <div key={s.heading} style={{ marginTop: 16 }}>
    <h4>{s.heading}</h4>
    <ul className="trace">{arr(s.lines).map((l: string, i: number) => <li key={i}>{l}</li>)}</ul></div>);

  return <Shell active="/assets" title="Assets"
    sub="From your saved offer. No invented proof.">
    <ErrBox error={err} onRetry={() => load(offerId)} /><Note>{note}</Note>
    {d === undefined && <Loading what="assets" />}
    {d && <>
      <div className="card" style={{ marginTop: 0 }}><div className="form2" style={{ alignItems: "end" }}>
        <label className="field">Offer
          <select className="input" value={offerId} onChange={(e) => { setOfferId(e.target.value); load(e.target.value); }}>
            {offers.map((x: any) => <option key={x.id} value={x.id}>
              {x.name} — {x.priceText ?? "no price"}{x.isDefault ? " · default" : ""} ({x.status})</option>)}
          </select><small>Edit in <a href={`/offers?id=${offerId}`}>Offers</a>.</small></label>
        <p className="sub small" style={{ margin: 0, lineHeight: 1.65 }}>{d.proofNote}<br />{d.note}</p>
      </div></div>

      <div className="tabs no-print" style={{ marginTop: 14 }} role="tablist" aria-label="Asset type">
        {TABS.map(([k, t]) => <button type="button" key={k} role="tab" aria-selected={tab === k}
          style={tab === k ? { borderColor: "var(--violet)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
          onClick={() => { setTab(k); }}>{t}</button>)}
      </div>

      {tab === "sheet" && <div className="card" style={{ marginTop: 12 }}>
        <div className="row no-print" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
          <button className="btn primary" onClick={() => window.print()}>Print / save as PDF</button></div>
        <p className="sub small" style={{ margin: 0 }}>MailNex Owner · example.com · Shopify tracking, CRO and e-commerce</p>
        <h3 style={{ fontSize: 26, margin: "8px 0 6px" }}>{o.title}</h3>
        {o.tagline && <p style={{ fontSize: 16, lineHeight: 1.65 }}>{o.tagline}</p>}
        <p className="sub" style={{ lineHeight: 1.7 }}>{o.description}</p>
        <div className="cols cols-1-1">
          <div><h4>Included</h4>
            <ul className="trace">{arr(o.deliverables).map((x: string) => <li key={x}>{x}</li>)}</ul></div>
          <div><h4>Not included</h4>
            {arr(o.exclusions).length
              ? <ul className="trace">{arr(o.exclusions).map((x: string) => <li key={x}>{x}</li>)}</ul>
              : <p className="sub" style={{ margin: 0 }}>None saved — add in Offers.</p>}
            {o.timeline && <><h4 style={{ marginTop: 16 }}>Timeline</h4><p className="sub" style={{ margin: 0 }}>{o.timeline}</p></>}
          </div>
        </div>
        {o.guarantee && <div className="proof"><span className="node-sq" aria-hidden="true" />
          <span><b>Guarantee.</b> {o.guarantee}</span></div>}
        <p className="price-line" style={{ fontSize: 18 }}><b>{o.priceText ?? "Price not set"}</b>
          {o.paymentTerms && <span className="sub"> · {o.paymentTerms}</span>}</p>
        {d.upsell && <p className="sub">Add-on: <b style={{ color: "var(--text)" }}>{d.upsell.name}</b> — {d.upsell.priceText}.
          {d.upsell.tagline ? ` ${d.upsell.tagline}` : ""}</p>}
        {d.carePlan && <p className="sub">After: <b style={{ color: "var(--text)" }}>{d.carePlan.name}</b> — {d.carePlan.priceText}.</p>}
        {!!arr(d.proof).length && <><h4>Proof (with permission)</h4>
          <ul className="trace">{arr(d.proof).map((p: any) => <li key={p.url}><a href={p.url}>{p.label}</a></li>)}</ul></>}
        <div className="gate-line" aria-hidden="true"><s /><i /><u /><i /><s /></div>
        <p style={{ margin: 0 }}><b>{o.bookingHeadline ?? "20-Minute Tracking Review"}</b>
          {o.bookingSub ? <span className="sub"> — {o.bookingSub}</span> : null}</p>
        <p className="sub small" style={{ marginTop: 6 }}>Book at /book or reply.</p>
      </div>}

      {tab === "audit" && <div className="card" style={{ marginTop: 12 }}>
        <div className="row no-print" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0, fontSize: 20 }}>{d.auditTemplate.title}</h3>
          <button className="btn" onClick={() => window.print()}>Print / PDF</button></div>
        <p className="sub" style={{ lineHeight: 1.7 }}>From real findings only. No invented revenue.</p>
        {sections(d.auditTemplate.sections)}
      </div>}

      {tab === "proposal" && <div className="card" style={{ marginTop: 12 }}>
        <h3 style={{ marginTop: 0, fontSize: 20 }}>{d.proposalTemplate.title}</h3>
        <p className="pre" style={{ lineHeight: 1.7 }}>{d.proposalTemplate.intro}</p>
        <h4>Included</h4>
        <ul className="trace">{arr(d.proposalTemplate.deliverables).map((x: string) => <li key={x}>{x}</li>)}</ul>
        {!!arr(d.proposalTemplate.exclusions).length &&
          <p className="sub">Not included: {d.proposalTemplate.exclusions.join("; ")}.</p>}
        {d.proposalTemplate.timeline && <p><b>Timeline.</b> {d.proposalTemplate.timeline}</p>}
        {d.proposalTemplate.guarantee && <p><b>Guarantee.</b> {d.proposalTemplate.guarantee}</p>}
        <p className="price-line"><b>{d.proposalTemplate.priceText ?? "Price not set"}</b>
          {d.proposalTemplate.paymentTerms && <span className="sub"> · {d.proposalTemplate.paymentTerms}</span>}</p>
        <p className="sub small" style={{ lineHeight: 1.7 }}>{d.proposalTemplate.note}</p>
        <a className="btn primary" href="/calls">Proposal builder</a>
      </div>}

      {tab === "case" && <div className="card" style={{ marginTop: 12 }}>
        <h3 style={{ marginTop: 0, fontSize: 20 }}>{d.caseStudyTemplate.title}</h3>
        <div className="proof" style={{ marginTop: 0 }}><span className="node-sq" aria-hidden="true" />
          <span><b>Permission first.</b> {d.caseStudyTemplate.permissionRule}</span></div>
        {sections(d.caseStudyTemplate.sections)}
        <p className="sub small" style={{ marginTop: 12 }}>Real ones in <a href="/clients">Clients</a>.</p>
      </div>}

      {tab === "signature" && sig && <div className="cols cols-1-1" style={{ marginTop: 12 }}>
        <div className="card" style={{ marginTop: 0 }}><div className="form" style={{ marginTop: 0 }}>
          <h4 style={{ margin: 0 }}>Details</h4>
          {[["role", "Role"], ["line", "Offer"], ["site", "Site"]].map(([k, t]) =>
            <label className="field" key={k}>{t}<input className="input" value={sig[k] ?? ""}
              onChange={(e) => setSig({ ...sig, [k]: e.target.value })} /></label>)}
          <div className="row"><button className="btn primary" disabled={busy} onClick={async () => {
            setBusy(true); setErr("");
            const r = await api("/api/assets/signature", { method: "PUT", body: JSON.stringify(sig) });
            setBusy(false);
            if (r.ok) { setNote("Saved."); load(offerId); }
            else setErr(r.error); }}>{busy ? "Saving…" : "Save signature"}</button></div>
          <p className="sub small" style={{ margin: 0 }}>{d.signature.note}</p>
        </div></div>
        <div>
          <div className="card" style={{ marginTop: 0 }}>
            <div className="row" style={{ justifyContent: "space-between" }}><h4 style={{ margin: 0 }}>Preview</h4>
              <span className="row" style={{ gap: 6 }}>
                <CopyBtn text={d.signature.html} label="Copy HTML" />
                <CopyBtn text={d.signature.text} label="Copy text" /></span></div>
            <div className="letter" style={{ marginTop: 12 }}>
              <b>MailNex Owner</b><br />
              <span className="sub">{sig.role}</span><br />
              <span className="sub">{sig.line}</span><br />
              <a href={`https://${String(sig.site).replace(/^https?:\/\//, "")}`}>{sig.site}</a></div>
          </div>
          <div className="card"><h4>HTML</h4>
            <p className="pre mono sub small" style={{ margin: 0, wordBreak: "break-all" }}>{d.signature.html}</p></div>
        </div>
      </div>}

      {tab === "embed" && <div className="card" style={{ marginTop: 12 }}>
        <h4>Booking for example.com</h4>
        <p className="sub" style={{ lineHeight: 1.7 }}>{d.bookingEmbed.note}</p>
        <h4 style={{ marginTop: 16 }}>Iframe</h4>
        <p className="pre mono sub small" style={{ wordBreak: "break-all" }}>{d.bookingEmbed.iframe}</p>
        <CopyBtn text={d.bookingEmbed.iframe} label="Copy iframe" />
        <h4 style={{ marginTop: 18 }}>Link (works today)</h4>
        <p className="pre mono sub small" style={{ wordBreak: "break-all" }}>{d.bookingEmbed.link}</p>
        <CopyBtn text={d.bookingEmbed.link} label="Copy link" />
        <p className="sub small" style={{ marginTop: 14 }}><a href="/book">/book</a> — no price.</p>
      </div>}

      {tab === "landing" && <div className="card" style={{ marginTop: 12 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h4 style={{ margin: 0 }}>Landing for example.com</h4>
          <span className="row" style={{ gap: 6 }}>
            <CopyBtn text={d.landingHtml} label="Copy HTML" />
            <button className="btn primary" onClick={() =>
              download(d.landingFilename, d.landingHtml, "text/html;charset=utf-8")}>
              Download {d.landingFilename}</button></span></div>
        <p className="sub" style={{ lineHeight: 1.7 }}>From offer, price included. Paste yourself.
          <b style={{ color: "var(--text)" }}> MailNex does not deploy</b>. No proof without permission.</p>
        <div className="letter" style={{ marginTop: 0 }}>
          <p className="pre mono sub small" style={{ margin: 0, maxHeight: 420, overflow: "auto" }}>{d.landingHtml}</p></div>
      </div>}
    </>}
  </Shell>;
}
