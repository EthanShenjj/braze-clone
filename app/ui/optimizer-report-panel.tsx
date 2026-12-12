"use client";
import {useEffect,useState} from 'react';
import type {ReportQuery,Source,optimizerReport} from '@/lib/optimizer-report';
import styles from './optimizer-report-panel.module.css';

type Saved={id:string;name:string;revision:number;config:ReportQuery};
type Catalog={sources:Source[];saved:Saved[];edit:boolean;remove:boolean;limited:boolean;zone:string};
type Result=ReturnType<typeof optimizerReport>;
const percent=(n:number|null)=>n===null?'—':(n*100).toFixed(2)+'%';

export default function OptimizerReportPanel({workspaceId}:{workspaceId:string}){
 const url='/api/reports/optimizer?workspaceId='+encodeURIComponent(workspaceId);
 const [catalog,setCatalog]=useState<Catalog>(),[selected,setSelected]=useState<Saved>(),[name,setName]=useState('');
 const [config,setConfig]=useState<ReportQuery>({steps:[],group:'combinations',zone:'UTC'});
 const [result,setResult]=useState<Result>(),[page,setPage]=useState(-1),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 function change(patch:Partial<ReportQuery>){setConfig({...config,...patch});setResult(undefined);}
 function choose(item?:Saved){
  setSelected(item);setName(item?.name??'');setConfig(item?.config??{steps:[],group:'combinations',zone:catalog?.zone??'UTC'});
  setResult(undefined);setError('');
 }
 useEffect(()=>{
  const abort=new AbortController();
  void fetch(url,{signal:abort.signal}).then(async r=>{
   if(!r.ok)throw Error('Report access is required.');
   const catalog:Catalog=await r.json();setCatalog(catalog);setConfig(c=>({...c,zone:catalog.zone}));
  }).catch(e=>{if(!abort.signal.aborted)setError(e.message);});
  return ()=>abort.abort();
 },[url]);
 async function run(action:string,index=0){
  setBusy(true);setError('');
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    action,page:index,config,id:selected?.id,revision:selected?.revision,name:action==='clone'?name+' (copy)':name
   })});
   if(!response.ok)throw Error((await response.json()).error??'Refresh and try again.');
   if(action==='csv'){
    const a=document.createElement('a');a.href=URL.createObjectURL(await response.blob());a.download='optimizer.csv';a.click();URL.revokeObjectURL(a.href);return;
   }
   const data=await response.json();
   if(['save','clone','delete'].includes(action)){
    const response=await fetch(url);
    if(!response.ok)throw Error('Refresh the report list.');
    const next:Catalog=await response.json();
    setCatalog(next);choose(next.saved.find(s=>s.id===data.id));
   }else{setPage(action==='preview'?-1:index);setResult(data);}
  }catch(e){setResult(undefined);setError(e instanceof Error?e.message:'Report failed.');}
  finally{setBusy(false);}
 }
 const dates=[['lastFrom','Last sent from'],['lastTo','Last sent through'],['from','Show data for · From'],['to','Through']] as const;
 return <section className={styles.panel}>
  <h2>Canvas Step with Canvas Optimizer</h2>
  {error&&<p role="alert">{error}</p>}
  {catalog&&<fieldset disabled={busy}>
   <div className={styles.controls}>
    <label>Saved reports<select value={selected?.id??''} onChange={e=>choose(catalog.saved.find(s=>s.id===e.target.value))}>
     <option value="">New report</option>{catalog.saved.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
    </select></label>
    {catalog.edit&&<><label>Report name<input value={name} maxLength={160} onChange={e=>setName(e.target.value)}/></label>
     <button disabled={!config.steps.length||!name.trim()} onClick={()=>run('save')}>Save report</button>
     {selected&&<button onClick={()=>run('clone')}>Clone</button>}</>}
    {selected&&catalog.remove&&<button onClick={()=>{if(confirm('Delete this report?'))void run('delete');}}>Delete</button>}
   </div>
   <h3>Choose steps</h3>
   {!catalog.sources.length&&<p>No Content Optimizer steps are available in this workspace.</p>}
   <div className={styles.sources}>{catalog.sources.map(s=>{
    const key=JSON.stringify([s.canvasId,s.nodeId]);
    return <label key={key}><input type="checkbox" checked={config.steps.includes(key)} onChange={e=>change({steps:e.target.checked?[...config.steps,key]:config.steps.filter(k=>k!==key)})}/>{s.canvasName} / {s.label} · {s.channel}</label>;
   })}</div>
   <div className={styles.controls}>
    {dates.map(([key,label])=><label key={key}>{label}<input type="date" value={config[key]??''} onChange={e=>change({[key]:e.target.value})}/></label>)}
    <label>Time zone<input value={config.zone} onChange={e=>change({zone:e.target.value})}/></label>
    {!catalog.limited&&<label>Channel<select value={config.channel??''} onChange={e=>change({channel:e.target.value})}>
     <option value="">All channels</option>{['email','push','sms','mms','rcs'].map(c=><option key={c}>{c}</option>)}</select></label>}
    <label>Version<input placeholder="All versions" list="optimizer-versions" value={config.version??''} onChange={e=>change({version:e.target.value})}/></label>
    <datalist id="optimizer-versions">{result?.versions.map(v=><option key={v}>{v}</option>)}</datalist>
    <label>Group by<select value={config.group} onChange={e=>change({group:e.target.value as ReportQuery['group']})}>
     <option value="combinations">Combination</option><option value="components">Component</option></select></label>
    <button disabled={!config.steps.length} onClick={()=>run('preview')}>Preview</button>
    <button className="primary" disabled={!config.steps.length} onClick={()=>run('run')}>Run report</button>
    <button disabled={!config.steps.length} onClick={()=>run('csv')}>Export CSV</button>
   </div>
   {result&&<>
    {result.summary.map(t=><p key={t.channel}><b>{t.channel}</b> · {t.sends} sends · Open {percent(t.openRate)} · Click {percent(t.clickRate)} · Read {percent(t.readRate)}
     {t.readEligible!==null&&<> · {t.readEligible} enabled · {t.readUnknown} unknown</>}</p>)}
    <p>{page<0?'Preview · First 50 rows':'Page '+(page+1)} · {result.count} rows · Engagement within seven days of send</p>
    <div className={styles.table}><table><thead><tr>{['Send date','Canvas','Step','Channel','Version','Component','Variant','Sends','Opens','Clicks','Reads'].map(k=><th key={k}>{k}</th>)}</tr></thead>
     <tbody>{result.rows.map((r,i)=><tr key={i}>{[r.date,r.canvas,r.step,r.channel,r.version,r.component,r.variant,r.sends,r.opens,r.clicks,r.reads].map((v,j)=><td key={j}>{v??'—'}</td>)}</tr>)}</tbody></table></div>
    {page>=0&&<><button disabled={!page} onClick={()=>run('run',page-1)}>Previous</button><button disabled={(page+1)*100>=result.count} onClick={()=>run('run',page+1)}>Next</button></>}
   </>}
  </fieldset>}
 </section>;
}
