"use client";
// Public invoice page. MailNex Owner leads; MailNex is a quiet secondary
// mark. The token is the credential (hashed server-side): read from the URL,
// sent to the API, never rendered, logged or stored. No payment is taken
// here — no card fields, no countdown, no late-fee theatre. The page shows
// exactly what the owner confirmed, and his own payment instructions.
import { useEffect, useRef, useState } from "react";
import { api, arr, num, PublicHead, Loading } from "../../ui";

const exact = (cents: any, cur = "USD") => cents == null ? "—"
  : `${cur} ${(Number(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PublicInvoice({ params }: { params: Promise<{ token: string }> }) {
  const [inv, setInv] = useState<any>(undefined);
  const [note, setNote] = useState(""); const [state, setState] = useState("");
  const loaded = useRef(false);
  useEffect(() => { (async () => {
    if (loaded.current) return; loaded.current = true;
    const { token } = await params;
    const r = await api(`/api/public/invoice/${encodeURIComponent(token)}`);
    if (r.ok) { setInv(r.data?.invoice ?? r.data); setNote(r.data?.note ?? ""); }
    else { setInv(null); setState(r.status === 404 ? "gone" : "error"); }
  })(); }, [params]);

  const date = (v: any) => v ? new Intl.DateTimeFormat("en-GB",
    { day: "numeric", month: "long", year: "numeric" }).format(new Date(v)) : "";
  const overdue = inv?.status === "sent" && inv?.dueAt && +new Date(inv.dueAt) < Date.now();

  return <div className="public"><main className="wide" id="main">
    <PublicHead />
    {inv === undefined && <Loading what="your invoice" />}
    {inv === null && <>
      <h2>{state === "gone" ? "This invoice link is not valid" : "This page is not loading"}</h2>
      <p className="sub" style={{ maxWidth: 620, lineHeight: 1.75, marginTop: 12 }}>
        {state === "error"
          ? "Try again in a few minutes, or reply to my email."
          : "This private link is old. Reply to my email for the current invoice."}</p>
      <div className="row" style={{ marginTop: 18 }}>
        <a className="btn primary" href="/book">Book a call</a>
        <a className="btn" href="https://example.com">example.com</a></div>
    </>}
    {inv && <article className="doc" style={{ maxWidth: 780 }}>
      <div className="inv-head">
        <div>
          <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Invoice
            {inv.issuedAt ? ` · issued ${date(inv.issuedAt)}` : ""}</p>
          <h2 style={{ marginTop: 12 }} className="mono">{inv.number}</h2>
        </div>
        <span className={`pill ${inv.status === "paid" ? "ok" : inv.status === "void" ? "bad" : overdue ? "warn" : "blue"}`}
          style={{ fontSize: 13, padding: "5px 12px" }}>
          {inv.status === "paid" ? `Paid${inv.paidAt ? ` · ${date(inv.paidAt)}` : ""} — thank you`
            : inv.status === "void" ? "Void — nothing owed"
            : overdue ? `Due ${date(inv.dueAt)}` : `Due ${date(inv.dueAt)}`}</span>
      </div>

      <div className="cols cols-1-1" style={{ marginTop: 28 }}>
        <div>
          <p className="eyebrow">From</p>
          <p style={{ marginTop: 10, lineHeight: 1.75 }}>
            <b style={{ fontSize: 17 }}>{inv.from?.name ?? "MailNex Owner"}</b><br />
            <span className="sub">
              {inv.from?.website ?? "example.com"}
              {inv.from?.businessAddress ? <><br />{inv.from.businessAddress}</> : null}</span></p>
        </div>
        <div>
          <p className="eyebrow">Billed to</p>
          <p style={{ marginTop: 10, lineHeight: 1.75 }}>
            <b style={{ fontSize: 17 }}>{inv.billedTo?.companyName ?? inv.billedTo?.name ?? "—"}</b>
            {inv.billedTo?.companyName && inv.billedTo?.name
              ? <><br /><span className="sub">{inv.billedTo.name}</span></> : null}</p>
        </div>
      </div>

      {inv.status === "paid" && <div className="card okbox" style={{ marginTop: 24 }}>
        <b style={{ fontSize: 17 }}>Paid — thank you.</b>
        <p className="sub" style={{ margin: "8px 0 0", lineHeight: 1.7 }}>
          This page is your record. Need another format? Reply to my email.</p>
      </div>}
      {inv.status === "void" && <div className="card" style={{ marginTop: 24 }}>
        <b style={{ fontSize: 17 }}>This invoice is void.</b>
        <p className="sub" style={{ margin: "8px 0 0", lineHeight: 1.7 }}>
          Nothing is owed. A replacement invoice has its own link.</p>
      </div>}

      <h3>Items</h3>
      <div className="tablewrap"><table>
        <thead><tr><th>Line</th><th>Quantity</th><th>Unit</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
        <tbody>{arr(inv.items).map((i: any, j: number) => <tr key={j}>
          <td style={{ lineHeight: 1.6 }}>{i.label}</td>
          <td className="mono">{i.quantity}</td>
          <td className="mono">{exact(i.unitCents, inv.currency)}</td>
          <td className="mono" style={{ textAlign: "right" }}>{exact(i.lineCents, inv.currency)}</td></tr>)}</tbody>
      </table></div>

      <div className="money-tot" style={{ marginTop: 20 }}>
        <div><span className="sub">Subtotal</span><span className="mono">{exact(inv.subtotalCents, inv.currency)}</span></div>
        {num(inv.discountCents) > 0 && <div><span className="sub">Discount</span>
          <span className="mono">−{exact(inv.discountCents, inv.currency)}</span></div>}
        {num(inv.taxBps) > 0 && <div><span className="sub">Tax ({num(inv.taxBps) / 100}%)</span>
          <span className="mono">{exact(inv.taxCents, inv.currency)}</span></div>}
        <div className="grand"><span>Total</span><span className="mono">{inv.total ?? exact(inv.totalCents, inv.currency)}</span></div>
      </div>
      {inv.notes && <p className="sub" style={{ marginTop: 18, lineHeight: 1.75 }}>{inv.notes}</p>}

      <div className="gate-line" aria-hidden="true" style={{ margin: "34px 0 16px" }}><s /><i /><u /><i /><s /></div>
      <p className="eyebrow">How to pay</p>
      {inv.paymentInstructions
        ? <p style={{ lineHeight: 1.8, marginTop: 12, whiteSpace: "pre-wrap", maxWidth: 660 }}>{inv.paymentInstructions}</p>
        : <p className="sub" style={{ lineHeight: 1.8, marginTop: 12, maxWidth: 660 }}>
            As agreed by email. Need the details again? Reply to my email.
            Do not pay any other account claiming to be me.</p>}
      <p className="sub" style={{ lineHeight: 1.75, marginTop: 14, maxWidth: 660 }}>
        {note || "No payment is taken here. Card details are never asked for."}
        {" "}If timing is a problem, tell me.</p>

      <div className="row no-print" style={{ marginTop: 24 }}>
        <button className="btn" onClick={() => window.print()}>Print or save as PDF</button>
        <a className="btn quiet" href="/book">Book a call</a>
      </div>

      <p className="sub small" style={{ marginTop: 36, lineHeight: 1.7 }}>
        MailNex Owner · <a href="https://example.com">example.com</a><br />
        Private page, not indexed. No ad tracking.
      </p>
    </article>}
  </main></div>;
}
