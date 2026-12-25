"use client";
// Ops → Monitoring (snapshot graphs) and Alerts (rules, thresholds, ack,
// channels). History starts when snapshots start; nothing here backfills,
// interpolates or smooths a gap into a curve.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, has, label, nfmt, num, when, Loading, ErrBox } from "../ui";
import { Note } from "../shared";
import { AlertRow, InfoGroup, Series, SevPill, Unmeasured, bytes, dur, worstFirst } from "./parts";

export function Monitoring({ overview, refresh }: any) {
  const [range, setRange] = useState("hours=24");
  const [m, setM] = useState<any>(undefined);
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const load = useCallback(async (r = range) => {
    const x = await api(`/api/ops/metrics?${r}&limit=1000`);
    if (x.ok) { setM(x.data); setErr(""); } else { setM(null); setErr(x.error); }
  }, [range]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const s = m?.series ?? {}, cfg = overview?.config ?? {};
  const count = (v: any) => has(v) ? nfmt(Math.round(Number(v))) : "—";
  const pc = (v: any) => has(v) ? `${Number(v).toFixed(0)}%` : "—";
  const thin = m && num(m.count) < 24;

  return <>
    <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
      <div style={{ maxWidth: 760 }}>
        <h3 style={{ margin: 0 }}>Over time</h3>
        <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.7, fontSize: 14 }}>
          Snapshot every {nfmt(overview?.metrics?.intervalMinutes ?? 15)} min, kept {nfmt(overview?.metrics?.retentionDays ?? 90)}d. Gaps = not measured.
        </p>
      </div>
      <span className="row no-print">
        <span className="seg" role="group" aria-label="Time range">
          {[["hours=24", "24 hours"], ["days=7", "7 days"], ["days=30", "30 days"]].map(([v, t]) =>
            <button key={v} aria-pressed={range === v} onClick={() => { setRange(v); load(v); }}>{t}</button>)}
        </span>
        <button className="btn primary" disabled={!!busy} onClick={async () => {
          setBusy("snap"); setErr("");
          const r = await post("/api/ops/metrics/snapshot", {}); setBusy("");
          if (r.ok) { setNote(`Snapshot taken now. State: ${label(r.data.state)}.`); load(); refresh?.(); }
          else setErr(r.error);
        }}>{busy === "snap" ? "Measuring…" : "Snapshot now"}</button>
      </span>
    </div>
    <ErrBox error={err} onRetry={() => load()} /><Note>{note}</Note>
    {m === undefined && <Loading what="history" />}
    {m && <>
      <p className="sub small" style={{ marginTop: 14, lineHeight: 1.7, maxWidth: 900 }}>
        <b style={{ color: "var(--text)" }}>{nfmt(m.count)} snapshot{num(m.count) === 1 ? "" : "s"} in this window</b>
        {m.demo ? " · demo" : ""}{thin ? ". Thin evidence — history is short." : "."}
        {overview?.metrics?.lastSnapshotAt ? ` Last snapshot ${when(overview.metrics.lastSnapshotAt)} Dhaka.` : ""}
      </p>
      {num(m.count) < 2
        ? <section className="card" style={{ marginTop: 12 }}>
            <b style={{ fontSize: 16 }}>Not enough data.</b>
            <p className="sub" style={{ lineHeight: 1.75, margin: "8px 0 0", maxWidth: 720 }}>
              {m.note}
            </p></section>
        : <div className="chartgrid">
            <Series title="Memory used" points={s.memoryUsedPercent} fmt={pc} domain={[0, 100]}
              threshold={cfg.memoryWarnPercent} cap="real pressure line" />
            <Series title="Disk used" points={s.diskUsedPercent} fmt={pc} domain={[0, 100]} colour="var(--blue)"
              threshold={cfg.diskWarnPercent} cap="app disk" />
            <Series title="Jobs waiting" points={s.queueWaitingTotal} fmt={count}
              threshold={cfg.queueWaitingWarn} cap="gap = Redis silent" />
            <Series title="Worker heartbeat age" points={s.workerHeartbeatAgeSeconds} fmt={(v: any) => dur(v)} colour="var(--blue)"
              threshold={num(cfg.workerStaleMinutes) * 60 || null} thresholdLabel={`stale ${cfg.workerStaleMinutes}m`}
              cap="climbing = stopped" />
            <Series title="Errors (1h)" points={s.errors1h} fmt={count} colour="#D92D20"
              cap="redacted, local only" />
            <Series title="Errors, rolling 24h" points={s.errors24h} fmt={count} colour="#D92D20"
              cap="rolling 24h" />
            <Series title="Cold sends, rolling 24h" points={s.coldSent24h} fmt={count}
              cap={m.demo ? "demo, not performance" : "cold only"} />
            <Series title="Dead letters, rolling 24h" points={s.deadLetters24h} fmt={count} colour="#DC8A03"
              cap="failed jobs" />
            <Series title="Outbox pending" points={s.outboxPending} fmt={count} colour="var(--blue)"
              cap="not yet dispatched" />
            <Series title="Active alerts" points={s.activeAlerts} fmt={count} colour="#DC8A03"
              cap="incl. info" />
            <Series title="Database size" points={s.dbBytes} fmt={bytes} colour="var(--blue)"
              cap="watch growth" />
            <Series title="API memory" points={s.processRssBytes} fmt={bytes}
              cap="watch for leaks" />
          </div>}
      <p className="sub small" style={{ marginTop: 14, lineHeight: 1.7, maxWidth: 900 }}>{m.note}</p>
    </>}
  </>;
}

/* ------------------------------- alerts ------------------------------- */
const THRESHOLDS: [string, string, string, string][] = [
  // key, label, unit, why
  ["workerStaleMinutes", "Worker stale after", "min", ""],
  ["diskWarnPercent", "Disk warning", "%", ""],
  ["diskCriticalPercent", "Disk critical", "%", ""],
  ["memoryWarnPercent", "Memory warning", "%", ""],
  ["queueWaitingWarn", "Queue backlog", "jobs", "per queue"],
  ["deadLettersWarn", "Dead letters", "/24h", ""],
  ["outboxStuckMinutes", "Outbox stuck after", "min", ""],
  ["errorsPerHourWarn", "Error rate", "/hour", ""],
  ["backupStaleHours", "Backup stale after", "hours", ""],
  ["certWarnDays", "Cert warning", "days", ""],
  ["certCriticalDays", "Cert critical", "days", ""],
  ["alertCooldownHours", "Re-notify after", "hours", ""],
  ["snapshotIntervalMinutes", "Snapshot every", "min", ""],
  ["metricsRetentionDays", "Keep snapshots", "days", ""],
  ["resolvedRetentionDays", "Keep resolved", "days", ""],
  ["auditRetentionDays", "Audit retention", "days", "never deleted"],
];

export function Alerts({ overview, refresh }: any) {
  const [a, setA] = useState<any>(undefined); const [rules, setRules] = useState<any>(null);
  const [channels, setChannels] = useState<any>(null);
  const [cfg, setCfg] = useState<any>(null); const [show, setShow] = useState("active");
  const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const [evaluated, setEvaluated] = useState<any>(null);
  const load = useCallback(async (status = show) => {
    const [x, r, c] = await Promise.all([api(`/api/ops/alerts?status=${status}&limit=100`),
      api("/api/ops/alert-rules"), api("/api/integrations/alert-channels")]);
    if (x.ok) { setA(x.data); setErr(""); } else { setA(null); setErr(x.error); }
    if (r.ok) { setRules(r.data); setCfg((old: any) => old ?? r.data.config); }
    if (c.ok) setChannels(c.data);
  }, [show]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = worstFirst(arr(a?.alerts));
  const loud = rows.filter((x: any) => x.severity !== "info");
  const counts = a?.counts ?? {};
  const ack = (x: any) => x.status === "active" ? (
    <button className="btn quiet no-print" style={{ flex: "none" }} disabled={!!busy} onClick={async () => {
      setBusy(x.id);
      const r = await patch(`/api/ops/alerts/${x.id}/acknowledge`, { acknowledged: !x.acknowledgedAt });
      setBusy("");
      if (r.ok) { setNote(x.acknowledgedAt ? "Cleared." : "Acknowledged. Stays until resolved."); load(); }
      else setErr(r.error);
    }}>{x.acknowledgedAt ? "Undo" : "Acknowledge"}</button>) : null;

  return <>
    <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
      <div style={{ maxWidth: 760 }}>
        <h3 style={{ margin: 0 }}>Alerts</h3>
        <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.7, fontSize: 14 }}>
          14 rules. Unmeasured ≠ resolved. {overview?.demo ? "Demo delivery refused." : ""}
        </p>
      </div>
      <button className="btn primary no-print" disabled={!!busy} onClick={async () => {
        setBusy("eval"); setErr("");
        const r = await post("/api/ops/alerts/evaluate", {}); setBusy("");
        if (r.ok) { setEvaluated(r.data); setNote(""); load(); refresh?.(); } else setErr(r.error);
      }}>{busy === "eval" ? "Checking…" : "Evaluate now"}</button>
    </div>
    <ErrBox error={err} onRetry={() => load()} /><Note>{note}</Note>
    {evaluated && <section className="card okbox" style={{ marginTop: 12 }} role="status" aria-label="Evaluation result">
      <p style={{ margin: 0, lineHeight: 1.75 }}>
        <b>Evaluated {when(evaluated.at)} Dhaka — state {label(evaluated.state)}.</b>{" "}
        {nfmt(arr(evaluated.opened).length)} opened · {nfmt(evaluated.updated)} still firing ·{" "}
        {nfmt(arr(evaluated.resolved).length)} resolved · {nfmt(arr(evaluated.notified).length)} notification{arr(evaluated.notified).length === 1 ? "" : "s"} sent
        {" "}(cooldown {nfmt(evaluated.cooldownHours)}h){evaluated.stored === false ? " · NOT stored" : ""}.
        {" "}<span className="sub">{evaluated.note}</span>
      </p>
      {arr(evaluated.notified).map((n: any, i: number) => <div className="li-m" key={i} style={{ marginTop: 6 }}>
        {n.fingerprint} — {label(n.reason)}: {arr(n.channels).map((c: any) => `${label(c.channel)} ${label(c.status)}${c.note ? ` (${c.note})` : ""}`).join(" · ")}
      </div>)}
      <Unmeasured rows={evaluated.unmeasured} />
    </section>}
    {a === undefined && <Loading what="alerts" />}
    {a && <>
      <div className="kpis" style={{ marginTop: 16 }}>
        {[["Critical", counts.critical, "act now"],
          ["Warnings", counts.warning, "today"],
          ["Info", counts.info, "no paging"],
          ["All active", counts.active, ""],
          ["Cooldown", `${nfmt(a.config?.alertCooldownHours)}h`, "re-notify"]].map(([k, v, h]: any) =>
          <div className="kpi" key={k}><div className="k">{k}</div>
            <div className="stat-v" style={k.startsWith("Critical") && num(v) ? { color: "var(--bad)" } : undefined}>
              {typeof v === "string" ? v : nfmt(v)}</div><div className="hint">{h}</div></div>)}
      </div>

      <div className="row" style={{ marginTop: 20, justifyContent: "space-between" }}>
        <h3 style={{ margin: 0 }}>{show === "active" ? "Active" : show === "resolved" ? "Resolved" : "All"}</h3>
        <span className="seg no-print" role="group" aria-label="Alert status">
          {[["active", "Active"], ["resolved", "Resolved"], ["all", "All"]].map(([v, t]) =>
            <button key={v} aria-pressed={show === v} onClick={() => { setShow(v); load(v); }}>{t}</button>)}
        </span>
      </div>
      <section className="card" style={{ marginTop: 12 }} aria-label="Alerts">
        {rows.length === 0
          ? <p className="sub" style={{ margin: 0, lineHeight: 1.75, maxWidth: 760 }}>
              {show === "active"
                ? <>Nothing firing. Unmeasured: {arr(overview?.alerts?.unmeasured).length ? arr(overview.alerts.unmeasured).join(" · ") : "none"}.</> : "Nothing here."}
            </p>
          : <>{loud.map((x: any) => <AlertRow key={x.id} a={x} stored>{ack(x)}</AlertRow>)}
              <InfoGroup rows={rows} stored action={ack} /></>}
        <p className="sub small" style={{ marginTop: 12, lineHeight: 1.7 }}>{a.note}</p>
      </section>

      <div className="cols cols-1-1">
        <section className="card" aria-label="Where alerts go">
          <div className="panel-head"><h3>Where alerts go</h3><a href="/integrations#alerts">Manage</a></div>
          <p className="sub" style={{ fontSize: 14, lineHeight: 1.75 }}>
            In-app always. Telegram/Discord only if <b style={{ color: "var(--text)" }}>Box health (ops alerts)</b> ticked. No prospect data.
          </p>
          {arr(channels?.channels).length === 0
            ? <p className="sub" style={{ lineHeight: 1.75, margin: 0 }}>No channels — in-app only. <a href="/integrations#alerts">Add bot/webhook</a></p>
            : arr(channels.channels).map((c: any) => {
                const on = arr(c.events).includes("ops_alert");
                return <label className="checkline" key={c.id}>
                  <input type="checkbox" checked={on} disabled={!!busy} onChange={async e => {
                    setBusy(c.id);
                    const events = e.target.checked ? [...new Set([...arr(c.events), "ops_alert"])]
                      : arr(c.events).filter((x: string) => x !== "ops_alert");
                    // events always sent in full: a partial PATCH must never
                    // quietly reset what this channel was opted into.
                    const r = await patch(`/api/integrations/alert-channels/${c.id}`, { events, active: c.active, label: c.label });
                    setBusy("");
                    if (r.ok) { setNote(e.target.checked
                      ? `“${c.label}” now receives box-health alerts${overview?.demo ? " (demo: refused)" : ""}.`
                      : `“${c.label}” no longer receives box-health alerts.`); load(); }
                    else setErr(r.error);
                  }} />
                  <span style={{ minWidth: 0 }}>
                    <span className="li-t">{c.label}</span>{" "}
                    <span className="pill">{label(c.kind)}</span>{" "}
                    <span className={`pill ${c.active ? "ok" : "warn"}`}>{c.active ? "Active" : "Paused"}</span>
                    <div className="li-m">Box health (ops alerts) {on ? "on" : "off"} · also: {arr(c.events).filter((x: string) => x !== "ops_alert").map((x: string) => label(x)).join(", ") || "nothing else"}
                      {c.kind === "email" ? " · digest only" : ""}</div>
                  </span>
                </label>; })}
          {channels?.demo && <p className="sub small" style={{ marginTop: 10, lineHeight: 1.7 }}>
            Demo channels — delete before pilot.</p>}
        </section>

        <section className="card" aria-label="The fourteen rules">
          <div className="panel-head"><h3>The fourteen rules</h3></div>
          <div className="list">
            {arr(rules?.rules).map((r: any) => <div key={r.id}>
              <span className={`sev ${r.severity === "warning" ? "warn" : r.severity}`} aria-hidden="true" />
              <span style={{ minWidth: 0, flex: 1 }}><span className="li-t">{r.label}</span>
                <div className="li-m mono" style={{ fontSize: 11 }}>{r.id}</div></span>
              <SevPill s={r.severity} />
            </div>)}
          </div>
          <p className="sub small" style={{ marginTop: 12, lineHeight: 1.7 }}>{rules?.note}</p>
        </section>
      </div>

      {cfg && <section className="card" style={{ marginTop: 12 }} aria-label="Thresholds">
        <div className="panel-head"><h3>Thresholds</h3>
          <span className="sub">no send gate reads these</span></div>
        <form onSubmit={async e => {
          e.preventDefault(); setBusy("cfg"); setErr("");
          const config = Object.fromEntries(THRESHOLDS.map(([k]) => [k, Number(cfg[k])]));
          const r = await patch("/api/ops/alert-rules", { config }); setBusy("");
          if (r.ok) { setCfg(r.data.config ?? cfg); setNote("Thresholds saved, clamped to safe ranges."); refresh?.(); }
          else setErr(r.error);
        }}>
          <div className="thr">
            {THRESHOLDS.map(([k, t, unit, why]) => <label className="field" key={k}>{t} <span className="sub" style={{ fontWeight: 400 }}>({unit})</span>
              <input className="input" inputMode="numeric" value={cfg[k] ?? ""} aria-label={`${t} in ${unit}`}
                onChange={e => setCfg({ ...cfg, [k]: e.target.value })} />
              <small>{why}</small></label>)}
          </div>
          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn primary" disabled={!!busy}>{busy === "cfg" ? "Saving…" : "Save thresholds"}</button>
            <span className="sub small">This only quiets alerts. Safety rules unchanged.</span>
          </div>
        </form>
      </section>}
    </>}
  </>;
}
