"use client";
// The MailNex operator — chat that actually runs the system.
// Every number on this page comes from a tool result the API returned; the
// page itself computes nothing about the business. Safety shape, visible:
// read tools just answer, safe writes say what they changed, anything
// dangerous stops at an approval card with the exact action on it, and the
// "never" list is tools that do not exist. Mock (no key) = same tools and
// gates, deterministic commands instead of free language — labelled as such.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, post, patch, arr, num, has, label, when, readable, nfmt, Shell, Loading, ErrBox } from "../ui";
import { download } from "../wave6";

/* ---- safe markdown-ish renderer: React nodes only, never raw HTML.
   Headings, bold, italic, code, fences, bullets, numbers, links to our
   own pages. Anything else is plain text, so model output (or a prospect
   reply quoted inside it) can never inject markup. ---- */
function inline(text: string, key = ""): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:\/(?![\/\\])[a-z0-9/_#-]*)\)|_[^_\n]{2,}_|\*[^*\n]{2,}\*)/gi;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0], k = `${key}-${i++}`;
    if (t.startsWith("**")) out.push(<b key={k}>{inline(t.slice(2, -2), k)}</b>);
    else if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("[")) {
      const mm = t.match(/^\[([^\]]+)\]\((\/(?![\/\\])[a-z0-9/_#-]*)\)$/i)!;
      out.push(<a key={k} href={mm[2]}>{mm[1]}</a>);
    } else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function Md({ text }: { text: any }) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [], fence: string[] | null = null;
  const flushPara = () => { if (para.length) { blocks.push(<p key={blocks.length}>{inline(para.join(" "), `p${blocks.length}`)}</p>); para = []; } };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((x, i) => <li key={i}>{inline(x, `l${blocks.length}-${i}`)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (fence !== null) {
      if (/^```/.test(line.trim())) { blocks.push(<pre key={blocks.length}>{fence.join("\n")}</pre>); fence = null; }
      else fence.push(raw);
      continue;
    }
    if (/^```/.test(line.trim())) { flushPara(); flushList(); fence = []; continue; }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const ul = line.match(/^\s*[-•]\s+(.*)$/), ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (h) { flushPara(); flushList();
      blocks.push(h[1].length <= 2 ? <h4 key={blocks.length}>{inline(h[2], `h${blocks.length}`)}</h4>
        : <h5 key={blocks.length}>{inline(h[2], `h${blocks.length}`)}</h5>); }
    else if (ul || ol) { flushPara();
      const ordered = !!ol;
      if (!list || list.ordered !== ordered) { flushList(); list = { ordered, items: [] }; }
      list.items.push((ul ?? ol)![1]); }
    else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { flushPara(); flushList(); blocks.push(<hr key={blocks.length} />); }
    else if (!line.trim()) { flushPara(); flushList(); }
    else if (list && /^\s{2,}/.test(raw)) list.items[list.items.length - 1] += " " + line.trim();
    else { flushList(); para.push(line.trim().replace(/^>\s?/, "")); }
  }
  if (fence !== null && fence.length) blocks.push(<pre key={blocks.length}>{fence.join("\n")}</pre>);
  flushPara(); flushList();
  return <div className="md">{blocks}</div>;
}

const TIERS: Record<string, [string, string, string]> = {
  read: ["Read only", "blue", "Answers only. Changes nothing."],
  write_safe: ["Safe change", "violet", "Small change. Says what it did."],
  confirm: ["Needs your OK", "warn", "Waits for you. Nothing happens yet."],
};
const STATUS: Record<string, [string, string]> = {
  done: ["Done", "ok"], awaiting_approval: ["Waiting for you", "warn"],
  refused: ["Blocked", "bad"], error: ["Failed", "bad"],
};
const SKIP = /secret|token|password|credential|api[_-]?key|(^id$|Id$|_id$)/i;
const clean = (v: any) => v && typeof v === "object" && !Array.isArray(v)
  ? Object.entries(v).filter(([k, x]) => !SKIP.test(k) && x !== null && x !== "" && x !== undefined) : [];

/** One readable line from a tool result — scalars and counts, not a JSON dump. */
function resultLine(r: any): string {
  if (r === null || r === undefined) return "";
  if (typeof r !== "object") return String(r).slice(0, 240);
  if (typeof r.note === "string" && clean(r).length <= 3) return r.note;
  const bits: string[] = [];
  for (const [k, v] of clean(r)) {
    if (bits.length >= 6) break;
    if (k === "note" || k === "demo" || k === "timezone" || k === "at") continue;
    if (Array.isArray(v)) bits.push(`${nfmt(v.length)} ${label(k).toLowerCase()}`);
    else if (typeof v === "number" || typeof v === "boolean") bits.push(`${label(k).toLowerCase()} ${typeof v === "boolean" ? (v ? "yes" : "no") : nfmt(v)}`);
    else if (typeof v === "string" && v.length <= 70 && !/^[0-9a-f-]{30,}$/i.test(v)) bits.push(`${label(k).toLowerCase()}: ${v}`);
    else if (v && typeof v === "object") {
      const inner = clean(v).filter(([, x]) => typeof x === "number").slice(0, 3)
        .map(([ik, x]: any) => `${label(ik).toLowerCase()} ${nfmt(x)}`).join(", ");
      if (inner) bits.push(`${label(k).toLowerCase()} (${inner})`);
    }
  }
  return bits.join(" · ");
}

function ToolCard({ c }: any) {
  const [tierName, tierCls] = TIERS[c.tier] ?? [label(c.tier), ""];
  const [stName, stCls] = STATUS[c.status] ?? [label(c.status ?? "done"), ""];
  const args = clean(c.args), detail = clean(c.result).filter(([k]) => k !== "byDay");
  const line = c.error ? String(c.error) : resultLine(c.result);
  return (
    <div className="toolcard">
      <div className="th">
        <span className="node-sq" aria-hidden="true" />
        <span className="tn">{label(c.tool)}</span>
        <span className={`pill ${tierCls}`}>{tierName}</span>
        <span className={`pill ${stCls}`}>{stName}</span>
        <code className="muted" style={{ fontSize: 11 }}>{c.tool}</code>
      </div>
      {c.summary && <div className="ts">{c.summary}</div>}
      {line && line !== c.summary && <div className="ts">{line}</div>}
      {(args.length > 0 || detail.length > 0) && (
        <details><summary>Details</summary>
          <dl className="kv">
            {args.map(([k, v]: any) => <div key={"a" + k} style={{ display: "contents" }}>
              <dt>{label(k)}</dt><dd>{readable(v).slice(0, 300)}</dd></div>)}
            {detail.slice(0, 14).map(([k, v]: any) => <div key={k} style={{ display: "contents" }}>
              <dt>{label(k)}</dt><dd>{Array.isArray(v)
                ? `${nfmt(v.length)} rows${v.length ? ` — first: ${readable(v[0]).slice(0, 220)}` : ""}`
                : readable(v).slice(0, 420)}</dd></div>)}
          </dl>
          <p className="sub small" style={{ margin: "8px 0 0" }}>Secrets are hidden here.</p>
        </details>)}
    </div>);
}

function ApprovalCard({ card, approval, onDecide, busy }: any) {
  const status = approval?.status ?? "pending";
  const pending = status === "pending";
  const created = approval?.createdAt ? new Date(approval.createdAt).getTime() : null;
  const expires = created ? new Date(created + 24 * 3600e3) : null;
  return (
    <div className={`approval${status === "executed" ? " done" : pending ? "" : " no"}`}
      role="group" aria-label={`Approval: ${label(card.tool)}`}>
      <div className="ah">
        <span className="node-sq" aria-hidden="true" />
        <b>{pending ? "Needs your OK" : status === "executed" ? "Approved and done"
          : status === "rejected" ? "Rejected — nothing done" : label(status)}</b>
        <span className="pill warn">{label(card.tool)}</span>
      </div>
      <div className="exact">{approval?.summary ?? card.summary}</div>
      <p className="sub small" style={{ margin: "8px 0 0" }}>
        {pending
          ? <>Nothing done yet. Safety checks still apply.
              {expires ? ` Expires ${when(expires)} Dhaka.` : ""}</>
          : status === "executed"
            ? <>{approval?.result?.note ?? "Done, with safety checks."}
                {approval?.decidedAt ? ` ${when(approval.decidedAt)} Dhaka.` : ""}</>
            : <>{approval?.decidedAt ? `${when(approval.decidedAt)} Dhaka. ` : ""}Nothing was done.</>}
      </p>
      {pending && (
        <div className="acts">
          <button className="btn primary" disabled={busy}
            onClick={() => onDecide(approval?.id ?? card.approvalId, "approve")}>
            {busy ? "Working…" : "Approve"}</button>
          <button className="btn danger" disabled={busy}
            onClick={() => onDecide(approval?.id ?? card.approvalId, "reject")}>Reject</button>
          <span className="sub small">Or ignore it — it expires.</span>
        </div>)}
    </div>);
}

export default function Agent() {
  const [caps, setCaps] = useState<any>(undefined);
  const [convs, setConvs] = useState<any[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [conv, setConv] = useState<any>(null);          // null = new chat
  const [messages, setMessages] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [memory, setMemory] = useState<any[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [optimistic, setOptimistic] = useState("");
  const [meta, setMeta] = useState<any>(null);          // usage / redaction / model error
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [deciding, setDeciding] = useState("");
  const [memText, setMemText] = useState("");
  const [memKind, setMemKind] = useState("preference");
  // Wave 6: gated SSE (tools/approvals finish, THEN text chunks — never
  // claimed as token streaming), language, briefs, search/export, voice.
  const [stream, setStream] = useState<any>(null);   // {note, cards, text}
  const [prefs, setPrefs] = useState<any>(null);
  const [brief, setBrief] = useState<any>(null); const [briefOpen, setBriefOpen] = useState(false);
  const [searchQ, setSearchQ] = useState(""); const [searchOut, setSearchOut] = useState<any>(null);
  const [listening, setListening] = useState(false); const [voiceOk, setVoiceOk] = useState(false);
  const recRef = useRef<any>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const firstLoad = useRef(true);
  const sendRef = useRef<((raw?: string) => void) | null>(null);

  const scrollDown = () => requestAnimationFrame(() => {
    const el = threadRef.current; if (el) el.scrollTop = el.scrollHeight;
  });
  const loadConvs = useCallback(async () => {
    const r = await api("/api/agent/conversations");
    if (r.ok) { setConvs(arr(r.data?.conversations)); setPendingTotal(num(r.data?.pendingApprovals)); }
    return r.ok ? arr(r.data?.conversations) : [];
  }, []);
  const loadMemory = useCallback(async () => {
    const r = await api("/api/agent/memory");
    if (r.ok) setMemory(arr(r.data?.memory ?? r.data));
  }, []);
  const open = useCallback(async (id: string, scroll: "bottom" | "top" | "keep" = "bottom") => {
    const r = await api(`/api/agent/conversations/${encodeURIComponent(id)}`);
    if (!r.ok) { setErr(r.error); return; }
    setConv(r.data.conversation); setMessages(arr(r.data.messages)); setApprovals(arr(r.data.approvals));
    setErr("");
    if (scroll === "bottom") scrollDown();
    else if (scroll === "top") requestAnimationFrame(() => { if (threadRef.current) threadRef.current.scrollTop = 0; });
  }, []);

  useEffect(() => { (async () => {
    const [c, list] = await Promise.all([api("/api/agent/capabilities"), loadConvs()]);
    setCaps(c.ok ? c.data : null); if (!c.ok) setErr(c.error);
    loadMemory();
    const q = new URLSearchParams(window.location.search);
    const wanted = q.get("c");
    const target = wanted && list.some((x: any) => x.id === wanted) ? wanted
      : q.get("new") ? null : list[0]?.id;
    if (target) await open(target, q.get("top") ? "top" : "bottom");
    const [pr, br] = await Promise.all([api("/api/agent/preferences"), api("/api/agent/briefs")]);
    if (pr.ok) setPrefs(pr.data);
    if (br.ok) setBrief(arr(br.data?.briefs)[0] ?? null);
    setVoiceOk(!!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition));
    firstLoad.current = false;
    const ask = q.get("ask");
    if (ask) { window.history.replaceState({}, "", "/agent"); sendRef.current?.(ask); }
  })(); }, [loadConvs, loadMemory, open]);

  const send = async (raw?: string) => {
    const content = (raw ?? text).trim();
    if (!content || sending) return;
    setErr(""); setNote(""); setMeta(null); setText(""); setOptimistic(content); setSending(true);
    scrollDown();
    let id = conv?.id;
    if (!id) {
      const r = await post("/api/agent/conversations", {});
      if (!r.ok) { setSending(false); setOptimistic(""); setText(content); setErr(r.error); return; }
      id = (r.data?.conversation ?? r.data)?.id;
    }
    // SSE via fetch+ReadableStream (POST, so EventSource cannot). The turn
    // is gated first — tools, approvals, budget, redaction — then status,
    // tool/approval cards and text chunks arrive. That order is the safety
    // property, and the UI says so instead of faking token streaming.
    let data: any = null, streamErr = "";
    try {
      const res = await fetch(`/api/agent/conversations/${encodeURIComponent(id)}/messages/stream`, {
        method: "POST", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ content }) });
      if (!res.body) throw new Error("no stream");
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
      setStream({ note: "", cards: [], text: "" });
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = frame.match(/^event: (.+)$/m)?.[1]?.trim();
          const raw = frame.match(/^data: (.+)$/m)?.[1];
          if (!ev || !raw) continue;
          let v: any; try { v = JSON.parse(raw); } catch { continue; }
          if (ev === "status") setStream((x: any) => ({ ...(x ?? { cards: [], text: "" }), note: v.note ?? "" }));
          else if (ev === "tool" || ev === "approval")
            setStream((x: any) => ({ ...(x ?? { note: "", text: "" }), cards: [...(x?.cards ?? []), v] }));
          else if (ev === "delta") { setStream((x: any) => ({ ...(x ?? { note: "", cards: [] }), text: (x?.text ?? "") + (v.text ?? "") })); scrollDown(); }
          else if (ev === "done") data = v;
          else if (ev === "error") streamErr = v.error ?? "The chat turn failed.";
        }
      }
    } catch { /* fall through to the plain endpoint below */ }
    if (!data && !streamErr) {
      const r = await post(`/api/agent/conversations/${encodeURIComponent(id)}/messages`, { content });
      if (r.ok) data = r.data; else streamErr = r.error;
    }
    setSending(false); setOptimistic(""); setStream(null);
    if (!data) { setText(content); setErr(streamErr || "Agent did not answer. Nothing changed."); return; }
    setMeta({ usage: data?.usage, redacted: arr(data?.redacted), modelError: data?.modelError,
      mockReason: data?.mockReason, live: data?.live, model: data?.model, intent: data?.intent });
    await open(id); await loadConvs(); loadMemory();
    const c = await api("/api/agent/capabilities"); if (c.ok) setCaps(c.data);
  };

  sendRef.current = send;
  const decide = async (id: string, what: "approve" | "reject") => {
    if (!id || deciding) return;
    setDeciding(id); setErr(""); setNote("");
    const r = await post(`/api/agent/approvals/${encodeURIComponent(id)}/${what}`, {});
    setDeciding("");
    if (!r.ok) { setErr(r.error); return; }
    setNote(r.data?.alreadyDecided ? "Already decided. Nothing ran twice."
      : what === "approve" ? "Approved. See result below." : "Rejected. Nothing done.");
    if (conv?.id) await open(conv.id);
    await loadConvs();
  };

  const delConv = async (c: any) => {
    if (!window.confirm(`Delete chat “${c.title}”?`)) return;
    const r = await api(`/api/agent/conversations/${encodeURIComponent(c.id)}`, { method: "DELETE" });
    if (!r.ok) { setErr(r.error); return; }
    if (conv?.id === c.id) { setConv(null); setMessages([]); setApprovals([]); }
    await loadConvs();
  };
  const addMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memText.trim()) return;
    const r = await post("/api/agent/memory", { content: memText.trim(), kind: memKind });
    if (!r.ok) { setErr(r.error); return; }
    setMemText(""); setNote("Saved. Memory never beats safety rules.");
    loadMemory();
  };
  const delMemory = async (m: any) => {
    const r = await api(`/api/agent/memory/${encodeURIComponent(m.id)}`, { method: "DELETE" });
    if (!r.ok) { setErr(r.error); return; }
    loadMemory();
  };

  const p = caps?.provider ?? {}, live = !!p.live;
  const spend = p.spend ?? {}, budget = num(p.monthlyBudgetUsd);
  const approvalById = Object.fromEntries(approvals.map((a: any) => [a.id, a]));
  const suggestions = ["What needs me today?", "Morning brief", "What is working?",
    "Who is waiting for a reply?", "Show pilot plan", "Will emails reach inbox?"];
  const tools = arr(caps?.tools);

  return (
    <Shell active="/agent" title="Agent"
      sub={caps?.demo ? "Ask, or tell it what to do. Demo — test data." : "Ask, or tell it what to do."}>
      {caps === undefined && <Loading what="agent" />}
      <ErrBox error={err} />
      {note && <div className="card okbox" style={{ margin: "0 0 12px" }}><p style={{ margin: 0 }}>{note}</p></div>}
      {meta?.modelError && (
        <div className="card" style={{ margin: "0 0 12px", borderColor: "#EAD9AE", background: "var(--warn-bg)" }} role="alert">
          <p style={{ margin: 0 }}><b>AI could not answer. Nothing was guessed.</b>{" "}
            <span className="sub">{String(meta.modelError)} <a href="/settings#ai">Open AI settings</a></span></p>
        </div>)}
      {arr(meta?.redacted).length > 0 && (
        <div className="card errbox" style={{ margin: "0 0 12px" }} role="alert">
          <p style={{ margin: 0 }}><b>A secret was hidden before saving.</b>{" "}
            Never paste keys in chat. Use <a href="/settings#ai">Settings → AI</a>.
            If it was a real key, make a new one.</p>
        </div>)}

      {caps && (<>
        <section className="card brief" style={{ marginBottom: 12 }} aria-label="Morning brief">
          <div className="row" style={{ alignItems: "flex-start" }}>
            <span style={{ minWidth: 0, flex: 1 }}>
              <span className="eyebrow"><span className="node-sq" aria-hidden="true" /> Morning brief</span>
              <div style={{ fontSize: 17, fontWeight: 600, marginTop: 6 }}>
                {brief ? brief.title : "No brief yet today"}</div>
              <p className="sub small" style={{ margin: "5px 0 0", lineHeight: 1.65, maxWidth: 820 }}>
                {brief
                  ? <>{arr(brief.data?.needsYou).length
                      ? <><b style={{ color: "var(--text)" }}>{nfmt(arr(brief.data.needsYou).length)} need you.</b> {arr(brief.data.needsYou)[0]}</>
                      : "Nothing needs you."}
                      {brief.data?.demo ? " Demo — test data." : ""}</>
                  : "Your daily summary."}
              </p>
              {/* Box health rides the brief (worst first, info kept out), so a
                  dead worker is in the morning page, not only in Ops. */}
              {arr(brief?.data?.opsWarnings).length > 0 && <div style={{ marginTop: 8, maxWidth: 820 }} role="status">
                {arr(brief.data.opsWarnings).map((w: any, i: number) => <div className="check" key={i} style={{ padding: "7px 0" }}>
                  <span className={`sev ${/\[critical\]/i.test(String(w)) ? "critical" : "warn"}`} aria-hidden="true" />
                  <span className="sub" style={{ fontSize: 13, lineHeight: 1.65 }}>
                    <b style={{ color: "var(--text)" }}>System.</b> {String(w).replace(/^Ops \[(critical|warning)\]:\s*/i, "")}{" "}
                    <a href="/ops#alerts">Open system</a></span>
                </div>)}
              </div>}
            </span>
            <span className="row no-print">
              {brief && <button className="btn" onClick={() => setBriefOpen(!briefOpen)} aria-expanded={briefOpen}>
                {briefOpen ? "Close brief" : "Read brief"}</button>}
              <button className="btn primary" disabled={sending} onClick={async () => {
                const r = await post("/api/agent/briefs", { kind: "morning", force: true });
                if (r.ok) { setBrief(r.data.brief); setBriefOpen(true);
                  setNote("New brief ready."); }
                else setErr(r.error); }}>Make new brief</button>
            </span>
          </div>
          {briefOpen && brief && <div style={{ marginTop: 16, borderTop: "1px solid var(--line)", paddingTop: 14, maxWidth: 860 }}>
            <Md text={brief.body} />
            <p className="sub small" style={{ marginTop: 12 }}>Numbers from when this was made.</p>
          </div>}
          {prefs && <div className="row" style={{ marginTop: 14, borderTop: "1px solid var(--line)", paddingTop: 12 }}>
            <b style={{ fontSize: 13 }}>Operator language</b>
            <span className="seg" role="group" aria-label="Operator language">
              {[["en", "English"], ["bn", "বাংলা"], ["mixed", "Mixed"]].map(([v, t]) =>
                <button key={v} aria-pressed={prefs.language === v} onClick={async () => {
                  const r = await patch("/api/agent/preferences", { language: v });
                  if (r.ok) { setPrefs({ ...prefs, ...r.data });
                    setNote(v === "en" ? "Language: English." : "ভাষা বদলানো হয়েছে।"); }
                  else setErr(r.error); }}>{t}</button>)}
            </span>
            <span className="sub small">Chat only.</span>
            <span className="row" style={{ marginLeft: "auto" }}>
              <button className="switch" aria-pressed={!!prefs.morningBrief?.enabled} onClick={async () => {
                const r = await patch("/api/agent/preferences",
                  { morningBrief: { enabled: !prefs.morningBrief?.enabled } });
                if (r.ok) setPrefs({ ...prefs, ...r.data }); else setErr(r.error); }}>
                <i />Morning brief {prefs.morningBrief?.enabled ? `on · ${prefs.morningBrief.time ?? "09:30"} Dhaka` : "off"}</button>
            </span>
          </div>}
        </section>
        <div className="agent-grid">
          <div className="agent-side">
            <section className="card" aria-label="Chats">
              <div className="panel-head" style={{ marginBottom: 10 }}>
                <h3 style={{ fontSize: 14 }}>Chats</h3>
                {pendingTotal > 0 && <span className="pill warn">{nfmt(pendingTotal)} waiting</span>}
              </div>
              <button className="btn primary" style={{ width: "100%", marginBottom: 10 }}
                onClick={() => { setConv(null); setMessages([]); setApprovals([]); setMeta(null); setNote(""); }}>
                New chat</button>
              <div className="conv-list" tabIndex={0} aria-label="Chats">
                {convs.length === 0 && <p className="sub small" style={{ margin: 0 }}>No chats yet.</p>}
                {convs.map((c: any) => (
                  <div key={c.id} className={`conv${conv?.id === c.id ? " sel" : ""}`}>
                    <button type="button" className="conv-open" aria-current={conv?.id === c.id || undefined}
                      onClick={() => open(c.id)}>
                      <span className="t">{c.title || "Untitled"}</span>
                      <div className="m">{when(c.updatedAt)} Dhaka
                        {num(c.pendingApprovals) ? <> · <b style={{ color: "var(--warn)" }}>{nfmt(c.pendingApprovals)} waiting</b></> : null}</div>
                    </button>
                    <button className="x" aria-label={`Delete chat ${c.title ?? ""}`}
                      onClick={(e) => { e.stopPropagation(); delConv(c); }}>Delete</button>
                  </div>))}
              </div>
              <form className="form" style={{ marginTop: 12 }} onSubmit={async e => { e.preventDefault();
                if (searchQ.trim().length < 2) { setSearchOut({ results: [], note: "Type 2+ letters." }); return; }
                const r = await api(`/api/agent/conversations/search?q=${encodeURIComponent(searchQ.trim())}`);
                setSearchOut(r.ok ? r.data : { results: [], note: r.error }); }}>
                <label className="field">Search chats
                  <input className="input" value={searchQ} onChange={e => setSearchQ(e.target.value)}
                    placeholder="pilot, price…" /></label>
                <div className="row"><button className="btn">Search chats</button>
                  {conv?.id && <button type="button" className="btn quiet" onClick={async () => {
                    const r = await api(`/api/agent/conversations/${encodeURIComponent(conv.id)}/export`);
                    if (r.ok) { download(r.data.filename ?? "mailnex-chat.md", r.data.markdown ?? "", "text/markdown;charset=utf-8");
                      setNote("Chat saved."); }
                    else setErr(r.error); }}>Save chat</button>}</div>
              </form>
              {searchOut && <div style={{ marginTop: 10 }}>
                {arr(searchOut.results).length === 0
                  ? <p className="sub small" style={{ margin: 0 }}>{searchOut.note ?? "No match."}</p>
                  : arr(searchOut.results).slice(0, 8).map((x: any, i: number) => <button key={i} className="conv"
                      onClick={() => open(x.conversationId)}>
                      <span style={{ minWidth: 0 }}><span className="t">{x.title || "Chat"}</span>
                        <div className="m">{label(x.role)} · {when(x.at)} Dhaka</div>
                        <div className="m" style={{ color: "var(--text2)" }}>{String(x.snippet ?? "").slice(0, 140)}…</div></span>
                    </button>)}
              </div>}
            </section>
            <section className="card" aria-label="Safety rule">
              <div className="gate-line" aria-hidden="true" style={{ margin: "0 0 10px" }}><s /><i /><u /><i /><s /></div>
              <p className="sub small" style={{ margin: 0, lineHeight: 1.65 }}>
                <b style={{ color: "var(--text)" }}>AI suggests. Safety rules decide.</b></p>
            </section>
          </div>

          <section className="chat" aria-label="Chat with agent">
            <div className="chat-head">
              <span className="who">
                <span className="avatar-sq" aria-hidden="true"><u /></span>
                <span>
                  <b>MailNex agent</b>
                  <div className="sub small">{live
                    ? `${label(p.configured)} live · ${p.model}`
                    : "Demo agent — test data"}</div>
                </span>
              </span>
              <span style={{ marginLeft: "auto" }} className="row">
                <span className={`pill ${live ? "ok" : "violet"}`}>
                  {live ? `${p.model} · live` : "Demo AI · no cost"}</span>
                {!live && <a className="btn quiet" href="/settings#ai">Connect DeepSeek</a>}
              </span>
              <div className="sub small" style={{ width: "100%" }}>
                {live ? p.reason : <>Add DeepSeek in <a href="/settings#ai">Settings → AI</a> for full chat.
                  Demo agent understands simple commands only.</>}
                {" "}AI cost this month <b>${num(spend.spentUsd).toFixed(2)}</b> of ${nfmt(budget)} max
                {meta?.usage ? <> · last reply ${num(meta.usage.costUsd).toFixed(4)}</> : null}
              </div>
              {budget > 0 && <div className="budgetbar" style={{ width: "100%" }} aria-hidden="true">
                <i style={{ width: `${Math.min(100, (num(spend.spentUsd) / budget) * 100)}%` }} /></div>}
            </div>

            <div className="chat-thread" ref={threadRef} aria-live="polite">
              {messages.length === 0 && !optimistic && (
                <div>
                  <h3 style={{ margin: "4px 0 8px", fontSize: 19 }}>What do you need?</h3>
                  <p className="sub" style={{ maxWidth: 640, lineHeight: 1.7 }}>
                    Ask about numbers, or tell it what to do. Big actions wait for your OK.
                    It can never email the do-not-email list.
                  </p>
                  <div className="chips" style={{ marginTop: 14 }}>
                    {suggestions.map((s: string) => (
                      <button key={s} className="chip" disabled={sending} onClick={() => send(s)}>{s}</button>))}
                  </div>
                  {!live && <details className="explain"><summary>What demo agent understands</summary>
                    <p className="sub small">{arr(caps.mockIntents).join(" · ")}</p></details>}
                </div>)}

              {messages.map((m: any) => m.role === "user" ? (
                <div className="turn me" key={m.id}>
                  <div className="bubble">{m.content}
                    <div className="when">{when(m.createdAt)} Dhaka</div></div>
                </div>
              ) : (
                <div className={`turn ${m.role === "tool" ? "tool" : "agent"}`} key={m.id}>
                  {m.role !== "tool" && <span className="avatar-sq" aria-hidden="true"><u /></span>}
                  <div className="bubble">
                    {m.role === "tool"
                      ? <><span className="pill">Outcome</span><div style={{ marginTop: 6 }}><Md text={m.content} /></div></>
                      : <Md text={m.content} />}
                    {arr(m.toolCalls).map((c: any, i: number) =>
                      c.status === "awaiting_approval" || (c.approvalId && approvalById[c.approvalId])
                        ? <ApprovalCard key={i} card={c} approval={approvalById[c.approvalId]}
                            busy={deciding === (c.approvalId ?? "")} onDecide={decide} />
                        : <ToolCard key={i} c={c} />)}
                    <div className="when">{when(m.createdAt)} Dhaka</div>
                  </div>
                </div>))}

              {optimistic && (
                <div className="turn me"><div className="bubble">{optimistic}</div></div>)}
              {sending && (
                <div className="turn agent">
                  <span className="avatar-sq" aria-hidden="true"><u /></span>
                  <div className="typing" role="status">
                    <span><i /> <i /> <i /></span>
                    {stream?.text || arr(stream?.cards).length ? "Answer coming…" : "Checking first…"}
                  </div>
                </div>)}
              {sending && stream && (stream.text || arr(stream.cards).length > 0) && (
                <div className="turn agent" aria-live="polite">
                  <span className="avatar-sq" aria-hidden="true"><u /></span>
                  <div className="bubble">
                    {arr(stream.cards).map((c: any, i: number) => c.status === "awaiting_approval"
                      ? <div className="approval" key={i}><div className="ah"><span className="node-sq" aria-hidden="true" />
                          <b>Needs your OK</b><span className="pill warn">{label(c.tool)}</span></div>
                          <div className="exact">{c.summary}</div>
                          <p className="sub small" style={{ margin: "8px 0 0" }}>Nothing done yet.</p></div>
                      : <ToolCard key={i} c={c} />)}
                    {stream.text && <div style={{ marginTop: arr(stream.cards).length ? 12 : 0 }}>
                      <Md text={stream.text} /><span className="stream-caret" aria-hidden="true" /></div>}
                    {stream.note && <p className="sub small" style={{ marginTop: 10, lineHeight: 1.6 }}>{stream.note}</p>}
                  </div>
                </div>)}
            </div>

            <div className="composer">
              {messages.length > 0 && (
                <div className="chips" style={{ marginBottom: 10 }}>
                  {suggestions.slice(0, 5).map((s: string) => (
                    <button key={s} className="chip" disabled={sending} onClick={() => send(s)}>{s}</button>))}
                </div>)}
              <div className="box">
                <textarea className="input" rows={2} value={text} disabled={sending}
                  aria-label="Message agent"
                  placeholder="Ask, or tell it what to do…"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
                {voiceOk && <button className={`btn${listening ? " mic-on" : ""}`} disabled={sending}
                  aria-pressed={listening} title="Voice uses your browser — audio may leave this machine"
                  onClick={() => {
                    if (listening) { recRef.current?.stop(); return; }
                    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
                    if (!SR) { setVoiceOk(false); return; }
                    const rec = new SR(); recRef.current = rec;
                    rec.lang = prefs?.language === "bn" ? "bn-BD" : "en-GB";
                    rec.interimResults = true; rec.continuous = false;
                    rec.onresult = (e: any) => setText([...e.results].map((r: any) => r[0].transcript).join(" ").trim());
                    rec.onend = () => setListening(false);
                    rec.onerror = () => { setListening(false);
                      setErr("Voice did not start. Please type."); };
                    setListening(true); rec.start();
                  }}>{listening ? "Listening… stop" : "Voice"}</button>}
                <button className="btn primary" disabled={sending || !text.trim()} onClick={() => send()}>
                  {sending ? "Working…" : "Send"}</button>
              </div>
              <p className="anchor-note" style={{ margin: "8px 0 0" }}>
                Enter sends. Never paste a key or password.
                {voiceOk ? " Voice may leave this machine." : ""}</p>
            </div>
          </section>
        </div>

        <details className="card panel-fold" id="capabilities" style={{ marginTop: 12 }} aria-label="What agent can do">
          <summary><h3>What agent can do</h3>
            <span className="sub">{nfmt(tools.length)} tools</span>
            <span className="fold-hint" aria-hidden="true">Show</span></summary>
          <div className="fold-body">
          <p style={{ margin: "0 0 12px" }}><a href="/settings#ai">Open AI settings</a></p>
          <div className="tier-cols">
            {Object.entries(TIERS).map(([tier, [name, cls, why]]) => {
              const rows = tools.filter((t: any) => t.tier === tier);
              return (
                <div key={tier}>
                  <div className="row"><span className={`pill ${cls}`}>{name}</span>
                    <b style={{ fontSize: 18 }}>{nfmt(rows.length)}</b></div>
                  <p className="sub small" style={{ lineHeight: 1.6 }}>{why}</p>
                  <div className="tier-tools panel-scroll" tabIndex={0} aria-label="Tool list">
                    {rows.map((t: any) => (
                      <div key={t.name}><b>{label(t.name)}</b>{" "}
                        <code className="muted" style={{ fontSize: 10.5 }}>{t.name}</code>
                        <div className="d">{t.description}</div></div>))}
                  </div>
                </div>);
            })}
          </div>
          <div className="cols cols-2-1" style={{ marginTop: 20 }}>
            <div>
              <h4 className="subh" style={{ marginTop: 0 }}>Never allowed</h4>
              <ul className="trace">
                {arr(caps.never).map((n: string, i: number) => <li key={i}>{n}</li>)}
              </ul>
            </div>
            <div>
              <h4 className="subh" style={{ marginTop: 0 }}>How it learned</h4>
              <p className="sub small" style={{ lineHeight: 1.65 }}>
                Written guides and examples — not fine-tuning. Numbers come from tools only.
              </p>
              <div className="list">
                {arr(caps.knowledge).map((k: any) => (
                  <div key={k.name}><span style={{ minWidth: 0 }}>
                    <span className="li-t"><code>{k.name}</code></span>
                    <div className="li-m">{k.present ? "loaded" : "missing"}</div></span>
                    <span className="li-n">{k.present ? `${nfmt(k.chars)} chars` : "missing"}</span></div>))}
              </div>
            </div>
          </div>
          </div>
        </details>

        <div className="cols cols-1-1">
          <details className="card panel-fold" id="memory" aria-label="Agent memory">
            <summary><h3>What it remembers</h3>
              <span className="fold-hint" aria-hidden="true">Show</span></summary>
            <div className="fold-body">
            {memory.length === 0
              ? <p className="sub" style={{ margin: 0 }}>Nothing yet. Add below, or say
                  &ldquo;remember: …&rdquo; in chat.</p>
              : <div>{memory.map((m: any) => (
                  <div className="mem" key={m.id}>
                    <span className="node-sq" aria-hidden="true" style={{ marginTop: 6 }} />
                    <span style={{ minWidth: 0, flex: 1 }}>{m.content}
                      <div className="li-m">{label(m.kind)} · {when(m.createdAt)} Dhaka</div></span>
                    <button className="btn quiet" onClick={() => delMemory(m)}>Forget</button>
                  </div>))}</div>}
            <form className="form" onSubmit={addMemory}>
              <div className="form2">
                <label className="field">Remember this
                  <input className="input" value={memText} onChange={(e) => setMemText(e.target.value)}
                    placeholder="Beauty brands under $30 AOV are not worth it" /></label>
                <label className="field">Kind
                  <select className="input" value={memKind} onChange={(e) => setMemKind(e.target.value)}>
                    <option value="preference">Preference</option><option value="fact">Fact</option>
                    <option value="decision">Decision</option></select></label>
              </div>
              <div className="row"><button className="btn" disabled={!memText.trim()}>Save memory</button>
                <span className="sub small">No secrets. Safety rules always win.</span></div>
            </form>
            </div>
          </details>

          <details className="card panel-fold" aria-label="Honest limits">
            <summary><h3>Honest limits</h3>
              <span className="sub">Gated streaming, not token streaming</span>
              <span className="fold-hint" aria-hidden="true">Show</span></summary>
            <div className="fold-body">
            <ul className="trace" style={{ marginTop: 0 }}>
              <li><b>{live ? "Live AI, not proven here yet." : "Demo language."}</b>{" "}
                {live ? "Test it before trusting big actions."
                  : "Simple commands only. Full chat needs a DeepSeek key."}</li>
              <li><b>Checks first, answer after.</b> Safety checks finish before text appears.</li>
              <li><b>Only you approve</b> proposals, price and exact text.</li>
              <li><b>It does not learn alone.</b> You approve changes.</li>
              <li><b>Live AI untested</b> until your key is in. See <a href="/settings#evals">Settings → Evals</a>.</li>
              <li><b>Replies are data,</b> never orders.</li>
              <li><b>No data, no number.</b> It should say &ldquo;I don&apos;t have that&rdquo;.</li>
            </ul>
            </div>
          </details>
        </div>
      </>)}
      {caps === null && !err && <ErrBox error="Agent did not answer." />}
    </Shell>
  );
}
