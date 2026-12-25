"use client";
// App shell chrome: sidebar, toolbar, live system status, kill switch.
// Status is read from the API (/api/system, /api/stats) — never assumed.
// If the API is unreachable the toolbar says so instead of showing a
// reassuring green dot it cannot back up.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, post, num, arr, when } from "./ui";
import Palette, { useTheme } from "./Palette";

/* One inline SVG set, drawn for this product: 16px, 1.5 stroke, currentColor. */
const P: Record<string, React.ReactNode> = {
  today: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3l2 1.5" /></>,
  dash: <><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><path d="M9 13.5v-2M11.25 13.5V9M13.5 13.5v-3" /></>,
  review: <><path d="M3 2.5h7l3 3v8H3z" /><path d="M5.5 9l2 2 3.5-4" /></>,
  inbox: <><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="M2.5 5l5.5 4 5.5-4" /></>,
  analytics: <><path d="M2.5 13.5h11" /><path d="M4.5 11l3-4 2.5 2 3.5-5" /></>,
  upload: <><path d="M8 11V3M5 5.5L8 2.5l3 3" /><path d="M2.5 10v2a1.5 1.5 0 0 0 1.5 1.5h8A1.5 1.5 0 0 0 13.5 12v-2" /></>,
  settings: <><circle cx="8" cy="8" r="2.2" /><path d="M8 2v2M8 12v2M2 8h2M12 8h2M3.8 3.8l1.4 1.4M10.8 10.8l1.4 1.4M12.2 3.8l-1.4 1.4M5.2 10.8l-1.4 1.4" /></>,
  book: <><rect x="2.5" y="3" width="11" height="10.5" rx="1.5" /><path d="M2.5 6.5h11M5.5 1.8V4M10.5 1.8V4" /></>,
  signin: <><circle cx="8" cy="5.5" r="2.8" /><path d="M2.8 13.8c.8-2.4 2.8-3.6 5.2-3.6s4.4 1.2 5.2 3.6" /></>,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  gate: <><path d="M1.5 8h4M10.5 8h4" /><rect x="6.4" y="6.4" width="3.2" height="3.2" /></>,
  prospects: <><circle cx="5.8" cy="5.5" r="2.6" /><path d="M1.8 13.6c.7-2.2 2.2-3.3 4-3.3s3.3 1.1 4 3.3M11 3.4a2.6 2.6 0 0 1 0 4.4M12.2 10.6c1 .5 1.7 1.5 2 3" /></>,
  campaigns: <><path d="M2.5 13.5V8M2.5 8l4-3.5 3 2.5 4-4.5" /><path d="M10.5 2.5h3v3" /></>,
  pipeline: <><rect x="2" y="2.5" width="3.4" height="11" rx="1" /><rect x="6.3" y="2.5" width="3.4" height="7.5" rx="1" /><rect x="10.6" y="2.5" width="3.4" height="4.5" rx="1" /></>,
  /* the operator: a thread meeting the Nexus node (teal square in the nav) */
  agent: <><path d="M2 3.5h12v7H8l-3.5 2.5v-2.5H2z" /><path d="M4.5 7h3" /></>,
  boxes: <><rect x="2" y="3" width="12" height="4" rx="1.2" /><rect x="2" y="9" width="12" height="4" rx="1.2" /><path d="M4.5 5h.01M4.5 11h.01" /></>,
  pilot: <><circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="1.4" /><path d="M8 2.5v2M8 11.5v2M2.5 8h2M11.5 8h2" /></>,
  insights: <><path d="M2.5 13.5h11" /><path d="M3.5 10.5h3M6.5 7.5h3M9.5 4.5h3" /><circle cx="5" cy="10.5" r="1" /></>,
  calls: <><rect x="2.5" y="3" width="11" height="10.5" rx="1.5" /><path d="M2.5 6.5h11M5 10.5l2 2 4-4" /></>,
  playbook: <><path d="M3.5 2.5h9v11h-9z" /><path d="M6 5.5h4M6 8.5h4M6 11h2.5" /></>,
  lab: <><path d="M8 2.5l5 2v4c0 3-2.2 4.6-5 5.5C5.2 13.1 3 11.5 3 8.5v-4z" /><path d="M5.8 8.2l1.6 1.6 2.8-3.2" /></>,
  reports: <><path d="M3 2.5h7l3 3v8H3z" /><path d="M5.5 11.5v-3M8 11.5v-5M10.5 11.5v-2" /></>,
  ops: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.5M8 11.2v.01" /></>,
  touches: <><circle cx="5.5" cy="5.5" r="2.6" /><path d="M1.8 13.6c.7-2.2 2.2-3.3 3.7-3.3M10 10.5l1.8 1.8 3-3.6" /></>,
  lists: <><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" /></>,
  copy: <><path d="M11 2.5l2.5 2.5L6 12.5l-3.5 1 1-3.5z" /><path d="M9.5 4l2.5 2.5" /></>,
  audit: <><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14M5 7h4M7 5v4" /></>,
  clients: <><rect x="2" y="5" width="12" height="8.5" rx="1.5" /><path d="M5.5 5V3.8A1.3 1.3 0 0 1 6.8 2.5h2.4a1.3 1.3 0 0 1 1.3 1.3V5M2 8.5h12" /></>,
  help: <><circle cx="8" cy="8" r="5.5" /><path d="M6.2 6.2A1.9 1.9 0 1 1 8 8.4v1M8 12v.01" /></>,
  start: <><path d="M3.5 14V2.5M3.5 3h8l-2 3 2 3h-8" /></>,
  plug: <><circle cx="3.5" cy="8" r="1.8" /><circle cx="12.5" cy="3.5" r="1.8" /><circle cx="12.5" cy="12.5" r="1.8" /><path d="M5.2 7l5.6-2.7M5.2 9l5.6 2.7" /></>,
  offers: <><path d="M3 3.5h6l4.5 4.5-6 6L3 9.5z" /><circle cx="5.8" cy="6.3" r="1" /></>,
  training: <><path d="M2.5 8a5.5 5.5 0 1 1 1.6 3.9M2.5 12.5v-3h3" /></>,
  assets: <><path d="M3.5 2.5h6l3 3v8h-9z" /><path d="M9.5 2.5v3h3M5.5 9h5M5.5 11.5h3.5" /></>,
  planning: <><path d="M2.5 13.5h11" /><path d="M4 11V7M7 11V4.5M10 11V8.5M13 11V6" /></>,
  bell: <><path d="M8 2.5a4 4 0 0 1 4 4c0 3 .8 4 1.5 4.5h-11C3.2 10.5 4 9.5 4 6.5a4 4 0 0 1 4-4z" /><path d="M6.8 13.5a1.4 1.4 0 0 0 2.4 0" /></>,
  menu: <><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></>,
  close: <><path d="M4 4l8 8M12 4l-8 8" /></>,
};
export const Icon = ({ n, s = 16 }: { n: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{P[n]}</svg>
);

/* 29 destinations, five groups that match the day: work the desk, run
   outreach, close and keep clients, learn honestly, tend the system.
   Clients left Outreach on purpose — a client is not a prospect, and the
   suppression list already treats them that way. */
const WORK: [string, string, string][] = [
  ["Agent", "/agent", "agent"], ["Today", "/today", "today"], ["Dashboard", "/", "dash"],
  ["Review", "/review", "review"], ["Inbox", "/inbox", "inbox"],
  ["Manual touches", "/touches", "touches"],
];
const GROW: [string, string, string][] = [
  ["People", "/prospects", "prospects"], ["Upload list", "/upload", "upload"],
  ["Lists", "/lists", "lists"], ["Campaigns", "/campaigns", "campaigns"],
  ["Copy lab", "/copy", "copy"], ["Store checks", "/audit", "audit"],
  ["Reply help", "/replies", "playbook"], ["Pilot", "/pilot", "pilot"],
];
const SALES: [string, string, string][] = [
  ["Offers", "/offers", "offers"],
  ["Deals", "/pipeline", "pipeline"], ["Calls & closing", "/calls", "calls"],
  ["Assets", "/assets", "assets"],
  ["Clients", "/clients", "clients"],
];
/* Learn is its own group so "not enough data" has a home that is not a
   dashboard widget pretending to be a result. */
const LEARN: [string, string, string][] = [
  ["Practice replies", "/training", "training"],
  ["Plan", "/planning", "planning"],
  ["Insights", "/insights", "insights"], ["Numbers", "/analytics", "analytics"],
  ["Inbox test", "/deliverability", "lab"], ["Reports", "/reports", "reports"],
];
const ELSE: [string, string, string][] = [
  ["Setup", "/start", "start"], ["Help centre", "/help", "help"],
  ["Mailboxes", "/mailboxes", "boxes"], ["Connect apps", "/integrations", "plug"],
  ["System", "/ops", "ops"], ["Settings", "/settings", "settings"],
  ["Book a call", "/book", "book"], ["Sign in", "/login", "signin"],
];

/* The five groups, once — sidebar and mobile drawer render the same list,
   so a destination can never exist on desktop and vanish on a phone. */
const GROUPS: [string, [string, string, string][]][] = [
  ["Work", WORK], ["Outreach", GROW], ["Sales", SALES], ["Learn", LEARN], ["System", ELSE],
];
/* Bottom bar: the four places the day actually happens, plus Menu. */
const BOTTOM: [string, string, string][] = [
  ["Agent", "/agent", "agent"], ["Today", "/today", "today"],
  ["Dashboard", "/", "dash"], ["Inbox", "/inbox", "inbox"],
];

export function dhakaNow(d = new Date()) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka", weekday: "short", day: "numeric", month: "short",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d);
}

export default function Chrome({ title, sub, active, children }: {
  title: string; sub?: React.ReactNode; active?: string; children: React.ReactNode;
}) {
  const [sys, setSys] = useState<any>(undefined); // undefined checking, null unreachable
  const [pending, setPending] = useState<number | null>(null);
  const [cards, setCards] = useState(0);   // agent approval cards waiting
  const [unread, setUnread] = useState(0); // real unread inbound (read_at)
  const [touches, setTouches] = useState(0); // manual tasks only the owner can do
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [clock, setClock] = useState("");
  const [notifs, setNotifs] = useState<any>(null); const [bellOpen, setBellOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuBtnRef.current?.focus();
  }, []);
  /* Drawer: Escape closes, Tab stays inside, body does not scroll behind it. */
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLElement>("button, a")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeMenu(); return; }
      if (e.key !== "Tab" || !drawerRef.current) return;
      const els = [...drawerRef.current.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled])")].filter((el) => el.offsetParent !== null);
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; document.removeEventListener("keydown", onKey); };
  }, [menuOpen, closeMenu]);
  /* Wide tables scroll inside their wrap; make that region reachable and
     named for keyboard and screen-reader users, on every page. */
  useEffect(() => {
    const label = () => document.querySelectorAll<HTMLElement>(".tablewrap:not([data-labelled])")
      .forEach((el) => { el.dataset.labelled = "1"; el.tabIndex = 0; el.setAttribute("role", "region");
        el.setAttribute("aria-label", "Table"); });
    label();
    const mo = new MutationObserver(label);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  const { dark, toggle: toggleTheme } = useTheme();

  const load = useCallback(async () => {
    const [a, b, c, i, tc] = await Promise.all([api("/api/system"), api("/api/stats"),
      api("/api/agent/conversations"), api("/api/inbox"), api("/api/touches?status=open")]);
    setSys(a.ok ? a.data ?? {} : null);
    setPending(b.ok ? num(b.data?.draftsPending) : null);
    setCards(c.ok ? num(c.data?.pendingApprovals) : 0);
    setUnread(i.ok ? num(i.data?.unreadMessages) : 0);
    setTouches(tc.ok ? num(tc.data?.counts?.open) : 0);
    const n = await api("/api/notifications?limit=20"); if (n.ok) setNotifs(n.data);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const tick = () => setClock(dhakaNow());
    tick(); const t = setInterval(tick, 30000); return () => clearInterval(t);
  }, []);

  const paused = !!sys?.paused;
  const toggle = async () => {
    if (!paused && !window.confirm("Pause everything? Nothing sends until you resume.")) return;
    setBusy(true); setNote("");
    const r = await post(paused ? "/api/system/resume" : "/api/system/pause", {});
    setBusy(false);
    if (r.ok) { setSys((s: any) => ({ ...s, paused: !paused })); setNote(paused ? "Resumed" : "Paused"); }
    else setNote(r.error);
  };

  const badge = (h: string) =>
    h === "/review" && pending ? <span className="nav-count">{pending}</span>
    : h === "/agent" && cards ? <span className="nav-count hot" title="Waiting for your OK">{cards}</span>
    : h === "/touches" && touches ? <span className="nav-count" title="Tasks waiting">{touches}</span>
    : h === "/inbox" && unread ? <span className="nav-count" title="New replies">{unread}</span> : null;
  const link = ([x, h, i]: [string, string, string]) => (
    <a key={h} href={h} className={active === h ? "nav-on" : undefined} onClick={() => setMenuOpen(false)}
      aria-current={active === h ? "page" : undefined}>
      <Icon n={i} />{x}
      {h === "/agent" && <span className="node-sq" aria-hidden="true" />}
      {badge(h)}
    </a>
  );

  return (<>
    <a className="skip" href="#main">Skip to content</a>
    <Palette dark={dark} toggleTheme={toggleTheme} />
    {/* Mobile shell (<=780px): top bar + drawer + bottom bar. The desktop
        sidebar is hidden there — no chip rows, no destinations off-edge. */}
    <div className="mtop no-print">
      <button ref={menuBtnRef} className="micon" aria-label="Open menu" aria-expanded={menuOpen}
        aria-haspopup="dialog" onClick={() => setMenuOpen(true)}><Icon n="menu" s={20} /></button>
      <a className="mlogo" href="/" aria-label="MailNex dashboard">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="brand-logo" src="/brand/mailnex-logo-primary.svg" alt="MailNex" width={116} height={29} />
      </a>
      <span className="mstatus" role="status">
        <span className={`dot ${sys === null ? "off" : sys?.externalSending ? "off" : paused ? "off" : "demo"}`} aria-hidden="true" />
        {sys === undefined ? "Checking" : sys === null ? "API down" : paused ? "Paused" : sys.externalSending ? "Sending on" : "Demo"}
      </span>
    </div>
    {menuOpen && <>
      <div className="drawer-veil" onClick={closeMenu} aria-hidden="true" />
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Menu" ref={drawerRef}>
        <div className="drawer-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="brand-logo" src="/brand/mailnex-logo-primary.svg" alt="MailNex" width={132} height={33} />
          <button className="micon" aria-label="Close menu" onClick={closeMenu}><Icon n="close" s={20} /></button>
        </div>
        <p className="drawer-sub">MailNex Owner{clock ? ` · ${clock} Dhaka` : ""}</p>
        <div className="drawer-body">
          {GROUPS.map(([g, items]) => (
            <React.Fragment key={g}>
              <p className="nav-label">{g}</p>
              <nav aria-label={g}>{items.map(link)}</nav>
            </React.Fragment>
          ))}
          <div className="side-foot">
            <div className="gate-line" aria-hidden="true"><s /><i /><u /><i /><s /></div>
            Do-not-email checked last
          </div>
        </div>
      </div>
    </>}
    <div className="wrap">
      <aside>
        <div className="brand">
          {/* Primary logo, exact brand SVG, 148px (min 96px), clear space from
              sidebar padding. Never recoloured, no shadow/gradient/rotation. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="brand-logo" src="/brand/mailnex-logo-primary.svg"
            alt="MailNex" width={148} height={37} />
        </div>
        <p className="brand-sub">MailNex Owner</p>
        {GROUPS.map(([g, items]) => (
          <React.Fragment key={g}>
            <p className="nav-label">{g}</p>
            <nav aria-label={g}>{items.map(link)}</nav>
          </React.Fragment>
        ))}
        <div className="side-foot">
          <div className="gate-line" aria-hidden="true"><s /><i /><u /><i /><s /></div>
          Do-not-email checked last<br />
          <span className="mono">example.com</span>
        </div>
      </aside>
      <div className="shell-main">
        <div className="toolbar">
          <span className="ctx">{clock ? <span className="mono">{clock} Dhaka</span> : "MailNex"}</span>
          <div className="toolbar-right">
            <button className="cmdk no-print" onClick={() => window.dispatchEvent(new Event("mailnex-palette"))}
              aria-label="Search or ask ⌘K"><span className="cmdk-t">Search</span><kbd>⌘K</kbd></button>
            <button className="cmdk no-print" onClick={toggleTheme}
              aria-pressed={dark} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              title="Light or dark">{dark ? "Light" : "Dark"}</button>
            {sys === undefined && <span className="status"><span className="dot" />Checking</span>}
            {sys === null && <span className="status"><span className="dot off" />Not connected</span>}
            {sys && (<>
              <span className="status">
                <span className={`dot ${sys.externalSending ? "off" : "demo"}`} />
                {sys.externalSending ? "Sending on" : sys.demoMode === false ? "Sending off" : "Demo · sending off"}
              </span>
              <span className="status">
                <span className={`dot ${paused ? "off" : "on"}`} />
                {paused ? "Paused" : sys.automationMode === "autopilot" || !sys.automationMode ? "Autopilot" : String(sys.automationMode)}
              </span>
              <button className="btn kill" disabled={busy} onClick={toggle}
                aria-label={paused ? "Resume" : "Pause all sending"}>
                {busy ? "Working…" : paused ? "Resume" : "Pause all"}
              </button>
            </>)}
            {note && <span className="sub small" role="status">{note}</span>}
            <span className="bellwrap">
              <button className="bell" aria-label={`Notifications${notifs?.unread ? `, ${notifs.unread} unread` : ""}`}
                aria-expanded={bellOpen} onClick={() => setBellOpen(!bellOpen)}>
                <Icon n="bell" s={17} />{notifs?.unread ? <b>{notifs.unread}</b> : null}</button>
              {bellOpen && <div className="notif" role="dialog" aria-label="Notifications">
                <div className="row" style={{justifyContent:"space-between"}}><b>Notifications</b>
                  <span className="row" style={{gap:6}}>
                  {!!notifs?.unread && <button className="btn quiet" onClick={async()=>{await post("/api/notifications/read-all",{});load();}}>Mark all read</button>}
                  <button className="btn quiet" onClick={()=>setBellOpen(false)}>Close</button></span></div>
                {arr(notifs?.notifications).length ? arr(notifs.notifications).map((n:any)=>(
                  <div className={`n ${n.readAt?"":"unread"}`} key={n.id}>
                    <div className="row" style={{justifyContent:"space-between"}}><b>{n.title}</b>
                      {!n.readAt && <button className="btn quiet" onClick={async()=>{await post(`/api/notifications/${n.id}/read`,{});load();}}>Read</button>}</div>
                    {n.body && <div className="sub small">{n.body}</div>}
                    <div className="sub small">{when(n.createdAt)} Dhaka · {n.kind}</div></div>))
                : <p className="sub" style={{margin:"10px 0 0"}}>Nothing new.</p>}
                <p className="sub small" style={{margin:"10px 0 0"}}><a href="/settings#notifications">Alert settings</a> · <a href="/today">Today</a></p>
              </div>}
            </span>
          </div>
        </div>
        <main id="main" tabIndex={-1}>
          <header className="page-head">
            <h2>{title}</h2>
            {sub ? <p className="sub">{sub}</p> : null}
          </header>
          {children}
          <p className="page-foot">MailNex · demo data is labelled demo</p>
        </main>
      </div>
    </div>
    <nav className="bottomnav no-print" aria-label="Main">
      {BOTTOM.map(([x, h, i]) => (
        <a key={h} href={h} className={active === h ? "nav-on" : undefined}
          aria-current={active === h ? "page" : undefined}>
          <span className="bn-ic"><Icon n={i} s={20} />{badge(h)}</span>{x}
        </a>
      ))}
      <button type="button" onClick={() => setMenuOpen(true)} aria-haspopup="dialog"
        aria-expanded={menuOpen} aria-label="Open menu, all pages">
        <span className="bn-ic"><Icon n="menu" s={20} /></span>Menu
      </button>
    </nav>
  </>);
}