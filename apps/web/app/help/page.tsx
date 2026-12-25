"use client";
// Help centre. Articles are markdown files in docs/help/, served at request
// time — editing a guide needs no migration and no restart. Every guide
// carries a Bangla summary written for the owner, not machine filler; the
// toggle chooses how much Bangla the index shows, the article always has it.
import { useCallback, useEffect, useState } from "react";
import { api, arr, nfmt, Shell, Loading, ErrBox, Empty } from "../ui";

export default function Help() {
  const [d, setD] = useState<any>(undefined);
  const [err, setErr] = useState(""); const [q, setQ] = useState("");
  const [cat, setCat] = useState(""); const [bn, setBn] = useState(true);
  const [cats, setCats] = useState<string[]>([]);
  const load = useCallback(async (query = q, category = cat) => {
    const p = new URLSearchParams();
    if (query.trim()) p.set("q", query.trim());
    if (category) p.set("category", category);
    const r = await api(`/api/help${p.toString() ? `?${p}` : ""}`);
    if (r.ok) { setD(r.data); setErr(""); if (arr(r.data?.categories).length) setCats(arr(r.data.categories)); }
    else { setD(null); setErr(r.error); }
  }, [q, cat]);
  useEffect(() => { const q0 = new URLSearchParams(window.location.search).get("q") ?? "";
    if (q0) setQ(q0); load(q0, ""); }, []); // eslint-disable-line
  useEffect(() => {
    const t = setTimeout(() => load(), 320);          // search as you type, gently
    return () => clearTimeout(t);
  }, [q, cat]); // eslint-disable-line

  const articles = arr(d?.articles);
  const grouped = cats.map(c => [c, articles.filter((a: any) => a.category === c)] as const)
    .filter(([, rows]) => rows.length);
  const loose = articles.filter((a: any) => !cats.includes(a.category));

  const card = (a: any) => <a className="helpcard" key={a.slug} href={`/help/${a.slug}`}>
    <span className="row" style={{ gap: 6 }}>
      <span className="pill violet">{a.category}</span>
      {a.updated && <span className="sub small mono">{a.updated}</span>}
    </span>
    <b>{a.title}</b>
    <p>{a.summary}</p>
    {bn && a.summaryBn && <p className="bn" lang="bn">{a.summaryBn}</p>}
    {arr(a.keywords).length > 0 && <p className="sub small" style={{ marginTop: 10 }}>
      {arr(a.keywords).slice(0, 5).join(" · ")}</p>}
  </a>;

  return <Shell active="/help" title="Help centre"
    sub="Guides for MailNex, each with a Bangla summary.">
    <section className="card" aria-label="Search the guides">
      <div className="form" style={{ marginTop: 0 }}>
        <div className="form2">
          <label className="field">Search guides
            <input className="input" type="search" value={q} autoComplete="off"
              placeholder="DMARC, catch-all, pilot, DeepSeek, bounce…"
              onChange={e => setQ(e.target.value)} />
            <small>{d ? `${nfmt(d.total)} guide${d.total === 1 ? "" : "s"} found.` : ""}</small>
          </label>
          <div className="field">Summaries
            <div className="seg" role="group" aria-label="Bangla summaries">
              <button aria-pressed={bn} onClick={() => setBn(true)}>English + <span className="bn" lang="bn">বাংলা</span></button>
              <button aria-pressed={!bn} onClick={() => setBn(false)}>English only</button>
            </div>
            <small>Bangla is always inside each guide.</small>
          </div>
        </div>
        <div className="chips" role="group" aria-label="Categories">
          <button className="chip" aria-pressed={!cat}
            style={!cat ? { borderColor: "var(--violet)", background: "var(--accent-soft)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
            onClick={() => setCat("")}>All</button>
          {cats.map(c => <button key={c} className="chip" aria-pressed={cat === c}
            style={cat === c ? { borderColor: "var(--violet)", background: "var(--accent-soft)", color: "var(--accent-ink)", fontWeight: 600 } : undefined}
            onClick={() => setCat(cat === c ? "" : c)}>{c}</button>)}
          {(q || cat) && <button className="btn quiet" onClick={() => { setQ(""); setCat(""); }}>Clear search</button>}
        </div>
      </div>
    </section>

    {!q && !cat && <section className="card" style={{ marginTop: 12, borderLeft: "3px solid var(--violet)" }} aria-label="Run it for real">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <span style={{ minWidth: 0, flex: 1, maxWidth: 840 }}>
          <b style={{ fontSize: 16 }}>Running MailNex for real lives in Ops, next to the live box.</b>
          <p className="sub" style={{ margin: "7px 0 0", lineHeight: 1.8, fontSize: 14 }}>
            Install, HTTPS, backups, updates and DNS checks. Docker and a real VPS are still untested live.
          </p>
          {bn && <p className="bn sub" lang="bn" style={{ margin: "7px 0 0", fontSize: 14 }}>
            PC নাকি VPS, HTTPS, ব্যাকআপ, আপডেট আর DNS চেকলিস্ট — সব Ops-এ, লাইভ বক্সের পাশেই। কোনো দাম বানানো হয়নি, আর Docker এখনো সত্যিকারে পরীক্ষা হয়নি — সেটাও সেখানে লেখা আছে।</p>}
        </span>
        <a className="btn primary" href="/ops#deploy" style={{ flex: "none" }}>Open Ops</a>
      </div>
    </section>}
    {d === undefined && <Loading what="the guides" />}
    <ErrBox error={err} onRetry={() => load()} />
    {d && !d.available && <Empty title="No guides yet">
      {d.note} Add files to <span className="mono">docs/help/</span>.
      Or use the <a href="/start">setup guide</a> or <a href="/agent">agent</a>.</Empty>}
    {d?.available && articles.length === 0 && <Empty title={`Nothing matches “${q}”${cat ? ` in ${cat}` : ""}`}>
      Try another word, or clear search.
      <a href={`/agent?new=1&ask=${encodeURIComponent(q || "What needs me today?")}`}> Ask the agent</a></Empty>}

    {grouped.map(([c, rows]) => <section key={c} aria-label={c}>
      <h3>{c} <span className="sub small">{rows.length} guide{rows.length === 1 ? "" : "s"}</span></h3>
      <div className="helpgrid" style={{ marginTop: 0 }}>{rows.map(card)}</div>
    </section>)}
    {loose.length > 0 && <section aria-label="More guides"><h3>More</h3>
      <div className="helpgrid" style={{ marginTop: 0 }}>{loose.map(card)}</div></section>}

    {d?.available && <section className="card" style={{ marginTop: 28 }}>
      <div className="panel-head"><h3>Still stuck?</h3></div>
      <div className="minis">
        <div className="mini"><div className="k">Ask the agent</div>
          <div className="h" style={{ fontSize: 13, marginTop: 6 }}>Uses live data. <a href="/agent">Open agent</a></div></div>
        <div className="mini"><div className="k">Check the system</div>
          <div className="h" style={{ fontSize: 13, marginTop: 6 }}>Errors and backups. <a href="/ops">Open Ops</a></div></div>
        <div className="mini"><div className="k">Troubleshooting</div>
          <div className="h" style={{ fontSize: 13, marginTop: 6 }}><a href="/help/troubleshooting">Read guide</a></div></div>
      </div>
      <p className="sub small" style={{ margin: "14px 0 0" }}>{d.note}</p>
    </section>}
  </Shell>;
}
