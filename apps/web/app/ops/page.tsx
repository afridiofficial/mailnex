"use client";
// Ops — the box, honestly. One bounded private call (/api/ops/overview)
// behind the login; the public /health says ok-or-degraded and nothing
// else, and no UI code reads services or mode from it. Verdict first, worst
// alert first, unmeasured named, then dense facts. Tabs lazy-load their own
// endpoints so the overview stays one call.
import { useCallback, useEffect, useState } from "react";
import { api, arr, has, label, nfmt, num, when, Shell, Loading, ErrBox } from "../ui";
import { AlertRow, BACKUP_STATE, CERT, INSTALL, InfoGroup, Meter, NM, Unmeasured,
  agoOf, bytes, dur, pct1, worstFirst } from "./parts";
import { Alerts, Monitoring } from "./monitor";
import { Backups, Logs, Maintenance, Security } from "./care";
import { Deploy } from "./deploy";

const TABS: [string, string][] = [
  ["overview", "Overview"], ["monitoring", "Monitoring"], ["alerts", "Alerts"],
  ["backups", "Backups"], ["logs", "Logs & audit"], ["security", "Security"],
  ["updates", "Updates"], ["deploy", "Run for real"],
];

const Svc = ({ name, state, cls, big, children, tone }: any) => (
  <div className={`svc ${tone ?? ""}`}>
    <div className="hd">{name}<span className={`pill ${cls ?? ""}`} style={{ marginLeft: "auto" }}>{state}</span></div>
    <div className="big">{big}</div>
    <div className="facts">{children}</div>
  </div>
);

export default function Ops() {
  const [o, setO] = useState<any>(undefined);
  const [err, setErr] = useState(""); const [tab, setTab] = useState("overview");
  const load = useCallback(async () => {
    const r = await api("/api/ops/overview");
    if (r.ok) { setO(r.data); setErr(""); } else { setO(null); setErr(r.error); }
  }, []);
  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.replace("#", "");
      if (TABS.some(([id]) => id === h)) setTab(h);
    };
    fromHash(); load();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [load]);
  const go = (id: string) => {
    setTab(id);
    window.history.replaceState(null, "", id === "overview" ? "/ops" : `/ops#${id}`);
    window.scrollTo({ top: 0 });
  };

  const firing = worstFirst(arr(o?.alerts?.firingNow));
  const crit = firing.filter((a: any) => a.severity === "critical");
  const warn = firing.filter((a: any) => a.severity === "warning");
  const info = firing.filter((a: any) => a.severity === "info");
  const s = o?.services ?? {}, host = o?.host ?? {}, cfg = o?.config ?? {};
  const db = s.database ?? {}, worker = s.worker ?? {}, disk = host.disk, mem = host.memory ?? {};
  const sending = o?.sending ?? {}, bounce = sending.bounce ?? {};
  const [backupText, backupCls] = BACKUP_STATE[String(o?.backup?.state)] ?? [label(o?.backup?.state), ""];
  const [certText, certCls] = CERT[String(o?.certificate?.state)] ?? [label(o?.certificate?.state), ""];
  const disconnected = arr(sending.disconnected);
  const probes = disconnected.filter((m: any) => /probe|example\.com|\.test/i.test(String(m.email))).length;

  const verdict = !o ? ""
    : crit.length ? `${crit.length} critical — act now.`
    : warn.length ? `Running, ${warn.length} warning(s).`
    : "Boring, which is the goal.";
  const verdictSub = !o ? "" : [
    crit[0]?.title ?? warn[0]?.title ?? null,
    info.length ? `${nfmt(info.length)} info notes` : null,
    arr(o.alerts?.unmeasured).length ? `${nfmt(arr(o.alerts.unmeasured).length)} rules not measured` : null,
    o.demo ? "demo box, Mailpit only" : null,
  ].filter(Boolean).join(" · ");

  return <Shell active="/ops" title="Ops"
    sub="Box health, backups, audit. Never phones home.">
    <div className="opstabs no-print" role="tablist" aria-label="Ops sections">
      {TABS.map(([id, t]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => go(id)}>
        {t}
        {id === "alerts" && o && (crit.length + warn.length) > 0 &&
          <span className={`n ${crit.length ? "bad" : "warn"}`}>{nfmt(crit.length + warn.length)}</span>}
        {id === "backups" && o && o.backup?.state !== "ok" && <span className="n warn">{label(o.backup?.state)}</span>}
        {id === "security" && arr(o?.security?.warnings).length > 0 &&
          <span className="n bad">{nfmt(arr(o.security.warnings).length)}</span>}
      </button>)}
    </div>
    <ErrBox error={err} onRetry={load} />
    {o === undefined && <Loading what="box" />}
    {o && tab !== "overview" && <>
      {tab === "monitoring" && <Monitoring overview={o} refresh={load} />}
      {tab === "alerts" && <Alerts overview={o} refresh={load} />}
      {tab === "backups" && <Backups go={go} />}
      {tab === "logs" && <Logs />}
      {tab === "security" && <Security overview={o} />}
      {tab === "updates" && <Maintenance overview={o} refresh={load} />}
      {tab === "deploy" && <Deploy overview={o} />}
    </>}
    {o && tab === "overview" && <>
      <section className={`card verdict-card ${o.state}`} aria-label="Box verdict">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <span style={{ minWidth: 0, flex: 1 }}>
            <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Checked {when(o.at)} Dhaka</p>
            <div className="verdict-line">{verdict}{verdictSub && <> <span className="sub">{verdictSub}.</span></>}</div>
            <div className="chips" style={{ marginTop: 13 }}>
              <span className="pill violet">MailNex {o.version?.version}</span>
              <span className={`pill ${o.demo ? "warn" : "ok"}`}>{o.demo ? "Demo · sending off" : sending.externalSendingEnabled ? "Sending on" : `${label(o.sendingMode)} · sending off`}</span>
              <span className="pill">{INSTALL[String(o.install?.kind)] ?? label(o.install?.kind)}{o.install?.inDocker ? " · Docker" : ""}</span>
              <span className="pill">API up {dur(o.uptime?.apiProcessSeconds)}</span>
              <span className="pill">Host up {dur(o.uptime?.hostSeconds)}</span>
              {sending.killSwitchPaused && <span className="pill bad">Kill switch on — nothing sends</span>}
              {o.version?.update?.state === "update_available" &&
                <button className="pill warn" style={{ cursor: "pointer", font: "inherit", fontSize: 12 }} onClick={() => go("updates")}>
                  {o.version.update.latest} ready</button>}
            </div>
          </span>
          <span className="row no-print" style={{ flex: "none" }}>
            <button className="btn" onClick={load}>Check again</button>
            <a className="btn quiet" href="/agent">Ask agent</a>
          </span>
        </div>
        {(crit.length + warn.length + info.length) > 0 || arr(o.alerts?.unmeasured).length > 0
          ? <div style={{ borderTop: "1px solid var(--line)", marginTop: 16, paddingTop: 4 }}>
              {[...crit, ...warn].map((a: any, i: number) => <AlertRow key={a.fingerprint ?? i} a={a} />)}
              <InfoGroup rows={firing} />
              <Unmeasured rows={o.alerts?.unmeasured} />
              <p className="sub small" style={{ marginTop: 12, lineHeight: 1.7 }}>
                {nfmt(o.alerts?.storedActiveCount)} stored alerts —{" "}
                <button className="textbtn" onClick={() => go("alerts")}>
                  manage in Alerts</button>.
              </p>
            </div>
          : <p className="sub" style={{ margin: "14px 0 0", lineHeight: 1.8, maxWidth: 820 }}>
              All measurable, none firing.</p>}
      </section>

      <h3>Services</h3>
      <div className="svcgrid" style={{ marginTop: 0 }}>
        <Svc name="Database · Postgres" state={db.ok ? "Answering" : "DOWN"} cls={db.ok ? "ok" : "bad"}
          tone={db.ok ? "" : "down"} big={db.ok ? `${db.human ?? bytes(db.bytes)}` : "Unreachable"}>
          {db.ok ? <>Postgres {db.version} · {nfmt(db.leads)} prospects · {nfmt(db.messages)} messages ·{" "}
              {nfmt(db.liveSessions)} sessions.</>
             : <>{db.note ?? "Down. Check: pm2 logs mailnex-api"}</>}
        </Svc>
        <Svc name="Redis · Queues" state={s.redis?.ok ? "Answering" : "DOWN"} cls={s.redis?.ok ? "ok" : "bad"}
          tone={s.redis?.ok ? "" : "down"}
          big={has(s.queueWaitingTotal) ? `${nfmt(s.queueWaitingTotal)} waiting` : <NM>Not measured</NM>}>
          {s.redis?.ok
            ? "Queues + send slots."
            : "Down — sending stops."}
        </Svc>
        <Svc name="Worker" state={worker.stale ? "Stale" : has(worker.heartbeatAgeSeconds) ? "Beating" : "No heartbeat"}
          cls={worker.stale || !has(worker.heartbeatAgeSeconds) ? "bad" : "ok"}
          tone={worker.stale ? "down" : ""}
          big={has(worker.heartbeatAgeSeconds) ? `${dur(worker.heartbeatAgeSeconds)} ago` : <NM>Missing</NM>}>
          Stale after {nfmt(worker.staleAfterMinutes)} min · {worker.supervised ? "supervised" : "not supervised"}.
          {" "}{worker.note}
        </Svc>
        <Svc name="Dead letters" state={num(s.deadLetters?.last24h) ? "Needs eyes" : "Quiet"}
          cls={num(s.deadLetters?.last24h) ? "warn" : "ok"} tone={num(s.deadLetters?.last24h) ? "attn" : ""}
          big={`${nfmt(s.deadLetters?.last24h)} in 24h`}>
          {nfmt(s.deadLetters?.total)} ever. Failed jobs, stopped.
        </Svc>
        <Svc name="Outbox" state={num(s.outbox?.pending) ? "Pending" : "Drained"}
          cls={num(s.outbox?.pending) ? "warn" : "ok"} big={`${nfmt(s.outbox?.pending)} pending`}>
          {s.outbox?.oldestAt
            ? <>Oldest {when(s.outbox.oldestAt)} Dhaka. Stuck &gt;{nfmt(cfg.outboxStuckMinutes)} min = alert.</>
            : "All dispatched."}
        </Svc>
        <Svc name="Errors" state={num(o.errors?.unresolved) ? `${nfmt(o.errors.unresolved)} unresolved` : "None open"}
          cls={num(o.errors?.last1h) >= num(cfg.errorsPerHourWarn, 10) ? "bad" : num(o.errors?.unresolved) ? "warn" : "ok"}
          big={`${nfmt(o.errors?.last1h)} last hour`}>
          {nfmt(o.errors?.last24h)} in 24h. Spike line {nfmt(cfg.errorsPerHourWarn)}/h. Redacted.
        </Svc>
        {s.mailpit && <Svc name="Mailpit" state="Demo" cls="warn" big="Catching all">
          {s.mailpit.note}
        </Svc>}
        <Svc name="Snapshots" state={o.metrics?.lastSnapshotAt ? "Recording" : "None yet"}
          cls={o.metrics?.lastSnapshotAt ? "ok" : "warn"}
          big={o.metrics?.lastSnapshotAt ? `${agoOf(o.metrics.lastSnapshotAt)} ago` : <NM>Not started</NM>}>
          Every {nfmt(o.metrics?.intervalMinutes)} min, kept {nfmt(o.metrics?.retentionDays)}d.{" "}
          <button className="textbtn" onClick={() => go("monitoring")}>
            Graphs</button>.
        </Svc>
      </div>

      <div className="cols cols-2-1" style={{ marginTop: 12 }}>
        <section className="card" aria-label="Queues">
          <div className="panel-head"><h3>Queues</h3>
            <span className="sub">warn at {nfmt(cfg.queueWaitingWarn)}</span></div>
          <div className="tablewrap"><table style={{ minWidth: 480 }}>
            <thead><tr><th>Queue</th><th>Waiting</th><th>Active</th><th>Delayed</th><th>Failed</th><th>Completed</th></tr></thead>
            <tbody>{arr(s.queues).map((q: any) => <tr key={q.name}
              style={has(q.waiting) && num(q.waiting) >= num(cfg.queueWaitingWarn) ? { background: "var(--warn-bg)" } : undefined}>
              <td><span className="li-t">{label(q.name)}</span><div className="li-m mono" style={{ fontSize: 11 }}>{q.name}</div></td>
              <td>{has(q.waiting) ? <b>{nfmt(q.waiting)}</b> : <NM>Not measured</NM>}</td>
              <td>{has(q.active) ? nfmt(q.active) : "—"}</td>
              <td>{has(q.delayed) ? nfmt(q.delayed) : "—"}</td>
              <td style={num(q.failed) ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{has(q.failed) ? nfmt(q.failed) : "—"}</td>
              <td className="sub">{has(q.completed) ? nfmt(q.completed) : "—"}</td>
            </tr>)}</tbody></table></div>
          <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>
            Completed resets with Redis. Database is the record.
          </p>
        </section>

        <section className="card" aria-label="Host">
          <div className="panel-head"><h3>Host</h3><span className="sub">{host.host?.hostname} · {nfmt(host.host?.cpus)} CPUs</span></div>
          <b style={{ fontSize: 14 }}>Memory {pct1(mem.usedPercent) ?? "not measured"}</b>
          <Meter what="Memory" percent={mem.usedPercent} warnAt={cfg.memoryWarnPercent} />
          <p className="sub small" style={{ lineHeight: 1.7, margin: "6px 0 14px" }}>
            {mem.human?.free ?? bytes(mem.freeBytes)} free of {mem.human?.total ?? bytes(mem.totalBytes)}.
          </p>
          <b style={{ fontSize: 14 }}>Disk {disk ? pct1(disk.usedPercent) : "not measured"}</b>
          {disk ? <><Meter what="Disk" percent={disk.usedPercent} warnAt={cfg.diskWarnPercent}
              criticalAt={cfg.diskCriticalPercent} blue />
            <p className="sub small" style={{ lineHeight: 1.7, margin: "6px 0 0" }}>
              {disk.human?.free} free of {disk.human?.total}.</p></>
            : <p className="sub small" style={{ lineHeight: 1.7 }}><NM /></p>}
          <dl className="kv compact" style={{ marginTop: 14 }}>
            <dt>API</dt><dd>{host.process?.rssHuman ?? bytes(host.process?.rssBytes)} RSS · heap {bytes(host.process?.heapUsedBytes)} of {bytes(host.process?.heapTotalBytes)}</dd>
            <dt>Load</dt><dd>{arr(host.host?.loadAverage).map((x: any) => Number(x).toFixed(2)).join(" · ") || "not measured"} <span className="sub">(1 · 5 · 15 min)</span></dd>
            <dt>Started</dt><dd>{when(host.process?.startedAt)} Dhaka</dd>
          </dl>
        </section>
      </div>

      <div className="cols cols-3">
        <section className="card" aria-label="Sending health">
          <div className="panel-head"><h3>Sending</h3></div>
          <dl className="kv compact">
            <dt>External sending</dt><dd>{sending.externalSendingEnabled ? "On" : "Off"} <span className="sub">· env {sending.envFlag ? "on" : "off"} · profile {sending.profileFlag ? "on" : "off"}</span></dd>
            <dt>Kill switch</dt><dd>{sending.killSwitchPaused ? "Paused" : "Open"}</dd>
            <dt>Cold sent, 24h</dt><dd>{nfmt(sending.coldSent24h)}{o.demo ? " · Mailpit plumbing" : ""}</dd>
            <dt>Inbound, 24h</dt><dd>{nfmt(sending.inbound24h)}{o.demo ? " · simulated" : ""}</dd>
            <dt>Bounces</dt><dd>{bounce.measured && has(bounce.rate)
              ? <>{(Number(bounce.rate) <= 1 ? Number(bounce.rate) * 100 : Number(bounce.rate)).toFixed(1)}% · {nfmt(bounce.bounces24h)} of {nfmt(bounce.sent24h)} cold sends{bounce.spike ? " — SPIKE" : ""}</>
              : <NM>Not measured</NM>}</dd>
          </dl>
          <p className="sub small" style={{ marginTop: 10, lineHeight: 1.75 }}>{bounce.note}</p>
          <h4 style={{ marginTop: 16 }}>Mailboxes</h4>
          <p className="sub" style={{ fontSize: 14, lineHeight: 1.8, margin: 0 }}>
            {nfmt(arr(sending.mailboxes).length)} total · <b style={{ color: "var(--text)" }}>{nfmt(disconnected.length)} disconnected</b>{probes ? <> ({nfmt(probes)} demo)</> : null}. <a href="/mailboxes">Mailboxes</a>
          </p>
          {disconnected.length > 0 && <details className="fold">
            <summary>Disconnected</summary>
            <div className="list" style={{ marginTop: 8 }}>
              {disconnected.slice(0, 12).map((m: any) => <div key={m.email}>
                <span className="mono" style={{ fontSize: 12, overflowWrap: "anywhere", minWidth: 0, flex: 1 }}>{m.email}</span>
                <span className="pill">{label(m.provider)}</span></div>)}
            </div>
            {disconnected.length > 12 && <p className="sub small" style={{ marginTop: 8 }}>+{nfmt(disconnected.length - 12)} more in Mailboxes.</p>}
          </details>}
        </section>

        <section className="card" aria-label="Backup and certificate">
          <div className="panel-head"><h3>Backup</h3><span className={`pill ${backupCls}`}>{backupText}</span>
            <button className="btn quiet" style={{ marginLeft: "auto" }} onClick={() => go("backups")}>Open</button></div>
          <p className="sub" style={{ fontSize: 14, lineHeight: 1.8 }}>
            {o.backup?.latest
              ? <>Newest <b style={{ color: "var(--text)" }}>{agoOf(o.backup.latest.at)} ago</b> · {bytes(o.backup.latest.bytes)} ·{" "}
                  {nfmt(o.backup.count)} files · stale after {nfmt(o.backup.staleAfterHours)}h.{num(o.backup.latest.bytes) < 1024 ? " Under 1 KB — check it." : ""}</>
              : o.backup?.state === "unknown"
                ? "Unknown: can't read backup folder."
                : "No backup found. Fix before first prospect."}
            {o.backup?.pendingRequest ? " Request open (not done)." : ""}
          </p>
          <p className="sub small" style={{ lineHeight: 1.75 }}>A listing is not a restore proof. Weekly rehearsal is.</p>
          <div className="panel-head" style={{ marginTop: 20 }}><h3>Certificate</h3>
            <span className={`pill ${certCls}`}>{certText}</span></div>
          <p className="sub" style={{ fontSize: 14, lineHeight: 1.8, margin: 0 }}>
            {has(o.certificate?.daysLeft)
              ? <><b style={{ color: "var(--text)" }}>{nfmt(o.certificate.daysLeft)} days left</b>
                  {o.certificate.host ? ` for ${o.certificate.host}` : ""}. Auto-renews.</>
              : <><NM>Not measured</NM> — {o.certificate?.note}</>}
          </p>
        </section>

        <section className="card" aria-label="Security summary">
          <div className="panel-head"><h3>Security</h3>
            <span className={`pill ${arr(o.security?.warnings).length ? "bad" : ""}`}>
              {arr(o.security?.warnings).length ? `${nfmt(arr(o.security.warnings).length)} warnings` : o.security?.public ? "Public, no warnings" : "Not public"}</span>
            <button className="btn quiet" style={{ marginLeft: "auto" }} onClick={() => go("security")}>Open</button></div>
          {arr(o.security?.warnings).length
            ? arr(o.security.warnings).map((w: any) => <div className="check" key={w.id}>
                <span className={`sev ${w.severity === "warning" ? "warn" : w.severity}`} aria-hidden="true" />
                <span className="sub" style={{ fontSize: 14, lineHeight: 1.7 }}><b style={{ color: "var(--text)" }}>{w.message}</b></span>
              </div>)
            : <p className="sub" style={{ fontSize: 14, lineHeight: 1.8 }}>{o.security?.note}</p>}
          <div className="chips" style={{ marginTop: 12 }}>
            {arr(o.security?.controls).slice(0, 6).map((c: any) =>
              <span key={c.id} className={`pill ${c.state === "on" ? "ok" : c.id === "2fa" ? "warn" : ""}`} title={c.label}>
                {label(c.id)} · {label(c.state)}</span>)}
          </div>
          {arr(o.security?.controls).find((c: any) => c.id === "2fa")?.state !== "on" &&
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.75 }}>
              2FA is off. Fine locally, not public. <a href="/settings#security">Set up 2FA</a> before going public.</p>}
          <p className="sub small" style={{ marginTop: 12, lineHeight: 1.75 }}>
            Public <code>/health</code> says ok/degraded only. This page needs login.
          </p>
        </section>
      </div>

      <section className="card" style={{ marginTop: 12 }} aria-label="Next honest move">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <span style={{ minWidth: 0, flex: 1, maxWidth: 860 }}>
            <b style={{ fontSize: 16 }}>{o.demo ? "Box is fine. Proof is next." : "Boring box, good replies."}</b>
            <p className="sub" style={{ margin: "7px 0 0", lineHeight: 1.8, fontSize: 14 }}>
              {o.demo
                ? "Docker/VPS/TLS untested live. Next: mailboxes, domains, offer, list, small pilot."
                : "Weekly restore check + report. Spend hours on replies."}
            </p>
          </span>
          <span className="row no-print" style={{ flex: "none" }}>
            <button className="btn" onClick={() => go("deploy")}>Run for real</button>
            <a className="btn quiet" href="/pilot">Pilot</a>
          </span>
        </div>
      </section>
    </>}
  </Shell>;
}
