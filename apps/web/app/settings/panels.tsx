"use client";
// Settings → AI (DeepSeek first-class) and Settings → Tracking.
// Key handling, visible in the UI because trust should not need a doc:
// write-only, encrypted at rest, never returned — this page only ever knows
// "set" or "not set". Budget month is UTC (that is what the code counts),
// so it is labelled UTC, not Dhaka.
import React, { useCallback, useEffect, useState } from "react";
import { api, post, arr, num, label, when, nfmt, Loading, ErrBox } from "../ui";

const TASKS: [string, string, string][] = [
  ["agent", "Chat", "Needs tool calling. Use deepseek-chat."],
  ["drafts", "Email drafts", "From audit evidence. Mock until a key is saved."],
  ["classification", "Reply sorting", "Rules first. Only unclear replies use AI."],
  ["audit", "Store audit", "Findings from evidence only."],
  ["report", "Weekly report", "deepseek-reasoner fits here. No tools."],
];
const MODELS = ["deepseek-chat", "deepseek-reasoner"];

export function AiSettings() {
  const [d, setD] = useState<any>(undefined);
  const [err, setErr] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState("");
  const [f, setF] = useState<any>(null);
  const [key, setKey] = useState(""), [test, setTest] = useState<any>(null);

  const load = useCallback(async () => {
    const r = await api("/api/settings/ai");
    if (!r.ok) { setD(null); setErr(r.error); return; }
    setD(r.data);
    const a = r.data.ai ?? {};
    setF({ provider: a.provider ?? "mock", baseUrl: a.baseUrl ?? "https://api.deepseek.com",
      models: { ...a.models }, temperature: String(a.temperature ?? 0.4),
      maxTokens: String(a.maxTokens ?? 2000), monthlyBudgetUsd: String(a.monthlyBudgetUsd ?? 10),
      prices: JSON.parse(JSON.stringify(a.prices ?? {})), agentNotes: r.data.agentNotes ?? "" });
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setNote("");
    const temperature = Number(f.temperature), maxTokens = Number(f.maxTokens),
      monthlyBudgetUsd = Number(f.monthlyBudgetUsd);
    if (!(temperature >= 0 && temperature <= 1.5)) return setErr("Temperature must be 0–1.5. Use 0.2–0.5.");
    if (!Number.isInteger(maxTokens) || maxTokens < 100 || maxTokens > 32000) return setErr("Max tokens must be a whole number, 100–32000.");
    if (!(monthlyBudgetUsd >= 0)) return setErr("Budget cannot be below $0. $0 means no paid calls.");
    const prices: any = {};
    for (const [m, v] of Object.entries<any>(f.prices)) {
      const i = Number(v.inPerM), o = Number(v.outPerM);
      if (!(i >= 0) || !(o >= 0)) return setErr(`Prices for ${m} must be numbers (USD per million tokens).`);
      prices[m] = { inPerM: i, outPerM: o };
    }
    setBusy("save");
    const r = await api("/api/settings/ai", { method: "PUT", body: JSON.stringify({
      provider: f.provider, baseUrl: f.baseUrl.trim(), models: f.models, temperature, maxTokens,
      monthlyBudgetUsd, prices, agentNotes: f.agentNotes }) });
    setBusy("");
    if (!r.ok) { setErr(r.error); return; }
    setNote(f.provider === "mock"
      ? "Saved. Mock stays on: real tools, no key, no cost."
      : `Saved. ${label(f.provider)} starts only after you save a key below and budget allows. Saving calls nothing.`);
    await load();
  };

  const keyProvider = f?.provider === "openai-compatible" ? "openai-compatible" : "deepseek";
  const saveKey = async () => {
    setErr(""); setNote(""); setBusy("key");
    const r = await post("/api/settings/ai/key", { provider: keyProvider, key: key.trim() });
    setBusy(""); setKey("");
    if (!r.ok) { setErr(r.error); return; }
    setNote(r.data?.note ?? "Saved encrypted. It will not be shown again.");
    await load();
  };
  const deleteKey = async (provider: string) => {
    if (!window.confirm(`Delete the saved ${label(provider)} key? Chat will use mock until you add a key again.`)) return;
    setBusy("key"); setErr(""); setNote("");
    const r = await api(`/api/settings/ai/key/${encodeURIComponent(provider)}`, { method: "DELETE" });
    setBusy("");
    if (!r.ok) { setErr(r.error); return; }
    setNote(r.data?.note ?? "Deleted."); await load();
  };
  const runTest = async () => {
    setBusy("test"); setErr(""); setTest(null);
    const r = await post("/api/settings/ai/test", { provider: f.provider, model: f.models?.agent });
    setBusy("");
    setTest(r.ok ? { ok: true, ...r.data } : { ok: false, error: r.error, ...r.data });
    if (r.ok) load();
  };

  if (d === undefined) return <><h3 id="ai">AI</h3><Loading what="AI settings" /></>;
  if (!d || !f) return <><h3 id="ai">AI</h3><ErrBox error={err || "AI settings did not answer."} onRetry={load} /></>;
  const spend = d.spend ?? {}, keys = d.keys ?? {};
  const keyRow = keys[keyProvider] ?? { status: "not_set" };

  return (<>
    <h3 id="ai">AI{" "}
      <span className={`pill ${d.live ? "ok" : "violet"}`}>{d.live ? "live" : "mock, no cost"}</span></h3>
    <ErrBox error={err} />
    {note && <div className="card okbox"><p style={{ margin: 0 }}>{note}</p></div>}
    <div className="card" style={{ marginTop: 0 }}>
      <p className="sub" style={{ marginTop: 0, maxWidth: 820, lineHeight: 1.7 }}>
        <a href="/agent">Chat</a> works with no key: real tools, real numbers.
        A DeepSeek key improves language only. Tools, approval cards and safety gates stay the same. {d.liveReason}
      </p>
      <div className="provider-cards" role="group" aria-label="AI provider">
        {arr(d.providers).map((p: any) => (
          <button key={p.id} type="button" className="provider" aria-pressed={f.provider === p.id}
            onClick={() => setF({ ...f, provider: p.id,
              ...(p.id === "deepseek" ? { baseUrl: p.baseUrl ?? "https://api.deepseek.com" } : {}) })}>
            <span className="row"><b>{p.name}</b>
              {p.id === "deepseek" && <span className="node-sq" aria-hidden="true" />}
              <span className="pill" style={{ marginLeft: "auto" }}>
                {p.needsKey ? (keys[p.id]?.status === "set" ? "key saved" : "needs your key") : "no key"}</span></span>
            <p className="sub small" style={{ margin: "8px 0 0", lineHeight: 1.6 }}>{p.note}</p>
          </button>))}
      </div>

      <div className="proof" style={{ marginTop: 14 }}>
        <span className="node-sq" aria-hidden="true" />
        <div><b>DeepSeek:</b> <code>deepseek-chat</code> is fast and can use tools.
          <code>deepseek-reasoner</code> is for analysis; it does not use tools here.
          Base URL <code>https://api.deepseek.com</code>.{" "}
          <details className="fold"><summary>More</summary>
          <span className="sub small"><b>Not tested live.</b> No key was used while building this.
          Your first test below is the real check.</span></details></div>
      </div>

      <form className="form" onSubmit={save}>
        <div className="form2">
          <label className="field">Base URL
            <input className="input mono" value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} />
            <small>DeepSeek: https://api.deepseek.com</small></label>
          <label className="field">Monthly budget (USD)
            <input className="input" inputMode="decimal" value={f.monthlyBudgetUsd}
              onChange={(e) => setF({ ...f, monthlyBudgetUsd: e.target.value })} />
            <small>Hard stop, checked before each paid call (UTC month). $0 = no paid calls.</small></label>
          <label className="field">Temperature
            <input className="input" inputMode="decimal" value={f.temperature}
              onChange={(e) => setF({ ...f, temperature: e.target.value })} />
            <small>Use 0.2–0.5. Reasoner ignores it.</small></label>
          <label className="field">Max tokens
            <input className="input" inputMode="numeric" value={f.maxTokens}
              onChange={(e) => setF({ ...f, maxTokens: e.target.value })} />
            <small>Limit for one answer.</small></label>
        </div>

        <h4 className="subh">Model for each job</h4>
        <div className="form2">
          {TASKS.map(([task, name, why]) => (
            <label className="field" key={task}>{name}
              {f.provider === "openai-compatible"
                ? <input className="input mono" value={f.models?.[task] ?? ""}
                    onChange={(e) => setF({ ...f, models: { ...f.models, [task]: e.target.value } })} />
                : <select className="input" value={f.models?.[task] ?? "deepseek-chat"}
                    onChange={(e) => setF({ ...f, models: { ...f.models, [task]: e.target.value } })}>
                    {[...new Set([...MODELS, f.models?.[task]].filter(Boolean))].map((m: string) =>
                      <option key={m} value={m}>{m}{m === "deepseek-chat" ? " — fast, tools" : m === "deepseek-reasoner" ? " — thinking" : ""}</option>)}
                  </select>}
              <small>{why}</small></label>))}
        </div>
        <details className="fold"><summary>How routing works</summary>
          <p className="sub small" style={{ margin: 0 }}>Chat, drafts, unclear replies, reply drafts, audits and reports use this table.
          Mock is default. DeepSeek runs only with your key and budget. Results name their source.
          Safety gates always apply. <b>Live AI is not tested yet.</b></p></details>

        <h4 className="subh">Prices (estimates)</h4>
        <div className="form2">
          {Object.entries<any>(f.prices).map(([m, v]) => (
            <React.Fragment key={m}>
              <label className="field">{m} · input, USD per million tokens
                <input className="input" inputMode="decimal" value={v.inPerM}
                  onChange={(e) => setF({ ...f, prices: { ...f.prices, [m]: { ...v, inPerM: e.target.value } } })} /></label>
              <label className="field">{m} · output, USD per million tokens
                <input className="input" inputMode="decimal" value={v.outPerM}
                  onChange={(e) => setF({ ...f, prices: { ...f.prices, [m]: { ...v, outPerM: e.target.value } } })} /></label>
            </React.Fragment>))}
        </div>
        <p className="sub small" style={{ margin: 0 }}>Check prices in your DeepSeek console. Costs here are estimates, not bills.</p>

        <label className="field">Notes for the agent
          <textarea className="input" rows={4} value={f.agentNotes} maxLength={4000}
            placeholder={"e.g. No Friday calls. Beauty brands first. Keep answers short."}
            onChange={(e) => setF({ ...f, agentNotes: e.target.value })} />
          <small>Preferences only. Notes cannot weaken safety, reveal secrets, or turn sending on.</small></label>

        <div className="row">
          <button className="btn primary" disabled={!!busy}>{busy === "save" ? "Saving…" : "Save AI settings"}</button>
          <span className="sub small">Saving calls nothing and costs nothing.</span>
        </div>
      </form>

      <h4 className="subh">API key</h4>
      <div className="minis" style={{ marginBottom: 12 }}>
        {Object.entries<any>(keys).map(([p, k]) => (
          <div className="mini" key={p}><div className="k">{p === "deepseek" ? "DeepSeek" : "OpenAI-compatible"} key</div>
            <div className="v txt">{k.status === "set" ? "Saved" : "Not set"}</div>
            <div className="h">{k.status === "set"
              ? `${k.source === "env" ? "from private .env" : "encrypted in MailNex"}${k.updatedAt ? ` · ${when(k.updatedAt)} Dhaka` : ""} · never shown`
              : "chat uses mock"}</div>
            {k.status === "set" && k.source !== "env" &&
              <button className="btn danger" style={{ marginTop: 8 }} disabled={!!busy}
                onClick={() => deleteKey(p)}>Delete key</button>}
          </div>))}
        <div className="mini"><div className="k">AI cost this month (UTC)</div>
          <div className="v">${num(spend.spentUsd).toFixed(2)}</div>
          <div className="h">of ${nfmt(spend.monthlyBudgetUsd)} · ${num(spend.remainingUsd).toFixed(2)} left
            · {nfmt(spend.runs)} runs · estimate</div>
          {num(spend.monthlyBudgetUsd) > 0 && <div className="budgetbar" aria-hidden="true">
            <i style={{ width: `${Math.min(100, (num(spend.spentUsd) / num(spend.monthlyBudgetUsd)) * 100)}%` }} /></div>}
        </div>
      </div>
      <div className="form2">
        <label className="field">{keyProvider === "deepseek" ? "DeepSeek" : "Custom provider"} API key
          <input className="input mono" type="password" autoComplete="off" value={key}
            placeholder={keyRow.status === "set" ? "Saved — paste only to replace" : "Paste here, on your PC"}
            onChange={(e) => setKey(e.target.value)} />
          <small><b>Add it here on your PC. Never put it in chat or a screenshot.</b>{" "}
            It is encrypted at once, never shown again, and never logged.</small></label>
        <div className="field">Test
          <div className="row">
            <button className="btn" type="button" disabled={!key.trim() || !!busy} onClick={saveKey}>
              {busy === "key" ? "Encrypting…" : "Save key"}</button>
            <button className="btn" type="button" disabled={!!busy} onClick={runTest}>
              {busy === "test" ? "Calling…" : `Test ${label(f.provider)}`}</button>
          </div>
          <small>Mock makes no network call. Live test is one small call. It is blocked if budget is spent.</small>
        </div>
      </div>
      {test && (
        <div className={`card ${test.ok ? "okbox" : "errbox"}`} style={{ marginTop: 12 }} role="status">
          <p style={{ margin: 0 }}>
            {test.ok
              ? <><b>{label(test.provider)} answered.</b> Model <code>{test.model}</code>
                  {test.reply ? <> · said &ldquo;{test.reply}&rdquo;</> : null}
                  {test.latencyMs ? <> · {nfmt(test.latencyMs)} ms</> : null}
                  {test.costUsdEstimate !== undefined ? <> · ${num(test.costUsdEstimate).toFixed(6)} est.</> : null}
                  {" "}<span className="sub">{test.note}</span></>
              : <><b>Not connected. Nothing was spent.</b> <span className="sub">{test.error}</span></>}
          </p>
        </div>)}
      <ul className="trace">
        {arr(d.notes).map((n: string, i: number) => <li key={i}>{n}</li>)}
      </ul>
    </div>
  </>);
}

export function TrackingSettings() {
  const [d, setD] = useState<any>(undefined);
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await api("/api/settings/tracking");
    if (!r.ok) { setD(null); setErr(r.error); return; }
    setD(r.data); setF({ ...r.data.tracking });
  }, []);
  useEffect(() => { load(); }, [load]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setNote(""); setBusy(true);
    const r = await api("/api/settings/tracking", { method: "PUT", body: JSON.stringify({
      defaultTrackOpens: !!f.defaultTrackOpens, defaultTrackClicks: !!f.defaultTrackClicks,
      trackingBaseUrl: String(f.trackingBaseUrl ?? "").trim(), webBaseUrl: String(f.webBaseUrl ?? "").trim(),
      siteUrl: String(f.siteUrl ?? "").trim() }) });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setNote("Saved. This applies to new campaigns only.");
    await load();
  };
  if (d === undefined) return <><h3 id="tracking">Tracking</h3><Loading what="tracking settings" /></>;
  if (!d || !f) return <><h3 id="tracking">Tracking</h3><ErrBox error={err || "Tracking settings did not load. Try again."} onRetry={load} /></>;
  const toggle = (k: string, name: string, why: string) => (
    <div className="field">{name}
      <div><button type="button" className="switch" aria-pressed={!!f[k]}
        onClick={() => setF({ ...f, [k]: !f[k] })}><i />{f[k] ? "On for new campaigns" : "Off (recommended)"}</button></div>
      <small>{why}</small></div>);
  return (<>
    <h3 id="tracking">Tracking{" "}
      <span className="pill">off by default</span></h3>
    <ErrBox error={err} />
    {note && <div className="card okbox"><p style={{ margin: 0 }}>{note}</p></div>}
    <form className="card form" style={{ marginTop: 0 }} onSubmit={save}>
      <p className="sub" style={{ margin: 0, maxWidth: 820, lineHeight: 1.7 }}>
        Opens can be wrong: Apple, Gmail and scanners open mail automatically.
        Keep tracking off. Turn it on for one campaign in <a href="/campaigns">Campaigns</a> only for a test, then off.
        Replies and booked calls matter more.</p>
      <details className="fold"><summary>More</summary>
        <p className="sub small" style={{ margin: 0 }}>A tracking pixel can make personal email look like bulk mail.
        Opens never decide a send. See <code>docs/OPEN-TRACKING-ANALYSIS.md</code>.</p></details>
      <div className="form2">
        {toggle("defaultTrackOpens", "Track opens",
          "Adds a 1×1 pixel. Replies and booking mail are never tracked.")}
        {toggle("defaultTrackClicks", "Track clicks",
          "Only your audit, booking and site links. Safe, signed links only.")}
      </div>
      <div className="form2">
        <label className="field">Tracking domain
          <input className="input mono" placeholder="https://t.your-outreach-domain.com" value={f.trackingBaseUrl ?? ""}
            onChange={(e) => setF({ ...f, trackingBaseUrl: e.target.value })} />
          <small>Use your own subdomain with HTTPS. <b>Never use example.com.</b>
            Empty now means <code>{d.effectiveTrackingBaseUrl}</code> (demo).</small></label>
        <label className="field">Public web URL
          <input className="input mono" placeholder="https://book.your-domain.com" value={f.webBaseUrl ?? ""}
            onChange={(e) => setF({ ...f, webBaseUrl: e.target.value })} />
          <small>Booking and audit pages. Empty means <code>{d.effectiveWebBaseUrl}</code>.</small></label>
        <label className="field">Your site
          <input className="input mono" value={f.siteUrl ?? ""}
            onChange={(e) => setF({ ...f, siteUrl: e.target.value })} />
          <small>Only this site link can be tracked.</small></label>
        <div className="field">Link signing
          <div><span className={`pill ${d.appSecretSet ? "ok" : "bad"}`}>
            {d.appSecretSet ? "Ready" : "No app secret — tracking will not work"}</span></div>
          <small>Links are signed. IP addresses are hashed, never stored raw. {d.note}</small></div>
      </div>
      <div className="row"><button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save tracking settings"}</button>
        <span className="sub small">Per-campaign switches: <a href="/campaigns">Campaigns</a>.
          Numbers: <a href="/analytics#tracking">Analytics</a>.</span></div>
    </form>
  </>);
}
