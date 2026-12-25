"use client";
// Public booking. Client-facing, so it uses the light ramp of the same
// system: quiet, specific, no claims the owner has not earned yet.
import { useEffect, useRef, useState } from "react";
import { PublicHead } from "../ui";

export default function Book() {
  const [types, setTypes] = useState<any[]>([]);
  const [type, setType] = useState("discovery");
  const [date, setDate] = useState(new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10));
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slot, setSlot] = useState("");
  const [done, setDone] = useState<any>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // Detected, not assumed — and changeable, because people book from
  // airports. Every time on this page follows this one choice.
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [tz, setTz] = useState(detected);
  const zones: string[] = (Intl as any).supportedValuesOf?.("timeZone") ??
    [detected, "Europe/London", "America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Dhaka", "Australia/Sydney"];
  const fmtT = (s: string) => new Intl.DateTimeFormat([], { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(s));
  const fmtFull = (s: string) => new Intl.DateTimeFormat([], { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(new Date(s));

  useEffect(() => {
    // A signed ?ref= from the owner's own email attributes this visit to that
    // campaign (booking_view). No ref = anonymous, and anonymous visitors
    // are never tracked. The token is passed once, never stored or shown.
    const ref = new URLSearchParams(window.location.search).get("ref");
    fetch("/api/booking/types" + (ref ? `?ref=${encodeURIComponent(ref)}` : ""))
      .then((r) => r.json())
      .then((d) => setTypes(Array.isArray(d) ? d : [])).catch(() => setTypes([]));
  }, []);
  const picked = useRef(false); // visitor chose a date themselves
  useEffect(() => {
    setSlots(null); setSlot(""); let live = true;
    (async () => {
      // Land on the first day that actually has times, not a full/day-off
      // date three days out. Once the visitor picks a date, never move it.
      for (let i = 0; i < (picked.current ? 1 : 14); i++) {
        const d = new Date(Date.parse(date) + i * 86400e3).toISOString().slice(0, 10);
        const r = await fetch(`/api/booking/slots?date=${d}&type=${type}`).then((x) => x.json()).catch(() => ({}));
        if (!live) return;
        if ((r.slots ?? []).length || picked.current) {
          if (d !== date) setDate(d); else setSlots(r.slots ?? []);
          return;
        }
      }
      if (live) setSlots([]);
    })();
    return () => { live = false; };
  }, [date, type]);

  const chosen = types.find((t) => t.slug === type);
  const inDhaka = (s: string) => new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(s));

  if (done?.booking) return (
    <div className="public"><main className="center">
      <PublicHead />
      <h2>Booked</h2>
      <p className="sub" style={{ marginTop: 12 }}>
        Your call with MailNex Owner is confirmed for{" "}
        <b>{fmtFull(done.booking.startsAt)}</b>{" "}
        ({tz}) — {inDhaka(done.booking.startsAt)} for the owner in Dhaka.
      </p>
      <div className="gate-line" aria-hidden="true" style={{ margin: "24px 0" }}><s /><i /><u /><i /><s /></div>
      <p className="sub">Bring your store URL and the analytics number you trust least.</p>
      {done.icsAttachment?.base64 && <div className="row" style={{ marginTop: 16 }}>
        <button className="btn primary" onClick={() => {
          const a = document.createElement("a");
          a.href = `data:text/calendar;base64,${done.icsAttachment.base64}`;
          a.download = done.icsAttachment.filename ?? "call-with-owner-hassan.ics"; a.click();
        }}>Add to calendar (.ics)</button>
        <span className="sub small">Also in your confirmation email.</span>
      </div>}
      {done.manageUrl && <p className="sub small" style={{ marginTop: 14 }}>Need to cancel? <a href={done.manageUrl}>Manage booking</a></p>}
    </main></div>
  );

  return (
    <div className="public"><main className="wide" style={{ maxWidth: 760 }}>
      <PublicHead />
      <h2>{chosen?.headline ?? types[0]?.headline ?? "20-Minute Tracking Review"}</h2>
      <p className="sub" style={{ marginTop: 12, maxWidth: 600 }}>
        {chosen?.description ?? types[0]?.description ??
          "I will show what I found, what it may cost your ads, and what to fix first. No obligation."}
      </p>
      {(chosen?.bookingCopy ?? types[0]?.bookingCopy) &&
        <p style={{ marginTop: 8, maxWidth: 600 }}>{chosen?.bookingCopy ?? types[0]?.bookingCopy}</p>}
      <p className="sub" style={{ marginTop: 8, maxWidth: 600 }}>
        Times are in your timezone ({tz}). I am in Asia/Dhaka.
      </p>

      <h3>Choose a call</h3>
      {types.length ? (
        <div className="grid" style={{ marginTop: 0 }}>
          {types.map((t) => (
            <button key={t.id} type="button" onClick={() => setType(t.slug)}
              aria-pressed={type === t.slug} className="card type-card">
              <b style={{ fontSize: 15, display: "block" }}>{t.name}</b>
              <span className="sub small">{t.durationMinutes} minutes{t.location ? ` · ${t.location}` : ""}</span>
              {t.description && <span className="sub small" style={{ display: "block", marginTop: 4 }}>{t.description}</span>}
            </button>
          ))}
        </div>
      ) : <p className="sub">No call types are open. Reply to my email and I will send times.</p>}

      <div className="form2" style={{ alignItems: "end" }}>
        <label className="field">Date
          <input className="input" type="date" value={date} onChange={(e) => { picked.current = true; setDate(e.target.value); }} />
          <small>{chosen?.minimumNoticeHours ? `Book at least ${chosen.minimumNoticeHours} hours ahead.` : "Full days show no times."}</small>
        </label>
      </div>

      <div className="form2" style={{ marginTop: 16 }}>
        <label className="field">Your timezone
          <select className="input" value={tz} onChange={(e) => setTz(e.target.value)}>
            {[...new Set([detected, ...zones])].map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}{z === detected ? " — detected" : ""}</option>)}
          </select>
          <small>Detected: {detected}. Change it if you are travelling.</small>
        </label>
      </div>
      <h3>Available times <span className="sub small">{tz.replace(/_/g, " ")}</span></h3>
      {slots === null && <p className="loading" role="status">Checking the calendar…</p>}
      {slots?.length === 0 && (
        <div className="card empty"><b>No times this day</b>
          <p className="sub" style={{ margin: "6px 0 0" }}>Try another day.</p>
        </div>)}
      {!!slots?.length && (
        <div className="slots">
          {slots.map((s) => (
            <button key={s} type="button" className="slot" aria-pressed={slot === s} onClick={() => setSlot(s)}>
              {fmtT(s)}
            </button>
          ))}
        </div>)}

      {slot && (
        <form className="form" style={{ marginTop: 32 }} onSubmit={async (e) => {
          e.preventDefault(); setErr(""); setBusy(true);
          const f = new FormData(e.currentTarget);
          try {
            const r = await fetch("/api/booking/book", {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ type, startsAt: slot, name: f.get("name"), email: f.get("email"), timezone: tz, notes: f.get("notes") }),
            });
            const d = await r.json().catch(() => ({}));
            if (r.ok && d.booking) setDone(d);
            else setErr(typeof d.error === "string" ? d.error : "That time is no longer free. Pick another time.");
          } catch { setErr("Booking failed. Try again, or reply to my email."); }
          setBusy(false);
        }}>
          <p style={{ margin: 0 }}>
            <b>{fmtFull(slot)}</b>{" "}
            <span className="sub">({tz} · {inDhaka(slot)} Dhaka{chosen ? ` · ${chosen.durationMinutes} minutes` : ""})</span>
          </p>
          <div className="form2">
            <label className="field">Your name
              <input className="input" name="name" required autoComplete="name" /></label>
            <label className="field">Work email
              <input className="input" name="email" type="email" required autoComplete="email" />
              <small>For the invite and reminders only.</small></label>
          </div>
          <label className="field">Store and goal
            <textarea className="input" name="notes" rows={3}
              placeholder="Store URL and what you want fixed" /></label>
          {err && <div className="card errbox" role="alert" style={{ marginTop: 0 }}><p style={{ margin: 0 }}>{err}</p></div>}
          <div className="row">
            <button className="btn primary" disabled={busy} style={{ minHeight: 44, padding: "10px 20px" }}>
              {busy ? "Booking…" : "Confirm booking"}</button>
            <span className="sub small">No payment needed.</span>
          </div>
        </form>
      )}
      <p className="page-foot">MailNex Owner · example.com</p>
    </main></div>
  );
}
