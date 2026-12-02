"use client";

import {useEffect,useState} from 'react';
import type {DecisioningAction} from '@/lib/decisioning-model';
import {aiDate,aiRequest} from './ai-workspace-api';
import styles from './predictive-events.module.css';

export type DecisioningDestinations={campaigns:{id:string;name:string;channel:string}[];canvases:{id:string;name:string;channels:string[]}[]};
export function DecisioningDestinationChoice({action,options,change}:{action:DecisioningAction;options?:DecisioningDestinations;change:(value:DecisioningAction['destination'])=>void}){
 const campaigns=options?.campaigns.filter(target=>target.channel===action.channel)??[];
 const canvases=options?.canvases.filter(target=>target.channels.includes(action.channel))??[];
 const available=action.destination?.kind==='campaign'?campaigns:canvases;
 const value=action.destination?`${action.destination.kind}:${action.destination.id}`:'';
 return <label className={styles.field}>Delivery destination
  <select value={value} onChange={event=>{
   const selected=event.target.value;
   if(!selected){change(undefined);return;}
   const separator=selected.indexOf(':');
   change({kind:selected.slice(0,separator) as 'campaign'|'canvas',id:selected.slice(separator+1)});
  }}>
   <option value="">Use this action’s authored message</option>
   {action.destination&&!available.some(target=>target.id===action.destination?.id)&&<option value={value}>Unavailable destination · {action.destination.id}</option>}
   {campaigns.length>0&&<optgroup label="API-triggered campaigns">{campaigns.map(target=><option key={target.id} value={`campaign:${target.id}`}>{target.name}</option>)}</optgroup>}
   {canvases.length>0&&<optgroup label="API-triggered Canvases">{canvases.map(target=><option key={target.id} value={`canvas:${target.id}`}>{target.name}</option>)}</optgroup>}
  </select>
  <small>{value?'The destination owns the message content and delivery rules. The decision passes its offer, item and dispatch ID.':'Only active API-triggered destinations in this workspace are listed.'}</small>
 </label>;
}

type SyncStatus={configured:boolean;sourceName:string|null;status:string;lastAttemptAt:string|null;lastSuccessAt:string|null;nextAttemptAt:string|null;error:string|null;rows?:number;valuesWritten?:number;skippedRows?:number};
export function DecisioningWarehouseTools({id,workspaceId,enabled,dirty}:{id:string;workspaceId:string;enabled:boolean;dirty:boolean}){
 const [facts,setFacts]=useState<SyncStatus|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const [refresh,setRefresh]=useState(0);
 const path=`/api/decisioning/${encodeURIComponent(id)}/feature-sync`,query=new URLSearchParams({workspaceId}).toString();
 useEffect(()=>{
  const controller=new AbortController();
  setError('');
  aiRequest<SyncStatus>(`${path}?${query}`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setFacts(value);})
   .catch(failure=>{if(!controller.signal.aborted)setError((failure as Error).message);});
  return()=>controller.abort();
 },[path,query,refresh]);
 async function sync(){
  setLoading(true);setError('');
  try{setFacts(await aiRequest<SyncStatus>(path,{method:'POST',body:JSON.stringify({workspaceId})}));}
  catch(failure){setError((failure as Error).message);}
  finally{setLoading(false);}
 }
 return <section className={styles.card}>
  <h2>Warehouse features and outcomes</h2>
  {facts&&<dl className={styles.settings}>
   <dt>Source</dt><dd>{facts.sourceName??'No source configured'}</dd><dt>Sync status</dt><dd>{facts.status}</dd>
   <dt>Last successful sync</dt><dd>{aiDate(facts.lastSuccessAt)}</dd><dt>Next attempt</dt><dd>{aiDate(facts.nextAttemptAt)}</dd>
  </dl>}
  {(error||facts?.error)&&<p className={styles.error} role="alert">{error||facts?.error}</p>}
  {facts?.rows!==undefined&&<p role="status">Processed {facts.rows} rows. Updated {facts.valuesWritten??0} feature values. Skipped {facts.skippedRows??0} rows.</p>}
  <div className={styles.inline}>
   <button type="button" className="secondary" disabled={loading||dirty||!facts?.configured||!enabled} onClick={()=>void sync()}>{loading?'Syncing…':'Sync warehouse features'}</button>
   <button type="button" className="secondary" disabled={loading} onClick={()=>setRefresh(value=>value+1)}>Refresh sync status</button>
  </div>
  <p>Publish warehouse column mappings and launch the agent to enable scheduled sync.</p>
  <details><summary>Outcome feed</summary><p>The authenticated feed provides finalized outcomes with their decision and dispatch IDs.</p><code>{`/api/decisioning/${encodeURIComponent(id)}/outcomes?${query}`}</code></details>
 </section>;
}
