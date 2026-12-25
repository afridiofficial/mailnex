"use client";
// The gate line, in full: what a prospect passes through before anything can
// send. The kill switch lives in the toolbar (Chrome) so it is on every page;
// this panel keeps the demo-pipeline run and shows where the brakes are.
import { useState } from "react";

const STEPS = ["Upload", "Clean list", "Check store", "Write draft (proof for each claim)",
  "Safety checks", "Send check", "Replies", "Booking"];

export default function Controls({ paused, mode }: { paused: boolean; mode: string }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/autopilot/run", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 3 }),
      });
      const d = await r.json().catch(() => ({}));
      setMsg(r.ok ? "Demo started. Test mail only — nothing real sends."
        : d.error ?? `Not started (HTTP ${r.status}).`);
    } catch { setMsg("Can't reach the system. Nothing started."); }
    setBusy(false);
  };
  return (
    <details className="card panel-fold" style={{ marginTop: 12 }} aria-label="Autopilot gates">
      <summary><h3>{paused ? "Paused" : mode === "autopilot" ? "How sending works" : `Mode: ${mode}`}</h3>
        <span className="sub">Unsure drafts wait for you. Do-not-email is checked last.</span>
        <span className="fold-hint" aria-hidden="true">Show</span></summary>
      <div className="fold-body">
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn" disabled={busy || paused} onClick={run}>
          {busy ? "Starting…" : "Run demo"}</button>
      </div>
      <div className="gate-track">
        {STEPS.map((s) => (
          <span key={s} className="gate-step">
            <span className="gate-node" aria-hidden="true">{s === "Send check" ? <u /> : <s />}</span>
            <span>{s === "Send check" ? <b>{s}</b> : s}</span>
          </span>
        ))}
      </div>
      {paused && <p className="sub small" style={{ margin: "12px 0 0" }}>
        Paused. Press Resume at the top when ready.</p>}
      {msg && <p className="sub small" role="status" style={{ margin: "12px 0 0" }}>{msg}</p>}
      </div>
    </details>
  );
}
