"use client";
// Pilot wizard: prepare = enroll + draft for review. It never launches,
// never sends. Readiness is the real checklist, not a score we flatter.
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, label, nfmt, Shell, Loading, ErrBox } from "../ui";
import { Checklist, Note } from "../shared";

export default function Pilot() {
  const [camps,setCamps]=useState<any[]>([]); const [id,setId]=useState("");
  const [plan,setPlan]=useState<any>(undefined); const [err,setErr]=useState(""); const [note,setNote]=useState("");
  const [busy,setBusy]=useState(""); const [size,setSize]=useState(40); const [tracking,setTracking]=useState("option_a");
  const [result,setResult]=useState<any>(null); const [seeded,setSeeded]=useState<string[]>([]);
  const [pack,setPack]=useState<any>(null); const [checked,setChecked]=useState<string[]>([]);
  const loadPlan=useCallback(async(cid:string)=>{const r=await api(`/api/pilot/plan${cid?`?campaignId=${cid}`:""}`);
    if(r.ok)setPlan(r.data); else setErr(r.error);},[]);
  useEffect(()=>{(async()=>{ const q=new URLSearchParams(location.search).get("campaignId")??"";
    const r=await api("/api/campaigns"); const list=r.ok?arr(r.data?.campaigns??r.data).filter((c:any)=>!c.archivedAt):[];
    setCamps(list); const pick=q||list.find((c:any)=>c.isPilot)?.id||list[0]?.id||""; setId(pick); loadPlan(pick);
    const pk=await api("/api/pilot/pack");
    if(pk.ok){ setPack(pk.data); setChecked(arr(pk.data.runbookChecked));
      if(!q && pk.data.campaign?.id && !list.some((c:any)=>c.id===pk.data.campaign.id))
        setCamps((cs:any[])=>[pk.data.campaign,...cs]); } })();},[]); // eslint-disable-line
  const c=camps.find((x:any)=>x.id===id); const check=result?.checklist??plan?.checklist;
  const items=arr(check?.items); const blocking=items.filter((i:any)=>i.state==="blocking").length;
  const warnings=items.filter((i:any)=>i.state==="warning").length;
  const act=async(k:string,fn:()=>Promise<any>)=>{setBusy(k);setErr("");setNote("");const r=await fn();setBusy("");
    if(!r.ok){setErr(r.error);return null;} return r.data;};

  return <Shell active="/pilot" title="Pilot"
    sub="30–50 people. Prepare adds + drafts. Never launches/sends.">
    <ErrBox error={err}/><Note>{note}</Note>
    {pack && <div className="card" style={{marginTop:0,borderColor:"var(--violet)"}}>
      <div className="row" style={{justifyContent:"space-between",alignItems:"flex-start"}}>
        <div><b style={{fontSize:16}}>Pilot launch pack — not launched</b>
          <div className="sub small" style={{marginTop:4}}>{pack.note}</div></div>
        <span className="pill warn">PILOT DRAFT — not launched</span></div>
      <div className="minis" style={{marginTop:14}}>
        <div className="mini"><div className="k">Campaign</div><div className="v txt">{pack.campaign.name}</div>
          <div className="h">{label(pack.campaign.status)} · {arr(pack.campaign.steps).length} steps · nobody added</div></div>
        <div className="mini"><div className="k">Offer step — confirmed</div>
          <div className="v txt">{pack.offer?.name} · {pack.offer?.priceText}</div>
          <div className="h">Price after reply/call only.</div></div>
        <div className="mini"><div className="k">Segment</div><div className="v txt">{pack.defaults.segment}</div>
          <div className="h">Check eligibility below.</div></div>
        <div className="mini"><div className="k">Caps</div><div className="v txt">{pack.defaults.caps}</div>
          <div className="h">{pack.defaults.window} · pilot size {pack.defaults.pilotSize}</div></div>
      </div>
      <p className="sub" style={{lineHeight:1.7}}><b style={{color:"var(--text)"}}>Tracking:</b> {pack.defaults.tracking}</p>
      <div className="row" style={{gap:8,flexWrap:"wrap"}}>
        <a className="btn primary" href={`/campaigns/builder?id=${pack.campaign.id}`}>Open in builder</a>
        <button className="btn" onClick={()=>{setId(pack.campaign.id);setResult(null);loadPlan(pack.campaign.id);}}>Use below</button>
        <a className="btn" href="/deliverability">Seed test</a>
        <a className="btn" href="/training">Training</a>
        <a className="btn" href="/offers">Offer</a>
        <span className="sub small">Sending off{pack.demo?" · demo, Mailpit only":""} · prepare never launches</span>
      </div>
      <h4 className="subh">Seed-test plan</h4>
      <ul className="trace">{arr(pack.seedPlan).map((x:string)=><li key={x}>{x}</li>)}</ul>
      <h4 className="subh">Day-by-day runbook <span className="sub small">— {checked.length}/ {arr(pack.runbook).reduce((n:number,d:any)=>n+arr(d.items).length,0)} done</span></h4>
      {arr(pack.runbook).map((day:any)=><div key={day.day} style={{marginTop:10}}>
        <b>{day.day} — {day.title}</b>
        {arr(day.items).map((i:any)=><label className="check" key={i.id} style={{cursor:"pointer"}}>
          <input type="checkbox" checked={checked.includes(i.id)} onChange={async e=>{
            const next=e.target.checked?[...checked,i.id]:checked.filter(x=>x!==i.id);
            setChecked(next);
            const r=await api("/api/pilot/runbook",{method:"PUT",body:JSON.stringify({checked:next})});
            if(!r.ok)setErr(r.error); }}/>
          <span><b>{i.label}</b><br/><small className="sub">{i.detail}</small></span></label>)}
      </div>)}
      <h4 className="subh">Stop rules</h4>
      <div className="tablewrap"><table><thead><tr><th>Signal</th><th>Threshold</th><th>Why</th></tr></thead>
        <tbody>{arr(pack.stopRules).map((r:any)=><tr key={r.signal}><td><b>{r.signal}</b></td>
          <td>{r.threshold}</td><td className="sub">{r.why}</td></tr>)}</tbody></table></div>
      <h4 className="subh">Agent prompts</h4>
      <div className="chips">{arr(pack.agentPrompts).map((x:string)=>
        <a key={x} className="pill violet" href={`/agent?new=1&ask=${encodeURIComponent(x)}`}>{x}</a>)}</div>
    </div>}
    {plan===undefined && <Loading what="pilot"/>}
    {plan && <>
    <div className="card" style={{marginTop:0}}><div className="form" style={{marginTop:0}}>
      <div className="form2">
        <label className="field">Campaign<select className="input" value={id} onChange={e=>{setId(e.target.value);setResult(null);loadPlan(e.target.value);}}>
          <option value="">Choose…</option>
          {camps.map((x:any)=><option key={x.id} value={x.id}>{x.name} — {label(x.status)}{x.isPilot?" · pilot":""}</option>)}</select>
          <small><a href="/campaigns/builder">Build one</a></small></label>
        <label className="field">Pilot size<input className="input" inputMode="numeric" value={size} onChange={e=>setSize(e.target.value as any)}/>
          <small>30–50, max 50.</small></label>
      </div>
      {c && <div className="minis">
        {[["Status",label(c.status)],["In sequence",nfmt(c.enrolled??c.prospects)],["Drafts",nfmt(c.draftsWaiting)],
          ["Cap",`${c.dailyCap}/day`],["Tracking",`opens ${c.trackOpens?"on":"off"} · clicks ${c.trackClicks?"on":"off"}`]].map(([k,v]:any)=>
          <div className="mini" key={k}><div className="k">{k}</div><div className="v txt">{v}</div></div>)}
      </div>}
      <div><div className="field" style={{marginBottom:8}}>Tracking</div>
      <div className="pickgrid">
        <label className="pick"><input type="radio" name="trk" checked={tracking==="option_a"} onChange={()=>setTracking("option_a")}/>
          <span><b>A — on, pilot only</b><br/><small className="sub">Suggested. Human opens first, machines named. Off at scale.</small></span></label>
        <label className="pick"><input type="radio" name="trk" checked={tracking==="off"} onChange={()=>setTracking("off")}/>
          <span><b>Off — replies only</b><br/><small className="sub">Cleanest reach-inbox.</small></span></label>
      </div></div>
      <div className="row" style={{gap:10}}>
        <button className="btn primary" disabled={!id||!!busy} onClick={async()=>{
          const d=await act("prep",()=>post("/api/pilot/prepare",{campaignId:id,size:Number(size),tracking,draft:true}));
          if(d){setResult(d); setNote(`Prepared: ${d.enrolled??0} added, ${d.drafted??0} draft(s). Still ${label(d.campaign?.status??"draft")} — nothing launched, nothing sent.`); loadPlan(id);} }}>
          {busy==="prep"?"Preparing…":"Prepare — add + draft"}</button>
        <a className="btn" href="/review">Review drafts</a>
        {id && <a className="btn" href={`/campaigns/builder?id=${id}#checklist`}>Open in builder</a>}
      </div>
      {result && <p className="sub" style={{margin:0}}>{nfmt(result.eligibleRemaining)} eligible left outside.
        {Object.keys(result.excluded??{}).length?` Excluded: ${Object.entries(result.excluded).map(([k,v]:any)=>`${label(k)} ${v}`).join(", ")}.`:""}
        {" "}Read every draft.</p>}
    </div></div>

    <div className="cols cols-2-1" style={{marginTop:12}}>
      <div><h3 style={{marginTop:12}}>Readiness</h3>
        <div className="card" style={{marginTop:0}}>
          {check ? <><p className="sub" style={{marginTop:0}}><b>{blocking?`${blocking} blocking item${blocking===1?"":"s"}`:"No blocking items in demo"}</b>
            {" "}· {warnings} warning{warnings===1?"":"s"} · {items.length-blocking-warnings} of {items.length} passing.
            No % — blocking = not ready.</p>
            <Checklist c={check}/></>
          : <p className="sub" style={{margin:0}}>Choose campaign.</p>}
        </div></div>
      <div><h3 style={{marginTop:12}}>Seed test</h3>
        <div className="card" style={{marginTop:0}}>
          <p className="sub" style={{marginTop:0}}>Send to yourself first. Demo: Mailpit.</p>
          <button className="btn primary" disabled={!id||!!busy} onClick={async()=>{
            const d=await act("seed",()=>post("/api/pilot/seed-test",{campaignId:id}));
            if(d)setNote(`Seed test queued${d.to?` to ${d.to}`:""} (demo: Mailpit). ${d.note??""} Read it.`);}}>
            {busy==="seed"?"Queueing…":"Send seed test (Mailpit)"}</button>
          <div style={{marginTop:14}}>{["Reads like a person","Subject: no trick",
            "Claims true + proof","Opt-out works","Signature/address right",
            "SPF/DKIM/DMARC pass","Links correct",
            "Not spam; you'd reply"].map(t=>
            <label className="check" key={t} style={{cursor:"pointer"}}>
              <input type="checkbox" checked={seeded.includes(t)} onChange={e=>setSeeded(e.target.checked?[...seeded,t]:seeded.filter(x=>x!==t))}/>
              <span>{t}</span></label>)}</div>
          <p className="sub small">{seeded.length} of 8 checked by you.</p>
        </div>
        <h3>Still needed</h3>
        <div className="card" style={{marginTop:0}}>
          {arr(plan.inputsStillNeeded).map((x:string)=><div className="check" key={x}><span className="state warning">Input</span><div>{x}</div></div>)}
          <p className="sub small" style={{margin:"10px 0 0"}}>Keys in Settings on your PC, never chat.</p>
        </div></div>
    </div>

    <h3>Plan</h3>
    <div className="card" style={{marginTop:0}}>
      {arr(plan.plan).map((s:any)=><div className="check" key={s.step}>
        <span className="state ok">{s.step}</span><div><b>{s.title}</b><br/><small className="sub">{s.detail}</small></div></div>)}
      <p className="sub small" style={{margin:"12px 0 0"}}>{plan.note} Ramp 3–5/day/mailbox, rise after clean weeks —
        see <a href="/mailboxes">Mailboxes</a>. Judge on replies + calls, with totals.</p>
    </div>
    </>}
  </Shell>;
}
