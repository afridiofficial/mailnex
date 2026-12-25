"use client";
// Call prep brief — one printable page. Facts always come from the database
// (audit, the exact claims sent, the thread); AI, when keyed, only helps
// with questions and objection wording. Unconfirmed things are flagged at
// the top, because a call is where an unconfirmed price escapes.
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, nfmt, label, when, readable, Shell, Loading, ErrBox } from "../../ui";
import { Note, AiSource, Trace } from "../../shared";

export default function Brief() {
  const [d, setD] = useState<any>(undefined); const [err, setErr] = useState("");
  const [notes, setNotes] = useState(""); const [summary, setSummary] = useState<any>(null);
  const [saved, setSaved] = useState<any[]>([]); const [busy, setBusy] = useState(""); const [note, setNote] = useState("");
  const id = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("id") ?? "" : "";
  const load = useCallback(async () => {
    if (!id) { setD(null); setErr("Pick a call first."); return; }
    const [r, n] = await Promise.all([api(`/api/closing/bookings/${encodeURIComponent(id)}/brief`),
      api(`/api/closing/bookings/${encodeURIComponent(id)}/notes`)]);
    if (r.ok) { setD(r.data); setErr(""); } else { setD(null); setErr(r.error); }
    if (n.ok) setSaved(arr(n.data?.notes));
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const c = d?.content ?? {}; const b = c.booking ?? {};

  return <Shell active="/calls" title={b.name ? `Call brief — ${b.name}` : "Call brief"}
    sub="Facts, your emails, their replies. Printable.">
    {d === undefined && <Loading what="brief" />}
    <ErrBox error={err} onRetry={load} /><Note>{note}</Note>
    {d && <>
      <div className="quick no-print" style={{ marginTop: note ? 12 : 0 }}>
        <a className="btn" href="/calls">← Calls</a>
        <button className="btn primary" onClick={() => window.print()}>Print</button>
        <button className="btn" disabled={!!busy} onClick={async () => {
          setBusy("re"); const r = await post(`/api/closing/bookings/${encodeURIComponent(id)}/brief`, {}); setBusy("");
          if (r.ok) { setD(r.data); setNote("Brief updated."); }
          else setErr(r.error); }}>{busy === "re" ? "Updating…" : "Update brief"}</button>
        <AiSource ai={d.ai} />
        <span className="stamp">{c.demo ? "Demo booking" : ""}</span>
      </div>

      <section className="hero" aria-label="The call">
        <div className="eyebrow"><span className="node-sq" aria-hidden="true" /> {when(b.startsAt)} Dhaka
          {b.timezone ? ` · ${b.timezone}` : ""} · {label(b.status)}</div>
        <p className="verdict">{b.name || b.email}{c.company?.name ? ` — ${c.company.name}` : ""}</p>
        <p className="plain">{b.email}
          {c.prospect ? ` · ${[c.prospect.title, c.prospect.country, c.company?.domain].filter(Boolean).join(" · ")}` : " · no prospect record"}
          {c.classification ? ` · last reply: “${label(c.classification)}”` : ""}</p>
        {c.note && <p className="sub small" style={{ marginTop: 10 }}>{c.note}</p>}
        {arr(c.unconfirmedFlags).length > 0 && <div className="card" style={{ marginTop: 16, borderColor: "var(--warn)", background: "var(--warn-bg)" }}>
          <h4 style={{ margin: 0 }}>Do not promise — not confirmed</h4>
          <ul style={{ margin: "8px 0 0", paddingLeft: 20, display: "grid", gap: 4, color: "var(--text2)" }}>
            {arr(c.unconfirmedFlags).map((f: string, i: number) => <li key={i}>{f}</li>)}
          </ul>
          <p className="sub small" style={{ margin: "10px 0 0" }}>Confirm in <a href="/offers">Offers</a>. Price in writing after the call.</p>
        </div>}
      </section>

      <div className="cols cols-2-1">
        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <section className="card" aria-label="Audit observations">
            <div className="panel-head"><h3>What was observed</h3>
              <span className="sub">{c.audit?.platform ? `${label(c.audit.platform)} · ` : ""}{nfmt(arr(c.audit?.observations).length)} findings</span></div>
            {arr(c.audit?.observations).length === 0
              ? <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}><b style={{ color: "var(--text)" }}>No audit for this prospect.</b>{" "}
                  Discovery call: claim nothing. Ask, listen.</p>
              : arr(c.audit.observations).map((o: any, i: number) => <div className="check" key={o.id ?? i}>
                  <span className={`pill ${o.observed ? "ok" : "warn"}`}>{o.observed ? "Observed" : "Could not observe"}</span>
                  <span style={{ minWidth: 0 }}><b>{o.label ?? label(o.id)}</b>
                    <div className="li-m">{readable(o.evidence)}{o.confidence != null ? ` · confidence ${Math.round(Number(o.confidence) * (Number(o.confidence) <= 1 ? 100 : 1))}%` : ""}</div></span>
                </div>)}
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>{c.audit?.caveat}</p>
          </section>

          <section className="card" aria-label="Claims actually sent">
            <div className="panel-head"><h3>What you sent</h3></div>
            {arr(c.claimsActuallySent).length === 0
              ? <p className="sub" style={{ margin: 0, lineHeight: 1.7 }}>No cold email on record.</p>
              : arr(c.claimsActuallySent).map((m: any, i: number) => <div key={i} className="letter" style={{ marginTop: i ? 12 : 0 }}>
                  <div className="row"><b>{m.subject || "(no subject)"}</b>
                    <span className="pill">{label(m.kind)}{m.step ? ` · step ${m.step}` : ""}</span>
                    <span className="sub small">{when(m.at)} Dhaka</span></div>
                  <p className="pre" style={{ margin: "10px 0 0", color: "var(--text2)" }}>{m.body}</p>
                  <Trace v={m.claimTrace} /></div>)}
          </section>

          {arr(c.replyThread).length > 0 && <section className="card" aria-label="Reply thread">
            <div className="panel-head"><h3>Their replies</h3></div>
            {arr(c.replyThread).map((m: any, i: number) => <div key={i} className={`msg ${/in/.test(String(m.direction ?? "in")) ? "in" : "out"}`}>
              <div className="sub small">{when(m.at ?? m.createdAt)} Dhaka{m.subject ? ` · ${m.subject}` : ""}</div>
              <p className="pre" style={{ margin: "6px 0 0" }}>{m.body ?? m.text ?? readable(m)}</p></div>)}
          </section>}
        </div>

        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <section className="card" aria-label="Questions to ask">
            <div className="panel-head"><h3>Ask these</h3></div>
            <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 10, lineHeight: 1.65 }}>
              {arr(c.questionsToAsk).map((q: string, i: number) => <li key={i}>{q}</li>)}
            </ol>
            <p className="sub small" style={{ marginTop: 12, lineHeight: 1.65 }}>Then stop talking and listen.</p>
          </section>
          <section className="card" aria-label="Likely objections">
            <div className="panel-head"><h3>Likely objections</h3></div>
            {arr(c.likelyObjections).map((o: any, i: number) => <div key={i} style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
              <b>“{o.objection}”</b><p className="sub small" style={{ margin: "5px 0 0", lineHeight: 1.65 }}>{o.honestAnswer}</p></div>)}
            <p className="sub small" style={{ marginTop: 10 }}><a href="/replies#objections">All answers</a></p>
          </section>
          <section className="card" aria-label="Offer fit">
            <div className="panel-head"><h3>Offer fit</h3></div>
            <b>{c.offerFit?.name}</b>
            <p className="sub small" style={{ lineHeight: 1.65, marginTop: 6 }}>{c.offerFit?.description}</p>
            <dl className="kv compact">
              <dt>Price</dt><dd>{c.offerFit?.price || "Not set — don't quote"}</dd>
              <dt>Fit</dt><dd>{c.offerFit?.fit}</dd>
              <dt>Deals</dt><dd>{arr(c.deals).length ? arr(c.deals).map((x: any) => label(x.stage)).join(", ") : "none yet"}</dd>
              {c.offerFit?.timeline && <><dt>Timeline</dt><dd>{c.offerFit.timeline}</dd></>}
              {c.offerFit?.paymentTerms && <><dt>Terms</dt><dd>{c.offerFit.paymentTerms}</dd></>}
              {c.offerFit?.guarantee && <><dt>Guarantee</dt><dd>{c.offerFit.guarantee}</dd></>}
              {c.offerFit?.upsell && <><dt>Upsell</dt><dd>{c.offerFit.upsell.name} — {c.offerFit.upsell.price}. {c.offerFit.upsell.note}</dd></>}
              {c.offerFit?.carePlan && <><dt>Care plan</dt><dd>{c.offerFit.carePlan.name} — {c.offerFit.carePlan.price}. {c.offerFit.carePlan.note}</dd></>}
            </dl>
            {!!arr(c.offerFit?.deliverables).length && <>
              <p className="trace-h">Included</p>
              <ul className="trace">{arr(c.offerFit.deliverables).map((x: string) => <li key={x}>{x}</li>)}</ul></>}
            {!!arr(c.offerFit?.exclusions).length &&
              <p className="sub small">Not included: {arr(c.offerFit.exclusions).join("; ")}.</p>}
            <p className="sub small" style={{ marginTop: 8 }}><a href="/offers">Edit offer</a></p>
          </section>
        </div>
      </div>

      <h3 id="after">After the call</h3>
      <section className="card no-print" aria-label="Post-call notes">
        <label className="field">Notes
          <textarea className="input" rows={5} value={notes} onChange={e => setNotes(e.target.value)}
            placeholder={"They agreed the tracking pass matters and Meta numbers don't match Shopify.\nConcern: launch in three weeks, nobody may touch the theme.\nTodo: send proposal tomorrow. Todo: ask for GA4 view access."} />
          <small>&ldquo;Todo:&rdquo; lines become tasks. Nothing is emailed.</small></label>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" disabled={!!busy || !notes.trim()} onClick={async () => {
            setBusy("notes");
            const r = await post(`/api/closing/bookings/${encodeURIComponent(id)}/notes`, { notes, createTasks: true });
            setBusy("");
            if (!r.ok) { setErr(r.error); return; }
            setSummary(r.data); setNotes("");
            setNote(`Notes saved${r.data.tasksCreated ? `, ${nfmt(arr(r.data.tasksCreated).length || r.data.tasksCreated)} task(s) made` : ""}.`);
            load();
          }}>{busy === "notes" ? "Working…" : "Save notes & create tasks"}</button>
          <a className="btn" href="/calls#proposals">Proposal</a>
        </div>
        {summary?.summary && <div style={{ marginTop: 18 }}>
          <div className="row"><h4 style={{ margin: 0 }}>Summary</h4><AiSource ai={summary.ai} />
            {summary.summary.method && <span className="pill">{label(summary.summary.method)}</span>}</div>
          <p style={{ lineHeight: 1.7, marginTop: 8 }}>{summary.summary.summary}</p>
          {[["Decisions", summary.summary.decisions], ["Concerns", summary.summary.concerns],
            ["Tasks", summary.summary.tasks]].map(([t, xs]: any) => arr(xs).length ? <div key={t}>
            <h4 className="subh">{t}</h4><ul className="trace" style={{ marginTop: 0 }}>
              {arr(xs).map((x: any, i: number) => <li key={i}>{readable(x)}</li>)}</ul></div> : null)}
        </div>}
        {saved.length > 0 && <details className="explain"><summary>Earlier notes ({nfmt(saved.length)})</summary>
          <div className="explain-body">{saved.map((n: any, i: number) => <div key={n.id ?? i} className="letter">
            <div className="sub small">{when(n.createdAt)} Dhaka</div>
            <p className="pre" style={{ margin: "6px 0 0" }}>{n.notes ?? n.body ?? readable(n)}</p></div>)}</div></details>}
      </section>
    </>}
  </Shell>;
}
