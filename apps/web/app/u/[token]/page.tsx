"use client";
// Unsubscribe confirmation. Deliberately a button, not an auto-unsubscribe on
// page load: corporate mail scanners pre-fetch links, and a scanner should not
// be able to unsubscribe a human. (The List-Unsubscribe-Post one-click header
// is the API's job and is a POST for the same reason.)
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, post, ErrBox, Loading, PublicHead } from "../../ui";

export default function Unsubscribe() {
  const token = String(useParams()?.token ?? "");
  const [info, setInfo] = useState<any>(undefined);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) { setInfo(null); return; }
    api(`/api/public/unsubscribe/${encodeURIComponent(token)}`).then((r) => {
      if (r.ok) { setInfo(r.data ?? {}); if (r.data?.already) setDone(true); }
      else if (r.status === 404 || r.status === 410) setInfo({ invalid: true });
      // API down or unknown: still offer the button — the POST is what counts.
      else { setInfo({}); setErr(r.error); }
    });
  }, [token]);

  const confirm = async () => {
    setBusy(true); setErr("");
    const r = await post(`/api/public/unsubscribe/${encodeURIComponent(token)}`, {});
    setBusy(false);
    if (r.ok) { setDone(true); if (r.data?.email) setInfo((i: any) => ({ ...i, email: r.data.email })); }
    else if (r.status === 404 || r.status === 410) setInfo({ invalid: true });
    else setErr(r.error + " Or reply “stop” to my email.");
  };

  return (
    <div className="public"><main className="center" style={{ maxWidth: 560 }}>
      <PublicHead />
      {info === undefined && <Loading what="this link" />}

      {info?.invalid && (
        <>
          <h2>This link is not valid</h2>
          <p className="sub">
            Reply “stop” to any email from me. That address will be blocked for good.
          </p>
        </>
      )}

      {info && !info.invalid && done && (
        <>
          <h2>Done — emails stopped</h2>
          <p className="sub">
            {info.email ? <><strong>{info.email}</strong> will</> : "That address will"} get no more emails from me.
            {info.already ? " It was already stopped." : ""}
          </p>
          <p className="sub small">One email already sent may still arrive.</p>
        </>
      )}

      {info && !info.invalid && !done && (
        <>
          <h2>Stop emails{info.email ? ` to ${info.email}` : ""}?</h2>
          <p className="sub">
            One click. This address will get no more emails from me.
          </p>
          <div className="row" style={{ marginTop: 20 }}>
            <button className="btn primary" disabled={busy} onClick={confirm}>
              {busy ? "Stopping…" : "Yes, stop emails (unsubscribe)"}
            </button>
            <a className="btn" href="https://example.com">No</a>
          </div>
          <p className="sub small" style={{ marginTop: 16 }}>
            We ask first because mail scanners open links automatically.
          </p>
        </>
      )}
      <ErrBox error={err} />
    </main></div>
  );
}
