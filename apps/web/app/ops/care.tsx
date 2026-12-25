"use client";
// Ops → Backups, Logs & audit, Security, Updates & maintenance.
// The API never shells out, so this UI never pretends it did: a backup
// request is a queued row, a worker restart is a signal or an honest
// command, and a listing is not a restore proof.
import React, { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, has, label, nfmt, num, when, readable, Loading, ErrBox } from "../ui";
import { Note } from "../shared";
import { BACKUP_STATE, CERT, Cmd, INSTALL, NM, SevPill, agoOf, bytes, dur } from "./parts";

/* ------------------------------ backups ------------------------------ */
export function Backups({ go }: any) {
  const [b, setB] = useState<any>(undefined); const [jobs, setJobs] = useState<any>(null);
  const [sched, setSched] = useState<any>(null); const [old, setOld] = useState<any>(null);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState(false); const [why, setWhy] = useState("");
  const load = useCallback(async () => {
    const [x, j, o] = await Promise.all([api("/api/ops/backups"), api("/api/ops/jobs?limit=12"), api("/api/ops/backup")]);
    if (x.ok) { setB(x.data); setErr(""); } else { setB(null); setErr(x.error); }
    if (j.ok) setJobs(j.data);
    if (o.ok) { setOld(o.data); setSched((s: any) => s ?? o.data.schedule); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const [stateText, stateCls] = BACKUP_STATE[String(b?.state)] ?? [label(b?.state), ""];

  return <>
    <h3 style={{ margin: 0 }}>Backups</h3>
    <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.7, fontSize: 14, maxWidth: 820 }}>
      Protects prospects, bookings, and the do-not-email list. <b style={{ color: "var(--text)" }}>A listing is not a
      restore proof</b> — weekly restore test is.
    </p>
    <ErrBox error={err} onRetry={load} /><Note>{note}</Note>
    {b === undefined && <Loading what="backup status" />}
    {b && <>
      <div className="kpis" style={{ marginTop: 16 }}>
        <div className="kpi"><div className="k">State</div>
          <div className="stat-v sm"><span className={`pill ${stateCls}`} style={{ fontSize: 13 }}>{stateText}</span></div>
          <div className="hint">old after {nfmt(b.staleAfterHours)} hours · {b.state === "unknown" ? "unknown, not “no backup”" : "from files found"}</div></div>
        <div className="kpi"><div className="k">Newest backup</div>
          <div className="stat-v sm">{b.latest ? `${agoOf(b.latest.at)} ago` : "None found"}</div>
          <div className="hint">{b.latest ? `${when(b.latest.at)} Dhaka · ${bytes(b.latest.bytes)}${num(b.latest.bytes) < 1024 ? " — under 1 KB, likely an error; check it" : ""}` : "run script below"}</div></div>
        <div className="kpi"><div className="k">Files</div><div className="stat-v">{nfmt(b.count)}</div>
          <div className="hint">keep: daily 14 · weekly 8 · monthly 6</div></div>
        <div className="kpi"><div className="k">Request waiting</div>
          <div className="stat-v sm">{b.pendingRequest ? label(b.pendingRequest.status) : "None"}</div>
          <div className="hint">{b.pendingRequest ? `asked ${when(b.pendingRequest.createdAt)} Dhaka — queued means requested, not done` : "one at a time"}</div></div>
      </div>
      <p className="sub small mono" style={{ marginTop: 10, overflowWrap: "anywhere" }}>{b.dir}</p>

      <div className="cols cols-1-1">
        <section className="card" aria-label="Request a backup">
          <div className="panel-head"><h3>Back up now</h3><span className="sub">asks the host</span></div>
          <p className="sub" style={{ fontSize: 14, lineHeight: 1.75 }}>
            The API never shells out. This queues a request;
            {" "}<code>scripts/backup-consumer.sh</code> on the host does the real backup.
          </p>
          {!confirming
            ? <button className="btn primary no-print" disabled={!!busy || !!b.pendingRequest}
                onClick={() => setConfirming(true)}>
                {b.pendingRequest ? "A request is already open" : "Request a backup"}</button>
            : <div className="form" style={{ marginTop: 4 }}>
                <label className="field">Why? <span className="sub" style={{ fontWeight: 400 }}>(optional)</span>
                  <input className="input" value={why} placeholder="Before update / pilot"
                    onChange={e => setWhy(e.target.value)} /></label>
                <div className="row">
                  <button className="btn primary" disabled={!!busy} onClick={async () => {
                    setBusy("req"); setErr("");
                    const r = await post("/api/ops/actions/backup-request", why.trim() ? { note: why.trim() } : {});
                    setBusy(""); setConfirming(false);
                    if (r.ok) { setNote(r.data.alreadyQueued
                      ? "Already queued — nothing doubled."
                      : `Queued. ${r.data.note} Not a new backup until host says done.`); setWhy(""); load(); }
                    else setErr(r.error);
                  }}>{busy === "req" ? "Queueing…" : "Yes, queue it"}</button>
                  <button className="btn quiet" onClick={() => setConfirming(false)}>Not now</button>
                </div>
              </div>}
          <h4 style={{ marginTop: 20 }}>Jobs</h4>
          {arr(jobs?.jobs).length === 0
            ? <p className="sub" style={{ lineHeight: 1.7, margin: 0 }}>No jobs yet. {jobs?.note}</p>
            : <div className="list">{arr(jobs.jobs).map((j: any) => <div key={j.id}>
                <span className={`sev ${j.status === "failed" ? "critical" : j.status === "done" ? "low" : "warn"}`} aria-hidden="true" />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span className="li-t">{label(j.kind)}</span>{" "}
                  <span className={`pill ${j.status === "done" ? "ok" : j.status === "failed" ? "bad" : j.status === "cancelled" ? "" : "warn"}`}>{label(j.status)}</span>
                  <div className="li-m">asked {when(j.createdAt)} Dhaka by {label(j.requestedBy)}
                    {j.completedAt ? ` · finished ${when(j.completedAt)}` : ""}{j.note ? ` · ${j.note}` : ""}
                    {j.result && Object.keys(j.result).length ? ` · ${readable(j.result)}` : ""}</div>
                </span>
                {["queued", "running"].includes(j.status) && <button className="btn quiet no-print" disabled={!!busy} onClick={async () => {
                  if (!window.confirm("Cancel this backup request?")) return;
                  setBusy(j.id);
                  const r = await patch(`/api/ops/jobs/${j.id}`, { status: "cancelled", note: "cancelled by the owner in Ops" });
                  setBusy("");
                  if (r.ok) { setNote("Cancelled — kept in list. cancelled is a state, not an eraser."); load(); } else setErr(r.error);
                }}>Cancel</button>}
              </div>)}</div>}
          <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>{jobs?.note}</p>
        </section>

        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <section className="card" aria-label="Backup files">
            <div className="panel-head"><h3>Files</h3><span className="sub">newest first</span></div>
            {arr(b.files).length === 0
              ? <p className="sub" style={{ lineHeight: 1.75, margin: 0 }}>{b.state === "unknown"
                  ? "Cannot read backup folder. Unknown — check BACKUP_DIR."
                  : "None yet."}</p>
              : <div className="list">{arr(b.files).map((f: any) => <div key={f.file}>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span className="mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{f.file}</span>
                    <div className="li-m">{when(f.at)} Dhaka · {agoOf(f.at)} ago{num(f.bytes) === 0 ? " · zero bytes — not a backup" : ""}</div>
                  </span><span className="li-n">{f.human ?? bytes(f.bytes)}</span>
                </div>)}</div>}
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.7 }}>{b.note}</p>
          </section>

          {sched && <section className="card" aria-label="Backup schedule">
            <div className="panel-head"><h3>Schedule</h3><span className="sub">set here, runs on host</span></div>
            <form className="form" style={{ marginTop: 0 }} onSubmit={async e => {
              e.preventDefault(); setBusy("sched");
              const r = await patch("/api/ops/backup", { enabled: !!sched.enabled, time: sched.time,
                timezone: sched.timezone ?? "Asia/Dhaka", keepDays: num(sched.keepDays, 14) });
              setBusy("");
              if (r.ok) { setNote("Schedule saved. Host runs scripts/backup-scheduled.sh."); load(); }
              else setErr(r.error);
            }}>
              <div className="form2">
                <label className="field">Daily at (Dhaka)
                  <input className="input" type="time" value={sched.time ?? "03:30"}
                    onChange={e => setSched({ ...sched, time: e.target.value })} />
                  <small>05:00 Dhaka in production.</small></label>
                <label className="field">Keep days
                  <input className="input" inputMode="numeric" value={sched.keepDays ?? 14}
                    onChange={e => setSched({ ...sched, keepDays: Number(e.target.value) || 14 })} /></label>
              </div>
              <div className="row">
                <button type="button" className="switch" aria-pressed={!!sched.enabled}
                  onClick={() => setSched({ ...sched, enabled: !sched.enabled })}><i />{sched.enabled ? "Schedule on" : "Schedule off"}</button>
                <button className="btn primary" disabled={!!busy}>Save schedule</button>
              </div>
            </form>
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.7 }}>{old?.note}</p>
          </section>}
        </div>
      </div>

      <section className="card" style={{ marginTop: 12 }} aria-label="Restore, rehearsed">
        <div className="panel-head"><h3>Restore test</h3>
          <span className="sub">docs/DISASTER-RECOVERY.md</span></div>
        <div className="cols cols-1-1" style={{ marginTop: 0 }}>
          <div className="sub" style={{ fontSize: 14, lineHeight: 1.8 }}>
            <p><b style={{ color: "var(--text)" }}>Weekly:</b> newest backup restores to a test database. No <code>--live</code> flag.</p>
            <p><b style={{ color: "var(--text)" }}>Encrypt first.</b> Private key stays on your PC, not server.</p>
            <p><b style={{ color: "var(--text)" }}>Keep off server.</b> rclone/S3 + checksums. Under 1 KB refused.</p>
            <p style={{ margin: 0 }}><b style={{ color: "var(--text)" }}>The 30-minute recovery</b> is in the doc. Restore <code>.env</code> first, or keys won't decrypt.</p>
          </div>
          <div>
            <Cmd>{`bash scripts/backup-scheduled.sh --dry-run
bash scripts/backup-scheduled.sh          # cron, 05:00 Dhaka
bash scripts/restore-rehearsal.sh --newest # weekly, scratch DB only
bash scripts/export-everything.sh          # walk-away folder`}</Cmd>
            <p className="sub small" style={{ lineHeight: 1.7 }}>
              Live restore needs <code>--live --confirm</code>, backs up first. More in <button className="textbtn"
                onClick={() => go?.("deploy")}>Run for real</button> and the{" "}
              <a href="/help/backup-pc-vps-security">backup guide</a>.
            </p>
          </div>
        </div>
      </section>
    </>}
  </>;
}

/* ---------------------------- logs & audit ---------------------------- */
const ACTOR: Record<string, [string, string]> = {
  owner: ["You", "violet"], agent: ["Agent", "blue"], worker: ["Worker", ""],
  system: ["System", ""], autopilot: ["Autopilot", "warn"], prospect: ["Prospect", "ok"],
};
export function Logs() {
  const [source, setSource] = useState("all"); const [q, setQ] = useState("");
  const [logs, setLogs] = useState<any>(undefined); const [log, setLog] = useState<any>(null);
  const [errors, setErrors] = useState<any>(null);
  const [aq, setAq] = useState(""); const [actor, setActor] = useState("");
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const loadLogs = useCallback(async (src = source, qq = q) => {
    const p = new URLSearchParams({ source: src, limit: "80", ...(qq ? { q: qq } : {}) });
    const r = await api(`/api/ops/logs?${p}`);
    if (r.ok) { setLogs(r.data); setErr(""); } else { setLogs(null); setErr(r.error); }
  }, [source, q]);
  const loadAudit = useCallback(async (qq = aq, a = actor) => {
    const p = new URLSearchParams({ limit: "60", ...(qq ? { q: qq } : {}), ...(a ? { actor: a } : {}) });
    const r = await api(`/api/ops/audit-log?${p}`); if (r.ok) setLog(r.data);
  }, [aq, actor]);
  const loadErrors = useCallback(async () => {
    const r = await api("/api/ops/errors"); if (r.ok) setErrors(r.data);
  }, []);
  useEffect(() => { loadLogs("all", ""); loadAudit("", ""); loadErrors(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = arr(errors?.errors).filter((e: any) => !e.resolvedAt);

  return <>
    <h3 style={{ margin: 0 }}>Logs</h3>
    <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.7, fontSize: 14, maxWidth: 860 }}>
      Secrets redacted. Dead letters show <b style={{ color: "var(--text)" }}>keys</b> only. Host logs: <code>docker compose logs</code>.
    </p>
    <ErrBox error={err} onRetry={() => loadLogs()} /><Note>{note}</Note>
    <form className="row no-print" style={{ margin: "16px 0 12px" }} onSubmit={e => { e.preventDefault(); loadLogs(); }}>
      <span className="seg" role="group" aria-label="Log source">
        {[["all", "All"], ["errors", "Errors"], ["actions", "Actions"], ["events", "Events"], ["dead_letters", "Dead letters"]]
          .map(([v, t]) => <button type="button" key={v} aria-pressed={source === v}
            onClick={() => { setSource(v); loadLogs(v, q); }}>{t}</button>)}
      </span>
      <input className="input" style={{ maxWidth: 300 }} placeholder="Filter…"
        value={q} onChange={e => setQ(e.target.value)} aria-label="Filter logs" />
      <button className="btn">Filter</button>
      {(q || source !== "all") && <button type="button" className="btn quiet"
        onClick={() => { setQ(""); setSource("all"); loadLogs("all", ""); }}>Clear</button>}
    </form>
    {logs === undefined && <Loading what="logs" />}
    {logs && <section className="card" aria-label="Logs" style={{ padding: 0, overflow: "hidden" }}>
      {arr(logs.logs).length === 0
        ? <p className="sub" style={{ margin: 0, padding: 20, lineHeight: 1.75 }}>Nothing matches. If API is dead: <code>docker compose logs api worker</code>.</p>
        : <div className="tablewrap" style={{ border: 0 }}><table>
            <thead><tr><th>When (Dhaka)</th><th>Level</th><th>Source</th><th>What</th><th>Detail</th></tr></thead>
            <tbody>{arr(logs.logs).map((l: any, i: number) => <tr key={i}>
              <td className="sub small" style={{ whiteSpace: "nowrap" }}>{when(l.at)}</td>
              <td><SevPill s={l.level === "error" ? "error" : l.level} /></td>
              <td className="sub small">{label(l.source)}{l.actor ? <div className="li-m">{(ACTOR[String(l.actor)] ?? [label(l.actor)])[0]}</div> : null}</td>
              <td style={{ maxWidth: 340 }}><span className="li-t" style={{ overflowWrap: "anywhere" }}>
                  {l.message && l.message !== l.type ? l.message : label(l.type)}</span>
                <div className="li-m mono" style={{ fontSize: 11 }}>{l.type}</div></td>
              <td className="logmsg sub" style={{ maxWidth: 420 }}>
                {l.data && Object.keys(l.data).length ? readable(l.data).slice(0, 280) : ""}</td>
            </tr>)}</tbody></table></div>}
    </section>}
    {logs?.note && <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7, maxWidth: 900 }}>{logs.note}</p>}

    <div className="cols cols-2-1" style={{ marginTop: 20 }}>
      <section className="card" aria-label="Audit log">
        <div className="panel-head"><h3>Audit log</h3><span className="sub">nobody edits history</span></div>
        <form className="row no-print" style={{ marginBottom: 12 }} onSubmit={e => { e.preventDefault(); loadAudit(); }}>
          <input className="input" style={{ maxWidth: 280 }} placeholder="Search…"
            value={aq} onChange={e => setAq(e.target.value)} aria-label="Search audit log" />
          <select className="input" style={{ width: 160 }} value={actor} aria-label="Actor"
            onChange={e => { setActor(e.target.value); loadAudit(aq, e.target.value); }}>
            <option value="">Everyone</option>
            {Object.keys(ACTOR).map(x => <option key={x} value={x}>{ACTOR[x][0]}</option>)}
          </select>
          <button className="btn">Search</button>
          {(aq || actor) && <button type="button" className="btn quiet"
            onClick={() => { setAq(""); setActor(""); loadAudit("", ""); }}>Clear</button>}
        </form>
        {!log ? <Loading what="the record" /> : arr(log.entries).length === 0
          ? <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}>Nothing matches.</p>
          : <div className="tablewrap"><table>
              <thead><tr><th>When (Dhaka)</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
              <tbody>{arr(log.entries).slice(0, 30).map((e: any, i: number) => {
                const [who, cls] = ACTOR[String(e.actor)] ?? [label(e.actor), ""];
                const detail = readable(Object.fromEntries(Object.entries(e.data ?? {})
                  .filter(([k]) => !/secret|token|password|key|hash|credential/i.test(k))));
                return <tr key={i}>
                  <td className="sub small" style={{ whiteSpace: "nowrap" }}>{when(e.at)}</td>
                  <td><span className={`pill ${cls}`}>{who}</span></td>
                  <td><span className="li-t">{label(e.action)}</span>
                    <div className="li-m mono" style={{ fontSize: 11 }}>{e.action}{e.entityType ? ` · ${e.entityType}` : ""}</div></td>
                  <td className="sub small" style={{ maxWidth: 380 }}>{detail === "—" ? "" : detail.slice(0, 200)}</td>
                </tr>; })}</tbody></table></div>}
        {log?.note && <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>{log.note}</p>}
      </section>

      <section className="card" aria-label="Errors">
        <div className="panel-head"><h3>Errors</h3>
          <span className="sub">{nfmt(open.length)} open · {nfmt(arr(errors?.errors).length - open.length)} resolved</span></div>
        {arr(errors?.errors).length === 0
          ? <p className="sub" style={{ margin: 0, lineHeight: 1.75 }}>None recorded. Secrets redacted.</p>
          : arr(errors.errors).slice(0, 10).map((e: any) => <div className="check" key={e.id}>
              <span className={`sev ${e.resolvedAt ? "low" : "high"}`} aria-hidden="true" />
              <span style={{ minWidth: 0, flex: 1 }}>
                <span className="li-t" style={{ overflowWrap: "anywhere" }}>{e.message}</span>{" "}
                <span className="pill">{label(e.source)}</span>
                {e.resolvedAt && <span className="pill ok">Resolved</span>}
                <div className="li-m">{when(e.createdAt)} Dhaka{e.path ? ` · ${e.path}` : ""}{e.code ? ` · ${e.code}` : ""}
                  {/smoke|demo/i.test(`${e.source} ${e.message}`) ? " · smoke test row" : ""}</div>
              </span>
              {!e.resolvedAt && <button className="btn quiet no-print" disabled={!!busy} onClick={async () => {
                setBusy(e.id); const r = await patch(`/api/ops/errors/${e.id}/resolve`, {}); setBusy("");
                if (r.ok) { setNote("Resolved. Row stays."); loadErrors(); }
                else setErr(r.error); }}>Resolve</button>}
            </div>)}
        <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>{errors?.note}</p>
      </section>
    </div>
  </>;
}

/* ----------------------------- security ----------------------------- */
export function Security({ overview }: any) {
  const [s, setS] = useState<any>(undefined); const [cert, setCert] = useState<any>(null);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const r = await api("/api/ops/security");
    if (r.ok) { setS(r.data); setErr(""); } else { setS(null); setErr(r.error); }
  }, []);
  useEffect(() => { load(); setCert(overview?.certificate ?? null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const two = arr(s?.controls).find((c: any) => c.id === "2fa");
  const cookie = arr(s?.controls).find((c: any) => c.id === "cookie");
  const [certText, certCls] = CERT[String(cert?.state)] ?? [label(cert?.state), ""];

  return <>
    <h3 style={{ margin: 0 }}>Security</h3>
    <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.7, fontSize: 14, maxWidth: 860 }}>
      {s?.note ?? "Real checks. Warnings matter more when public."}
    </p>
    <ErrBox error={err} onRetry={load} />
    {s === undefined && <Loading what="security" />}
    {s && <>
      {two?.state !== "on" && <section className="card" style={{ marginTop: 16, borderLeft: "4px solid #DC8A03" }} aria-label="Two-factor before public">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <span style={{ minWidth: 0, flex: 1, maxWidth: 820 }}>
            <b style={{ fontSize: 16 }}>2FA is off. Fine on loopback — not fine the day this gets a public URL.</b>
            <p className="sub" style={{ margin: "7px 0 0", lineHeight: 1.75, fontSize: 14 }}>
              Turn on before public URL. Protects do-not-email list and mailbox keys.
            </p>
          </span>
          <a className="btn primary" href="/settings#security" style={{ flex: "none" }}>Settings → Security</a>
        </div>
      </section>}

      <div className="cols cols-1-1">
        <section className="card" aria-label="Warnings">
          <div className="panel-head"><h3>Warnings</h3>
            <span className="sub">{s.public ? `public${s.https ? " over HTTPS" : " — and not HTTPS"}` : "not public"}</span></div>
          {arr(s.warnings).length === 0
            ? <p className="sub" style={{ margin: 0, lineHeight: 1.8 }}>
                None{s.demo ? " — demo is local only. Not a pentest." : "."}
              </p>
            : arr(s.warnings).map((w: any) => <div className="alertrow" key={w.id}>
                <span className={`sev ${w.severity === "warning" ? "warn" : w.severity}`} aria-hidden="true" />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span className="row" style={{ gap: 7 }}><b>{w.message}</b><SevPill s={w.severity} />
                    <span className="mono sub" style={{ fontSize: 11 }}>{w.id}</span></span>
                  {w.fix && <div className="runbook"><b>Fix.</b> {w.fix}</div>}
                </span>
              </div>)}
          <h4 style={{ marginTop: 20 }}>Environment</h4>
          <dl className="kv compact">
            <dt>Install</dt><dd>{INSTALL[String(s.install?.kind)] ?? label(s.install?.kind)}{s.install?.inDocker ? " · in Docker" : ""}</dd>
            <dt>Mode</dt><dd>{label(s.sendingMode)}{s.demo ? " — Mailpit only" : ""}</dd>
            <dt>Public URL</dt><dd>{s.environment?.publicUrl ?? <NM>None — local only</NM>}</dd>
            <dt>API binds</dt><dd className="mono" style={{ fontSize: 13 }}>{s.environment?.apiHost ?? "not reported"}</dd>
            <dt>Login required</dt><dd>{s.environment?.authRequired ? "Yes" : "NO — fix first"}</dd>
            <dt>App secret</dt><dd>{s.environment?.appSecretSet ? "Set (never shown)" : "Not set — needed"}</dd>
            <dt>Backup dir configured</dt><dd>{s.environment?.backupDirConfigured ? "Yes" : "No — default folder"}</dd>
            <dt>Node environment</dt><dd>{label(s.environment?.nodeEnv)}</dd>
          </dl>
          <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>{s.environment?.note} {s.install?.note}</p>
        </section>

        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <section className="card" aria-label="Certificate">
            <div className="panel-head"><h3>TLS certificate</h3>
              <span className={`pill ${certCls}`}>{certText}</span>
              <button className="btn quiet no-print" style={{ marginLeft: "auto" }} disabled={!!busy} onClick={async () => {
                setBusy("cert");
                const r = await api("/api/ops/certificate?fresh=1"); setBusy("");
                if (r.ok) setCert(r.data); else setErr(r.error);
              }}>{busy === "cert" ? "Checking…" : "Check again"}</button></div>
            {cert && <>
              {has(cert.daysLeft)
                ? <div className="bigcount">{nfmt(cert.daysLeft)} <span className="sub" style={{ fontSize: 14, fontWeight: 400 }}>days left{cert.host ? ` · ${cert.host}` : ""}</span></div>
                : <p style={{ margin: 0 }}><NM>{cert.state === "unavailable_demo" ? "Not measured — demo makes no network call" : "Not measured"}</NM></p>}
              <dl className="kv compact">
                {cert.validTo && <><dt>Valid to</dt><dd>{when(cert.validTo)} Dhaka</dd></>}
                {cert.issuer && <><dt>Issuer</dt><dd>{cert.issuer}</dd></>}
                {cert.subject && <><dt>Subject</dt><dd>{cert.subject}</dd></>}
                {cert.chainAuthorized !== undefined && cert.chainAuthorized !== null &&
                  <><dt>Chain</dt><dd>{cert.chainAuthorized ? "Authorised" : "NOT authorised"}</dd></>}
                {cert.untestedLive && <><dt>Proof</dt><dd>Untested live</dd></>}
              </dl>
              <p className="sub small" style={{ marginTop: 10, lineHeight: 1.75 }}>{cert.note} Caddy renews it. This catches failures.</p>
            </>}
          </section>

          <section className="card" aria-label="Rate limits and audit retention">
            <div className="panel-head"><h3>Rate limits</h3><span className="sub"></span></div>
            <dl className="kv compact">
              <dt>Global</dt><dd>{nfmt(s.rateLimits?.globalPerMinutePerIp)} requests/min/IP</dd>
              <dt>Auth, public, booking</dt><dd>{nfmt(s.rateLimits?.authPublicBookingPerMinute)}/min</dd>
              <dt>Login lockout</dt><dd>{s.rateLimits?.loginLockout}</dd>
              <dt>Agent chat</dt><dd>{label(s.rateLimits?.agentChat)}</dd>
              <dt>Session cookie</dt><dd>{cookie?.state === "loopback_http"
                ? "HttpOnly, SameSite=Lax; Secure needs HTTPS"
                : label(cookie?.state)}</dd>
            </dl>
            <p className="sub small" style={{ marginTop: 10, lineHeight: 1.75 }}>{s.rateLimits?.note}</p>
            <h4 style={{ marginTop: 18 }}>Audit retention</h4>
            <p className="sub" style={{ fontSize: 14, lineHeight: 1.8, margin: 0 }}>
              {nfmt(s.auditRetention?.days)} days on paper, <b style={{ color: "var(--text)" }}>never prunable</b>.{" "}
              {s.auditRetention?.note}
            </p>
          </section>
        </div>
      </div>

      <section className="card" style={{ marginTop: 12 }} aria-label="Controls">
        <div className="panel-head"><h3>Controls</h3><span className="sub">real code, tested</span></div>
        <div className="svcgrid" style={{ marginTop: 0 }}>
          {arr(s.controls).map((c: any) => <div className="svc" key={c.id} style={{ boxShadow: "none" }}>
            <div className="hd"><span className={`pill ${c.state === "on" ? "ok" : c.state === "off" && c.id === "2fa" ? "warn" : ""}`}>{label(c.state)}</span>
              <span className="mono" style={{ fontSize: 11 }}>{c.id}</span></div>
            <div className="facts" style={{ fontSize: 13, color: "var(--text)", marginTop: 8 }}>{c.label}</div>
            {c.id === "external_sending" && <div className="facts">Server decision, never a web toggle.</div>}
            {c.id === "2fa" && c.state !== "on" && <div className="facts"><a href="/settings#security">Turn on in Settings → Security</a> before public.</div>}
          </div>)}
        </div>
      </section>

      <section className="card" style={{ marginTop: 12 }} aria-label="Guardrails">
        <div className="panel-head"><h3>Guardrails</h3></div>
        <ul className="trace" style={{ marginTop: 0 }}>
          <li><b>Send gate last.</b> Do-not-email, caps, health, kill switch beat UI/agent/approvals.</li>
          <li><b>Exact text for money.</b> Edit voids approval + link.</li>
          <li><b>Tokens shown once.</b> Links hashed. <code>/health</code> shows ok/degraded only.</li>
          <li><b>Framing refused</b> except <code>/book</code> on example.com.</li>
          <li><b>example.com never sends cold email.</b></li>
          <li><b>No phone-home.</b> No analytics. Offline cache: page + logo only.</li>
        </ul>
      </section>
    </>}
  </>;
}

/* ---------------------- updates & maintenance ---------------------- */
export function Maintenance({ overview, refresh }: any) {
  const [weekly, setWeekly] = useState<any>(undefined);
  const [prune, setPrune] = useState<any>(null); const [restart, setRestart] = useState<any>(null);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  useEffect(() => { (async () => {
    const r = await api("/api/ops/reports/weekly"); setWeekly(r.ok ? r.data : null);
  })(); }, []);
  const v = overview?.version ?? {}, up = v.update ?? {}, rt = v.runtime ?? {};
  const worker = overview?.services?.worker ?? {};
  const would = prune?.wouldDelete ?? prune?.deleted ?? {};
  const total = Object.values(would).reduce((n: number, x: any) => n + num(x), 0);
  const UPDATE: Record<string, [string, string]> = {
    current: ["Current", "ok"], update_available: ["Update ready", "warn"],
    not_configured: ["No update marker", ""], unknown: ["Unknown", "warn"],
  };
  const [upText, upCls] = UPDATE[String(up.state)] ?? [label(up.state), ""];

  return <>
    <h3 style={{ margin: 0 }}>Updates</h3>
    <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.7, fontSize: 14, maxWidth: 860 }}>
      MailNex never phones home. Updates use a local marker only.
    </p>
    <ErrBox error={err} /><Note>{note}</Note>
    <div className="cols cols-1-1" style={{ marginTop: 16 }}>
      <section className="card" aria-label="Version">
        <div className="panel-head"><h3>{v.name ?? "MailNex"} {v.version}</h3>
          <span className={`pill ${upCls}`}>{upText}</span></div>
        <dl className="kv compact">
          <dt>Version from</dt><dd>{v.versionSource}</dd>
          <dt>Staged latest</dt><dd>{up.latest ?? <NM>None marked</NM>}{up.source ? ` · via ${up.source}` : ""}</dd>
          <dt>Runtime</dt><dd>Node {rt.node} · {rt.platform} · {nfmt(rt.cpus)} CPUs</dd>
          <dt>OS release</dt><dd className="mono" style={{ fontSize: 13 }}>{rt.osRelease}</dd>
          <dt>Clocks</dt><dd>Box {rt.timezone} · you {rt.operatorTimezone} — screens in Dhaka</dd>
          <dt>API up</dt><dd>{dur(overview?.uptime?.apiProcessSeconds)} · host {dur(overview?.uptime?.hostSeconds)}</dd>
        </dl>
        <p className="sub small" style={{ marginTop: 12, lineHeight: 1.75 }}>{up.note}</p>
        <Cmd>{`bash scripts/update.sh --from ~/mailnex-<version>.zip --dry-run
bash scripts/update.sh --from ~/mailnex-<version>.zip   # or --git
bash scripts/update.sh --rollback`}</Cmd>
        <p className="sub small" style={{ lineHeight: 1.75, margin: 0 }}>
          Backup first. Secrets zip refused. <code>.env</code> kept. Auto-rollback code, <b style={{ color: "var(--text)" }}>not</b> database. Update Friday Dhaka.
        </p>
      </section>

      <section className="card" aria-label="Dependencies">
        <div className="panel-head"><h3>Built on</h3><span className="sub">from disk</span></div>
        <div className="list">
          {arr(v.dependencies).map((d: any) => <div key={d.name}>
            <span style={{ minWidth: 0, flex: 1 }}><span className="li-t mono" style={{ fontSize: 13 }}>{d.name}</span>
              {d.note && <div className="li-m">{d.note}</div>}</span>
            <span className="li-n">{d.version ?? "not measured"}</span>
          </div>)}
        </div>
        <p className="sub small" style={{ marginTop: 12, lineHeight: 1.75 }}>{v.note}</p>
      </section>
    </div>

    <section className="card" style={{ marginTop: 12 }} aria-label="Weekly ops report">
      <div className="panel-head"><h3>Weekly ops report</h3>
        <span className="sub">real rows · in-app only</span>
        <span className="row no-print" style={{ marginLeft: "auto" }}>
          <button className="btn" disabled={!!busy} onClick={async () => {
            setBusy("weekly");
            const r = await post("/api/ops/reports/weekly", weekly?.report ? { force: true } : {});
            setBusy("");
            if (r.ok) { setWeekly({ report: r.data.report, note: r.data.note }); setNote(r.data.fresh === false ? "Already exists; showing it." : "Written. Nothing emailed."); }
            else setErr(r.error);
          }}>{busy === "weekly" ? "Writing…" : weekly?.report ? "Regenerate" : "Write report"}</button>
          <button className="btn quiet" onClick={() => window.print()}>Print</button>
        </span></div>
      {weekly === undefined ? <Loading what="the weekly report" />
        : weekly?.report
          ? <><div className="letter" style={{ marginTop: 0 }}>
                <b>{weekly.report.title}</b>
                <p className="pre sub" style={{ margin: "10px 0 0", fontSize: 14 }}>{weekly.report.body}</p>
              </div>
              <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>
                {weekly.report.data?.note ?? weekly.note} Next in a week.</p></>
          : <p className="sub" style={{ margin: 0, lineHeight: 1.8, maxWidth: 760 }}>
              {weekly?.note ?? "No weekly report yet."} Disk, memory, errors, backups, alerts.</p>}
    </section>

    <div className="cols cols-3">
      <section className="card" aria-label="Clean old rows">
        <div className="panel-head"><h3>Prune old ops rows</h3></div>
        <p className="sub" style={{ fontSize: 14, lineHeight: 1.75 }}>
          Old snapshots/errors/alerts only. Never audit, do-not-email, messages, bookings, invoices.
        </p>
        {!prune
          ? <button className="btn no-print" disabled={!!busy} onClick={async () => {
              setBusy("prune"); const r = await post("/api/ops/actions/prune", {}); setBusy("");
              if (r.ok) setPrune(r.data); else setErr(r.error);
            }}>{busy === "prune" ? "Counting…" : "Dry run — count first"}</button>
          : <>
              <dl className="kv compact">
                {Object.entries(would).map(([k, x]: any) => <React.Fragment key={k}>
                  <dt>{label(k)}</dt><dd>{nfmt(x)} row{num(x) === 1 ? "" : "s"}</dd></React.Fragment>)}
                <dt>Audit trail</dt><dd><b>Never prunable</b></dd>
              </dl>
              <p className="sub small" style={{ marginTop: 10, lineHeight: 1.75 }}>{prune.note}</p>
              {prune.dryRun
                ? <div className="row no-print" style={{ marginTop: 10 }}>
                    <button className="btn primary" disabled={!!busy || total === 0} onClick={async () => {
                      setBusy("prune2");
                      const r = await post("/api/ops/actions/prune", { confirm: true }); setBusy("");
                      if (r.ok) { setPrune(r.data); setNote("Cleaned. Audit untouched."); refresh?.(); }
                      else setErr(r.error);
                    }}>{total === 0 ? "Nothing old enough to prune" : `Delete ${nfmt(total)} aged rows`}</button>
                    <button className="btn quiet" onClick={() => setPrune(null)}>Leave it</button>
                  </div>
                : <p className="sub small" style={{ marginTop: 8 }}>Done.</p>}
              {arr(prune.plan?.neverPruned).length > 0 &&
                <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>Never pruned: {arr(prune.plan.neverPruned).join(", ")}.</p>}
            </>}
      </section>

      <section className="card" aria-label="Restart the worker">
        <div className="panel-head"><h3>Restart the worker</h3>
          <span className={`pill ${worker.supervised ? "ok" : "warn"}`}>{worker.supervised ? "Supervised" : "Not supervised"}</span></div>
        <p className="sub" style={{ fontSize: 14, lineHeight: 1.75 }}>
          Heartbeat {has(worker.heartbeatAgeSeconds) ? `${dur(worker.heartbeatAgeSeconds)} old` : "not measured"}
          {worker.stale ? " — stale" : ""}. {worker.supervised
            ? "Supervisor will restart it. Proof: heartbeat resets."
            : "No supervisor — won't stop it. You'll get host command."}
        </p>
        {!confirmRestart && !restart &&
          <button className="btn no-print" onClick={() => setConfirmRestart(true)}>Restart worker…</button>}
        {confirmRestart && !restart && <div className="row no-print">
          <button className="btn primary" disabled={!!busy} onClick={async () => {
            setBusy("restart");
            const r = await post("/api/ops/actions/restart-worker", { confirm: true }); setBusy("");
            setConfirmRestart(false);
            if (r.ok) { setRestart(r.data); if (r.data.signalled) setTimeout(() => refresh?.(), 18000); }
            else setErr(r.error);
          }}>{busy === "restart" ? "Asking…" : worker.supervised ? "Yes — restart" : "Yes — show me how"}</button>
          <button className="btn quiet" onClick={() => setConfirmRestart(false)}>Not now</button>
        </div>}
        {restart && <>
          <p className="sub" style={{ fontSize: 14, lineHeight: 1.8, margin: 0 }}>
            <b style={{ color: "var(--text)" }}>{restart.signalled ? "Signalled — not yet restarted."
              : restart.available ? "Available." : "Not available from here, on purpose."}</b> {restart.note}
          </p>
          {restart.manual && <Cmd>{String(restart.manual)}</Cmd>}
          {restart.signalled && <p className="sub small" style={{ lineHeight: 1.75 }}>
            Worker exits in ~15s; supervisor returns it.</p>}
          <button className="btn quiet no-print" onClick={() => { setRestart(null); refresh?.(); }}>Check now</button>
        </>}
      </section>

      <section className="card" aria-label="Support bundle">
        <div className="panel-head"><h3>Redacted support bundle</h3></div>
        <p className="sub" style={{ fontSize: 14, lineHeight: 1.8 }}>
          JSON with <b style={{ color: "var(--text)" }}>no secrets, prospects, email bodies, tokens</b>. Read it first.
        </p>
        <a className="btn primary no-print" href="/api/ops/export?download=1" download>Download</a>
        <p className="sub small" style={{ marginTop: 12, lineHeight: 1.75 }}>
          Login-only, fresh, demo named{overview?.demo ? " — this is demo" : ""}. Full export: <code>scripts/export-everything.sh</code>.
        </p>
      </section>
    </div>
  </>;
}
