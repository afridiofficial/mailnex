"use client";
// Campaign builder + sequence editor + launch checklist. These rows drive
// the scheduler — this is not a mock form. Blocking checklist items cannot
// be waived here; the API re-runs the checklist at launch.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, post, patch, arr, num, label, conf, Shell, Loading, ErrBox } from "../../ui";
import { AiSource, Checklist, Eligible, Note, Trace, csv } from "../../shared";

const DAYS = [[1,"Mon"],[2,"Tue"],[3,"Wed"],[4,"Thu"],[5,"Fri"],[6,"Sat"],[0,"Sun"]] as const;
const MODES: [string,string,string][] = [
  ["autopilot","Autopilot","Auto, with safety checks. You approve held drafts."],
  ["assisted","Assisted","You approve every draft."],
  ["manual","Manual","Nothing starts without you."]];

export default function Builder() {
  const [id,setId]=useState(""); const [c,setC]=useState<any>(undefined);
  const [offers,setOffers]=useState<any[]>([]); const [boxes,setBoxes]=useState<any[]>([]);
  const [lists,setLists]=useState<any[]>([]); const [err,setErr]=useState(""); const [note,setNote]=useState("");
  const [busy,setBusy]=useState(""); const [elig,setElig]=useState<any>(null);
  const [steps,setSteps]=useState<any[]>([]); const [tags,setTags]=useState<any>(null);
  const [check,setCheck]=useState<any>(null); const [sample,setSample]=useState<any>(null);
  const [f,setF]=useState<any>({name:"",offerId:"",icp:"Shopify fashion and beauty, US + UK first",dailyCap:10,
    mode:"autopilot",isPilot:true,pilotSize:40,trackOpens:false,trackClicks:false,mailboxPool:[],
    niche:"",countries:"",minScore:50,verification:"",tagsCsv:"",listTag:"",platform:"",
    days:[1,2,3,4,5],startHour:9,endHour:16});
  const timer=useRef<any>(null);
  const seg=useCallback((x=f)=>({ ...(x.niche?{niche:x.niche}:{}),
    ...(csv(x.countries).length?{countries:csv(x.countries).map((s:string)=>s.toUpperCase())}:{}),
    ...(x.minScore!==""&&x.minScore!=null?{minScore:Number(x.minScore)}:{}),
    ...(csv(x.verification).length?{verification:csv(x.verification)}:{}),
    ...(csv(x.tagsCsv).length?{tags:csv(x.tagsCsv)}:{}),
    ...(x.listTag?{listTag:x.listTag}:{}), ...(x.platform?{platform:x.platform}:{}) }),[f]);

  const count=useCallback(async(x=f,cid=id)=>{ const r=await post("/api/campaigns/eligible",{segment:seg(x),...(cid?{campaignId:cid}:{})});
    if(r.ok) setElig(r.data); },[f,id,seg]);
  const recount=(x:any)=>{ setF(x); clearTimeout(timer.current); timer.current=setTimeout(()=>count(x),450); };

  const loadCampaign=useCallback(async(cid:string)=>{
    const [r,s,k]=await Promise.all([api(`/api/campaigns/${cid}`),api(`/api/campaigns/${cid}/steps`),api(`/api/campaigns/${cid}/launch-checklist`)]);
    if(!r.ok){setErr(r.error);setC(null);return;}
    const d=r.data, sg=d.segment??{}, w=d.sendWindow??{}; setC(d);
    const nf={name:d.name,offerId:d.offerId??"",icp:d.icp??"",dailyCap:d.dailyCap,mode:d.automationMode??d.mode??"autopilot",
      isPilot:!!d.isPilot,pilotSize:d.pilotSize??40,trackOpens:!!d.trackOpens,trackClicks:!!d.trackClicks,
      mailboxPool:arr(d.mailboxPool),niche:sg.niche??"",countries:arr(sg.countries).join(", "),
      minScore:sg.minScore??"",verification:arr(sg.verification).join(", "),tagsCsv:arr(sg.tags).join(", "),
      listTag:sg.listTag??"",platform:sg.platform??"",days:arr(w.days).length?arr(w.days):[1,2,3,4,5],
      startHour:w.startHour??9,endHour:w.endHour??16};
    setF(nf); if(s.ok){setSteps(arr(s.data.steps));setTags(s.data.tags);} if(k.ok)setCheck(k.data);
    count(nf,cid);
  },[]); // eslint-disable-line

  useEffect(()=>{ (async()=>{
    const cid=new URLSearchParams(location.search).get("id")??""; setId(cid);
    const [a,b,t]=await Promise.all([api("/api/campaigns/builder-data"),api("/api/mailboxes/grouped"),api("/api/tags")]);
    if(a.ok){ setOffers(arr(a.data.offers));
      if(!cid && a.data.defaultOfferId) setF((x:any)=>({...x,offerId:a.data.defaultOfferId})); }
    if(b.ok) setBoxes([...arr(b.data.domains).flatMap((d:any)=>arr(d.mailboxes).map((m:any)=>({...m,domain:d.domain}))),...arr(b.data.ungrouped)]);
    if(t.ok) setLists(arr(t.data.lists));
    if(cid) await loadCampaign(cid); else { setC(null); count(undefined,""); }
  })(); },[]); // eslint-disable-line

  const payload=()=>({name:f.name.trim(),...(f.offerId?{offerId:f.offerId}:{}),icp:f.icp||undefined,
    dailyCap:Number(f.dailyCap),mailboxPool:f.mailboxPool,segment:seg(),mode:f.mode,isPilot:f.isPilot,
    pilotSize:Number(f.pilotSize),trackOpens:f.trackOpens,trackClicks:f.trackClicks,
    sendWindow:{days:f.days,startHour:Number(f.startHour),endHour:Number(f.endHour),timezoneMode:"prospect_local"}});
  const act=async(kind:string,fn:()=>Promise<any>,done?:(d:any)=>string)=>{
    setBusy(kind);setErr("");setNote(""); const r=await fn(); setBusy("");
    if(!r.ok){ setErr(r.error + (r.data?.checklist?" See checklist — no override.":""));
      if(r.data?.checklist)setCheck(r.data.checklist); return null; }
    if(done)setNote(done(r.data)); return r.data; };
  const save=async()=>{
    if(!f.offerId) return setErr("Pick an offer first (see Offers).");
    if(!f.name.trim()) return setErr("Name the campaign.");
    if(id){ const d=await act("save",()=>patch(`/api/campaigns/${id}`,payload()),()=>"Saved. Checklist re-run.");
      if(d) await loadCampaign(id); }
    else { const d=await act("save",()=>post("/api/campaigns",payload()));
      if(d?.id){ history.replaceState(null,"",`/campaigns/builder?id=${d.id}`); setId(d.id);
        setNote(`Draft created, ${arr(d.steps).length||4} steps (day 0/3/7/14). Nobody added yet.`);
        await loadCampaign(d.id); } } };
  const saveSteps=async()=>{ const d=await act("steps",()=>api(`/api/campaigns/${id}/steps`,{method:"PUT",
      body:JSON.stringify({steps:steps.map((s:any,i:number)=>({stepNumber:i+1,delayDays:i===0?0:Number(s.delayDays),
        subject:s.subject,body:s.body,angle:s.angle??"",guidance:s.guidance??"",enabled:s.enabled!==false}))})}),
      ()=>"Sequence saved. Check Preview before launch.");
    if(d){setSteps(arr(d.steps??d)); const k=await api(`/api/campaigns/${id}/launch-checklist`); if(k.ok)setCheck(k.data);} };
  const doSample=async()=>{ const d=await act("sample",()=>post(`/api/campaigns/${id}/sample-draft`,{})); if(d)setSample(d); };
  const launch=async()=>{ if(!confirm("Launch? Demo: Mailpit only. Checklist re-runs first."))return;
    const d=await act("launch",()=>post(`/api/campaigns/${id}/launch`,{enrollEligible:true}),
      (x)=>`Launched (demo). ${x.enrolledNow??0} added. ${x.note??""}`); if(d)await loadCampaign(id); };

  const poolCap=boxes.filter((b:any)=>f.mailboxPool.includes(b.id)).reduce((n:number,b:any)=>n+num(b.dailyCap),0);
  return <Shell active="/campaigns" title={id?c?.name??"Campaign":"New campaign"}
    sub="Pick people, offer and mailboxes. Blocking items can't be skipped.">
    <div className="tabs">{[["#basics","1 Basics"],["#segment","2 Who"],["#sending","3 Sending"],["#sequence","4 Emails"],["#sample","5 Sample"],["#checklist","6 Launch"]].map(([h,t])=><a key={h} href={h}>{t}</a>)}
      <a href="/campaigns">All campaigns</a><a href="/pilot">Pilot</a></div>
    <ErrBox error={err}/><Note>{note}</Note>
    {c===undefined && <Loading what="the builder"/>}
    {c!==undefined && <>
    {c && <div className="minis" style={{marginTop:12}}>
      {[["Status",label(c.status)+(c.archivedAt?" · archived":"")],["In sequence",c.enrolled??0],["Active",c.activeEnrollments??0],["Drafts waiting",c.draftsWaiting??0]].map(([k,v]:any)=>
        <div className="mini" key={k}><div className="k">{k}</div><div className="v txt">{v}</div></div>)}
      <div className="mini"><div className="k">Actions</div><div className="row" style={{gap:6,marginTop:4}}>
        <button className="btn quiet" disabled={!!busy} onClick={async()=>{const d=await act("dup",()=>post(`/api/campaigns/${id}/duplicate`,{}),(x)=>x.note??"Copied as draft."); if(d?.id)location.href=`/campaigns/builder?id=${d.id}`;}}>Duplicate</button>
        {c.status==="active"
          ? <button className="btn quiet" disabled={!!busy} onClick={async()=>{if(await act("p",()=>post(`/api/campaigns/${id}/pause`,{}),()=>"Paused."))loadCampaign(id);}}>Pause</button>
          : c.status==="paused" ? <button className="btn quiet" disabled={!!busy} onClick={async()=>{if(await act("p",()=>post(`/api/campaigns/${id}/resume`,{}),()=>"Resumed."))loadCampaign(id);}}>Resume</button> : null}
        <button className="btn quiet" disabled={!!busy} onClick={async()=>{ if(!confirm(c.archivedAt?"Unarchive?":"Archive? History stays."))return;
          if(await act("a",()=>post(`/api/campaigns/${id}/${c.archivedAt?"unarchive":"archive"}`,{}),()=>c.archivedAt?"Unarchived.":"Archived."))loadCampaign(id);}}>{c.archivedAt?"Unarchive":"Archive"}</button>
      </div></div></div>}

    <h3 id="basics">1 · Basics</h3>
    <div className="card" style={{marginTop:0}}><div className="form" style={{marginTop:0}}>
      <div className="form2">
        <label className="field">Campaign name<input className="input" value={f.name} placeholder="US beauty — tracking fix pilot"
          onChange={e=>setF({...f,name:e.target.value})}/><small>Group + offer.</small></label>
        <label className="field">Offer<select className="input" value={f.offerId} onChange={e=>setF({...f,offerId:e.target.value})}>
          <option value="">Pick an offer</option>
          {offers.map((o:any)=><option key={o.id} value={o.id}>{o.name} — {o.priceText??"no price"} ({o.status}{o.isDefault?", default":""}{o.confirmed?"":", unconfirmed"})</option>)}</select>
          <small>Incomplete offers block launch. <a href="/offers">Offers</a></small></label>
      </div>
      {(()=>{ const o=offers.find((x:any)=>x.id===f.offerId); if(!o) return null; return (
        <div className="proof" style={{alignItems:"flex-start"}}><span className="node-sq" aria-hidden="true"/>
        <span><b>{o.name}</b> · {o.priceText??"price not set"} · {label(o.status)} · {label(o.kind)}
          {o.isDefault?" · default":""}{o.confirmed?" · confirmed":" · UNCONFIRMED"}
          {" "}{o.completeness?.launchable
            ? <span className="pill ok">Launchable</span>
            : <span className="pill warn">{o.completeness?.launchBlockers?.[0]??"Not launchable"}</span>}
          <br/><span className="sub small">{o.tagline??o.description}</span>
          <br/><span className="sub small"><b>Snapshot:</b> offer v{o.version} saved here. Later edits won't change it. Price rule: {o.priceVisibility==="always"?"price in email 2":"no price until reply/call"}.
            {" "}<a href={`/offers?id=${o.id}`}>Open offer</a></span>
          {!!arr(o.sequenceAngles).length && <><br/><span className="sub small"><b>Sequence angles:</b>{" "}
            {arr(o.sequenceAngles).map((a:any)=>`day ${a.delayDays} ${a.angle}`).join(" → ")}</span></>}
        </span></div>); })()}
      <label className="field">Who is this for?<input className="input" value={f.icp} onChange={e=>setF({...f,icp:e.target.value})}/>
        <small>Filters below pick the people.</small></label>
      <div className="pickgrid">{MODES.map(([v,t,d])=><label className="pick" key={v}>
        <input type="radio" name="mode" checked={f.mode===v} onChange={()=>setF({...f,mode:v})}/>
        <span><b>{t}</b><br/><small className="sub">{d}</small></span></label>)}</div>
      <p className="sub small" style={{margin:0}}>Safety checks apply in every mode.</p>
    </div></div>

    <h3 id="segment">2 · Who — live eligibility</h3>
    <div className="card" style={{marginTop:0}}><div className="form" style={{marginTop:0}}>
      <div className="form2">
        <label className="field">Niche<input className="input" value={f.niche} placeholder="beauty" onChange={e=>recount({...f,niche:e.target.value})}/></label>
        <label className="field">Countries<input className="input" value={f.countries} placeholder="US, GB" onChange={e=>recount({...f,countries:e.target.value})}/><small>US + UK first.</small></label>
        <label className="field">Min. fit score<input className="input" inputMode="numeric" value={f.minScore} onChange={e=>recount({...f,minScore:e.target.value})}/><small>60 is usual.</small></label>
        <label className="field">Platform<input className="input" value={f.platform} placeholder="shopify" onChange={e=>recount({...f,platform:e.target.value})}/></label>
        <label className="field">Email check<input className="input" value={f.verification} placeholder="valid, catch_all" onChange={e=>recount({...f,verification:e.target.value})}/><small>Blank = any allowed. Bad emails never join.</small></label>
        <label className="field">Tags (all)<input className="input" value={f.tagsCsv} placeholder="pilot, beauty" onChange={e=>recount({...f,tagsCsv:e.target.value})}/></label>
        <label className="field">List<select className="input" value={f.listTag} onChange={e=>recount({...f,listTag:e.target.value})}>
          <option value="">Any list</option>{lists.map((l:any)=><option key={l.listTag} value={l.listTag}>{l.listTag} ({l.count})</option>)}</select></label>
      </div>
      <div className="gate-line" aria-hidden="true"><s/><i/><u/><i/><s/></div>
      <Eligible e={elig}/>
    </div></div>

    <h3 id="sending">3 · Sending</h3>
    <div className="card" style={{marginTop:0}}><div className="form" style={{marginTop:0}}>
      {boxes.length ? <div className="pickgrid">{boxes.map((b:any)=><label className="pick" key={b.id}>
        <input type="checkbox" checked={f.mailboxPool.includes(b.id)} onChange={e=>setF({...f,mailboxPool:e.target.checked?[...f.mailboxPool,b.id]:f.mailboxPool.filter((x:string)=>x!==b.id)})}/>
        <span><b>{b.email}</b><br/><small className="sub">{label(b.status)} · cap {b.dailyCap}/day · health {b.healthScore??"—"} · {b.credentialsSet?"login saved":"no login — demo"}</small></span></label>)}</div>
        : <p className="sub">No mailboxes. <a href="/mailboxes">Add one</a> first.</p>}
      <div className="form2">
        <label className="field">Max emails/day<input className="input" inputMode="numeric" value={f.dailyCap} onChange={e=>setF({...f,dailyCap:e.target.value})}/>
          <small>{f.mailboxPool.length?`Mailboxes can do ${poolCap}/day. `:""}Follow-ups go first.</small></label>
        <label className="field">Pilot size<input className="input" inputMode="numeric" value={f.pilotSize} disabled={!f.isPilot} onChange={e=>setF({...f,pilotSize:e.target.value})}/>
          <small>30–50 people. Hard limit.</small></label>
      </div>
      <label className="row" style={{gap:8}}><input type="checkbox" checked={f.isPilot} onChange={e=>setF({...f,isPilot:e.target.checked})}/>
        <span><b>Pilot</b> <span className="sub">— small first test.</span></span></label>
      <div><div className="field" style={{marginBottom:6}}>Send time — their local time</div>
        <div className="days">{DAYS.map(([n,t])=><button type="button" key={t} aria-pressed={f.days.includes(n)}
          onClick={()=>setF({...f,days:f.days.includes(n)?f.days.filter((x:number)=>x!==n):[...f.days,n].sort()})}>{t}</button>)}</div>
        <div className="form2" style={{marginTop:12}}>
          <label className="field">From hour<input className="input" inputMode="numeric" value={f.startHour} onChange={e=>setF({...f,startHour:e.target.value})}/></label>
          <label className="field">Until hour<input className="input" inputMode="numeric" value={f.endHour} onChange={e=>setF({...f,endHour:e.target.value})}/>
            <small>Weekdays 9–16 is best.</small></label>
        </div></div>
      <div className="proof"><span className="node-sq" aria-hidden="true"/><span><b>Tracking off by default.</b> Opens ≠ reading. On only for pilot/seed test.</span></div>
      <div className="row" style={{gap:18}}>
        {[["trackOpens","Track opens"],["trackClicks","Track clicks"]].map(([k,t])=>
          <label className="row" style={{gap:7}} key={k}><input type="checkbox" checked={!!f[k]} onChange={e=>{
            if(e.target.checked && !confirm(`Turn ${t.toLowerCase()} ON? Best for pilot only.`))return;
            setF({...f,[k]:e.target.checked});}}/> {t} {f[k]?"on":"off"}</label>)}
      </div>
      <div className="row"><button className="btn primary" disabled={!!busy} onClick={save}>{busy==="save"?"Saving…":id?"Save campaign":"Create draft campaign"}</button>
        <span className="sub small">Saving sends nothing.</span></div>
    </div></div>

    <h3 id="sequence">4 · Emails</h3>
    {!id ? <div className="card" style={{marginTop:0}}><p className="sub" style={{margin:0}}>Save first — 4 emails (day 0, 3, 7, 14) appear here.</p></div> :
    <div className="stack" style={{marginTop:0}}>
      <div className="card"><p className="sub" style={{margin:0,lineHeight:1.7}}>
        <b>How it works:</b> personal draft first (facts need proof), then this template. <code>{"{{observation}}"}</code> = real audit finding only.
        Available tags: {(Array.isArray(tags)?tags:arr(tags?.tags)).length
          ? (Array.isArray(tags)?tags:arr(tags?.tags)).map((t:any)=>typeof t==="string"?t:(t.tag??t.name)).join("  ")
          : "{{firstName}}  {{company}}  {{observation}}  {{offer}}  {{signature}}"}
        {tags && !Array.isArray(tags) && tags.note ? ` — ${tags.note}`:""} Unknown tag = blocked.</p></div>
      {(()=>{ const o=offers.find((x:any)=>x.id===f.offerId);
        return o && arr(o.sequenceAngles).length ? <div className="card"><p className="sub" style={{margin:0,lineHeight:1.7}}>
          <b style={{color:"var(--text)"}}>Angles:</b>{" "}
          {arr(o.sequenceAngles).map((a:any)=>`Step ${a.step} (day ${a.delayDays}) ${a.angle} — “${a.subject}”`).join(" · ")}.
          Edits here = this campaign only.</p></div> : null; })()}
      {steps.map((s:any,i:number)=><div className={`stepcard ${s.enabled===false?"off":""}`} key={i}>
        <div className="row" style={{justifyContent:"space-between"}}>
          <b>Step {i+1} <span className="sub">· day {i===0?0:s.delayDays}{i===0?" · first":i===steps.length-1?" · last":""}</span></b>
          <div className="row" style={{gap:12}}>
            <label className="row" style={{gap:6}}><input type="checkbox" checked={s.enabled!==false}
              onChange={e=>setSteps(steps.map((x:any,j:number)=>j===i?{...x,enabled:e.target.checked}:x))}/> Enabled</label>
            {steps.length>1 && <button className="btn quiet" onClick={()=>setSteps(steps.filter((_:any,j:number)=>j!==i))}>Remove</button>}
          </div></div>
        <div className="form">
          <div className="form2">
            <label className="field">Days after step 1<input className="input" inputMode="numeric" disabled={i===0} value={i===0?0:s.delayDays}
              onChange={e=>setSteps(steps.map((x:any,j:number)=>j===i?{...x,delayDays:e.target.value}:x))}/>
              <small>{i===0?"Always day 0.":"A reply stops the sequence."}</small></label>
            <label className="field">Angle<input className="input" value={s.angle??""} placeholder="observed finding, yes/no question, no link"
              onChange={e=>setSteps(steps.map((x:any,j:number)=>j===i?{...x,angle:e.target.value}:x))}/></label>
          </div>
          <label className="field">Draft guidance<input className="input" value={s.guidance??""}
            placeholder="Lead with the strongest observed finding. No link, no price."
            onChange={e=>setSteps(steps.map((x:any,j:number)=>j===i?{...x,guidance:e.target.value}:x))}/>
            <small>Direction only — no new facts.</small></label>
          <label className="field">Subject<input className="input" value={s.subject??""}
            onChange={e=>setSteps(steps.map((x:any,j:number)=>j===i?{...x,subject:e.target.value}:x))}/></label>
          <label className="field">Body<textarea className="input" rows={7} value={s.body??""}
            onChange={e=>setSteps(steps.map((x:any,j:number)=>j===i?{...x,body:e.target.value}:x))}/>
            <small>Short. One question. Easy opt-out.</small></label>
        </div></div>)}
      <div className="row">
        {steps.length<6 && <button className="btn" onClick={()=>setSteps([...steps,{delayDays:Math.min(90,(Number(steps.at(-1)?.delayDays)||14)+7),subject:"Re: {{company}}",angle:"",guidance:"",enabled:true,
          body:"Hi {{firstName}},\n\nWorth a look?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again."}])}>Add email ({steps.length}/6)</button>}
        <button className="btn primary" disabled={!!busy} onClick={saveSteps}>{busy==="steps"?"Saving…":"Save sequence"}</button>
        <span className="sub small">1–6 emails. 4 is good.</span>
      </div>
    </div>}

    <h3 id="sample">5 · Sample</h3>
    <div className="card" style={{marginTop:0}}>
      {!id ? <p className="sub" style={{margin:0}}>Save the draft first.</p> : <>
      <div className="row"><button className="btn primary" disabled={!!busy} onClick={doSample}>{busy==="sample"?"Writing…":"Write a sample draft"}</button>
        <span className="sub small">One real prospect. Nothing sent or saved.</span>
        {sample && <AiSource ai={sample.ai}/>}</div>
      {sample && <>
        <p className="sub" style={{margin:"14px 0 0"}}><b>{sample.lead?.company??sample.lead?.email}</b> · {sample.lead?.email}
          {sample.audit?" · audited":" · no audit yet"}{sample.note?` — ${sample.note}`:""}</p>
        {arr(sample.steps).map((s:any)=><div key={s.step} className="letter">
          <div className="row" style={{justifyContent:"space-between"}}><b>Step {s.step} · day {s.delayDays}</b>
            <span className="row" style={{gap:6}}><span className="pill">confidence {conf(s.confidence)}</span>
            <span className={`pill ${s.lint?.clean?"ok":"warn"}`}>{s.lint?.clean?"checks pass":`${arr(s.lint?.issues).length} issue(s)`}</span></span></div>
          <p style={{margin:"10px 0 4px"}}><b>{s.subject}</b></p>
          <p className="pre sub" style={{margin:0,lineHeight:1.7}}>{s.body}</p>
          {arr(s.lint?.issues).length>0 && <ul className="trace">{arr(s.lint.issues).map((x:any,i:number)=><li key={i}>{typeof x==="string"?x:(x.message??x.code??JSON.stringify(x))}</li>)}</ul>}
          <Trace v={s.claimTrace}/>
        </div>)}
      </>}</>}
    </div>

    <h3 id="checklist">6 · Launch checklist</h3>
    <div className="card" style={{marginTop:0}}>
      <Checklist c={check}/>
      {id && <div className="row" style={{marginTop:16,gap:10}}>
        <button className="btn" disabled={!!busy} onClick={async()=>{const k=await api(`/api/campaigns/${id}/launch-checklist`); if(k.ok)setCheck(k.data);}}>Re-check</button>
        <a className="btn" href="/campaigns">Preview</a>
        <button className="btn" disabled={!!busy} onClick={async()=>{await act("seed",()=>post("/api/pilot/seed-test",{campaignId:id}),(x)=>`Seed test queued ${x.to?`to ${x.to} `:""}(demo). ${x.note??""}`);}}>Seed test</button>
        <a className="btn" href={`/pilot?campaignId=${id}`}>Pilot</a>
        <button className="btn primary" disabled={!!busy} onClick={launch}>{busy==="launch"?"Checking…":"Launch — demo"}</button>
      </div>}
      <p className="sub small" style={{margin:"12px 0 0"}}>Blocking = no launch, no override. Demo reaches Mailpit only.</p>
    </div>
    </>}
  </Shell>;
}
