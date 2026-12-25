"use client";
// Integrations. the owner's own accounts and keys, added by him — no signups, no
// spending, no data brokers. Secrets are once-only copy buttons or write-only
// fields, the personal API has no send endpoint to abuse, webhooks carry
// small signed facts, and anything untested live says so in those words.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, num, label, nfmt, when, Shell, Loading, ErrBox } from "../ui";
import { Note } from "../shared";
import { Tip, OnceBox, EventPicks, EVENTS, dateOnly } from "../wave7";
import { DemoNote } from "../wave6";

const eventName = (id: string) => EVENTS.find(([x]) => x === id)?.[1] ?? label(id);

export default function Integrations() {
  const [s, setS] = useState<any>(undefined);
  const [keys, setKeys] = useState<any>(null); const [hooks, setHooks] = useState<any>(null);
  const [channels, setChannels] = useState<any>(null);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const [once, setOnce] = useState<any>(null);
  const [k, setK] = useState<any>({ name: "", write: false, expiresAt: "" });
  const [w, setW] = useState<any>({ name: "", url: "", events: ["positive_reply", "booking_created"] });
  const [ch, setCh] = useState<any>({ kind: "telegram", label: "", chatId: "", email: "", secret: "",
    events: ["positive_reply", "booking_created", "bounce_spike"] });
  const [testOut, setTestOut] = useState<any>({});

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([api("/api/integrations"), api("/api/integrations/api-keys"),
      api("/api/integrations/webhooks"), api("/api/integrations/alert-channels")]);
    if (a.ok) setS(a.data); else { setS(null); setErr(a.error); }
    if (b.ok) setKeys(b.data); if (c.ok) setHooks(c.data); if (d.ok) setChannels(d.data);
  }, []);
  useEffect(() => { load(); }, [load]);
  const g = s?.googleCalendar;

  return <Shell active="/integrations" title="Integrations"
    sub="Keys, webhooks, calendar. No send endpoint — leaked key can't mail anyone.">
    <nav className="secnav" aria-label="Integration sections">
      {[["#keys", "API keys"], ["#webhooks", "Webhooks"], ["#alerts", "Alerts"],
        ["#google", "Google Calendar"], ["#zapier", "Zapier & Make"]]
        .map(([h, t]) => <a key={h} href={h}>{t}</a>)}
    </nav>
    <Tip id="integrations-secrets" title="Keys show once." href="/help/backup-pc-vps-security">Never in chat, git or screenshots.</Tip>
    <ErrBox error={err} onRetry={load} />
    <Note>{msg}</Note>
    {s === undefined && <Loading what="integrations" />}

    {s && <>
      <section className="hero" aria-label="Integration status">
        <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> {s.demo ? "Demo · outside delivery refused" : "Your accounts only"}</p>
        <p className="verdict">What's really connected.</p>
        <p className="plain">{s.note} Secrets show only “set / not set”.</p>
        <div className="minis" style={{ marginTop: 18 }}>
          <div className="mini"><div className="k">API keys</div>
            <div className="v">{nfmt(arr(keys?.keys).filter((x: any) => !x.revokedAt).length)}</div>
            <div className="h">active · {nfmt(arr(keys?.keys).filter((x: any) => x.revokedAt).length)} revoked</div></div>
          <div className="mini"><div className="k">Webhooks</div><div className="v">{nfmt(s.webhooks?.active)}</div>
            <div className="h">of {nfmt(s.webhooks?.total)} · signed + logged</div></div>
          <div className="mini"><div className="k">Alerts</div><div className="v">{nfmt(arr(s.alertChannels).length)}</div>
            <div className="h">{arr(s.alertChannels).map((x: any) => `${label(x.kind)} (${x.secretSet ? "secret set" : "no secret"})`).join(" · ") || "in-app only"}</div></div>
          <div className="mini"><div className="k">Google Calendar</div>
            <div className="v txt">{g?.connected ? "Connected" : "Not connected"}</div>
            <div className="h">untested live · .ics today</div></div>
          <div className="mini"><div className="k">PageSpeed</div>
            <div className="v txt">{s.pagespeed?.keySet ? "Key set" : "No key"}</div>
            <div className="h">{s.pagespeed?.note}</div></div>
          <div className="mini"><div className="k">Sheets import</div>
            <div className="v txt">Link only</div>
            <div className="h">{s.sheets?.allowlist} · untested live · <a href="/lists#sheets">Lists</a></div></div>
        </div>
        {s.demo && <DemoNote>Demo rows. Revoke unknown keys before going live. Nothing left this machine.</DemoNote>}
      </section>

      <section className="card" id="keys" style={{ marginTop: 28 }}>
        <div className="panel-head"><h3>API keys</h3><span className="sub">no send endpoint</span></div>
        <div className="cols cols-2-1" style={{ marginTop: 0 }}>
          <div style={{ minWidth: 0 }}>
            {arr(keys?.keys).length === 0 && <p className="sub" style={{ lineHeight: 1.7 }}>
              No keys. Read-only unless needed.</p>}
            <div className="list">
              {arr(keys?.keys).map((x: any) => <div key={x.id} style={{ alignItems: "flex-start" }}>
                <span style={{ minWidth: 0 }}>
                  <span className="li-t">{x.name}</span>
                  <div className="li-m">
                    <span className="masked" aria-label="Key prefix hidden on screen">mnx_••••••••</span>
                    {" "}· created {dateOnly(x.createdAt)}
                    {x.lastUsedAt ? ` · last used ${when(x.lastUsedAt)} Dhaka` : " · never used"}
                    {x.expiresAt ? ` · expires ${dateOnly(x.expiresAt)}` : ""}
                    {x.revokedAt ? ` · revoked ${dateOnly(x.revokedAt)}` : ""}</div>
                  <div className="chips" style={{ marginTop: 6 }}>
                    {arr(x.scopes).map((sc: string) =>
                      <span key={sc} className={`pill ${sc === "write" ? "warn" : "blue"}`}>{sc === "write" ? "write (limited)" : "read"}</span>)}
                    {x.revokedAt && <span className="pill bad">Revoked</span>}
                  </div>
                </span>
                {!x.revokedAt && <button className="btn danger" style={{ marginLeft: "auto", flex: "none" }}
                  disabled={!!busy} onClick={async () => {
                    if (!confirm(`Revoke “${x.name}” now?`)) return;
                    const r = await post(`/api/integrations/api-keys/${x.id}/revoke`, {});
                    if (r.ok) { setMsg(`“${x.name}” revoked.`); load(); }
                    else setErr(r.error);
                  }}>Revoke</button>}
              </div>)}
            </div>
            <p className="sub small">{keys?.note}</p>
            {once?.kind === "key" && <OnceBox title={`API key “${once.name}” — this once, then never again`}
              value={once.value} masked="mnx_••••••••••••••••••••••••  (hidden on screen)"
              note={once.note} copyLabel="Copy key" onDone={() => setOnce(null)} />}
          </div>
          <div className="form" style={{ marginTop: 0 }}>
            <b>New key</b>
            <label className="field">Name
              <input className="input" value={k.name} placeholder="My dashboard script · read only"
                onChange={e => setK({ ...k, name: e.target.value })} />
              <small>Name it by tool.</small></label>
            <label className="checkline" style={{ border: 0, padding: 0 }}>
              <input type="checkbox" checked={k.write} onChange={e => setK({ ...k, write: e.target.checked })} />
              <span>Allow writes (touches, groups, do-not-email only)</span></label>
            <label className="field">Expires
              <input className="input" type="date" value={k.expiresAt} onChange={e => setK({ ...k, expiresAt: e.target.value })} />
              <small>Optional.</small></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy || !k.name.trim()} onClick={async () => {
                setBusy("key"); setErr("");
                const r = await post("/api/integrations/api-keys", { name: k.name.trim(),
                  scopes: k.write ? ["read", "write"] : ["read"],
                  ...(k.expiresAt ? { expiresAt: new Date(k.expiresAt).toISOString() } : {}) });
                setBusy("");
                if (r.ok) { setOnce({ kind: "key", name: r.data.apiKey.name, value: r.data.key, note: r.data.keyNote });
                  setK({ name: "", write: false, expiresAt: "" }); load(); }
                else setErr(r.error);
              }}>{busy === "key" ? "Making…" : "Mint the key"}</button>
            </div>
            <div className="proof"><span className="node-sq" aria-hidden="true" />
              <span><b style={{ color: "var(--text)" }}>API:</b>{" "}
                <span className="mono" style={{ fontSize: 12, lineHeight: 1.8 }}>
                  GET /api/v1/me · prospects · segments · touches · revenue · onboarding
                  {" "}— POST touches · groups · do-not-email (write)</span><br />
                Short on purpose.</span></div>
          </div>
        </div>
      </section>

      <section className="card" id="webhooks" style={{ marginTop: 28 }}>
        <div className="panel-head"><h3>Webhooks</h3>
          <span className="sub">signed · logged</span></div>
        <p className="sub" style={{ lineHeight: 1.7, maxWidth: 860 }}>
          Small facts only — no tokens, bodies or secrets. Verify <span className="mono">x-mailnex-signature</span>.</p>
        <div style={{ display: "grid", gap: 12, marginTop: 16 }}>
          {arr(hooks?.webhooks).map((x: any) => <article key={x.id}
            style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 16 }}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <b>{x.name}</b>
                <div className="li-m mono" style={{ overflowWrap: "anywhere" }}>{x.url}</div>
                <div className="chips" style={{ marginTop: 7 }}>
                  {arr(x.events).map((e: string) => <span className="pill blue" key={e}>{eventName(e)}</span>)}
                  <span className="pill">{x.secretSet ? "Signing secret set" : "No secret"}</span>
                  <span className={`pill ${x.active ? "ok" : "warn"}`}>{x.active ? "Active" : "Paused"}</span>
                </div>
              </div>
              <span className="row" style={{ flex: "none" }}>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  setBusy("t" + x.id); setErr("");
                  const r = await post(`/api/integrations/webhooks/${x.id}/test`, {});
                  setBusy("");
                  if (r.ok) { setTestOut({ ...testOut, [x.id]: r.data.delivery }); load(); } else setErr(r.error);
                }}>{busy === "t" + x.id ? "Testing…" : "Send a test"}</button>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  const r = await patch(`/api/integrations/webhooks/${x.id}`, { active: !x.active });
                  if (r.ok) load(); else setErr(r.error);
                }}>{x.active ? "Pause" : "Resume"}</button>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  if (!confirm(`Delete “${x.name}”?`)) return;
                  const r = await api(`/api/integrations/webhooks/${x.id}`, { method: "DELETE" });
                  if (r.ok) { setMsg("Webhook deleted."); load(); } else setErr(r.error);
                }}>Delete</button>
              </span>
            </div>
            {testOut[x.id] && <div className="proof" role="status"><span className="node-sq" aria-hidden="true" />
              <span><b style={{ color: "var(--text)" }}>Test: {label(testOut[x.id].status)}.</b>{" "}
                {testOut[x.id].error ?? (testOut[x.id].responseStatus
                  ? `Answered ${testOut[x.id].responseStatus}.`
                  : "Queued and logged.")}</span></div>}
            {arr(x.deliveries).length > 0 && <div className="tablewrap" style={{ marginTop: 14 }}><table>
              <thead><tr><th>Event</th><th>Status</th><th>Attempts</th><th>When</th></tr></thead>
              <tbody>{arr(x.deliveries).slice(0, 6).map((d: any) => <tr key={d.id}>
                <td><span className="li-t">{eventName(d.event)}</span>
                  <div className="li-m">{d.error ?? (d.responseStatus ? `answered ${d.responseStatus}` : "sent")}
                    {d.nextAttemptAt && d.status === "retrying" ? ` · retry ${when(d.nextAttemptAt)}` : ""}</div></td>
                <td><span className={`pill ${d.status === "delivered" ? "ok" : d.status === "refused_demo" ? "warn" : d.status === "failed" ? "bad" : "blue"}`}>
                  {d.status === "refused_demo" ? "Refused in demo" : label(d.status)}</span></td>
                <td className="mono">{nfmt(d.attempts)}</td>
                <td>{when(d.createdAt)} Dhaka</td></tr>)}</tbody>
            </table></div>}
          </article>)}
          {arr(hooks?.webhooks).length === 0 && <p className="sub">None yet. Add when another tool needs alerts.</p>}
        </div>
        {once?.kind === "webhook" && <OnceBox title={`Signing secret for “${once.name}” — this once`}
          value={once.value} masked="••••••••••••••••••••••••  (hidden on screen)"
          note={once.note} copyLabel="Copy secret" onDone={() => setOnce(null)} />}
        <div className="form" style={{ borderTop: "1px solid var(--line)", paddingTop: 16, marginTop: 18 }}>
          <b>New webhook</b>
          <div className="form2">
            <label className="field">Name
              <input className="input" value={w.name} placeholder="My automation — positive replies"
                onChange={e => setW({ ...w, name: e.target.value })} /></label>
            <label className="field">HTTPS URL
              <input className="input" value={w.url} placeholder="https://hooks.example.com/mailnex"
                onChange={e => setW({ ...w, url: e.target.value })} />
              <small>Demo: delivery refused + logged.</small></label>
          </div>
          <EventPicks value={w.events} events={hooks?.events} onChange={(v: any) => setW({ ...w, events: v })} />
          <div className="row">
            <button className="btn primary" disabled={!!busy || !w.url.trim() || !arr(w.events).length} onClick={async () => {
              setBusy("hook"); setErr("");
              const r = await post("/api/integrations/webhooks",
                { name: w.name.trim() || "Webhook", url: w.url.trim(), events: w.events });
              setBusy("");
              if (r.ok) { if (r.data.secret) setOnce({ kind: "webhook", name: r.data.webhook.name, value: r.data.secret, note: `${r.data.secretNote} ${r.data.note}` });
                setMsg(r.data.note); setW({ name: "", url: "", events: ["positive_reply", "booking_created"] }); load(); }
              else setErr(r.error);
            }}>{busy === "hook" ? "Saving…" : "Save webhook"}</button>
            <button className="btn quiet" disabled={!!busy} onClick={async () => {
              const r = await post("/api/integrations/bounce-spike/check", {});
              if (r.ok) setMsg(`Bounces 24h: ${nfmt(r.data.bounces24h)} / ${nfmt(r.data.sent24h)} sent — ${r.data.spike ? "spike!" : "ok"}. ${r.data.note}`);
              else setErr(r.error);
            }}>Check bounces</button>
          </div>
        </div>
      </section>

      <div className="cols cols-1-1" style={{ marginTop: 28 }}>
        <section className="card" id="alerts">
          <div className="panel-head"><h3>Alerts</h3><span className="sub">your bot/channel</span></div>
          <div className="list">
            {arr(channels?.channels).map((x: any) => <div key={x.id} style={{ alignItems: "flex-start" }}>
              <span style={{ minWidth: 0 }}>
                <span className="li-t">{x.label}</span>
                <div className="li-m">{label(x.kind)} · {x.secretSet ? "secret set" : "no secret"}
                  {x.config?.email ? ` · ${x.config.email}` : ""}</div>
                <div className="chips" style={{ marginTop: 6 }}>
                  {arr(x.events).map((e: string) => <span className="pill" key={e}>{eventName(e)}</span>)}
                  <span className={`pill ${x.active ? "ok" : "warn"}`}>{x.active ? "Active" : "Paused"}</span>
                </div>
                {testOut[x.id] && <p className="sub small" style={{ marginTop: 8, lineHeight: 1.65 }} role="status">
                  <b style={{ color: "var(--text)" }}>{label(testOut[x.id].status ?? "tested")}.</b> {testOut[x.id].note}</p>}
              </span>
              <span className="row" style={{ marginLeft: "auto", flex: "none" }}>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  setBusy("a" + x.id);
                  const r = await post(`/api/integrations/alert-channels/${x.id}/test`, {});
                  setBusy("");
                  if (r.ok) setTestOut({ ...testOut, [x.id]: r.data }); else setErr(r.error);
                }}>Test</button>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  // events + label always in full: a partial PATCH must never
                  // quietly reset what this channel was opted into (ops alerts included).
                  const r = await patch(`/api/integrations/alert-channels/${x.id}`,
                    { active: !x.active, events: arr(x.events), label: x.label });
                  if (r.ok) load(); else setErr(r.error);
                }}>{x.active ? "Pause" : "Resume"}</button>
                <button className="btn quiet" disabled={!!busy} onClick={async () => {
                  if (!confirm(`Delete “${x.label}”?`)) return;
                  const r = await api(`/api/integrations/alert-channels/${x.id}`, { method: "DELETE" });
                  if (r.ok) load(); else setErr(r.error);
                }}>Delete</button>
              </span>
            </div>)}
            {arr(channels?.channels).length === 0 && <p className="sub" style={{ lineHeight: 1.7 }}>
              In-app only. Add Telegram/Discord for phone alerts.</p>}
          </div>
          <div className="form" style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
            <b>New channel</b>
            <div className="seg" role="group" aria-label="Channel kind">
              {[["telegram", "Telegram"], ["discord", "Discord"], ["email", "Email"]]
                .map(([id, t]) => <button key={id} aria-pressed={ch.kind === id}
                  onClick={() => setCh({ ...ch, kind: id, secret: "" })}>{t}</button>)}
            </div>
            <label className="field">Label
              <input className="input" value={ch.label} placeholder="My phone — positive replies"
                onChange={e => setCh({ ...ch, label: e.target.value })} /></label>
            {ch.kind === "telegram" && <label className="field">Chat id
              <input className="input" value={ch.chatId} onChange={e => setCh({ ...ch, chatId: e.target.value })} />
              <small>Message your bot, then check <span className="mono">getUpdates</span> for <span className="mono">chat.id</span>.</small></label>}
            {ch.kind === "email" && <label className="field">Email
              <input className="input" type="email" value={ch.email} onChange={e => setCh({ ...ch, email: e.target.value })} />
              <small>Never from cold mailbox.</small></label>}
            {ch.kind !== "email" && <label className="field">
              {ch.kind === "telegram" ? "Bot token" : "Webhook URL"}
              <input className="input" type="password" autoComplete="new-password" value={ch.secret}
                placeholder="Paste here — never in chat"
                onChange={e => setCh({ ...ch, secret: e.target.value })} />
              <small>Encrypted. Shown as set/not set.</small></label>}
            <EventPicks value={ch.events} onChange={(v: any) => setCh({ ...ch, events: v })} />
            <p className="sub small" style={{ lineHeight: 1.7, margin: 0 }}>
              <b style={{ color: "var(--text)" }}>Box health (ops alerts)</b> off unless ticked (<a href="/ops#alerts">Ops</a>). No prospect data. Demo: refused.</p>
            <div className="row">
              <button className="btn primary" disabled={!!busy} onClick={async () => {
                setBusy("chan"); setErr("");
                const r = await post("/api/integrations/alert-channels", { kind: ch.kind,
                  label: ch.label.trim() || ch.kind, events: ch.events,
                  config: { ...(ch.chatId ? { chatId: ch.chatId } : {}), ...(ch.email ? { email: ch.email } : {}) },
                  ...(ch.secret ? { secret: ch.secret } : {}) });
                setBusy(""); setCh({ ...ch, secret: "" });
                if (r.ok) { setMsg(`${r.data.note} Untested live; demo refuses.`); load(); }
                else setErr(r.error);
              }}>{busy === "chan" ? "Saving…" : "Save channel"}</button>
              <span className="pill warn">Untested live</span>
            </div>
          </div>
        </section>

        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <section className="card" id="google">
            <div className="panel-head"><h3>Google Calendar</h3>
              <span className={`pill ${g?.connected ? "ok" : "warn"}`}>
                {g?.connected ? "Connected" : "Untested live"}</span></div>
            <p className="sub" style={{ lineHeight: 1.75 }}>{g?.note}</p>
            <dl className="kv compact" style={{ marginTop: 14 }}>
              <dt>OAuth</dt><dd>{g?.configured ? "Set in .env" : "Not set"}</dd>
              <dt>Calendar</dt><dd className="mono">{g?.calendarId ?? "primary"}</dd>
              <dt>Redirect URI</dt><dd className="mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{g?.redirectUri}</dd>
              <dt>Scopes</dt><dd>{arr(g?.scopes).map((x: string) => x.split("/").pop()).join(" · ")}</dd>
              <dt>Today</dt><dd>MailNex + .ics. No fake sync.</dd>
            </dl>
            {arr(g?.setup).length > 0 && <>
              <p className="subh">Setup steps</p>
              <ol style={{ margin: "8px 0 0", paddingLeft: 20, display: "grid", gap: 7, color: "var(--text2)", lineHeight: 1.65, fontSize: 14 }}>
                {arr(g.setup).map((x: string, i: number) => <li key={i}>{x}</li>)}
              </ol></>}
            <div className="row" style={{ marginTop: 16 }}>
              {!g?.connected && <button className="btn" disabled={!!busy || !g?.configured} title={g?.configured ? undefined : "Set Google keys in .env first"} onClick={async () => {
                setBusy("google"); setErr("");
                const r = await api("/api/integrations/google/connect");
                setBusy("");
                if (r.ok && r.data?.url) window.location.href = r.data.url;
                else setMsg(r.error || "Google is not configured yet.");
              }}>{busy === "google" ? "Connecting…" : "Connect"}</button>}
              {g?.connected && <button className="btn danger" disabled={!!busy} onClick={async () => {
                if (!confirm("Disconnect Google? Bookings still work.")) return;
                const r = await post("/api/integrations/google/disconnect", {});
                if (r.ok) { setMsg("Disconnected."); load(); } else setErr(r.error);
              }}>Disconnect</button>}
              {!g?.connected && !g?.configured && <span className="sub small">Set OAuth keys in .env first.</span>}
              <a className="btn quiet" href="/calls">Calls</a>
              <a className="btn quiet" href="/help/booking-and-calls">Guide</a>
            </div>
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>
              Token encrypted, never shown. Sync untested live.</p>
          </section>

          <section className="card" id="zapier">
            <div className="panel-head"><h3>Zapier &amp; Make</h3></div>
            <div style={{ display: "grid", gap: 12, color: "var(--text2)", lineHeight: 1.7, fontSize: 14 }}>
              <p style={{ margin: 0 }}><b style={{ color: "var(--text)" }}>Out:</b> webhook to their catch URL. Verify signature if possible.</p>
              <p style={{ margin: 0 }}><b style={{ color: "var(--text)" }}>In:</b> read key, or limited write. No send/launch/approve actions exist.</p>
              <p style={{ margin: 0 }}><b style={{ color: "var(--text)" }}>Limits:</b> MailNex must be reachable. Demo refuses delivery. Untested with real accounts.</p>
            </div>
          </section>
        </div>
      </div>
    </>}
  </Shell>;
}
