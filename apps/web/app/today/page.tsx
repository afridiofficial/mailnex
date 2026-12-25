"use client";
import { useCallback, useEffect, useState } from "react";
import { api, arr, num, when, label, readable, Shell, Loading, ErrBox, Empty, Stat, Mark } from "../ui";

export default function Today() {
  const [d, setD] = useState<any>(undefined);   // /api/today
  const [cap, setCap] = useState<any>(undefined);
  const [seed, setSeed] = useState<any>(undefined);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [closing, setClosing] = useState<any>(null); // wave 6: stale proposals + SLA

  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([api("/api/today"), api("/api/capacity"), api("/api/seed-test")]);
    setD(a.ok ? a.data : null); setCap(b.ok ? b.data : null); setSeed(c.ok ? c.data : null);
    setErrs({ today: a.error, cap: b.error, seed: c.error });
    const [pr, ri, bk] = await Promise.all([api("/api/closing/proposals"),
      api("/api/replies/intelligence?limit=30"), api("/api/bookings")]);
    setClosing({ proposals: arr(pr.data?.proposals), sla: ri.data?.sla,
      upcoming: arr(bk.data?.bookings ?? bk.data).filter((x: any) => +new Date(x.startsAt) >= Date.now() - 3600e3 && x.status === "confirmed")
        .sort((x: any, y: any) => +new Date(x.startsAt) - +new Date(y.startsAt)) });
  }, []);
  useEffect(() => { load(); }, [load]);

  const g = d?.digest ?? d ?? {};
  const tasks = arr(d?.tasks);
  const alerts = arr(g.alerts);
  const checks = arr(seed?.checklist);
  const mailboxes = arr(cap?.mailboxes);

  return (
    <Shell active="/today" title="Today" sub="What needs you today. Demo — test data.">
      <div className="row">
        <button className="btn" onClick={load}>Refresh</button>
        {g.generatedAt && <span className="sub small">{when(g.generatedAt)} Dhaka</span>}
      </div>

      {d === undefined && <Loading what="today" />}
      <ErrBox error={errs.today} onRetry={load} />
      {d && (
        <>
          <div className="kpis" style={{ marginTop: 20 }}>
            <Stat k="Sent (demo)" v={num(g.sent)} />
            <Stat k="Replies" v={num(g.replies)} />
            <Stat k="Positive" v={num(g.positive)} />
            <Stat k="Calls booked" v={num(g.bookings)} lead />
            <Stat k="Review drafts" v={num(g.reviewCount)} hint={num(g.reviewCount) ? "waiting for you" : "clear"} />
            <Stat k="Blocked" v={num(g.blocked)} />
          </div>
          <div className="row" style={{ marginTop: 16 }}>
            <a className="btn primary" href="/review">Review drafts{num(g.reviewCount) ? ` (${num(g.reviewCount)})` : ""}</a>
            <a className="btn" href="/inbox">Open inbox</a>
          </div>

          {closing && (() => {
            const stale = closing.proposals.filter((x: any) => ["sent", "viewed"].includes(x.status)
              && x.sentAt && Date.now() - +new Date(x.sentAt) > 4 * 86400e3);
            const drafts = closing.proposals.filter((x: any) => x.status === "draft");
            const next = closing.upcoming[0];
            return <section className="card brief" style={{ marginTop: 16 }} aria-label="Closing needs you">
              <span className="eyebrow"><span className="node-sq" aria-hidden="true" /> Closing — where the money is</span>
              <div className="list" style={{ marginTop: 10 }}>
                <div><span style={{ minWidth: 0, flex: 1 }}><span className="li-t">
                  {num(closing.sla?.positiveWaiting) ? `${num(closing.sla.positiveWaiting)} positive waiting` : "No positive waiting"}</span>
                  <div className="li-m">{num(closing.sla?.waitingTooLong) ? `${num(closing.sla.waitingTooLong)} waiting too long — reply first` : "reply fast"}</div></span>
                  <a className="btn" href="/inbox">Open inbox</a></div>
                <div><span style={{ minWidth: 0, flex: 1 }}><span className="li-t">
                  {next ? `Next call: ${next.name || next.email} — ${when(next.startsAt)} Dhaka` : "No call booked"}</span>
                  <div className="li-m">{next ? "notes ready" : ""}</div></span>
                  {next ? <a className="btn primary" href={`/calls/brief?id=${next.id}`}>Open call notes</a> : <a className="btn" href="/calls">Open calls</a>}</div>
                <div><span style={{ minWidth: 0, flex: 1 }}><span className="li-t">
                  {stale.length ? `${stale.length} proposal${stale.length > 1 ? "s" : ""} waiting 4+ days`
                    : drafts.length ? `${drafts.length} proposal draft${drafts.length > 1 ? "s" : ""} to approve`
                    : closing.proposals.filter((x: any) => ["sent","viewed"].includes(x.status)).length
                      ? `${closing.proposals.filter((x: any) => ["sent","viewed"].includes(x.status)).length} proposal(s) sent`
                      : "No proposals waiting"}</span>
                  <div className="li-m">{stale.length ? stale.map((x: any) => x.title).slice(0, 2).join(" · ") : ""}</div></span>
                  <a className="btn" href="/calls#proposals">Open proposals</a></div>
              </div>
            </section>; })()}

          <h3>Alerts</h3>
          {alerts.length === 0 ? <p className="sub">No alerts.</p> : (
            <div className="stack" style={{ marginTop: 0 }}>
              {alerts.map((a: any, i: number) => {
                const sev = String(a?.severity ?? a?.level ?? a?.kind ?? "");
                return (
                  <div key={a?.id ?? i} className={`card ${/danger|critical|error/i.test(sev) ? "dangerbox" : /money|positive/i.test(sev) ? "okbox" : ""}`} style={{ marginTop: 0 }}>
                    <div className="row">
                      {sev && <span className={`pill ${/danger|critical|error/i.test(sev) ? "bad" : /money/i.test(sev) ? "ok" : "warn"}`}>{label(sev)}</span>}
                      <span>{typeof a === "string" ? a : a.title ?? a.message ?? a.text ?? (a.type ? <>{label(a.type)}{a.at ? <span className="sub"> · {when(a.at)} Dhaka</span> : null}{a.data?.message || a.data?.reason ? <span className="sub"> · {String(a.data.message ?? a.data.reason)}</span> : null}</> : readable(a))}</span>
                    </div>
                    {a?.detail && <p className="sub" style={{ marginBottom: 0 }}>{readable(a.detail)}</p>}
                    {a?.href && <p style={{ marginBottom: 0 }}><a href={a.href}>Open</a></p>}
                  </div>
                );
              })}
            </div>
          )}

          <h3>Your tasks</h3>
          {tasks.length === 0 ? <Empty title="Nothing for you today" /> : (
            <div className="tablewrap"><table><thead><tr><th>Task</th><th>Who / what</th><th>Due</th><th>Status</th></tr></thead><tbody>
              {tasks.map((t: any, i: number) => typeof t === "string"
                ? <tr key={i}><td colSpan={4}>{t}</td></tr>
                : <tr key={t.id ?? i}>
                    <td>{t.title ?? t.label ?? t.text ?? readable(t)}{t.detail && <><br /><small className="sub">{readable(t.detail)}</small></>}</td>
                    <td>{t.companyName ?? t.leadEmail ?? t.email ?? "—"}</td>
                    <td>{when(t.dueAt ?? t.due ?? t.scheduledFor)}</td>
                    <td><span className="pill">{label(t.status ?? "open")}</span></td>
                  </tr>)}
            </tbody></table></div>
          )}
        </>
      )}

      <details className="card panel-fold" style={{ marginTop: 20 }}>
        <summary><h3>How many can send today?</h3>
          <span className="fold-hint" aria-hidden="true">Show</span></summary>
        <div className="fold-body">
      {cap === undefined && <Loading what="capacity" />}
      <ErrBox error={errs.cap} onRetry={load} />
      {cap && (
        <>
          <div className="kpis">
            <Stat k="Max / day" v={num(cap.totalCap)} />
            <Stat k="For follow-ups" v={num(cap.followUpReserved)} hint="sent first" />
            <Stat k="New people today" v={num(cap.newProspectsToday)} />
          </div>
          {cap.note && <p className="sub">{readable(cap.note)}</p>}
          {mailboxes.length > 0 && (
            <div className="tablewrap"><table><thead><tr><th>Mailbox</th><th>Max / day</th><th>Used</th><th>Health</th></tr></thead><tbody>
              {mailboxes.map((m: any, i: number) => (
                <tr key={m.id ?? i}>
                  <td>{m.email ?? m.name ?? "—"}{m.provider && <><br /><small className="sub">{m.provider}</small></>}</td>
                  <td>{m.dailyCap ?? m.cap ?? "—"}</td>
                  <td>{m.usedToday ?? m.used ?? m.sentToday ?? "—"}</td>
                  <td><span className="pill">{label(m.status ?? m.health ?? "unknown")}</span>
                    {m.healthScore !== undefined && <small className="sub"> · health {m.healthScore}</small>}</td>
                </tr>))}
            </tbody></table></div>
          )}
          {mailboxes.length === 0 && <p className="sub">No mailboxes yet. Demo mail goes to Mailpit.</p>}
        </>
      )}
        </div>
      </details>

      <details className="card panel-fold" style={{ marginTop: 12 }}>
        <summary><h3>Ready to send for real?</h3>
          {seed && <span className={`pill ${seed.ready ? "ok" : "hot"}`}>{seed.ready ? "All checks pass" : "Not ready"}</span>}
          <span className="fold-hint" aria-hidden="true">Show</span></summary>
        <div className="fold-body">
      {seed === undefined && <Loading what="checks" />}
      <ErrBox error={errs.seed} onRetry={load} />
      {seed && (
        <div>
          <p className="sub small" style={{ marginTop: 0 }}>
            {seed.ready ? "Sending stays off until you turn it on." : "Normal in demo."}
          </p>
          {checks.length === 0 && <p className="sub" style={{ marginBottom: 0 }}>No checks returned.</p>}
          <div style={{ marginTop: 8 }}>
            {checks.map((c: any, i: number) => (
              <div className="check" key={c.id ?? i}>
                <Mark yes={!!c.ok} />
                <div>
                  <div>{c.label ?? label(c.id ?? `Check ${i + 1}`)}</div>
                  {c.detail && <small className="sub">{readable(c.detail)}</small>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
        </div>
      </details>
    </Shell>
  );
}
