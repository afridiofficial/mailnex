"use client";
import { useEffect, useState } from "react";
import { api, post, ErrBox, Loading } from "../ui";

export default function Login() {
  const [me, setMe] = useState<any>(undefined); // undefined = still checking
  const [checkErr, setCheckErr] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // Wave 6: optional TOTP. The API answers 401 {needsTotp:true} after a
  // correct password; only then does this page ask for a code. 2FA off =
  // this state never happens and login is exactly what it always was.
  const [needsTotp, setNeedsTotp] = useState(false);
  const [totp, setTotp] = useState("");

  const check = async () => {
    setMe(undefined); setCheckErr("");
    const r = await api("/api/auth/me");
    // A 401 here just means "not signed in" — show the form, not an error.
    if (r.ok) setMe(r.data ?? {});
    else if (r.status === 401) setMe({ authenticated: false, authRequired: true });
    else { setMe(null); setCheckErr(r.error); }
  };
  useEffect(() => { check(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) { setErr("Enter your password."); return; }
    if (needsTotp && !totp.trim()) { setErr("Enter the 6-digit code, or a recovery code."); return; }
    setBusy(true); setErr("");
    const r = await post("/api/auth/login", needsTotp ? { password, totp: totp.trim() } : { password });
    setBusy(false);
    if (r.ok) { setPassword(""); setTotp(""); window.location.href = "/today"; return; }
    if (r.data?.needsTotp || r.data?.code === "TOTP_REQUIRED") {
      setNeedsTotp(true); setTotp("");
      setErr(""); return;   // password was right; keep it for the second step, never show it
    }
    setTotp("");
    if (needsTotp && r.status === 401) setErr("Wrong code. Codes change every 30 seconds. Try the current code or a recovery code.");
    else { setPassword(""); setNeedsTotp(false);
      setErr(r.status === 401 ? "Wrong password. Try again." : r.error); }
  };

  return (
    <main className="login-card">
      <div className="login-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/mailnex-logo-stacked.svg" alt="MailNex" width={168} height={125} />
        <p><span className="sub small">MailNex Owner&apos;s private system.</span></p>
      </div>
      <h2>Sign in</h2>
      <p className="sub" style={{ marginTop: 8 }}>Enter your password{needsTotp ? " and code" : ""}.</p>

      {me === undefined && <Loading what="sign-in status" />}
      <ErrBox error={checkErr} onRetry={check} />

      {me && me.authRequired === false && (
        <div className="card okbox">
          <b style={{ fontSize: 16 }}>No sign-in needed here</b>
          <p className="sub">No password is set. Set one before MailNex is reachable online.</p>
          <div className="row"><a className="btn primary" href="/today">Go to Today</a><a className="btn" href="/">Dashboard</a></div>
        </div>
      )}

      {me && me.authRequired !== false && me.authenticated && (
        <div className="card okbox">
          <b style={{ fontSize: 16 }}>You're signed in</b>
          <div className="row">
            <a className="btn primary" href="/today">Go to Today</a>
            <button className="btn" disabled={busy} onClick={async () => {
              setBusy(true); const r = await post("/api/auth/logout", {}); setBusy(false);
              if (r.ok) setMe({ authenticated: false, authRequired: true }); else setErr(r.error);
            }}>Sign out</button>
          </div>
        </div>
      )}

      {me && me.authRequired !== false && !me.authenticated && (
        <form className="form" onSubmit={submit}>
          <label className="field">Password
            <input className="input" type="password" autoComplete="current-password" autoFocus
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {needsTotp && (
            <label className="field">Authenticator code
              <input className="input" inputMode="numeric" autoComplete="one-time-code" autoFocus
                placeholder="6 digits or recovery code" value={totp}
                onChange={(e) => setTotp(e.target.value)} />
              <small>Password accepted. Enter your code to finish.</small>
            </label>)}
          <button className="btn primary" disabled={busy}>{busy ? "Checking…" : needsTotp ? "Verify and sign in" : "Sign in"}</button>
          {needsTotp && <button type="button" className="btn quiet"
            onClick={() => { setNeedsTotp(false); setTotp(""); setPassword(""); setErr(""); }}>Start again</button>}
          <p className="sub small">Forgot it? Reset it on this machine. There is no email reset.</p>
        </form>
      )}
      <ErrBox error={err} />
    </main>
  );
}
