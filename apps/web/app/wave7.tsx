"use client";
// Wave 7 shared pieces: safe markdown (React nodes, never HTML), the list
// health score WITH its formula, pagination, contextual tips, a prospect
// picker, once-only secrets, and the setup banner. Rules carried over:
// a score never travels alone, null is "not measured", demo is named demo,
// and a secret is a copy button — never page text.
import React, { useEffect, useMemo, useState } from "react";
import { api, post, arr, num, has, label, nfmt } from "./ui";
import { CopyBtn } from "./wave6";

/* ---- safe markdown: headings, lists, task lists, tables, fences, quotes,
   bold/italic/code, and links to our own pages or plain https. Help files
   and case studies are the owner's own text, but they still never become HTML. */
function inline(text: string, key = ""): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:\/(?![\/\\])[a-z0-9/_#.-]*|https:\/\/[^\s)]+)\)|_[^_\n]{2,}_|\*[^*\n]{2,}\*)/gi;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0], k = `${key}-${i++}`;
    if (t.startsWith("**")) out.push(<b key={k}>{inline(t.slice(2, -2), k)}</b>);
    else if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) {
      const mm = t.match(/^\[([^\]]+)\]\((.+)\)$/)!;
      out.push(mm[2].startsWith("https://")
        ? <a key={k} href={mm[2]} target="_blank" rel="noreferrer noopener">{mm[1]}</a>
        : <a key={k} href={mm[2]}>{mm[1]}</a>);
    } else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
export function Md({ text, dropTitle }: { text: any; dropTitle?: boolean }) {
  let src = String(text ?? "").replace(/\r/g, "");
  if (dropTitle) src = src.replace(/^\s*#\s+.*\n/, "");   // page already says it
  const lines = src.split("\n");
  const blocks: React.ReactNode[] = [];
  let list: { kind: "ul" | "ol" | "task"; items: { t: string; done?: boolean }[] } | null = null;
  let para: string[] = [], fence: string[] | null = null, quote: string[] = [], table: string[][] = [];
  const flushPara = () => { if (para.length) { blocks.push(<p key={blocks.length}>{inline(para.join(" "), `p${blocks.length}`)}</p>); para = []; } };
  const flushQuote = () => { if (quote.length) { blocks.push(<blockquote key={blocks.length}>{inline(quote.join(" "), `q${blocks.length}`)}</blockquote>); quote = []; } };
  const flushTable = () => {
    if (!table.length) return;
    const [head, ...rows] = table; table = [];
    blocks.push(<div className="tablewrap" key={blocks.length}><table>
      <thead><tr>{head.map((c, i) => <th key={i}>{inline(c, `th${i}`)}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{inline(c, `td${i}-${j}`)}</td>)}</tr>)}</tbody>
    </table></div>);
  };
  const flushList = () => {
    if (!list) return;
    const l = list; list = null;
    const items = l.items.map((x, i) => l.kind === "task"
      ? <li key={i}><input type="checkbox" checked={!!x.done} readOnly aria-label={x.done ? "Done" : "Not done"} />
          <span>{inline(x.t, `t${blocks.length}-${i}`)}</span></li>
      : <li key={i}>{inline(x.t, `l${blocks.length}-${i}`)}</li>);
    blocks.push(l.kind === "ol" ? <ol key={blocks.length}>{items}</ol>
      : <ul key={blocks.length} className={l.kind === "task" ? "task" : undefined}>{items}</ul>);
  };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); flushTable(); };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (fence !== null) {
      if (/^```/.test(line.trim())) { blocks.push(<pre key={blocks.length}>{fence.join("\n")}</pre>); fence = null; }
      else fence.push(raw);
      continue;
    }
    if (/^```/.test(line.trim())) { flushAll(); fence = []; continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;    // separator row
      flushPara(); flushList(); flushQuote();
      table.push(line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim()));
      continue;
    }
    if (table.length) flushTable();
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const task = line.match(/^\s*[-•]\s+\[( |x|X)\]\s+(.*)$/);
    const ul = line.match(/^\s*[-•]\s+(.*)$/), ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (h) { flushAll();
      blocks.push(h[1].length <= 2 ? <h4 key={blocks.length}>{inline(h[2], `h${blocks.length}`)}</h4>
        : <h5 key={blocks.length}>{inline(h[2], `h${blocks.length}`)}</h5>); }
    else if (/^\s*>\s?/.test(line)) { flushPara(); flushList(); quote.push(line.replace(/^\s*>\s?/, "")); }
    else if (task || ul || ol) { flushPara(); flushQuote();
      const kind = task ? "task" : ol ? "ol" : "ul";
      if (!list || list.kind !== kind) { flushList(); list = { kind: kind as any, items: [] }; }
      list.items.push(task ? { t: task[2], done: task[1].toLowerCase() === "x" } : { t: (ul ?? ol)![1] }); }
    else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { flushAll(); blocks.push(<hr key={blocks.length} />); }
    else if (!line.trim()) flushAll();
    else if (list && /^\s{2,}/.test(raw)) list.items[list.items.length - 1].t += " " + line.trim();
    else { flushList(); flushQuote(); para.push(line.trim()); }
  }
  if (fence !== null && fence.length) blocks.push(<pre key={blocks.length}>{fence.join("\n")}</pre>);
  flushAll();
  return <div className="md">{blocks}</div>;
}

/** Client pagination for long local lists (dedupe runs to hundreds of smoke
 *  rows). Page state resets when the underlying list shrinks under it. */
export function usePaged<T>(rows: T[], size = 10) {
  const [p, setP] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(p, pages - 1);
  return { page, pages, setP, size, total: rows.length,
    slice: rows.slice(page * size, page * size + size) };
}
export function Pager({ s, what = "rows" }: { s: any; what?: string }) {
  if (s.total <= s.size) return s.total
    ? <p className="sub small" style={{ marginTop: 12 }}>{nfmt(s.total)} {s.total===1?what.replace(/s$/,""):what} </p> : null;
  const from = s.page * s.size + 1, to = Math.min(s.total, from + s.size - 1);
  return <nav className="pager" aria-label={`${what} pages`}>
    <button className="btn quiet" disabled={s.page === 0} onClick={() => s.setP(s.page - 1)}>← Previous</button>
    <span className="of" aria-live="polite">{nfmt(from)}–{nfmt(to)} of {nfmt(s.total)} {what} · page {s.page + 1} of {s.pages}</span>
    <button className="btn quiet" disabled={s.page >= s.pages - 1} onClick={() => s.setP(s.page + 1)}>Next →</button>
    {s.pages > 4 && <><button className="btn quiet" disabled={s.page === 0} onClick={() => s.setP(0)}>First</button>
      <button className="btn quiet" disabled={s.page >= s.pages - 1} onClick={() => s.setP(s.pages - 1)}>Last</button></>}
  </nav>;
}

/** List health, never as a naked number: verdict, every penalty with its
 *  count and why, the formula in words, and catch-all as NOT measured. */
export function Health({ h, compact }: { h: any; compact?: boolean }) {
  if (!h) return <p className="sub" style={{ margin: 0 }}>No score yet — preview first.</p>;
  const c = h.counts ?? {};
  const band = h.score == null ? "" : h.score >= 80 ? "good" : h.score >= 60 ? "warn" : "bad";
  const count = (k: string, l: string, hint?: string) => (
    <div className="mini" key={k}><div className="k">{l}</div>
      <div className={`v${c[k] == null ? " txt" : ""}`}>{c[k] == null ? "Not measured" : nfmt(c[k])}</div>
      {hint ? <div className="h">{hint}</div> : null}</div>);
  return <div>
    <div className="score">
      <div>
        <div className="n">{h.score == null ? "—" : h.score}<small> / 100</small></div>
        <div className={`band ${band}`} role="img"
          aria-label={h.score == null ? "List health not scored" : `List health ${h.score} of 100`}>
          <i style={{ width: `${Math.max(0, Math.min(100, num(h.score)))}%` }} /></div>
        <div className="li-m" style={{ marginTop: 8 }}>{nfmt(h.total)} rows · not inbox proof</div>
      </div>
      <div style={{ minWidth: 0 }}>
        <b style={{ fontSize: 17, lineHeight: 1.4 }}>{h.verdict}</b>
        <p className="sub small" style={{ margin: "8px 0 0", lineHeight: 1.65 }}>{h.formula}</p>
        {h.catchAllNote && <p className="sub small" style={{ margin: "6px 0 0", lineHeight: 1.65 }}>
          <b style={{ color: "var(--text)" }}>Catch-all:</b> {h.catchAllNote}</p>}
      </div>
    </div>
    {!compact && <div className="minis" style={{ marginTop: 18 }}>
      {count("valid", "Valid")}{count("invalid", "Invalid email")}
      {count("duplicateInFile", "Duplicates")}{count("alreadyKnown", "Already known")}
      {count("suppressed", "Do not email", "never mail")}
      {count("role", "Role emails", "info@ / hello@")}
      {count("freeMail", "Free email")}{count("likelyTypos", "Likely typos")}
      {count("missingName", "No first name")}
      {count("catchAll", "Catch-all", c.catchAll == null ? "needs email check — not 0" : "slow lane")}
      {count("verifiedInvalid", "Bad (checked)", c.verifiedInvalid == null ? "needs email check" : undefined)}
      {count("uniqueDomains", "Domains")}
    </div>}
    {arr(h.penalties).length > 0 && <>
      <p className="subh">Where the points went</p>
      {arr(h.penalties).map((p: any, i: number) => <div className="penalty" key={i}>
        <span><b>{label(p.label)}</b> <span className="sub">· {nfmt(p.count)} row{num(p.count) === 1 ? "" : "s"}</span></span>
        <span className="pts">−{p.points}</span>
        <span className="why">{p.why}</span></div>)}
    </>}
    {arr(h.crowdedDomains).length > 0 && <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>
      <b style={{ color: "var(--text)" }}>Crowded domains:</b>{" "}
      {arr(h.crowdedDomains).map((d: any) => typeof d === "string" ? d : `${d.domain} (${nfmt(d.count)} people)`).join(" · ")}
      {" "}— pick the founder.</p>}
  </div>;
}

/** A contextual tip the owner can dismiss for good (stored server-side, so it
 *  stays dismissed on every device that talks to this MailNex). */
export function Tip({ id, title, href, hrefText, children }: any) {
  const [show, setShow] = useState<boolean | null>(null);
  useEffect(() => { (async () => {
    const r = await api("/api/help?q=__tips__");
    setShow(r.ok ? !arr(r.data?.dismissedTips).includes(id) : true);
  })(); }, [id]);
  if (!show) return null;
  return <div className="tip" role="note">
    <span className="node-sq" aria-hidden="true" style={{ marginTop: 6 }} />
    <span><b>{title}</b> {children}{href ? <> <a href={href}>{hrefText ?? "Guide"}</a></> : null}</span>
    <button className="btn quiet x" aria-label={`Dismiss tip: ${title}`}
      onClick={async () => { setShow(false); await post(`/api/help/tips/${encodeURIComponent(id)}/dismiss`, {}); }}>Dismiss</button>
  </div>;
}

/** Prospect picker over /api/leads. Search narrows; the select stays short
 *  enough to use with a keyboard. Demo rows say demo in their own names. */
export function useLeads() {
  const [leads, setLeads] = useState<any[] | null>(null);
  useEffect(() => { (async () => {
    const r = await api("/api/leads");
    setLeads(r.ok ? arr(r.data?.leads ?? r.data?.rows ?? r.data)
      .map((x: any) => ({ ...(x.lead ?? x), company: x.company })) : []);
  })(); }, []);
  return leads;
}
export const leadName = (l: any) =>
  `${l?.company?.name ?? l?.email ?? "Prospect"}${l?.firstName ? ` — ${l.firstName}` : ""} · ${l?.email ?? ""}`;
export function LeadPicker({ leads, value, onChange, labelText = "Prospect", hint }: any) {
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    const all = arr(leads);
    const hit = n ? all.filter((l: any) => leadName(l).toLowerCase().includes(n)
      || String(l.company?.domain ?? "").toLowerCase().includes(n)) : all;
    const sel = all.find((l: any) => l.id === value);
    return (sel && !hit.some((l: any) => l.id === value) ? [sel, ...hit] : hit).slice(0, 60);
  }, [leads, q, value]);
  return <div className="form2" style={{ gap: 12 }}>
    <label className="field">Find
      <input className="input" value={q} placeholder="Search…" onChange={e => setQ(e.target.value)} />
      <small>{leads === null ? "Loading…" : `${nfmt(arr(leads).length)} prospects${q ? ` · ${nfmt(rows.length)} shown` : " · first 60"}`}</small>
    </label>
    <label className="field">{labelText}
      <select className="input" value={value ?? ""} onChange={e => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {rows.map((l: any) => <option key={l.id} value={l.id}>{leadName(l)}</option>)}
      </select>
      {hint ? <small>{hint}</small> : null}
    </label>
  </div>;
}

/** Once-only value (invoice link, API key, webhook secret). The value lives
 *  in memory and in the copy button only — masked on screen, never logged,
 *  gone when the page moves. That is the design, not a redaction. */
export function OnceBox({ title, value, masked, note, copyLabel = "Copy it now", onDone }: any) {
  if (!value) return null;
  return <div className="once" role="alert">
    <div className="row" style={{ justifyContent: "space-between" }}>
      <b style={{ fontSize: 15 }}>{title}</b><span className="pill warn">Once · hidden on screen</span></div>
    <p className="masked" style={{ margin: "10px 0 0", fontSize: 13 }} aria-label="Hidden on screen">{masked}</p>
    <p className="sub small" style={{ margin: "8px 0 0", lineHeight: 1.65 }}>{note}</p>
    <div className="row" style={{ marginTop: 14 }}>
      <CopyBtn text={value} label={copyLabel} done="Copied — store safely" />
      {onDone && <button className="btn quiet" onClick={onDone}>Hide</button>}
    </div>
  </div>;
}

export const centsOf = (s: any) => {
  const n = Number(String(s ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
export const dateOnly = (v: any) => !v ? "—"
  : new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric" })
      .format(new Date(v));
export const EVENTS: [string, string][] = [
  ["positive_reply", "Positive reply"], ["booking_created", "Booking"],
  ["bounce_spike", "Bounce spike"], ["proposal_accepted", "Proposal accepted"],
  ["invoice_paid", "Invoice paid"],
  // Wave 8: box health is opt-in per alert channel, off by default, and its
  // text carries no prospect data. Webhooks never offer it (see below).
  ["ops_alert", "Box health (ops alerts)"], ["test", "Test"],
];
export function EventPicks({ value, onChange, events }: any) {
  // A caller that passes the server's webhook event list gets webhook
  // events only: ops alerts go to alert channels the owner opted in, never to
  // a Zapier catch-hook that happened to share an enum.
  const list = arr(events).length
    ? EVENTS.filter(([id]) => id !== "ops_alert" && arr(events).includes(id)) : EVENTS;
  return <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
    <legend className="subh" style={{ marginTop: 0 }}>Events</legend>
    <div className="chips" style={{ marginTop: 8 }}>
      {list.map(([id, l]) => <button type="button" key={id} className="chip"
        aria-pressed={arr(value).includes(id)}
        style={arr(value).includes(id) ? { borderColor: "var(--violet)", background: "var(--accent-soft)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
        onClick={() => onChange(arr(value).includes(id) ? arr(value).filter((x: string) => x !== id) : [...arr(value), id])}>{l}</button>)}
    </div>
  </fieldset>;
}

/** First-run banner on the dashboard: real progress from evidence, one next
 *  step, dismissible, and always reopenable from Setup guide. */
export function SetupBanner() {
  const [s, setS] = useState<any>(null);
  useEffect(() => { (async () => { const r = await api("/api/onboarding"); if (r.ok) setS(r.data); })(); }, []);
  if (!s || s.dismissed || num(s.percent) >= 100) return null;
  return <section className="card" aria-label="Setup progress" style={{ marginBottom: 12, borderLeft: "3px solid var(--violet)" }}>
    <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
      <div style={{ minWidth: 0, maxWidth: 760 }}>
        <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Setup · {nfmt(s.done)} of {nfmt(s.total)} proven
          {num(s.skipped) ? ` · ${nfmt(s.skipped)} skipped on purpose` : ""}</p>
        <b style={{ fontSize: 18, display: "block", marginTop: 8, lineHeight: 1.35 }}>
          {s.next ? `Next: ${s.next.label}` : "Setup done — pilot next"}</b>
        <p className="sub small" style={{ margin: "7px 0 0", lineHeight: 1.65 }}>
          {s.next?.evidence ?? s.note}</p>
        <div className="progress" style={{ marginTop: 12, maxWidth: 420 }} role="img"
          aria-label={`Setup ${num(s.percent)} percent proven`}><i style={{ width: `${num(s.percent)}%` }} /></div>
      </div>
      <div className="row">
        <a className="btn primary" href="/start">Open setup guide</a>
        <button className="btn quiet" onClick={async () => {
          const r = await post("/api/onboarding/dismiss", { dismissed: true }); if (r.ok) setS(r.data);
        }}>Hide</button>
      </div>
    </div>
  </section>;
}
export { has };
