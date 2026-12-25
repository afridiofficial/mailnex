"use client";
// Manual touches. The most important sentence on this page: the owner does
// these himself. MailNex writes the task, drafts words he can edit, reminds
// him, and records what happened — there is no LinkedIn bot, no Instagram
// auto-DM, no scraping, no synthetic face or voice, and a suppressed
// prospect cannot be touched through a side door.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, post, patch, arr, num, label, nfmt, when, Shell, Loading, ErrBox, Empty } from "../ui";
import { Note, AiSource, Trace } from "../shared";
import { Tip, Pager, usePaged, useLeads, LeadPicker, leadName } from "../wave7";
import { CopyBtn, download } from "../wave6";

const CHANNELS = ["linkedin", "instagram", "website", "loom", "call"];

export default function Touches() {
  const [d, setD] = useState<any>(undefined);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const [filter, setFilter] = useState("open");
  const leads = useLeads();
  const [leadId, setLeadId] = useState(""); const [channel, setChannel] = useState("linkedin");
  const [profileUrl, setProfileUrl] = useState(""); const [due, setDue] = useState("");
  const [notes, setNotes] = useState(""); const [words, setWords] = useState("");
  const [loom, setLoom] = useState<any>(null); const [card, setCard] = useState<any>(null);
  const [doneNote, setDoneNote] = useState<any>({});

  const load = useCallback(async () => {
    const r = await api("/api/touches");
    if (r.ok) setD(r.data); else { setD(null); setErr(r.error); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {   // deep link from a prospect, if one was named
    const id = new URLSearchParams(window.location.search).get("lead");
    if (id) setLeadId(id);
  }, []);

  const all = arr(d?.touches);
  const now = Date.now();
  const open = all.filter((t: any) => t.status === "open");
  const dueNow = open.filter((t: any) => t.dueAt && +new Date(t.dueAt) <= now);
  const rows = useMemo(() => filter === "all" ? all
    : filter === "due" ? dueNow : all.filter((t: any) => t.status === filter),
    [d, filter]); // eslint-disable-line
  const paged = usePaged(rows, 8);
  const tpl = d?.templates?.[channel];
  const lead = arr(leads).find((l: any) => l.id === leadId);

  const decide = async (t: any, status: string) => {
    setBusy(t.id + status); setErr("");
    const r = await patch(`/api/touches/${t.id}`,
      { status, ...(doneNote[t.id]?.trim() ? { notes: doneNote[t.id].trim() } : {}) });
    setBusy("");
    if (r.ok) { setMsg(status === "done"
        ? `Done, by your hands. Saved to timeline. MailNex sent nothing.`
         : status === "skipped" ? "Skipped."
        : "Back on your list."); load(); }
    else setErr(r.error);
  };

  return <Shell active="/touches" title="Manual touches"
    sub="LinkedIn, DM, Loom, calls — you do them yourself. No bots.">
    <Tip id="touches-human" title="One person at a time." href="/help/replies-playbook">Sound like you. Stop at no.</Tip>
    <ErrBox error={err} onRetry={load} />
    <Note>{msg}</Note>
    {d === undefined && <Loading what="tasks" />}

    {d && <>
      <section className="hero" aria-label="Manual touches today">
        <p className="eyebrow"><span className="node-sq" aria-hidden="true" /> Done by you</p>
        <p className="verdict">{dueNow.length
          ? `${nfmt(dueNow.length)} manual touch${dueNow.length === 1 ? "" : "es"} due now.`
          : open.length ? "Nothing due now."
          : "No manual touches waiting."}</p>
        <p className="plain">Prepared from the audit, never automated. Do-not-email people are refused here too — not a loophole.</p>
        <div className="minis" style={{ marginTop: 18 }}>
          <div className="mini"><div className="k">Due now</div><div className="v">{nfmt(dueNow.length)}</div>
            <div className="h">in-app reminders</div></div>
          <div className="mini"><div className="k">Open</div><div className="v">{nfmt(open.length)}</div>
            <div className="h">{CHANNELS.map(c => `${label(c)} ${nfmt(open.filter((t: any) => t.channel === c).length)}`).join(" · ")}</div></div>
          <div className="mini"><div className="k">Done by hand</div><div className="v">{nfmt(all.filter((t: any) => t.status === "done").length)}</div>
            <div className="h">saved to timelines</div></div>
          <div className="mini"><div className="k">Bots</div><div className="v txt">None. By design.</div>
            <div className="h">no auto-DM, no scraping</div></div>
        </div>
      </section>

      <div className="cols cols-2-1" style={{ marginTop: 28 }}>
        <section className="card" aria-label="Your manual tasks">
          <div className="panel-head"><h3>Your list</h3>
            <div className="seg" role="group" aria-label="Filter touches" style={{ marginLeft: "auto" }}>
              {[["due", `Due now (${dueNow.length})`], ["open", `Open (${open.length})`],
                ["done", "Done"], ["skipped", "Skipped"], ["all", "All"]]
                .map(([id, t]) => <button key={id} aria-pressed={filter === id}
                  onClick={() => { setFilter(id); paged.setP(0); }}>{t}</button>)}
            </div></div>
          {rows.length === 0 && <p className="sub" style={{ lineHeight: 1.7, margin: 0 }}>
            {filter === "due" ? "Nothing due."
              : filter === "open" ? "No open tasks. Pick a prospect."
              : "Nothing here yet."}</p>}
          <div style={{ display: "grid", gap: 12 }}>
            {paged.slice.map((t: any) => {
              const overdue = t.status === "open" && t.dueAt && +new Date(t.dueAt) <= now;
              return <article key={t.id} style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 16,
                borderLeft: overdue ? "3px solid var(--violet)" : undefined }}>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <b style={{ fontSize: 15 }}>{t.title}</b>
                    <div className="li-m">{t.lead?.email} · due {when(t.dueAt)} Dhaka
                      {t.doneAt ? ` · done ${when(t.doneAt)}` : ""}</div>
                  </div>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="pill violet">{d.templates?.[t.channel]?.label ?? label(t.channel)}</span>
                    <span className={`pill ${t.status === "done" ? "ok" : overdue ? "warn" : ""}`}>
                      {overdue ? "Due now" : label(t.status)}</span>
                  </span>
                </div>
                {t.template && <div className="letter" style={{ marginTop: 12 }}>
                  <p className="pre" style={{ margin: 0 }}>{t.template}</p>
                  <div className="row" style={{ marginTop: 12 }}>
                    <CopyBtn text={t.template} label="Copy" done="Copied" />
                    {t.profileUrl && /^https:\/\//.test(t.profileUrl) &&
                      <a className="btn quiet" href={t.profileUrl} target="_blank" rel="noreferrer noopener">Open profile</a>}
                  </div>
                </div>}
                <p className="sub small" style={{ margin: "10px 0 0", lineHeight: 1.6 }}>{t.rule}</p>
                {t.notes && <p className="sub small" style={{ margin: "6px 0 0" }}>Your note: {t.notes}</p>}
                {t.status === "open" && <div className="form" style={{ marginTop: 12 }}>
                  <label className="field">What happened? (optional)
                    <input className="input" value={doneNote[t.id] ?? ""}
                      placeholder="Sent · replied · private profile"
                      onChange={e => setDoneNote({ ...doneNote, [t.id]: e.target.value })} /></label>
                  <div className="row">
                    <button className="btn primary" disabled={!!busy} onClick={() => decide(t, "done")}>I did this myself</button>
                    <button className="btn quiet" disabled={!!busy} onClick={() => decide(t, "skipped")}>Skip</button>
                    <button className="btn quiet" onClick={() => { setLeadId(t.leadId);
                      document.getElementById("loom")?.scrollIntoView({ behavior: "smooth" }); }}>Loom script &amp; card</button>
                  </div>
                </div>}
                {t.status !== "open" && <div className="row" style={{ marginTop: 12 }}>
                  <button className="btn quiet" disabled={!!busy} onClick={() => decide(t, "open")}>Reopen</button></div>}
              </article>;
            })}
          </div>
          <Pager s={paged} what="tasks" />
        </section>

        <section className="card" aria-label="Plan a manual touch">
          <div className="panel-head"><h3>Plan one</h3><span className="sub">task, never a send</span></div>
          <LeadPicker leads={leads} value={leadId} onChange={(v: string) => { setLeadId(v); setLoom(null); setCard(null); }}
            hint="Do-not-email people are refused." />
          <div className="form">
            <div className="field">Channel
              <div className="chips" role="group" aria-label="Channel">
                {CHANNELS.map(c => <button key={c} className="chip" aria-pressed={channel === c}
                  style={channel === c ? { borderColor: "var(--violet)", background: "var(--accent-soft)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
                  onClick={() => { setChannel(c); setWords(""); }}>{d.templates?.[c]?.label ?? label(c)}</button>)}
              </div>
              {tpl && <small style={{ lineHeight: 1.6 }}>{tpl.rule}</small>}
            </div>
            <label className="field">Words (edit first)
              <textarea className="input" rows={6} value={words || tpl?.template || ""}
                onChange={e => setWords(e.target.value)} />
              <small>{"Names filled in for you. Make it sound like you."}</small>
            </label>
            <div className="form2">
              <label className="field">Due
                <input className="input" type="datetime-local" value={due} onChange={e => setDue(e.target.value)} />
                <small>Blank = tomorrow.</small></label>
              <label className="field">Profile URL
                <input className="input" value={profileUrl} placeholder="https://…"
                  onChange={e => setProfileUrl(e.target.value)} />
                <small>You paste the link.</small></label>
            </div>
            <label className="field">Note
              <input className="input" value={notes} onChange={e => setNotes(e.target.value)}
                placeholder="Why this person, why now" /></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy || !leadId} onClick={async () => {
                setBusy("create"); setErr("");
                const r = await post("/api/touches", { leadId, channel,
                  ...(words ? { template: words } : {}),
                  ...(due ? { dueAt: new Date(due).toISOString() } : {}),
                  ...(profileUrl.trim() ? { profileUrl: profileUrl.trim() } : {}),
                  ...(notes.trim() ? { notes: notes.trim() } : {}) });
                setBusy("");
                if (r.ok) { setMsg(`${r.data.note} Added.`); setFilter("open"); setNotes(""); load(); }
                else setErr(r.error);
              }}>{busy === "create" ? "Adding…" : "Add to my list"}</button>
              {!leadId && <span className="sub small">Pick a prospect</span>}
            </div>
          </div>
        </section>
      </div>

      <section className="card" id="loom" style={{ marginTop: 28 }}>
        <div className="panel-head"><h3>Loom script &amp; audit card</h3>
          <span className="sub">your face, your voice</span></div>
        <p className="sub" style={{ lineHeight: 1.7, maxWidth: 840 }}>
          {lead ? <>For <b style={{ color: "var(--text)" }}>{leadName(lead)}</b>. </> : "Pick a prospect first. "}Script from audit findings only. Weak finding = <b style={{ color: "var(--text)" }}>do not record this</b>.</p>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn primary" disabled={!!busy || !leadId} onClick={async () => {
            setBusy("loom"); setErr("");
            const r = await post(`/api/touches/leads/${leadId}/loom-script`, { save: true });
            setBusy("");
            if (r.ok) setLoom(r.data); else setErr(r.error);
          }}>{busy === "loom" ? "Writing…" : "Write the 60–90 second script"}</button>
          <button className="btn" disabled={!!busy || !leadId} onClick={async () => {
            setBusy("card"); setErr("");
            const r = await api(`/api/touches/leads/${leadId}/audit-card`);
            setBusy("");
            if (r.ok) setCard(r.data); else setErr(r.error);
          }}>{busy === "card" ? "Drawing…" : "Preview the audit card"}</button>
          {leadId && <a className="btn quiet" href={`/audit?lead=${leadId}`}>Audit</a>}
        </div>

        {loom && <div style={{ marginTop: 22, borderTop: "1px solid var(--line)", paddingTop: 18 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <b style={{ fontSize: 18 }}>{loom.title}</b>
            <span className="row" style={{ gap: 6 }}>
              <span className={`pill ${loom.ready ? "ok" : "bad"}`}>
                {loom.ready ? "Ready to record" : "Not ready — do not record"}</span>
              <span className="pill">{nfmt(loom.words)} words · ~{nfmt(loom.estimatedSeconds)} seconds</span>
              {loom.demo && <span className="pill warn">Demo audit</span>}
              <AiSource ai={loom.ai} />
            </span>
          </div>
          {!loom.ready && <div className="card errbox" role="alert"><p style={{ margin: 0, lineHeight: 1.7 }}>
            No strong finding. Re-audit or pick another store.</p></div>}
          <div style={{ marginTop: 8 }}>
            {arr(loom.beats).map((b: any, i: number) => <div className="beat" key={i}>
              <span className="at">{b.at}</span>
              <div><p className="say" style={{ margin: 0 }}>“{b.say}”</p>
                <p className="show">Show: {b.show}</p></div>
            </div>)}
          </div>
          <Trace v={loom.claimTrace} />
          <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>{loom.note}
            {loom.draft ? " Saved in Review." : ""}</p>
          <div className="row" style={{ marginTop: 14 }}>
            <CopyBtn text={loom.script} label="Copy script" />
            <button className="btn quiet" onClick={() => download("loom-script.txt", `${loom.title}\n\n${loom.script}\n`)}>
              Download .txt</button>
            <a className="btn quiet" href="/review">Review</a>
            <button className="btn" disabled={!!busy} onClick={async () => {
              const r = await post("/api/touches", { leadId, channel: "loom",
                title: `Record the Loom: ${loom.title}` });
              if (r.ok) { setMsg("Recording task added."); setFilter("open"); load(); }
              else setErr(r.error);
            }}>Add recording task</button>
          </div>
        </div>}

        {card && <div style={{ marginTop: 24, borderTop: "1px solid var(--line)", paddingTop: 18 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <b style={{ fontSize: 16 }}>Audit card</b>
            <span className={`pill ${card.hasAudit ? "ok" : "warn"}`}>
              {card.hasAudit ? "From real audit" : "No audit yet"}</span>
          </div>
          {/* Own-API SVG shown through <img>: no script can run, whatever a
              store name contains. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt={`Audit card for ${lead?.company?.name ?? "this store"}`}
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(card.svg ?? "")}`}
            style={{ width: "100%", maxWidth: 760, height: "auto", border: "1px solid var(--line)", borderRadius: 12, marginTop: 14, display: "block" }} />
          <p className="sub small" style={{ marginTop: 10, lineHeight: 1.65, maxWidth: 760 }}>{card.note}</p>
          <div className="row" style={{ marginTop: 12 }}>
            <a className="btn" href={`/api/touches/leads/${leadId}/audit-card.svg`} download>Download SVG</a>
            <span className="sub small">Sharing is your choice.</span>
          </div>
        </div>}
      </section>
      {all.length === 0 && <Empty title="Start with one good store">Audit, then script. <a href="/prospects">Prospects</a></Empty>}
    </>}
  </Shell>;
}
