"use client";
// Proposal editor. The gate that matters: the owner approves the EXACT text
// and price (hashed server-side), any later edit voids that approval and
// kills the link, and the private link is returned once — copy button
// only, never rendered as page text, never in a screenshot or a log.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, nfmt, label, when, Shell, Loading, ErrBox } from "../../ui";
import { Note } from "../../shared";
import { CopyBtn } from "../../wave6";

export default function Proposal() {
  const [p, setP] = useState<any>(undefined); const [flags, setFlags] = useState<string[]>([]);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const [title, setTitle] = useState(""); const [price, setPrice] = useState(""); const [secs, setSecs] = useState<any[]>([]);
  const [link, setLink] = useState("");           // one-time publicPath; rendered nowhere
  const [confirm, setConfirm] = useState(false);
  const id = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("id") ?? "" : "";
  const apply = (d: any) => {
    const x = d?.proposal ?? d; setP(x); setFlags(arr(d?.unconfirmedFlags));
    setTitle(x?.title ?? ""); setPrice(x?.priceText ?? ""); setSecs(arr(x?.sections)); setConfirm(false);
  };
  const load = useCallback(async () => {
    if (!id) { setP(null); setErr("Pick a proposal first."); return; }
    const r = await api(`/api/closing/proposals/${encodeURIComponent(id)}`);
    if (r.ok) { apply(r.data); setErr(""); } else { setP(null); setErr(r.error); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const dirty = p && (title !== p.title || price !== (p.priceText ?? "")
    || JSON.stringify(secs) !== JSON.stringify(arr(p.sections)));
  const final = ["accepted", "declined", "expired"].includes(p?.status);
  const priceMissing = !price.trim() || /PRICE NOT SET|TBC/i.test(price)
    || secs.some((s: any) => /PRICE NOT SET/i.test(String(s.body)));

  const run = async (k: string, fn: () => Promise<any>, ok: (d: any) => string) => {
    setBusy(k); setErr(""); setNote(""); const r = await fn(); setBusy("");
    if (!r.ok) { setErr(r.error); return null; } setNote(ok(r.data)); return r.data;
  };
  const save = async () => {
    const d = await run("save", () => patch(`/api/closing/proposals/${encodeURIComponent(id)}`,
      { title, priceText: price, sections: secs }),
      () => p.status === "draft" ? "Saved draft. Nothing sent." : "Saved. Old approval + link are now void.");
    if (d) { setLink(""); apply(d.proposal ? d : { proposal: d }); load(); }
    return d;
  };

  return <Shell active="/calls" title={p?.title ? "Proposal" : "Proposal"}
    sub="Approve exact words + price. Any edit restarts approval.">
    {p === undefined && <Loading what="the proposal" />}
    <ErrBox error={err} onRetry={load} /><Note>{note}</Note>
    {p && <>
      <div className="quick no-print" style={{ marginTop: note ? 12 : 0 }}>
        <a className="btn" href="/calls#proposals">← All proposals</a>
        <span className={`pill ${p.status === "accepted" ? "ok" : p.status === "draft" ? "warn" : p.status === "declined" ? "bad" : "violet"}`}>{label(p.status)}</span>
        <span className="pill">{nfmt(p.views)} page views</span>
        {p.approvedAt && <span className="pill blue">approved {when(p.approvedAt)} Dhaka</span>}
        {p.expiresAt && <span className="pill">expires {when(p.expiresAt)}</span>}
        <span className="stamp">No payment in MailNex · demo = Mailpit</span>
      </div>

      {final && <section className="hero" style={{ marginBottom: 12 }}>
        <div className="eyebrow"><span className="node-sq" aria-hidden="true" /> Decided {when(p.decidedAt)} Dhaka</div>
        <p className="verdict">{p.status === "accepted" ? "They said yes." : p.status === "declined" ? "They said no." : "This proposal expired."}</p>
        <p className="plain">{p.decisionNote ? `Their words: “${p.decisionNote}” ` : ""}
          {p.status === "accepted" ? "Agree payment directly. Get access in writing." : "This text is the record."}</p>
        {p.status === "accepted" && <div className="row" style={{ marginTop: 14 }}>
          <a className="btn primary" href="/calls#onboarding">Onboarding</a></div>}
      </section>}

      {flags.length > 0 && <div className="card" style={{ borderColor: "var(--warn)", background: "var(--warn-bg)", marginBottom: 12 }}>
        <h4 style={{ margin: 0 }}>Not confirmed yet</h4>
        <ul style={{ margin: "8px 0 0", paddingLeft: 20, display: "grid", gap: 4, color: "var(--text2)" }}>
          {flags.map((f, i) => <li key={i}>{f}</li>)}</ul>
      </div>}

      <div className="cols cols-1-1" style={{ marginTop: 0 }}>
        <section className="card" aria-label="Edit the proposal">
          <div className="panel-head"><h3>Write it</h3>
            <span className="sub">{final ? "read-only" : ""}</span></div>
          <div className="form" style={{ marginTop: 0 }}>
            <label className="field">Title
              <input className="input" disabled={final} value={title} onChange={e => setTitle(e.target.value)} /></label>
            <label className="field">Exact price
              <input className="input" disabled={final} value={price} onChange={e => setPrice(e.target.value)}
                placeholder="USD 900 fixed for the first pass" />
              <small>{priceMissing
                ? "No exact price — approval will refuse."
                : "This is what they accept."}</small></label>
            {secs.map((s: any, i: number) => <label className="field" key={s.id ?? i}>{s.heading}
              <textarea className="input" rows={Math.min(8, Math.max(3, Math.ceil(String(s.body ?? "").length / 68)))}
                disabled={final} value={s.body ?? ""}
                onChange={e => setSecs(secs.map((x, j) => j === i ? { ...x, body: e.target.value } : x))} />
              {s.id === "what_i_observed" && <small>Only proven facts. “Not seen” ≠ missing.</small>}
              {s.id === "how_we_measure" && <small>Before/after. No revenue promise.</small>}
            </label>)}
            {!final && <div className="row">
              <button className="btn primary" disabled={!!busy || !dirty} onClick={save}>
                {busy === "save" ? "Saving…" : dirty ? "Save changes" : "Saved"}</button>
              {dirty && p.status !== "draft" && <span className="sub small">Saving voids approval + link.</span>}
            </div>}
          </div>
        </section>

        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <section className="card doc" aria-label="Exact text preview">
            <div className="eyebrow"><span className="node-sq" aria-hidden="true" /> Exactly what they will read</div>
            <h3 style={{ fontSize: 22, margin: "12px 0 4px", letterSpacing: "-.02em" }}>{title}</h3>
            <p className="sub small">From MailNex Owner · Shopify tracking, CRO and e-commerce · example.com</p>
            {secs.map((s: any, i: number) => <div key={s.id ?? i}>
              <h3 style={{ fontSize: 15 }}>{s.heading}</h3><p className="body" style={{ margin: 0 }}>{s.body}</p></div>)}
            <div className="gate-line" aria-hidden="true" style={{ margin: "20px 0 12px" }}><s /><i /><u /><i /><s /></div>
            <div className="price-line">{price || "Price not set"}</div>
            <p className="sub small" style={{ marginTop: 6 }}>No payment here. Accepting starts onboarding.</p>
          </section>

          {!final && <section className="exactbox" aria-label="Approve and send">
            <h3 style={{ margin: "0 0 8px" }}>{p.status === "draft" ? "Approve the exact text" : "Approved — send or re-send"}</h3>
            <p className="sub" style={{ lineHeight: 1.7, marginTop: 0 }}>
              {p.status === "draft"
                ? <>Read it as they will. Approval locks <b style={{ color: "var(--text)" }}>these words</b>. Any edit voids it.</>
                 : <>Sending makes a private link, shown <b style={{ color: "var(--text)" }}>once</b>. Re-sending kills the old link.</>}</p>
            {dirty && <p className="sub small"><b style={{ color: "var(--warn)" }}>Unsaved edits.</b> Save first.</p>}
            {p.status === "draft" && <label className="checkline" style={{ border: 0 }}>
              <input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} />
              <span>I approve <b>these exact words</b> + &ldquo;{price || "no price yet"}&rdquo;.</span></label>}
            <div className="row" style={{ marginTop: 12 }}>
              {p.status === "draft"
                ? <button className="btn primary" disabled={!!busy || !confirm || dirty} onClick={async () => {
                    const d = await run("approve", () => post(`/api/closing/proposals/${encodeURIComponent(id)}/approve`,
                      { confirmExactText: true }),
                      () => "Approved and hashed. Now send (demo: Mailpit).");
                    if (d) load(); }}>{busy === "approve" ? "Approving…" : "Approve exact text"}</button>
                : <button className="btn primary" disabled={!!busy || dirty} onClick={async () => {
                    const d = await run("send", () => post(`/api/closing/proposals/${encodeURIComponent(id)}/send`, {}),
                      x => x.delivery === "queued_demo_mailpit"
                        ? "Sent to Mailpit (demo). Copy the link — shown once."
                        : "Link made. Copy it — shown once.");
                    if (d) { setLink(d.publicPath ?? ""); load(); }
                  }}>{busy === "send" ? "Sending…" : p.hasLink ? "Re-send proposal" : "Send proposal"}</button>}
              {priceMissing && p.status === "draft" && <span className="pill warn">exact price required</span>}
            </div>
            {link && <div className="card" style={{ marginTop: 14 }}>
              <b>Private proposal link — this once</b>
              <p className="masked" style={{ margin: "8px 0" }} aria-label="Link hidden on screen">/p/••••••••••••••••••••  (hidden on screen)</p>
              <div className="row">
                <CopyBtn text={`${window.location.origin}${link}`} label="Copy link" done="Link copied" />
                <button className="btn" onClick={() => window.open(link, "_blank", "noopener")}>Preview</button>
              </div>
              <p className="sub small" style={{ margin: "10px 0 0", lineHeight: 1.65 }}>Anyone with the link can decide. Keep it private.</p>
            </div>}
            {!link && p.hasLink && <p className="sub small" style={{ marginTop: 12 }}>{p.linkNote ??
              "Link exists, never shown again. Re-send for a new one."}</p>}
          </section>}

          <section className="card" aria-label="Proposal history">
            <div className="panel-head"><h3>History</h3></div>
            {arr(p.events).length === 0 ? <p className="sub" style={{ margin: 0 }}>Created {when(p.createdAt)} Dhaka.</p>
              : <div className="list">{arr(p.events).map((e: any) => <div key={e.id}>
                  <span style={{ minWidth: 0 }}><span className="li-t">{label(e.type)}</span>
                    <div className="li-m">{e.data?.by ? `by ${e.data.by}` : e.data?.demo ? "demo — Mailpit" : e.data?.resetToDraft ? "edit voided approval" : ""}</div></span>
                  <span className="li-n">{when(e.createdAt)} Dhaka</span></div>)}</div>}
          </section>
        </div>
      </div>
    </>}
  </Shell>;
}
