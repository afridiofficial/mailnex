"use client";
// Shared pilot-wave pieces: checklist states, honest AI source, fields.
import React from "react";
import { arr, label, nfmt, readable } from "./ui";

export const Note = ({children, bad}:{children:React.ReactNode;bad?:boolean}) =>
  children ? <div className={`card ${bad?"errbox":"okbox"}`} role="status" style={{marginTop:12}}><p style={{margin:0}}>{children}</p></div> : null;

export function AiSource({ai}:{ai:any}) {
  if (!ai) return null;
  const s = String(ai.source ?? "mock");
  const text = s==="ai" ? `Live AI · ${ai.provider??""} ${ai.model??""}`.trim()
    : s==="fallback" ? `Backup text used${ai.reason?` — ${ai.reason}`:""}`
    : s==="rules" ? "Fixed rules — no AI"
    : "Demo AI — no key, no cost";
  return <span className={`pill ${s==="ai"?"ok":s==="fallback"?"warn":"violet"}`} title={ai.code??""}>{text}
    {ai.costUsd!=null && Number(ai.costUsd)>0 ? ` · est. $${Number(ai.costUsd).toFixed(4)}` : ""}</span>;
}

/** Blocking is never waivable in UI; warnings stay visible, not hidden. */
export function Checklist({c}:{c:any}) {
  if (!c) return <p className="sub" style={{margin:0}}>Save the campaign first.</p>;
  const items = arr(c.items);
  const blocking = items.filter((i:any)=>i.state==="blocking");
  const warnings = items.filter((i:any)=>i.state==="warning");
  return <>
    <div className="minis" style={{marginBottom:8}}>
      <div className="mini"><div className="k">Result</div><div className="v txt">{blocking.length?`Blocked — fix ${blocking.length} thing${blocking.length===1?"":"s"}`:"Nothing blocking"}</div>
        <div className="h">{c.demo?"Demo — test mail only.":""}</div></div>
      <div className="mini"><div className="k">Must fix</div><div className="v">{blocking.length}</div><div className="h">cannot skip</div></div>
      <div className="mini"><div className="k">Warnings</div><div className="v">{warnings.length}</div><div className="h">your choice</div></div>
      <div className="mini"><div className="k">Passing</div><div className="v">{items.length-blocking.length-warnings.length} of {items.length}</div></div>
    </div>
    {items.map((i:any)=>(
      <div className={`check ${i.state==="blocking"?"blocking-row":""}`} key={i.id}>
        <span className={`state ${i.state}`}>{i.state==="ok"?"OK":i.state==="blocking"?"Must fix":"Warning"}</span>
        <div style={{minWidth:0}}><div><b>{i.label}</b></div>
          <small className="sub">{i.detail}{i.fix && i.state!=="ok" ? <> <b>Fix:</b> {i.fix}</> : null}</small></div>
      </div>))}
    {c.note && <p className="sub small" style={{margin:"12px 0 0"}}>{c.note}</p>}
  </>;
}

export function Eligible({e}:{e:any}) {
  if (!e) return <p className="sub" style={{margin:0}}>Loading counts…</p>;
  const ex = Object.entries(e.excluded ?? {}).filter(([,v]:any)=>Number(v)>0);
  return <>
    <div className="row" style={{alignItems:"baseline",gap:18}}>
      <span><span className="bigcount">{nfmt(e.eligibleCount)}</span> <span className="sub">can email</span></span>
      <span className="sub">{nfmt(e.matched)} matched · {nfmt(e.slowLane)} slow lane</span>
    </div>
    {ex.length ? <div className="chips" style={{marginTop:10}}>{ex.map(([k,v]:any)=>
      <span className="pill warn" key={k}>{label(k)}: {nfmt(v)} left out</span>)}</div>
      : <p className="sub small" style={{margin:"8px 0 0"}}>Nobody left out. Do-not-email and invalid are never counted.</p>}
    {arr(e.sample).length>0 && <div className="tablewrap" style={{marginTop:12}}><table>
      <thead><tr><th>Sample</th><th>Country</th><th>Score</th><th>Email check</th><th>Lane</th></tr></thead>
      <tbody>{arr(e.sample).slice(0,8).map((s:any)=><tr key={s.leadId}>
        <td><span className="li-t">{s.company??s.email}</span><br/><small className="sub">{s.firstName?`${s.firstName} · `:""}{s.email}{s.listTag?` · ${s.listTag}`:""}</small></td>
        <td>{s.country??"—"}</td><td>{s.score??"—"}</td><td>{/valid|catch|invalid|risky|unchecked/i.test(String(s.verification??""))?label(s.verification):s.status==="verified"?"Verified":`Not checked · ${label(s.status)}`}</td>
        <td><span className={`pill ${s.lane==="slow"?"warn":""}`}>{label(s.lane??"normal")}</span></td></tr>)}</tbody></table></div>}
    {e.note && <p className="sub small" style={{margin:"10px 0 0"}}>{e.note}</p>}
  </>;
}

export const Trace = ({v}:{v:any}) => arr(v).length ? <>
  <p className="trace-h">Proof for each claim</p>
  <ul className="trace">{arr(v).map((t:any,i:number)=><li key={i}>{typeof t==="string"&&/^[a-z]+\.[a-z0-9_]+$/.test(t)
      ? <>Seen in store check <span className="mono sub">({t})</span></>
      : readable(t)}</li>)}</ul></>
  : <p className="sub small">No store claims in this email. Nothing to prove.</p>;

export const csv = (s:string) => s.split(",").map(x=>x.trim()).filter(Boolean);
