"use client";
// Ops → Run it for real. The in-app summary of docs/DEPLOYMENT.md,
// WHERE-TO-RUN-MAILNEX.md, DNS-CHECKLIST.md, DISASTER-RECOVERY.md and
// VPS-SECURITY.md, with the where-to-run facts read from the API. No prices
// (they rot, and none was chosen), no signup started, no Docker success
// claimed that has not happened yet.
import { useEffect, useState } from "react";
import { api, arr, label, nfmt, Loading, ErrBox } from "../ui";
import { Cmd, INSTALL } from "./parts";

const DNS: [string, [string, string][]][] = [
  ["1 · App — before install", [
    ["app-a", "A · app → VPS IP · TTL 300."],
    ["t-a", "A · t (outreach) → same IP · TTL 300. Tracking/unsubscribe only."],
    ["aaaa", "AAAA only if IPv6 works."],
    ["dig", "Check both names = VPS IP before install."],
  ]],
  ["2 · Outreach domain — before sending", [
    ["mx", "MX exactly as provider says. Remove parked records."],
    ["spf", "One SPF only, end -all (~all testing)."],
    ["dkim", "DKIM on in provider, 2048-bit if offered."],
    ["dmarc", "DMARC p=none + rua, then quarantine, then reject."],
    ["verify", "Keep provider TXT."],
    ["root", "Simple real page on outreach root."],
    ["age", "Buy early, use normally first. No warmup networks."],
  ]],
  ["3 · example.com — never cold", [
    ["name-spf", "SPF ending -all (or v=spf1 -all)."],
    ["name-dmarc", "DMARC p=none, reports to you."],
    ["name-mx", "MX/DKIM as provider says."],
  ]],
  ["4 · Check", [
    ["inapp", "Mailboxes DNS check green."],
    ["seed", "Seed email: SPF/DKIM/DMARC pass."],
    ["unsub", "Unsubscribe link works over HTTPS."],
    ["book", "Open links on phone, off wifi."],
  ]],
];

export function Deploy({ overview }: any) {
  const [w, setW] = useState<any>(undefined); const [err, setErr] = useState("");
  const [done, setDone] = useState<Record<string, boolean>>({});
  useEffect(() => { (async () => {
    const r = await api("/api/ops/where-to-run");
    if (r.ok) setW(r.data); else { setW(null); setErr(r.error); }
    try { setDone(JSON.parse(localStorage.getItem("mailnex-dns-checklist") ?? "{}")); } catch { /* fresh browser */ }
  })(); }, []);
  const toggle = (id: string, v: boolean) => {
    const next = { ...done, [id]: v }; setDone(next);
    try { localStorage.setItem("mailnex-dns-checklist", JSON.stringify(next)); } catch { /* private mode */ }
  };
  const all = DNS.flatMap(([, rows]) => rows);
  const ticked = all.filter(([id]) => done[id]).length;

  return <>
    <h3 style={{ margin: 0 }}>Run for real</h3>
    <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.75, fontSize: 14, maxWidth: 900 }}>
      <b style={{ color: "var(--text)" }}>Honest:</b> none of this has run on a real VPS or in
      Docker yet. No provider chosen/paid. Scripts dry-run OK; restore tested. First install = test. Keep logs.
    </p>
    <ErrBox error={err} />
    {w === undefined && <Loading what="options" />}
    {w && <>
      <section className="card" style={{ marginTop: 16 }} aria-label="Where MailNex lives now">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <span style={{ minWidth: 0, flex: 1, maxWidth: 860 }}>
            <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Right now</p>
            <div className="verdict-line" style={{ fontSize: 20 }}>
              {INSTALL[String(w.current?.kind)] ?? label(w.current?.kind)}
              <span className="sub"> · {label(w.current?.sendingMode)} mode
                {w.current?.publicUrl ? ` · ${w.current.publicUrl}` : " · no public URL"}
                {" "}· worker {w.current?.workerSupervised ? "supervised" : "not supervised"}</span>
            </div>
            <p className="sub" style={{ margin: "9px 0 0", lineHeight: 1.8, fontSize: 14 }}>{w.recommendation}</p>
            <p className="sub small" style={{ marginTop: 7, lineHeight: 1.7 }}>{w.current?.note}</p>
          </span>
        </div>
      </section>

      <div className="svcgrid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(290px,1fr))" }}>
        {arr(w.options).map((o: any) => <article className="svc" key={o.id}>
          <div className="hd"><span className="pill violet">{{ pc: "PC", vps: "VPS", muse_vm: "Muse VM" }[o.id as string] ?? label(o.id)}</span></div>
          <div className="big" style={{ fontSize: 16.5 }}>{o.label}</div>
          <div className="facts" style={{ fontSize: 13, marginTop: 9 }}><b style={{ color: "var(--text)" }}>Good.</b> {o.good}</div>
          <div className="facts" style={{ fontSize: 13 }}><b style={{ color: "var(--text)" }}>Bad.</b> {o.bad}</div>
          <div className="facts" style={{ fontSize: 13, borderTop: "1px solid var(--line)", paddingTop: 9, marginTop: 9 }}>
            <b style={{ color: "var(--accent-ink)" }}>Verdict.</b> {o.verdict}</div>
        </article>)}
      </div>
      <p className="sub small" style={{ marginTop: 12, lineHeight: 1.8, maxWidth: 920 }}>
        US/UK hours = Dhaka night, so PC sleep breaks booking. See <code>docs/WHERE-TO-RUN-MAILNEX.md</code>. No prices here. Size: ~0.7 GB used; <b style={{ color: "var(--text)" }}>4 GB / 2 vCPU recommended</b> (2 GB + swap works); 40 GB+ disk.
      </p>
    </>}

    <h3>Guides</h3>
    <div style={{ display: "grid", gap: 10 }}>
      <details className="guide">
        <summary><b>Your PC, today</b><span className="sub">free, private demo</span></summary>
        <div className="body">
          <Cmd>{`scripts\\install-pc.ps1 -DryRun   # Windows: checks Docker Desktop, WSL 2, RAM, ports
scripts\\install-pc.ps1           # will not download installers for you`}</Cmd>
          <ul>
            <li><b>PC file:</b> local only, Mailpit. Don't open ports.</li>
            <li>Learn + test restore. Free first month.</li>
            <li>Tunnel ≠ pilot home. URLs change.</li>
            <li>Gap: new DB needs seed (adds demo rows). Fix before pilot.</li>
          </ul>
          <p style={{ margin: 0 }}>More: <code>docs/PC-START-GUIDE.md</code> · in-app: <a href="/help/getting-started">Getting started</a>,{" "}
            <a href="/help/backup-pc-vps-security">Backup, PC or VPS, and security</a>.</p>
        </div>
      </details>

      <details className="guide">
        <summary><b>A small VPS, when the pilot is real</b><span className="sub">Ubuntu, one installer</span></summary>
        <div className="body">
          <Cmd>{`bash scripts/install-vps.sh --dry-run
bash scripts/install-vps.sh --domain app.your-domain.com \\
     --tracking-domain t.your-outreach.com --email you@your-domain.com
bash scripts/harden-vps.sh --dry-run   # then --apply, then verify from OUTSIDE`}</Cmd>
          <ul>
            <li>Checks RAM/disk/ports, swap, Docker (if yes), secrets <b>on box</b> in <code>.env</code>. Then password + 2FA by you.</li>
            <li>No domain? Local + SSH tunnel, DNS later.</li>
            <li><b>No DB ports.</b> Only 22/80/443 outside. Check externally.</li>
            <li>Provider 2FA, SSH keys, fail2ban, auto security updates.</li>
            <li><b>Untested live.</b> Keep terminal output.</li>
          </ul>
        </div>
      </details>

      <details className="guide">
        <summary><b>Domain and HTTPS</b><span className="sub">Caddy, two names</span></summary>
        <div className="body">
          <ol>
            <li><b><code>app…</code></b> dashboard + public pages.</li>
            <li><b><code>t…</code></b> tracking/unsubscribe only.</li>
            <li><b><code>go.</code></b> optional.</li>
          </ol>
          <p><code>deploy/Caddyfile</code>: auto HTTPS. Route <code>/t/*</code> + <code>/health</code> to API, else tracking dies. Mask token URLs in logs.</p>
          <p style={{ margin: 0 }}>Set <code>WEB_ORIGIN</code>, <code>WEB_BASE_URL</code>, <code>TRACKING_BASE_URL</code> in <code>.env</code>. API local only, proxy only. HSTS 1y, no preload. Cloudflare: mostly no.</p>
        </div>
      </details>

      <details className="guide">
        <summary><b>Backups</b><span className="sub">encrypted, off server, weekly test</span></summary>
        <div className="body">
          <Cmd>{`bash scripts/backup-scheduled.sh          # cron 05:00 Dhaka · 14 daily, 8 weekly, 6 monthly
bash scripts/restore-rehearsal.sh --newest # Fridays, scratch database only
bash scripts/export-everything.sh          # the walk-away folder`}</Cmd>
          <ul>
            <li><b>Unrestored backup = hope.</b></li>
            <li>Encrypt (age); key on PC.</li>
            <li>Off server (rclone/S3) + checksums.</li>
            <li>Button queues; host backs up. 30-min recovery in doc.</li>
          </ul>
        </div>
      </details>

      <details className="guide">
        <summary><b>Updates and rollback</b><span className="sub">backup first, data never auto-restored</span></summary>
        <div className="body">
          <Cmd>{`bash scripts/update.sh --from ~/mailnex-<version>.zip --dry-run
bash scripts/update.sh --from ~/mailnex-<version>.zip
bash scripts/update.sh --rollback`}</Cmd>
          <p style={{ margin: 0 }}>Secrets zip refused. Bad health = old code back. Data rollback = human. Sending on? Kill switch, drain, update, check, release.</p>
        </div>
      </details>

      <details className="guide">
        <summary><b>Problems</b><span className="sub">check in order</span></summary>
        <div className="body">
          <ol>
            <li><b>This page:</b> Overview, Alerts, Monitoring.</li>
            <li><b>Not sending = gate working.</b> Check Today first.</li>
            <li><b>Worker stale:</b> restart in Updates, or host command.</li>
            <li><b>API dead:</b> <code>docker compose ps</code>, then logs.</li>
            <li><b>Disk/memory:</b> cache/images first, DB never by hand.</li>
            <li><b>Intruder?</b> Kill switch, snapshot, rotate secrets, audit log.</li>
            <li><b>Help:</b> redacted bundle in Updates.</li>
          </ol>
          <p style={{ margin: 0 }}>In-app: <a href="/help/troubleshooting">Troubleshooting</a> · <a href="/help/dns-records-step-by-step">DNS records step by step</a> ·{" "}
            <a href="/help/deepseek-key-safely">Your DeepSeek key, safely</a>. Or ask operator.</p>
        </div>
      </details>
    </div>

    <h3>DNS checklist <span className="sub small">— {nfmt(ticked)} of {nfmt(all.length)} ticked here; Mailboxes checks real DNS</span></h3>
    <section className="card" aria-label="DNS checklist">
      <p className="sub" style={{ fontSize: 14, lineHeight: 1.8, maxWidth: 900 }}>
        Rule: <b style={{ color: "var(--text)" }}>cold mail never comes from example.com.</b> Copy values from <a href="/mailboxes">Mailboxes</a>. Ticks = notes, not proof. Proof = green check + seed headers.
        {overview?.demo ? " Demo: .test not looked up." : ""}
      </p>
      <div className="meter" role="img" aria-label={`${ticked} of ${all.length} DNS items ticked`}>
        <i style={{ width: `${all.length ? (ticked / all.length) * 100 : 0}%` }} /></div>
      {DNS.map(([title, rows]) => <div key={title}>
        <p className="subh">{title}</p>
        {rows.map(([id, text]) => <label className="checkline" key={id}>
          <input type="checkbox" checked={!!done[id]} onChange={e => toggle(id, e.target.checked)} />
          <span className="sub" style={{ fontSize: 14, lineHeight: 1.75, color: done[id] ? "var(--muted)" : undefined }}>{text}</span>
        </label>)}
      </div>)}
      <p className="sub small" style={{ marginTop: 14, lineHeight: 1.8 }}>
        More:{" "}
        <code>docs/DNS-CHECKLIST.md</code>.
      </p>
    </section>
  </>;
}
