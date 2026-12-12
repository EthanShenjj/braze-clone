"use client";

import {useEffect,useRef,useState} from 'react';
import type {getCanvasOptimizerAnalytics} from '@/lib/braze-store';
import styles from './canvas-content-analytics.module.css';

type Report=NonNullable<ReturnType<typeof getCanvasOptimizerAnalytics>>;
type Metric='opens'|'clicks'|'reads';
const states:Record<string,string>={
 draft:'Draft',disconnected:'Disconnected',exploring:'Learning',optimized:'Optimizing',
 action_recommended:'Action recommended',unavailable:'Needs configuration',
};
const metricNames:Record<Metric,string>={opens:'Opens',clicks:'Clicks',reads:'Reads'};
const rates={opens:'openRate',clicks:'clickRate',reads:'readRate'} as const;
const pct=(value:number|null)=>value===null?'—':new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:1}).format(value);
const colors=['#315caa','#117867','#8b4290','#a44b25','#7a6719','#43457d'];

export default function CanvasContentAnalytics({workspaceId,canvasId,nodeId,onClose,initialVersion}:{
 workspaceId:string;canvasId:string;nodeId:string;onClose:()=>void;initialVersion?:string;
}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [report,setReport]=useState<Report|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true);
 const [from,setFrom]=useState(''),[to,setTo]=useState(''),[version,setVersion]=useState(initialVersion??'');
 const [refresh,setRefresh]=useState(0);
 useEffect(()=>{dialog.current?.showModal();},[]);
 useEffect(()=>{
  const controller=new AbortController();
  const query=new URLSearchParams({workspaceId});
  for(const [key,value] of Object.entries({from,to,version}))if(value)query.set(key,value);
  setBusy(true);
  setError('');
  void fetch(`/api/canvases/${encodeURIComponent(canvasId)}/steps/${encodeURIComponent(nodeId)}/content-analytics?${query}`,{signal:controller.signal})
   .then(async response=>{const data=await response.json();if(!response.ok)throw new Error(data.error??'Could not load analytics.');return data as Report;})
   .then(setReport)
   .catch((failure:Error)=>{if(!controller.signal.aborted){setReport(null);setError(failure.message);}})
   .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return ()=>controller.abort();
 },[workspaceId,canvasId,nodeId,from,to,version,refresh]);

 const metrics:Metric[]=report?.channel==='email'?['opens','clicks']:report?.goal==='reads'?['reads','clicks']:report?.goal==='opens'?['opens']:['clicks'];
 const variantName=(revision:string,componentId:string,variantId:string)=>{
  const component=report?.versions.find(item=>item.id===revision)?.components.find(item=>item.id===componentId);
  const position=component?.variants.findIndex(item=>item.id===variantId)??-1;
  const variant=position>=0?component?.variants[position]:null;
  return `${component?.type??componentId} · ${position>=0?`Variant ${position+1}`:variantId}${variant?.active===false?' (inactive)':''}`;
 };
 const combinationName=(row:Report['combinations'][number])=>Object.entries(row.selections)
  .map(([componentId,id])=>variantName(row.version,componentId,id)).join(' / ');
 const displayVersion=(id:string)=>{const record=report?.versions.find(item=>item.id===id);return record?`Published ${new Date(record.publishedAt).toLocaleString()}`:'Historical version';};
 return <dialog ref={dialog} className={styles.panel} aria-labelledby="canvas-content-analytics-title" onCancel={event=>{event.preventDefault();onClose();}}>
  <header className={styles.header}>
   <div><h2 id="canvas-content-analytics-title">Content Analytics</h2>{report&&<p>{report.label} · {states[report.status]??report.status}</p>}</div>
   <button type="button" onClick={onClose}>Close</button>
  </header>
  <div className={styles.controls}>
   <label>From (UTC)<input type="date" value={from} onChange={event=>setFrom(event.target.value)}/></label>
   <label>To (UTC)<input type="date" value={to} onChange={event=>setTo(event.target.value)}/></label>
   <label>Version<select value={version} onChange={event=>setVersion(event.target.value)}><option value="">All versions</option>
    {report?.versions.map(row=><option key={row.id} value={row.id}>{displayVersion(row.id)}{row.id===report.activeVersion?' (current)':''}</option>)}
   </select></label>
   <button type="button" onClick={()=>setRefresh(value=>value+1)} disabled={busy}>Refresh</button>
  </div>
  {busy&&<p role="status">Loading content analytics…</p>}
  {error&&<p role="alert">{error}</p>}
  {!busy&&report&&<>
   <p>{report.totals.sends} sends · {report.totals.opens} opens · {report.totals.clicks} clicks · {report.totals.reads} reads · {report.unknownSends} unknown variants
    {report.totals.readEligible!==undefined&&<> · {report.totals.readEligible} enabled · {report.totals.readUnknown} unknown</>}</p>
   <section aria-label="Send allocation"><h3>Send allocation by day</h3>
    {report.versions.length>1&&<ul className={styles.timeline} aria-label="Published changes">
     {report.versions.map(row=><li key={row.id}>{displayVersion(row.id)}{row.id===report.activeVersion?' · current':''}</li>)}
    </ul>}
    {report.allocation.length?<ul className={styles.allocation}>{report.allocation.map(row=><li key={row.date}>
     <span>{row.date}</span><div className={styles.track}>{row.combinations.map(item=>{
      const index=report.combinations.findIndex(combination=>combination.key===item.key);
      const label=index>=0?combinationName(report.combinations[index]):'Combination';
      const description=`${label} · ${pct(item.share)} (${item.count} sends)`;
      return <span className={styles.bar} key={item.key} style={{width:pct(item.share),background:colors[Math.max(0,index)%colors.length]}} title={description} aria-label={description} role="img"/>;
     })}</div><span>{row.sends} sends</span>
    </li>)}</ul>:<p>No sends in this date range.</p>}
   </section>
   {([['Performance by component',report.components],['Performance by combination',report.combinations]] as const).map(([label,rows])=><section key={label}>
    <h3>{label}</h3>
    {rows.length?<div className={styles.table}><table aria-label={label}><thead><tr>
     <th>Variant</th><th>Version</th><th>Sends</th>{metrics.map(metric=><th key={metric}>{metricNames[metric]} / rate</th>)}
    </tr></thead><tbody>{rows.map(row=><tr key={'key' in row?row.key:JSON.stringify([row.version,row.componentId,row.variantId])}>
     <td>{'key' in row?combinationName(row):variantName(row.version,row.componentId,row.variantId)}</td>
     <td>{displayVersion(row.version)}</td><td>{row.sends}</td>{metrics.map(metric=><td key={metric}>{row[metric]} / {pct(row[rates[metric]])}</td>)}
    </tr>)}</tbody></table></div>:<p>No qualifying sends yet.</p>}
   </section>)}
  </>}
 </dialog>;
}
