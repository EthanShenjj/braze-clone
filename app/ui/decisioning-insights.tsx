"use client";

import {useEffect,useState} from 'react';
import {aiNumber,aiRequest} from './ai-workspace-api';
import styles from './predictive-events.module.css';

const metrics = [
 ['sent','Sent'],['delivered','Delivered'],['uniqueOpens','Unique opens'],['uniqueClicks','Unique clicks'],
 ['bounced','Bounced'],['unsubscribed','Unsubscribed'],['complaints','Complaints'],
] as const;
type Metrics=Record<(typeof metrics)[number][0],number>;
type EmailPerformance={from:string;to:string;totals:Metrics;byCohort:{AI:Metrics;Random:Metrics}};
const utcDay=(daysAgo:number)=>new Date(Date.now()-daysAgo*86400000).toISOString().slice(0,10);

export function DecisioningEmailInsights({id,workspaceId}:{id:string;workspaceId:string}){
 const [from,setFrom]=useState(()=>utcDay(29)),[to,setTo]=useState(()=>utcDay(0));
 const [applied,setApplied]=useState(()=>({from:utcDay(29),to:utcDay(0)}));
 const [report,setReport]=useState<EmailPerformance|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 useEffect(()=>{
  const controller=new AbortController();
  const query=new URLSearchParams({workspaceId,...applied});
  setLoading(true);setError('');setReport(null);
  aiRequest<EmailPerformance>(`/api/decisioning/${encodeURIComponent(id)}/email-performance?${query}`,{signal:controller.signal})
   .then(result=>{if(!controller.signal.aborted)setReport(result);})
   .catch(failure=>{if(!controller.signal.aborted)setError((failure as Error).message);})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[id,workspaceId,applied]);
 function preset(days:number){
  const range={from:utcDay(days-1),to:utcDay(0)};
  setFrom(range.from);setTo(range.to);setApplied(range);
 }
 return <section className={styles.card} aria-label="Email performance">
  <h2>Email performance</h2>
  <p>Counts are grouped by send date in UTC. Opens and clicks count once per send. Delivery, bounce and complaint counts use recorded receipts.</p>
  <div className={styles.inline}>{[7,14,30,90].map(days=><button key={days} type="button" className="secondary" onClick={()=>preset(days)}>Last {days} days</button>)}</div>
  <form className={styles.inline} onSubmit={event=>{event.preventDefault();setApplied({from,to});}}>
   <label className={styles.field}>From<input type="date" required value={from} onChange={event=>setFrom(event.target.value)}/></label>
   <label className={styles.field}>To<input type="date" required min={from} value={to} onChange={event=>setTo(event.target.value)}/></label>
   <button className="secondary" disabled={loading}>Apply date range</button>
  </form>
  {loading&&<p role="status">Loading email performance…</p>}
  {error&&<p className={styles.error} role="alert">{error}</p>}
  {report&&<div className={styles.tableWrap}><table>
   <caption>{report.from} – {report.to} (UTC)</caption>
   <thead><tr><th scope="col">Metric</th><th scope="col">All sends</th><th scope="col">AI</th><th scope="col">Random</th></tr></thead>
   <tbody>{metrics.map(([key,label])=><tr key={key}><th scope="row">{label}</th><td>{aiNumber(report.totals[key])}</td><td>{aiNumber(report.byCohort.AI[key])}</td><td>{aiNumber(report.byCohort.Random[key])}</td></tr>)}</tbody>
  </table></div>}
 </section>;
}
