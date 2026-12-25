"use client";
// One guide. Markdown becomes React nodes (wave7 Md) — never HTML — the
// Bangla summary leads for a fast read, and the footer says which file this
// is so a wrong sentence can be fixed at the source.
import { useEffect, useState } from "react";
import { api, arr, Shell, Loading, ErrBox } from "../../ui";
import { Md } from "../../wave7";

export default function Article({ params }: { params: Promise<{ slug: string }> }) {
  const [a, setA] = useState<any>(undefined);
  const [err, setErr] = useState(""); const [more, setMore] = useState<any[]>([]);
  const [bnFirst, setBnFirst] = useState(true);
  useEffect(() => { (async () => {
    const { slug } = await params;
    const r = await api(`/api/help/${encodeURIComponent(slug)}`);
    if (!r.ok) { setA(null); setErr(r.status === 404
      ? "Guide not found. Check the help centre for all guides."
      : r.error); return; }
    const art = r.data?.article ?? r.data; setA(art);
    const l = await api(`/api/help?category=${encodeURIComponent(art.category ?? "")}`);
    if (l.ok) setMore(arr(l.data?.articles).filter((x: any) => x.slug !== art.slug).slice(0, 4));
  })(); }, [params]);

  const bangla = a?.summaryBn && <div className="bnbox">
    <p className="eyebrow"><span className="node-sq" aria-hidden="true" />
      <span className="bn" lang="bn">বাংলায় সংক্ষেপে</span> · Bangla summary</p>
    <p className="bn" lang="bn" style={{ margin: 0, fontSize: 16 }}>{a.summaryBn}</p>
  </div>;

  return <Shell active="/help" title={a?.title ?? "Guide"}
    sub={a ? <>{a.category}{a.updated ? <> · updated <span className="mono">{a.updated}</span></> : null} · <a href="/help">all guides</a></> : "Help centre"}>
    {a === undefined && <Loading what="the guide" />}
    <ErrBox error={err} />
    {a === null && <div className="row" style={{ marginTop: 16 }}>
      <a className="btn primary" href="/help">All guides</a>
      <a className="btn" href="/start">Setup guide</a></div>}
    {a && <div className="cols cols-2-1" style={{ marginTop: 0 }}>
      <article className="card article" style={{ padding: 28 }}>
        <p className="sub" style={{ fontSize: 16, lineHeight: 1.75, margin: 0 }}>{a.summary}</p>
        {bnFirst && bangla}
        <div className="gate-line" aria-hidden="true" style={{ margin: "26px 0 4px" }}><s /><i /><u /><i /><s /></div>
        <Md text={a.body} dropTitle />
        {!bnFirst && bangla}
        <p className="sub small" style={{ marginTop: 30, borderTop: "1px solid var(--line)", paddingTop: 14, lineHeight: 1.7 }}>
          Source: <span className="mono">docs/help/{a.file ?? `${a.slug}.md`}</span></p>
      </article>
      <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
        <section className="card">
          <div className="panel-head"><h3>Reading</h3></div>
          <div className="seg" role="group" aria-label="Bangla summary position">
            <button aria-pressed={bnFirst} onClick={() => setBnFirst(true)}><span className="bn" lang="bn">বাংলা</span> first</button>
            <button aria-pressed={!bnFirst} onClick={() => setBnFirst(false)}>Bangla at the end</button>
          </div>
          {arr(a.keywords).length > 0 && <>
            <p className="subh">Topics</p>
            <div className="chips">{arr(a.keywords).map((k: string) =>
              <a key={k} className="chip" href={`/help?q=${encodeURIComponent(k)}`} style={{ textDecoration: "none" }}>{k}</a>)}</div></>}
          <div className="row" style={{ marginTop: 18 }}>
            <a className="btn" href={`/agent?new=1&ask=${encodeURIComponent(`Explain this for my system right now: ${a.title}`)}`}>Ask the agent</a>
            <button className="btn quiet" onClick={() => window.print()}>Print</button>
          </div>
        </section>
        {more.length > 0 && <section className="card">
          <div className="panel-head"><h3>More in {a.category}</h3></div>
          <div className="list">
            {more.map((x: any) => <a key={x.slug} href={`/help/${x.slug}`}>
              <span><span className="li-t">{x.title}</span>
                <div className="li-m">{x.summary}</div></span></a>)}
          </div>
        </section>}
        <section className="card">
          <div className="panel-head"><h3>Next steps</h3></div>
          <div className="list">
            {[["/start", "Setup guide", "Safe setup order"],
              ["/today", "Today", "What needs you now"],
              ["/pilot", "First pilot", "Launch checklist"]]
              .map(([h, t, m]) => <a key={h} href={h}><span><span className="li-t">{t}</span>
                <div className="li-m">{m}</div></span></a>)}
          </div>
        </section>
      </div>
    </div>}
  </Shell>;
}
