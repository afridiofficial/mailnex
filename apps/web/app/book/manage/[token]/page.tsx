"use client";
// Manage a booking from the private link in the confirmation. The token is
// read from the URL once, sent to the API, and never rendered or stored.
// Cancelling takes a deliberate click — mail scanners pre-fetch links.
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, post, ErrBox, Loading, PublicHead } from "../../../ui";

export default function ManageBooking() {
  const token = String(useParams()?.token ?? "");
  const [b, setB] = useState<any>(undefined);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) { setB(null); return; }
    api(`/api/booking/manage/${encodeURIComponent(token)}`).then((r) => {
      if (r.ok) setB(r.data); else if (r.status === 404) setB(null); else { setB(null); setErr(r.error); }
    });
  }, [token]);

  const cancel = async () => {
    if (!window.confirm("Cancel this call? You can book again later.")) return;
    setBusy(true); setErr("");
    const r = await post(`/api/booking/manage/${encodeURIComponent(token)}/cancel`, {});
    setBusy(false);
    if (r.ok) setB(r.data); else setErr(r.error);
  };

  const fmt = (s: string, tz?: string) => new Intl.DateTimeFormat([], {
    timeZone: tz || undefined, dateStyle: "full", timeStyle: "short",
  }).format(new Date(s));

  return (
    <div className="public"><main className="center" style={{ maxWidth: 560 }}>
      <PublicHead />
      {b === undefined && <Loading what="your booking" />}
      {b === null && !err && <>
        <h2>This booking link isn't valid</h2>
        <p className="sub">Check the link, or <a href="/book">book a new time</a>. Nothing was changed.</p>
      </>}
      <ErrBox error={err} />
      {b && <>
        <h2>{b.status === "cancelled" ? "This call is cancelled" : "Your call with MailNex Owner"}</h2>
        <section className="card" style={{ marginTop: 20 }} aria-label="Booking details">
          <p style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{fmt(b.startsAt, b.timezone)}</p>
          <p className="sub small" style={{ margin: "6px 0 0" }}>
            {b.timezone ? `Your timezone: ${b.timezone}. ` : ""}
            the owner's time: {fmt(b.startsAt, "Asia/Dhaka")} (Asia/Dhaka).
          </p>
          <p className="sub small" style={{ margin: "6px 0 0" }}>
            {b.name} · {b.email} · {b.status}
          </p>
        </section>
        {b.status !== "cancelled" && <div className="row" style={{ marginTop: 20 }}>
          <button className="btn danger" disabled={busy} onClick={cancel}>
            {busy ? "Cancelling…" : "Cancel this call"}
          </button>
          <a className="btn" href="/book">Book another time</a>
        </div>}
        {b.status === "cancelled" && <p className="sub" style={{ marginTop: 16 }}>
          <a href="/book">Book again</a> any time.</p>}
        <p className="sub small" style={{ marginTop: 20 }}>
          Keep this private link to yourself.
        </p>
      </>}
    </main></div>
  );
}
