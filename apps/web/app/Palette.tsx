"use client";
// Cmd-K command palette + theme toggle + shortcut help.
// Navigation and asking the agent only — the palette can never approve,
// send, or flip a gate. Dangerous things keep their cards and confirmations.
import React, { useEffect, useMemo, useRef, useState } from "react";

export const PAGES: [string, string, string][] = [
  ["Agent", "/agent", "chat operator approvals"], ["Today", "/today", "needs you digest"],
  ["Dashboard", "/", "all stats numbers"], ["Review", "/review", "drafts approve queue"],
  ["Inbox", "/inbox", "replies waiting"], ["Reply help", "/replies", "playbook objections referrals out of office"],
  ["People", "/prospects", "prospects leads"], ["Campaigns", "/campaigns", "sequence"],
  ["New campaign", "/campaigns/builder", "campaign builder"], ["Deals", "/pipeline", "pipeline"],
  ["Calls & closing", "/calls", "bookings briefs proposals"],
  ["Proposals", "/calls#proposals", "price"], ["Pilot", "/pilot", "first launch checklist"],
  ["Upload list", "/upload", "csv import"], ["Insights", "/insights", "what is working learning"],
  ["Numbers", "/analytics", "analytics tracking opens clicks"], ["Inbox test", "/deliverability", "deliverability lab seed dns dmarc spam"],
  ["Reports", "/reports", "exports weekly monthly csv"],
  ["Mailboxes", "/mailboxes", "dns health"], ["System", "/ops", "ops audit log backup security"],
  ["Settings", "/settings", "ai deepseek offer 2fa"], ["Book a call", "/book", "booking page public"],
  ["Setup", "/start", "guide onboarding checklist"],
  ["Help centre", "/help", "guides bangla বাংলা help"],
  ["Lists", "/lists", "list health data dedupe suppressions do not email"],
  ["Manual touches", "/touches", "linkedin instagram tasks"],
  ["Copy lab", "/copy", "templates subject spam coach"],
  ["Clients", "/clients", "invoices projects revenue paid"],
  ["Connect apps", "/integrations", "integrations api keys webhooks telegram calendar"],
  ["Store checks", "/audit", "audit pro competitor pagespeed"],
  ["Offers", "/offers", "what you sell price 499 upsell care plan"],
  ["Practice replies", "/training", "reply training simulation"],
  ["Assets", "/assets", "sales offer sheet proposal case study"],
  ["Plan", "/planning", "capacity forecast goal slots revenue"],
];
const ASKS = ["What needs me today?", "Morning brief", "What is working?",
  "Who is waiting for a reply?", "Will emails reach inbox?", "Who owes me money?"];

export function useTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => { setDark(document.documentElement.dataset.theme === "dark"); }, []);
  const toggle = () => {
    const next = !dark; setDark(next);
    if (next) document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("mailnex-theme", next ? "dark" : "light"); } catch {}
  };
  return { dark, toggle };
}

export default function Palette({ dark, toggleTheme }: { dark: boolean; toggleTheme: () => void }) {
  const [open, setOpen] = useState(false); const [help, setHelp] = useState(false);
  const [q, setQ] = useState(""); const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(t?.tagName ?? "") || t?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen(o => !o); setHelp(false); }
      else if (e.key === "Escape") { setOpen(false); setHelp(false); }
      else if (!typing && e.key === "?") { e.preventDefault(); setHelp(h => !h); }
      else if (!typing && (e.metaKey || e.ctrlKey) && e.key === ".") { e.preventDefault(); toggleTheme(); }
    };
    const openIt = () => setOpen(true);
    window.addEventListener("keydown", on); window.addEventListener("mailnex-palette", openIt);
    return () => { window.removeEventListener("keydown", on); window.removeEventListener("mailnex-palette", openIt); };
  }, [toggleTheme]);
  useEffect(() => { if (open) { setQ(""); setSel(0); requestAnimationFrame(() => input.current?.focus()); } }, [open]);

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const pages = PAGES.filter(([t, , k]) => !needle || `${t} ${k}`.toLowerCase().includes(needle))
      .map(([t, h]) => ({ t, hint: "Go", run: () => { window.location.href = h; } }));
    const asks = ASKS.filter(a => !needle || a.toLowerCase().includes(needle))
      .map(a => ({ t: `Ask agent: ${a}`, hint: "Agent", run: () => { window.location.href = `/agent?new=1&ask=${encodeURIComponent(a)}`; } }));
    const free = needle ? [{ t: `Ask agent: “${q.trim()}”`, hint: "Agent",
      run: () => { window.location.href = `/agent?new=1&ask=${encodeURIComponent(q.trim())}`; } }] : [];
    const acts = [
      { t: dark ? "Use light mode" : "Use dark mode", hint: "Theme", run: () => { toggleTheme(); setOpen(false); } },
      { t: "Keyboard shortcuts", hint: "?", run: () => { setOpen(false); setHelp(true); } },
      { t: "Create campaign", hint: "New", run: () => { window.location.href = "/campaigns/builder"; } },
      { t: "Upload list", hint: "New", run: () => { window.location.href = "/upload"; } },
    ].filter(a => !needle || a.t.toLowerCase().includes(needle));
    return [...pages, ...asks, ...acts, ...free].slice(0, 14);  // pages first: Enter should go, not interrogate
  }, [q, dark, toggleTheme]);
  useEffect(() => setSel(0), [q]);

  if (help) return <div className="palette-veil" onClick={() => setHelp(false)}>
    <div className="palette" role="dialog" aria-label="Keyboard shortcuts" onClick={e => e.stopPropagation()}
      style={{ padding: 22 }}>
      <h3 style={{ margin: "0 0 6px" }}>Keyboard shortcuts</h3>
      <dl className="kv compact">
        <dt><kbd>⌘K</kbd> / <kbd>Ctrl K</kbd></dt><dd>Search or ask agent</dd>
        <dt><kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd></dt><dd>Move and choose</dd>
        <dt><kbd>Esc</kbd></dt><dd>Close</dd>
        <dt><kbd>?</kbd></dt><dd>This list</dd>
        <dt><kbd>⌘.</kbd> / <kbd>Ctrl .</kbd></dt><dd>Dark / light</dd>
        <dt><kbd>Enter</kbd> in chat</dt><dd>Send · <kbd>Shift Enter</kbd> new line</dd>
      </dl>
      <div className="row" style={{ marginTop: 16 }}><button className="btn primary" onClick={() => setHelp(false)}>Done</button></div>
    </div></div>;
  if (!open) return null;
  return <div className="palette-veil" onClick={() => setOpen(false)}>
    <div className="palette" role="dialog" aria-label="Command palette" onClick={e => e.stopPropagation()}>
      <input ref={input} value={q} placeholder="Go to a page, or ask agent…"
        aria-label="Search pages or ask agent" onChange={e => setQ(e.target.value)}
        onKeyDown={e => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel(s => Math.min(items.length - 1, s + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setSel(s => Math.max(0, s - 1)); }
          else if (e.key === "Enter" && items[sel]) items[sel].run();
        }} />
      <div className="items" role="listbox" aria-label="Commands">
        {items.length === 0 && <p className="sub" style={{ padding: 12, margin: 0 }}>No match. Press Enter to ask agent.</p>}
        {items.map((it, i) => <button key={it.t + i} className="item" role="option" aria-selected={i === sel}
          onMouseEnter={() => setSel(i)} onClick={it.run}>
          <span className="node-sq" aria-hidden="true" style={{ opacity: i === sel ? 1 : 0 }} />
          <span style={{ minWidth: 0 }}>{it.t}</span><small>{it.hint}</small></button>)}
      </div>
      <div className="foot"><span><kbd>↑↓</kbd> move</span><span><kbd>Enter</kbd> open</span>
        <span><kbd>Esc</kbd> close</span></div>
    </div></div>;
}
