"use client";
import {useEffect,useState} from 'react';

type Attempt={layer?:string;reason?:string;waitMs?:number;id:string;nodeId:string;method:string;status:string;cache:string|null;httpStatus:number|null;durationMs:number|null;attempts:number};
export default function CanvasContentDiagnostics({canvasId,nodeId,workspaceId}:{canvasId:string;nodeId:string;workspaceId:string}){
 const [open,setOpen]=useState(false),[rows,setRows]=useState<Attempt[]|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  setError('');
  setRows(null);
  const query=new URLSearchParams({workspaceId,nodeId});
  void fetch(`/api/canvases/${encodeURIComponent(canvasId)}/connected-content?${query}`,{signal:controller.signal})
   .then(async response=>{const result=await response.json();if(!response.ok)throw Error(result.error);setRows(result.rows);})
   .catch((failure:Error)=>{if(!controller.signal.aborted)setError(failure.message);});
  return ()=>controller.abort();
 },[open,canvasId,nodeId,workspaceId]);
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>Connected Content diagnostics</summary>
  {open&&error&&<small role="alert">{error}</small>}
  {open&&!error&&rows===null&&<small role="status">Loading requests…</small>}
  {open&&rows?.length===0&&<small>No requests for this step.</small>}
  {open&&rows?.map(row=><div key={row.id}><small>{row.method} · {row.status}
   {row.cache&&` · Cache ${row.cache}`}{row.layer&&" · "+row.layer}{row.reason&&" · "+row.reason}{!!row.waitMs&&" · Wait "+row.waitMs+" ms"}{row.httpStatus&&` · HTTP ${row.httpStatus}`}
   {row.durationMs!==null&&` · ${row.durationMs} ms`}{row.attempts>0&&` · ${row.attempts} attempts`}
  </small></div>)}
 </details>;
}
