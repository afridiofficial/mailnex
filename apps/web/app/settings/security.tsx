"use client";
// Optional TOTP two-factor. OFF until the owner enrols; the login page already
// handles the code step. The secret is shown once, in this panel, to the
// logged-in owner — that is how TOTP enrolment works — and is dropped from
// state the moment the flow ends. It is never logged, never in a screenshot
// we take, and recovery codes appear exactly once.
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, nfmt, when, ErrBox } from "../ui";
import { Note } from "../shared";
import { CopyBtn, download } from "../wave6";
import qrcode from "qrcode-generator";

/* QR drawn locally by a tiny MIT library (qrcode-generator) — the secret
   never leaves this page, which was the whole objection to a QR before.
   Rendered as SVG rects in brand ink on white; quiet zone included. */
function TotpQr({ uri }: { uri: string }) {
  try {
    const qr = qrcode(0, "M"); qr.addData(uri); qr.make();
    const n = qr.getModuleCount(), cell = 6, quiet = 4, size = (n + quiet * 2) * cell;
    const rects: React.ReactNode[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) rects.push(<rect key={`${r}-${c}`} x={(c + quiet) * cell} y={(r + quiet) * cell} width={cell} height={cell} />);
    return <svg width={196} height={196} viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label="QR code for your authenticator app" style={{ background: "#fff", border: "1px solid var(--line2)", borderRadius: 12 }}>
      <rect width={size} height={size} fill="#fff" /><g fill="#111827">{rects}</g></svg>;
  } catch { return null; }
}

export default function SecuritySettings() {
  const [s, setS] = useState<any>(undefined); const [err, setErr] = useState(""); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(""); const [enrol, setEnrol] = useState<any>(null);
  const [code, setCode] = useState(""); const [recovery, setRecovery] = useState<string[]>([]);
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  const load = useCallback(async () => {
    const r = await api("/api/auth/2fa"); setS(r.ok ? r.data : null); if (!r.ok) setErr(r.error);
  }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (k: string, fn: () => Promise<any>) => {
    setBusy(k); setErr(""); setNote(""); const r = await fn(); setBusy("");
    if (!r.ok) { setErr(r.error); return null; } return r.data;
  };

  return <>
    <h3 id="security">Security</h3>
    <section className="card" aria-label="Two-factor authentication">
      <ErrBox error={err} /><Note>{note}</Note>
      {s === undefined && <p className="sub" style={{ margin: 0 }}>Checking…</p>}
      {s && <>
        <div className="row">
          <span className={`pill ${s.enabled ? "ok" : "warn"}`}>{s.enabled ? "Two-factor on" : "Two-factor off"}</span>
          {s.enabled && <span className="pill">{nfmt(s.recoveryCodesLeft)} recovery codes left</span>}
          {s.enrolledAt && <span className="sub small">set up {when(s.enrolledAt)} Dhaka</span>}
          {s.pending && !s.enabled && <span className="pill blue">setup not finished</span>}
        </div>
        <p className="sub" style={{ lineHeight: 1.7, maxWidth: 820, marginTop: 12 }}>
          {s.enabled
            ? "Sign-in needs your password and a 6-digit code. Keep recovery codes off this machine."
            : <>Only a password protects MailNex now. Turn two-factor on before using MailNex online.
                Any authenticator app works.</>}
        </p>

        {recovery.length > 0 && <div className="exactbox" style={{ marginTop: 14 }}>
          <b>Recovery codes — shown once</b>
          <p className="sub small" style={{ lineHeight: 1.65 }}>Each code works once. Save them in a password manager or on paper.
            MailNex cannot show them again.</p>
          <div className="minis">{recovery.map(c => <div className="mini" key={c}>
            <div className="v txt mono" style={{ fontSize: 14 }}>{c}</div></div>)}</div>
          <div className="row" style={{ marginTop: 12 }}>
            <CopyBtn text={recovery.join("\n")} label="Copy codes" done="Copied" />
            <button className="btn" onClick={() => download("mailnex-recovery-codes.txt",
              `MailNex recovery codes — MailNex Owner\nEach works once. Keep off this machine.\n\n${recovery.join("\n")}\n`)}>Download .txt</button>
            <button className="btn primary" onClick={() => { setRecovery([]); setNote("Codes hidden. Two-factor is on."); }}>
              I have stored them</button>
          </div>
        </div>}

        {!s.enabled && !enrol && recovery.length === 0 && <div className="row" style={{ marginTop: 6 }}>
          <button className="btn primary" disabled={!!busy} onClick={async () => {
            const d = await run("enrol", () => post("/api/auth/2fa/enrol", {}));
            if (d) setEnrol(d); }}>{busy === "enrol" ? "Starting…" : "Set up two-factor"}</button>
          <span className="sub small">Nothing changes until you verify a code.</span>
        </div>}

        {enrol && <div className="exactbox" style={{ marginTop: 14 }}>
          <b>Add MailNex to your authenticator</b>
          <p className="sub small" style={{ lineHeight: 1.7 }}>
            Scan the QR code, or enter the key manually for
            <b style={{ color: "var(--text)" }}> MailNex (MailNex Owner)</b>.
            The QR is made on this page. Your secret is not sent to any website. Shown once.</p>
          {enrol.otpauthUri && <div style={{ margin: "14px 0" }}><TotpQr uri={enrol.otpauthUri} /></div>}
          <p className="mono" style={{ fontSize: 17, letterSpacing: ".06em", wordBreak: "break-all",
            background: "var(--card)", border: "1px solid var(--line2)", borderRadius: 10, padding: "14px 16px" }}>
            {String(enrol.secret ?? "").replace(/(.{4})/g, "$1 ").trim()}</p>
          <div className="row">
            <CopyBtn text={enrol.secret ?? ""} label="Copy setup key" done="Key copied" />
            <CopyBtn text={enrol.otpauthUri ?? ""} label="Copy otpauth link" done="Link copied" />
            <span className="sub small">This link contains the key. Paste it only into your authenticator.</span>
          </div>
          <form className="form" onSubmit={async e => { e.preventDefault();
            const d = await run("verify", () => post("/api/auth/2fa/verify", { code: code.trim() }));
            setCode("");
            if (d) { setEnrol(null); setRecovery(arr(d.recoveryCodes)); load(); } }}>
            <label className="field" style={{ maxWidth: 340 }}>6-digit code
              <input className="input mono" inputMode="numeric" autoComplete="one-time-code" autoFocus
                placeholder="000000" value={code} onChange={e => setCode(e.target.value)} />
              <small>Two-factor turns on only after this code works.</small></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy || code.trim().length < 6}>
                {busy === "verify" ? "Verifying…" : "Verify and turn on"}</button>
              <button type="button" className="btn quiet" onClick={() => { setEnrol(null); setCode(""); load(); }}>
                Cancel</button>
            </div>
          </form>
        </div>}

        {s.enabled && recovery.length === 0 && <form className="form" onSubmit={async e => { e.preventDefault();
          if (!window.confirm("Turn two-factor off? Only your password will protect MailNex.")) return;
          const d = await run("off", () => post("/api/auth/2fa/disable", { code: code.trim() }));
          setCode(""); if (d) { setNote("Two-factor is off."); load(); } }}>
          <label className="field" style={{ maxWidth: 380 }}>Turn off — enter current code
            <input className="input mono" inputMode="numeric" autoComplete="one-time-code" placeholder="Code or recovery code"
              value={code} onChange={e => setCode(e.target.value)} />
            <small>A current code is required.</small></label>
          <div className="row"><button className="btn danger" disabled={!!busy || !code.trim()}>Disable two-factor</button>
            <a className="btn quiet" href="/ops">Audit log &amp; backups</a></div>
        </form>}
        <form className="form" style={{ marginTop: 18 }} onSubmit={async e => { e.preventDefault();
          if (pw.next !== pw.again) { setErr("New passwords do not match. Type them again."); return; }
          const d = await run("pw", () => post("/api/auth/change-password",
            { currentPassword: pw.current, password: pw.next }));
          if (d) { setPw({ current: "", next: "", again: "" });
            setNote(d.note ?? "Password changed."); } }}>
          <b>Change password</b>
          <p className="sub small" style={{ lineHeight: 1.65, margin: "4px 0 0" }}>
            Enter your current password. Other sessions will sign out. This browser stays signed in.</p>
          <div className="grid2" style={{ maxWidth: 760 }}>
            <label className="field">Current password
              <input className="input" type="password" autoComplete="current-password"
                value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} /></label>
            <label className="field">New password (10+ characters)
              <input className="input" type="password" autoComplete="new-password"
                value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} /></label>
            <label className="field">Repeat new password
              <input className="input" type="password" autoComplete="new-password"
                value={pw.again} onChange={e => setPw({ ...pw, again: e.target.value })} /></label>
          </div>
          <div className="row"><button className="btn" disabled={!!busy || !pw.current || pw.next.length < 10}>
            {busy === "pw" ? "Changing…" : "Change password"}</button></div>
        </form>
        <p className="sub small" style={{ lineHeight: 1.65, marginTop: 14, marginBottom: 0 }}>
          {s.note} The agent cannot change or read this.</p>
      </>}
    </section>
  </>;
}
