"use client";
import { useCallback, useEffect, useState } from "react";
import { api, patch, arr, label, readable, Shell, Loading, ErrBox, Mark } from "../ui";
import { AiSettings, TrackingSettings } from "./panels";
import CompleteSettings from "./complete";
import SecuritySettings from "./security";

const SECRET = /secret|token|password|api[_-]?key|credential|encryption|private|cookie|session/i;
const MODES = [
  ["autopilot", "Auto mode (default) — automatic, inside safety gates"],
  ["assisted", "Assisted — you approve drafts"],
  ["manual", "Manual — you start everything"],
];
const CONFIGURED: [string, string, string][] = [
  ["ai", "AI key", "Chat works without a key (mock). Add DeepSeek above, on your PC."],
  ["mailboxEncryption", "Mailbox password encryption", "Needed before saving a real mailbox password."],
  ["verification", "Email check (verification)", "Without it, bounce risk is higher. Wait for this before real sending."],
];

export default function Settings() {
  const [s, setS] = useState<any>(undefined);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ dailySendCap: "", automationMode: "autopilot", signature: "", businessAddress: "", targetNiche: "" });

  const load = useCallback(async () => {
    setErr("");
    const r = await api("/api/settings");
    if (!r.ok) { setS(null); setErr(r.error); return; }
    const d = r.data ?? {}, p = d.profile ?? {}, rules = d.rules ?? {};
    setS(d);
    const pick = (...vs: any[]) => vs.find((v) => v !== undefined && v !== null && v !== "") ?? "";
    setF({
      dailySendCap: String(pick(d.dailySendCap, p.dailySendCap, rules.dailySendCap, p.dailyCap)),
      automationMode: String(pick(d.automationMode, p.automationMode, rules.automationMode, "autopilot")).toLowerCase(),
      signature: String(pick(p.signature, d.signature)),
      businessAddress: String(pick(p.businessAddress, d.businessAddress, p.address)),
      targetNiche: String(pick(p.targetNiche, d.targetNiche, p.niche, p.icp)),
    });
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setNote("");
    const cap = f.dailySendCap.trim() === "" ? undefined : Number(f.dailySendCap);
    if (cap !== undefined && (!Number.isInteger(cap) || cap < 0 || cap > 2000)) {
      setErr("Daily cap must be a whole number, 0–2000. Use a much lower number for a few mailboxes."); return;
    }
    setBusy(true);
    const r = await patch("/api/settings", {
      ...(cap !== undefined ? { dailySendCap: cap } : {}),
      automationMode: f.automationMode,
      signature: f.signature, businessAddress: f.businessAddress, targetNiche: f.targetNiche,
    });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setNote("Saved. New cap and mode apply from the next send check. Queued mail is still checked.");
    await load();
  };

  const p = s?.profile ?? {};
  const profileRows = Object.entries(p).filter(([k, v]) =>
    !SECRET.test(k) && v !== null && v !== "" && typeof v !== "object" &&
    !["signature", "businessAddress", "targetNiche", "dailySendCap", "automationMode", "id"].includes(k));
  const rules = s?.rules && typeof s.rules === "object" && !Array.isArray(s.rules)
    ? Object.entries(s.rules).filter(([k]) => !SECRET.test(k)) : [];
  const external = s?.externalSendingEnabled === true;

  return (
    <Shell active="/settings" title="Settings"
      sub="AI, tracking, profile, offers, limits and mode. Defaults: Shopify fashion + beauty, US + UK, 4 email steps, Auto mode.">
      {s === undefined && <Loading what="settings" />}
      <ErrBox error={err} onRetry={load} />
      {note && <div className="card okbox"><p style={{ margin: 0 }}>{note}</p></div>}
      {s && (
        <>
          <div className="card dangerbox" style={{ marginTop: 0 }}>
            <div className="row">
              <span className={`pill ${external ? "bad" : "ok"}`}>{external ? "External sending on" : "External sending off"}</span>
              <span className="pill warn">sending mode: {label(s.sendingMode ?? "demo")}</span>
            </div>
            <p style={{ marginBottom: 0 }}>
              {external
                ? "Real email can leave this machine. If something looks wrong, use the kill switch on the dashboard first. Then check."
                : "No real email can leave. All sends go to Mailpit. There is no switch here to change this. Going live needs server setup: mailboxes, DNS, email check, a seed test, then a small pilot."}
            </p>
          </div>

          <div className="tabs" style={{marginTop:16}}>{[["#ai","AI"],["#tracking","Tracking"],["#offer","Offer"],["#booking","Booking"],["#sending","Sending floors"],["#evals","Evals"],["#notifications","Digest"],["#backup","Backup"],["#security","Security"],["#identity","Profile"]].map(([h,t])=><a key={h} href={h}>{t}</a>)}<a href="/mailboxes">Mailboxes</a></div>
          <AiSettings />
          <TrackingSettings />
          <CompleteSettings />
          <SecuritySettings />

          <h3>Configured on the server</h3>
          <div className="card">
            <p className="sub" style={{ marginTop: 0 }}>Status only. Secret values never reach this page.</p>
            {CONFIGURED.map(([k, n, why]) => (
              <div className="check" key={k}>
                <Mark yes={!!s.configured?.[k]} />
                <div><div>{n} — {s.configured?.[k] ? "configured" : "not configured"}</div><small className="sub">{why}</small></div>
              </div>
            ))}
            {Object.entries(s.configured ?? {}).filter(([k]) => !CONFIGURED.some(([c]) => c === k)).map(([k, v]: any) => (
              <div className="check" key={k}><Mark yes={!!v} />
                <div>{label(k)} — {v ? "configured" : "not configured"}</div></div>
            ))}
          </div>

          <h3 id="identity">Profile</h3>
          <form className="card form" style={{ marginTop: 0 }} onSubmit={save}>
            <div className="form2">
              <label className="field">Daily send cap (all mailboxes)
                <input className="input" inputMode="numeric" placeholder="e.g. 60" value={f.dailySendCap}
                  onChange={(e) => setF({ ...f, dailySendCap: e.target.value })} />
                <small>Follow-ups use this cap first. Each mailbox keeps its own safe limit.</small></label>
              <label className="field">Automation mode
                <select className="input" value={f.automationMode} onChange={(e) => setF({ ...f, automationMode: e.target.value })}>
                  {MODES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                  {!MODES.some(([v]) => v === f.automationMode) && <option value={f.automationMode}>{label(f.automationMode)} (current)</option>}
                </select>
                <small>Safety rules apply in every mode. They cannot be turned off here.</small></label>
            </div>
            <label className="field">Target niche
              <input className="input" placeholder="Shopify fashion + beauty brands, US + UK first" value={f.targetNiche}
                onChange={(e) => setF({ ...f, targetNiche: e.target.value })} />
              <small>Used for scoring and copy. Old leads are not re-scored.</small></label>
            <label className="field">Signature
              <textarea className="input" rows={4} placeholder={"MailNex Owner\nShopify tracking, CRO and e-commerce\nexample.com"}
                value={f.signature} onChange={(e) => setF({ ...f, signature: e.target.value })} /></label>
            <label className="field">Business address
              <textarea className="input" rows={2} value={f.businessAddress}
                onChange={(e) => setF({ ...f, businessAddress: e.target.value })} />
              <small>Shown in email footers and audit pages. Use a real postal address (needed for US email). Do not invent one.</small></label>
            <div className="row"><button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save settings"}</button></div>
          </form>

          <h3>Profile</h3>
          {profileRows.length ? (
            <div className="card"><dl className="kv" style={{ marginTop: 0 }}>
              {profileRows.map(([k, v]: any) => <div key={k} style={{ display: "contents" }}><dt>{label(k)}</dt><dd>{typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}</dd></div>)}
            </dl></div>
          ) : <p className="sub">No extra profile fields.</p>}


          {rules.length > 0 && (
            <>
              <h3>Safety rules <small className="sub">(read-only)</small></h3>
              <div className="card"><dl className="kv" style={{ marginTop: 0 }}>
                {rules.map(([k, v]: any) => <div key={k} style={{ display: "contents" }}><dt>{label(k)}</dt><dd>{typeof v === "boolean" ? (v ? "On" : "Off") : readable(v)}</dd></div>)}
              </dl>
              <p className="sub small" style={{ marginBottom: 0 }}>Rules can be made stricter, never turned off.</p></div>
            </>
          )}
          {Array.isArray(s.rules) && s.rules.length > 0 && (
            <><h3>Safety rules</h3><div className="card">
              {s.rules.map((r: any, i: number) => <div className="check" key={r?.id ?? i}><Mark yes={r?.enabled !== false} /><div>{readable(r)}</div></div>)}
            </div></>
          )}
        </>
      )}
    </Shell>
  );
}
