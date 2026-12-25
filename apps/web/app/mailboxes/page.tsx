"use client";
// Mailbox connect — ready, not live. Saving contacts nothing; the connection
// test refuses in demo with its reason. App passwords are write-only.
import { useCallback, useEffect, useState } from "react";
import { api, post, arr, label, when, Shell, Loading, ErrBox, Empty, Mark } from "../ui";
import { Note } from "../shared";

const PRESETS: [string,string,string][] = [
  ["google","Google Workspace","Needs app password. DKIM in Admin."],
  ["microsoft","Microsoft 365","Check SMTP AUTH. DKIM in Defender."],
  ["zoho","Zoho Mail","App password if 2FA on."],
  ["generic","Other SMTP + IMAP","You give hosts."]];

export default function Mailboxes() {
  const [d,setD]=useState<any>(undefined); const [err,setErr]=useState(""); const [note,setNote]=useState("");
  const [busy,setBusy]=useState(""); const [open,setOpen]=useState<any>(null); // {box,records,ramp,check}
  const [copied,setCopied]=useState("");
  const [f,setF]=useState<any>({preset:"google",email:"",displayName:"MailNex Owner",dailyCap:5,targetCap:20,appPassword:"",smtpHost:"",imapHost:""});
  const load=useCallback(async()=>{const r=await api("/api/mailboxes/grouped"); if(r.ok)setD(r.data); else{setD(null);setErr(r.error);}},[]);
  useEffect(()=>{load();},[load]);
  const domain=f.email.includes("@")?f.email.split("@").at(-1).toLowerCase():"";
  const act=async(k:string,fn:()=>Promise<any>,done?:(x:any)=>string)=>{setBusy(k);setErr("");setNote("");
    const r=await fn();setBusy(""); if(!r.ok){setErr(r.error);return null;} if(done)setNote(done(r.data)); return r.data;};
  const inspect=async(b:any)=>{ setBusy("i"+b.id);
    const [r,p]=await Promise.all([api(`/api/mailboxes/${b.id}/dns-records`),api(`/api/mailboxes/${b.id}/ramp`)]);
    setBusy(""); setOpen({box:b,records:r.ok?r.data:null,ramp:p.ok?p.data:null,check:null});
    setTimeout(()=>document.getElementById("dns")?.scrollIntoView({block:"start"}),60); };
  const add=async(e:any)=>{ e.preventDefault();
    if(domain==="example.com"||domain.endsWith(".example.com"))
      return setErr("example.com never sends cold email. Use outreach domains.");
    const x=await act("add",()=>post("/api/mailboxes",{email:f.email.trim(),preset:f.preset,displayName:f.displayName,
      dailyCap:Number(f.dailyCap),targetCap:Number(f.targetCap),
      ...(f.appPassword?{appPassword:f.appPassword}:{}),
      ...(f.preset==="generic"&&f.smtpHost?{smtpHost:f.smtpHost,imapHost:f.imapHost||undefined}:{})}),
      (r)=>`Saved disconnected. ${r.note??""} Next: DNS below.`);
    setF({...f,appPassword:""}); if(x){await load(); const b=x.mailbox??x; if(b.id)inspect(b);} };

  return <Shell active="/mailboxes" title="Mailboxes"
    sub="Outreach domains only. Demo contacts nobody.">
    <ErrBox error={err}/><Note>{note}</Note>
    {d===undefined && <Loading what="mailboxes"/>}
    {d && <>
    <div className="proof" style={{marginBottom:14}}><span className="node-sq" aria-hidden="true"/>
      <span><b>Ready, not live.</b> <b>Untested live</b> — no real mailbox connected yet. Test on your machine before pilot.</span></div>
    {arr(d.domains).length===0 && <Empty title="No domains yet">Start: 1 domain, 2–3 mailboxes.</Empty>}
    <div className="stack" style={{marginTop:0}}>
    {arr(d.domains).map((dom:any)=><div className="card" key={dom.id}>
      <div className="row" style={{justifyContent:"space-between"}}>
        <b style={{fontSize:16}}>{dom.domain}</b>
        <span className="row" style={{gap:6}}>{["spf","dkim","dmarc","mx"].map(k=>
          <span key={k} className={`pill ${dom.dns?.[k]?"ok":"warn"}`}>{k.toUpperCase()} {dom.dns?.[k]?"ok":"?"}</span>)}
          <span className="pill">health {dom.healthScore??"—"}</span></span></div>
      {String(dom.domain).endsWith(".test") && <p className="sub small" style={{margin:"6px 0 0"}}>Demo domain — DNS flags are sample data.</p>}
      <div className="tablewrap" style={{marginTop:12}}><table>
        <thead><tr><th>Mailbox</th><th>Status</th><th>Max/day</th><th>Health</th><th>Login</th><th></th></tr></thead>
        <tbody>{arr(dom.mailboxes).map((b:any)=><tr key={b.id}>
          <td><span className="li-t">{b.email}</span><br/><small className="sub">{b.displayName} · {label(b.provider)}{b.smtpHost?` · ${b.smtpHost}`:""}{b.restedUntil?` · resting to ${when(b.restedUntil)}`:""}</small>
            {b.lastError && <><br/><small className="sub">{String(b.lastError).slice(0,160)}</small></>}</td>
          <td><span className={`pill ${/healthy/.test(b.status)?"ok":/burn|disconnect/.test(b.status)?"bad":"warn"}`}>{label(b.status)}</span></td>
          <td>{b.dailyCap}/day</td><td>{b.healthScore??"—"}</td>
          <td>{b.credentialsSet?"Saved (hidden)":"Not set"}</td>
          <td style={{textAlign:"right"}}><div className="row nowrap" style={{justifyContent:"flex-end",gap:6}}>
            <button className="btn quiet" disabled={!!busy} onClick={()=>inspect(b)}>DNS + ramp</button>
            <button className="btn quiet" disabled={!!busy} onClick={async()=>{setBusy("t");const r=await post(`/api/mailboxes/${b.id}/test-connection`,{});setBusy("");
              setErr(r.ok?"":r.error); if(r.ok)setNote(r.data?.note??"Connection answered.");}}>Test</button>
            {b.status!=="disconnected" && <button className="btn quiet" disabled={!!busy} onClick={async()=>{
              if(!confirm(`Rest ${b.email} 7 days?`))return;
              if(await act("r",()=>post(`/api/mailboxes/${b.id}/rest`,{days:7}),()=>"Resting 7 days."))load();}}>Rest</button>}
            {b.status==="disconnected"
              ? <button className="btn quiet" disabled={!!busy} onClick={async()=>{if(await act("r",()=>post(`/api/mailboxes/${b.id}/reconnect`,{}),(x)=>x.note??"Reconnect marked. Untested live."))load();}}>Reconnect</button>
              : <button className="btn quiet" disabled={!!busy} onClick={async()=>{if(!confirm(`Disconnect ${b.email}? History stays.`))return;
                  if(await act("r",()=>post(`/api/mailboxes/${b.id}/disconnect`,{}),()=>"Disconnected."))load();}}>Disconnect</button>}
          </div></td></tr>)}</tbody></table></div>
    </div>)}
    </div>

    {open && <><h3 id="dns">DNS + ramp — {open.box.email}</h3>
    <div className="card" style={{marginTop:0}}>
      {open.records ? <>
      <p className="sub" style={{marginTop:0}}>Records for <b>{open.records.domain}</b>. Provider-only values are marked, never invented.</p>
      <div className="tablewrap"><table><thead><tr><th>Record</th><th>Host</th><th>Value</th><th></th></tr></thead>
      <tbody>{arr(open.records.records).map((r:any,i:number)=><tr key={i}>
        <td><span className="li-t">{r.type}</span><br/><small className="sub">{r.purpose}</small></td>
        <td className="dnsval">{r.host}<br/><small className="sub">name: {r.name}</small></td>
        <td style={{minWidth:240}}>{r.value?<span className="dnsval">{r.value}</span>
          :<span className="pill warn">From provider</span>}
          <br/><small className="sub">{r.note}</small></td>
        <td>{r.value && <button className="btn quiet" onClick={async()=>{await navigator.clipboard.writeText(r.value).catch(()=>{});setCopied(r.value);}}>{copied===r.value?"Copied":"Copy"}</button>}</td>
      </tr>)}</tbody></table></div>
      {arr(open.records.warnings).map((w:string)=><p className="sub small" key={w} style={{margin:"8px 0 0"}}>{w}</p>)}
      <div className="row" style={{marginTop:14}}>
        <button className="btn primary" disabled={!!busy} onClick={async()=>{setBusy("dns");
          const r=await post(`/api/mailboxes/${open.box.id}/dns-check`,{}); setBusy("");
          if(r.ok){setOpen({...open,check:r.data}); load();} else setErr(r.error);}}>{busy==="dns"?"Checking…":"Check DNS"}</button>
        <span className="sub small">.test domains never pass.</span></div>
      {open.check && <div style={{marginTop:12}}>
        {open.check.checked===false
          ? <p className="sub" style={{margin:0}}><b>Not checked.</b> {open.check.note}</p>
          : <>{["spf","dkim","dmarc","mx"].map(k=>{const v=open.check.report?.[k];
              return <div className="check" key={k}><Mark yes={!!(v?.ok??v)}/><div><b>{k.toUpperCase()}</b> — {(v?.ok??v)?"passing":"not passing yet"}
                <br/><small className="sub">{typeof v==="object"?(v?.detail??v?.note??arr(v?.records).join(" ")??""):""}</small></div></div>;})}
            <p className="sub small">DNS takes minutes–hours. Re-check.</p></>}
      </div>}
      </> : <p className="sub">DNS didn't load.</p>}
      {open.ramp && <><h4 className="subh">Ramp</h4>
        <div className="tablewrap"><table><thead><tr><th>Week</th><th>Max/day</th><th>Pilot max</th><th>Rule</th></tr></thead>
        <tbody>{arr(open.ramp.schedule).map((s:any)=><tr key={s.week} style={s.week===open.ramp.current?.week?{background:"var(--accent-soft)"}:undefined}>
          <td><b>{s.week}</b>{s.week===open.ramp.current?.week?" · now":""}</td><td>{s.dailyCap}/day</td><td>{s.pilotDailyCap}/day</td>
          <td><small className="sub">{s.rule}</small></td></tr>)}</tbody></table></div>
        <p className="sub small" style={{margin:"10px 0 0"}}>{open.ramp.note}</p></>}
    </div></>}

    <h3 id="connect">Add mailbox</h3>
    <form className="card form" style={{marginTop:0}} onSubmit={add}>
      <div className="provider-cards">{PRESETS.map(([v,t,why])=>
        <button type="button" key={v} className="provider" aria-pressed={f.preset===v} onClick={()=>setF({...f,preset:v})}>
          <b>{t}</b><p className="sub small" style={{margin:"8px 0 0",lineHeight:1.6}}>{why}</p></button>)}</div>
      <div className="form2">
        <label className="field">Email<input className="input" type="email" required value={f.email} placeholder="owner@your-outreach-domain.com"
          onChange={e=>setF({...f,email:e.target.value})}/>
          <small>Never example.com.</small></label>
        <label className="field">Display name<input className="input" value={f.displayName} onChange={e=>setF({...f,displayName:e.target.value})}/>
          <small>Your real name.</small></label>
        <label className="field">Start max/day<input className="input" inputMode="numeric" value={f.dailyCap} onChange={e=>setF({...f,dailyCap:e.target.value})}/>
          <small>3–5 for new mailbox.</small></label>
        <label className="field">Target max/day<input className="input" inputMode="numeric" value={f.targetCap} onChange={e=>setF({...f,targetCap:e.target.value})}/>
          <small>Clean weeks only.</small></label>
        {f.preset==="generic" && <>
          <label className="field">SMTP host<input className="input mono" value={f.smtpHost} placeholder="smtp.your-provider.com" onChange={e=>setF({...f,smtpHost:e.target.value})}/></label>
          <label className="field">IMAP host<input className="input mono" value={f.imapHost} placeholder="imap.your-provider.com" onChange={e=>setF({...f,imapHost:e.target.value})}/></label></>}
      </div>
      <label className="field">App password (optional)
        <input className="input" type="password" autoComplete="new-password" value={f.appPassword}
          placeholder="Blank for now" onChange={e=>setF({...f,appPassword:e.target.value})}/>
        <small>Encrypted, never shown. App password only — never in chat.</small></label>
      <div className="row"><button className="btn primary" disabled={!!busy}>{busy==="add"?"Saving…":"Save mailbox"}</button>
        <span className="sub small">Saved disconnected. DNS → test → pilot.</span></div>
    </form>
    </>}
  </Shell>;
}
