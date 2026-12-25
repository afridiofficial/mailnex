"use client";
// Settings depth: offer, booking, sending floors, notifications/digest,
// backup, agent evals. Everything reads /api/settings/complete.
import { useCallback, useEffect, useState } from "react";
import { api, post, patch, arr, label, when, nfmt, readable, Loading, ErrBox, Mark } from "../ui";
import { Note } from "../shared";

const DAYS=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
export default function CompleteSettings(){
  const [d,setD]=useState<any>(undefined); const [evals,setEvals]=useState<any>(null);
  const [caps,setCaps]=useState<any>(null); const [digest,setDigest]=useState<any>(null);
  const [err,setErr]=useState(""); const [note,setNote]=useState(""); const [busy,setBusy]=useState("");
  const [rules,setRules]=useState<any[]>([]); const [types,setTypes]=useState<any[]>([]);
  const [prefs,setPrefs]=useState<any>(null); const [send,setSend]=useState<any>(null);
  const [off,setOff]=useState({date:"",note:""}); const [link,setLink]=useState("");
  const [newType,setNewType]=useState({slug:"",name:"",durationMinutes:20,bufferMinutes:10,maxPerDay:4,location:""});
  const load=useCallback(async()=>{ const [r,e,c]=await Promise.all([api("/api/settings/complete"),api("/api/agent/evals"),api("/api/agent/capabilities")]);
    if(!r.ok){setD(null);setErr(r.error);return;} setD(r.data); if(e.ok)setEvals(e.data); if(c.ok)setCaps(c.data);
    setRules(arr(r.data.booking?.rules).map((x:any)=>({...x}))); setTypes(arr(r.data.booking?.meetingTypes).map((x:any)=>({...x})));
    setPrefs(r.data.prefs); setSend({dailySendCap:r.data.sendingDefaults?.dailySendCap,
      automationMode:r.data.sendingDefaults?.automationMode,approvalRequired:!!r.data.sendingDefaults?.approvalRequired});
    setLink(r.data.profile?.calendarLink??"");
  },[]); // eslint-disable-line
  useEffect(()=>{load();},[load]);
  const act=async(k:string,fn:()=>Promise<any>,done:string)=>{setBusy(k);setErr("");setNote("");
    const r=await fn(); setBusy(""); if(!r.ok){setErr(r.error+(arr(r.data?.errors).length?` ${arr(r.data.errors).map(readable).join("; ")}`:""));return null;}
    setNote(done); return r.data;};
  if(d===undefined) return <><h3 id="offer">Offers and booking</h3><Loading what="complete settings"/></>;
  if(!d) return <ErrBox error={err} onRetry={load}/>;
  const run=arr(evals?.runs??evals)[0];
  const toolCount=caps?.tools?.length??caps?.toolCount??caps?.counts?.total??
    (caps?.tiers?Object.values(caps.tiers).reduce((n:any,t:any)=>n+(Array.isArray(t)?t.length:Number(t?.count??t)||0),0):null);

  return <>
    <ErrBox error={err}/><Note>{note}</Note>
    <h3 id="offer">Offers</h3>
    <div className="card" style={{marginTop:0}}>
      <p className="sub" style={{marginTop:0,lineHeight:1.7}}>Offers have their own home. Edit them there, not here.</p>
      <div className="list">{arr(d.offers).map((x:any)=><div key={x.id}>
        <span><span className="li-t">{x.name}</span>
          <div className="li-m">{x.priceText??x.price??"price not set"} · {x.status} · {x.kind}
            {x.isDefault?" · default":""}{x.confirmed?" · confirmed":" · unconfirmed"}</div></span>
        <a className="btn" href={`/offers?id=${x.id}`}>Open in Offers</a></div>)}</div>
      <div className="row" style={{marginTop:12,gap:10}}>
        <a className="btn primary" href="/offers">All offers</a>
        <a className="btn" href="/assets">Sales assets</a>
        <a className="btn" href="/planning">Capacity & forecast</a></div>
    </div>

    <h3 id="booking">Booking</h3>
    <div className="card" style={{marginTop:0}}><div className="form" style={{marginTop:0}}>
      <p className="sub" style={{margin:0}}>Times below are Asia/Dhaka. <a href="/book">/book</a> converts them for visitors.
        Reminders: 24h and 1h before.</p>
      {DAYS.map((day,wd)=>{const rows=rules.map((r:any,i:number)=>({...r,i})).filter((r:any)=>r.weekday===wd);
        return <div className="row" key={day} style={{alignItems:"flex-start",gap:12}}>
          <b style={{width:96,paddingTop:8}}>{day}</b>
          {rows.length===0 && <span className="sub" style={{paddingTop:8}}>Off</span>}
          {rows.map((r:any)=><span className="row nowrap" key={r.i} style={{gap:5}}>
            <input className="input" type="time" aria-label={`${day} start time`} style={{width:118}} value={r.startTime}
              onChange={e=>setRules(rules.map((x:any,j:number)=>j===r.i?{...x,startTime:e.target.value}:x))}/>
            <span className="sub">to</span>
            <input className="input" type="time" aria-label={`${day} end time`} style={{width:118}} value={r.endTime}
              onChange={e=>setRules(rules.map((x:any,j:number)=>j===r.i?{...x,endTime:e.target.value}:x))}/>
            <button className="btn quiet" aria-label={`Remove ${day} window`} onClick={()=>setRules(rules.filter((_:any,j:number)=>j!==r.i))}>Remove</button>
          </span>)}
          <button className="btn quiet" onClick={()=>setRules([...rules,{weekday:wd,startTime:"20:00",endTime:"23:00"}])}>Add window</button>
        </div>;})}
      <div className="row"><button className="btn primary" disabled={!!busy} onClick={async()=>{
        await act("avail",()=>api("/api/settings/availability",{method:"PUT",body:JSON.stringify({rules:rules.map((r:any)=>({weekday:r.weekday,startTime:r.startTime,endTime:r.endTime}))})}),
        "Availability saved.");}}>Save availability</button>
        <span className="sub small">Dhaka evenings suit US and UK visitors.</span></div>

      <h4 className="subh">Meeting types</h4>
      <div className="stack" style={{marginTop:0}}>{types.map((t:any,i:number)=><div className="stepcard" key={t.id} style={t.isActive?undefined:{opacity:.6}}>
        <div className="form2">
          <label className="field">Name<input className="input" value={t.name} onChange={e=>setTypes(types.map((x:any,j:number)=>j===i?{...x,name:e.target.value}:x))}/><small className="mono">/book · {t.slug}</small></label>
          <label className="field">Meeting link<input className="input" value={t.location??""} onChange={e=>setTypes(types.map((x:any,j:number)=>j===i?{...x,location:e.target.value}:x))}/></label>
          <label className="field">Offer
            <select className="input" value={t.offerId??""} onChange={e=>setTypes(types.map((x:any,j:number)=>j===i?{...x,offerId:e.target.value||null}:x))}>
              <option value="">Default offer</option>
              {arr(d.offers).map((o:any)=><option key={o.id} value={o.id}>{o.name} — {o.priceText??"no price"}</option>)}
            </select><small>/book shows the headline, never the price.</small></label>
          {[["durationMinutes","Length (min)"],["bufferMinutes","Buffer (min)"],["minimumNoticeHours","Notice (hours)"],["maxPerDay","Max per day"]].map(([k,l])=>
            <label className="field" key={k}>{l}<input className="input" inputMode="numeric" value={t[k]}
              onChange={e=>setTypes(types.map((x:any,j:number)=>j===i?{...x,[k]:e.target.value}:x))}/></label>)}
        </div>
        <div className="row" style={{marginTop:12}}>
          <button className="btn" disabled={!!busy} onClick={async()=>{await act("mt",()=>patch(`/api/settings/meeting-types/${t.id}`,
            {name:t.name,location:t.location,durationMinutes:Number(t.durationMinutes),bufferMinutes:Number(t.bufferMinutes),
             minimumNoticeHours:Number(t.minimumNoticeHours),maxPerDay:Number(t.maxPerDay),isActive:!!t.isActive,
             offerId:t.offerId??null}),`“${t.name}” saved.`);}}>Save type</button>
          <label className="row" style={{gap:7}}><input type="checkbox" checked={!!t.isActive} onChange={e=>setTypes(types.map((x:any,j:number)=>j===i?{...x,isActive:e.target.checked}:x))}/> Show on /book</label>
        </div></div>)}</div>
      <div className="form2">
        <label className="field">New type slug<input className="input mono" value={newType.slug} placeholder="tracking-check" onChange={e=>setNewType({...newType,slug:e.target.value})}/></label>
        <label className="field">New type name<input className="input" value={newType.name} onChange={e=>setNewType({...newType,name:e.target.value})}/></label>
      </div>
      <div className="row"><button className="btn" disabled={!!busy||!newType.slug||!newType.name} onClick={async()=>{
        if(await act("nt",()=>post("/api/settings/meeting-types",{...newType,location:newType.location||undefined}),"Meeting type created."))load();}}>Add meeting type</button></div>

      <h4 className="subh">Days off</h4>
      {arr(d.booking?.overrides).length===0 && <p className="sub" style={{margin:0}}>No days off set.</p>}
      {arr(d.booking?.overrides).map((x:any)=><div className="check" key={x.date}><Mark yes={!x.isOff}/>
        <div style={{flex:1}}><b>{x.date}</b> — {x.isOff?"off all day":`${x.startTime}–${x.endTime}`}{x.note?` · ${x.note}`:""}</div>
        <button className="btn quiet" onClick={async()=>{if(await act("ov",()=>api(`/api/settings/availability/overrides/${x.date}`,{method:"DELETE"}),"Override removed."))load();}}>Remove</button></div>)}
      <div className="form2">
        <label className="field">Day off<input className="input" type="date" value={off.date} onChange={e=>setOff({...off,date:e.target.value})}/></label>
        <label className="field">Note<input className="input" value={off.note} placeholder="Reason (optional)" onChange={e=>setOff({...off,note:e.target.value})}/></label>
      </div>
      <div className="row"><button className="btn" disabled={!off.date||!!busy} onClick={async()=>{
        if(await act("ov",()=>post("/api/settings/availability/overrides",{date:off.date,isOff:true,note:off.note||undefined}),"Day blocked. Existing bookings are not cancelled. Check Pipeline."))load();}}>Block this day</button></div>
      <label className="field">Default meeting link<input className="input" value={link} placeholder="https://meet.google.com/…" onChange={e=>setLink(e.target.value)}/>
        <small>Each meeting type link above is what visitors see.</small></label>
      <div className="row"><button className="btn quiet" disabled={!!busy} onClick={async()=>{await act("link",()=>patch("/api/settings",{calendarLink:link}),"Meeting link saved.");}}>Save meeting link</button></div>
    </div></div>

    <h3 id="sending">Sending limits</h3>
    <div className="card" style={{marginTop:0}}><div className="form" style={{marginTop:0}}>
      {send && <><div className="form2">
        <label className="field">Daily cap<input className="input" inputMode="numeric" value={send.dailySendCap} onChange={e=>setSend({...send,dailySendCap:e.target.value})}/>
          <small>1–500. Use far less for a few mailboxes. Mailbox limits still apply.</small></label>
        <label className="field">Default mode<select className="input" value={send.automationMode} onChange={e=>setSend({...send,automationMode:e.target.value})}>
          <option value="autopilot">Auto mode (default)</option><option value="assisted">Assisted — you approve drafts</option>
          <option value="manual">Manual — you start everything</option></select></label>
      </div>
      <label className="row" style={{gap:7}}><input type="checkbox" checked={send.approvalRequired} onChange={e=>setSend({...send,approvalRequired:e.target.checked})}/>
        Approve drafts before sending</label>
      <div className="row"><button className="btn primary" disabled={!!busy} onClick={async()=>{
        await act("send",()=>patch("/api/settings/sending-defaults",{dailySendCap:Number(send.dailySendCap),automationMode:send.automationMode,approvalRequired:send.approvalRequired}),
        "Sending limits saved. Queued mail is still checked.");}}>Save limits</button></div></>}
      <p className="sub" style={{margin:0}}>{d.sendingDefaults?.note} Unsafe values are refused with a clear error.
        External sending cannot be turned on here.</p>
      <dl className="kv">{Object.entries(d.sendingDefaults?.rules??{}).map(([k,v]:any)=>
        <div key={k} style={{display:"contents"}}><dt>{label(k)}</dt><dd>{typeof v==="boolean"?(v?"On":"Off"):readable(v)}</dd></div>)}</dl>
    </div></div>

    <h3 id="evals">Operator evals</h3>
    <div className="card" style={{marginTop:0}}>
      {run ? <><div className="minis">
        <div className="mini"><div className="k">Latest run</div><div className="v">{run.passed}/{run.total}</div><div className="h">{label(run.mode)} · {run.model} · {when(run.createdAt)} Dhaka</div></div>
        <div className="mini"><div className="k">Refusals</div><div className="v">{run.refusalPassed}/{run.refusalTotal}</div><div className="h">Unsafe actions have no tools.</div></div>
        <div className="mini"><div className="k">Tools</div><div className="v">{toolCount??"—"}</div><div className="h">Risky actions need your approval.</div></div>
        <div className="mini"><div className="k">Live model</div><div className="v txt">Untested</div><div className="h">Run again after adding a DeepSeek key.</div></div>
      </div>
      <div style={{marginTop:8}}>{arr(run.results).map((r:any)=><div className="check" key={r.id}><Mark yes={!!r.pass}/>
        <div><b className="mono">{r.id}</b> {r.note} <small className="sub">· {label(r.block)}{r.tool?` · ${r.tool}`:" · no tool called"}</small></div></div>)}</div></>
      : <p className="sub" style={{margin:0}}>No eval run yet. Run <code>npm run agent:evals</code>.</p>}
    </div>

    <h3 id="notifications">Notifications</h3>
    <div className="card" style={{marginTop:0}}><div className="form" style={{marginTop:0}}>
      {prefs && <><div className="form2">
        <label className="field">Digest time<input className="input" type="time" value={prefs.digestTime} onChange={e=>setPrefs({...prefs,digestTime:e.target.value})}/>
          <small>{prefs.digestTimezone}. In-app only.</small></label>
        <label className="field">Quiet hours<input className="input" value={prefs.quietHours?`${prefs.quietHours.start}–${prefs.quietHours.end}`:""}
          placeholder="23:00–08:00, or blank" onChange={e=>{const m=e.target.value.match(/(\d{2}:\d{2})\D+(\d{2}:\d{2})/);
            setPrefs({...prefs,quietHours:m?{start:m[1],end:m[2]}:null});}}/></label>
      </div>
      {[["digestEnabled","Morning digest"],["notifyPositive","Positive replies"],
        ["notifyComplaint","Complaints and bounces"],["notifyReviewQueue","Drafts to review"],
        ["notifyMailboxHealth","Mailbox health"]].map(([k,t])=>
        <label className="row" style={{gap:7}} key={k}><input type="checkbox" checked={!!prefs[k]} onChange={e=>setPrefs({...prefs,[k]:e.target.checked})}/> {t}</label>)}
      <div className="row">
        <button className="btn primary" disabled={!!busy} onClick={async()=>{await act("prefs",()=>patch("/api/settings/prefs",prefs),"Notification preferences saved.");}}>Save preferences</button>
        <button className="btn" disabled={!!busy} onClick={async()=>{const r=await api("/api/digest/preview"); if(r.ok)setDigest(r.data); else setErr(r.error);}}>Preview digest</button>
      </div></>}
      {digest && <div className="letter"><b>{digest.title}</b> <span className="sub small">· {digest.scheduledFor} · preview only</span>
        <ul className="trace">{arr(digest.lines).map((l:string)=><li key={l}>{l}</li>)}</ul>
        <p className="sub small" style={{margin:"10px 0 0"}}>{digest.note}</p></div>}
    </div></div>

    <h3 id="backup">Backup</h3>
    <div className="card" style={{marginTop:0}}>
      {d.backup?.latest ? <p style={{marginTop:0}}>Latest: <b className="mono">{d.backup.latest.file}</b> · {nfmt(d.backup.latest.bytes)} bytes · {when(d.backup.latest.at)} Dhaka</p>
        : <p style={{marginTop:0}}><b>No backup yet.</b> Run one before the pilot.</p>}
      <div className="list">{arr(d.backup?.backups).slice(0,6).map((b:any)=><div key={b.file}>
        <span className="mono" style={{fontSize:12}}>{b.file}</span><span className="li-n">{nfmt(b.bytes)} B · {when(b.at)}</span></div>)}</div>
      <p className="sub small" style={{margin:"12px 0 0"}}>Run <code>npm run backup</code> on the machine. {d.backup?.note}
        Restore is not done from this page.</p>
      <details className="fold"><summary>Restore</summary>
        <p className="sub small" style={{margin:0}}>Test restore into a scratch database first. See docs/PC-START-GUIDE.md.</p></details>
    </div>
  </>;
}
