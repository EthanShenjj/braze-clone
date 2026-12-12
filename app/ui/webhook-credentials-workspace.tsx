"use client";

import {useEffect,useState,type FormEvent} from "react";
import {Card,Notice,WorkspacePage} from "./workspace-kit";
import { WebhookCredentialHeaders, type HeaderReference } from "./webhook-credential-fields";
import styles from "./workspace-pages.module.css";

type Access = {configured:boolean;signedIn:boolean;manage:boolean;permissions:string[]};
type Record = {id:string;name:string;status:string;updatedAt:string;data:{credentialEnv:string;allowedHost?:string;includeSubdomains?:boolean;scheme:string;headerName?:string;headerReferences?:HeaderReference[]}};
const labels: {[key:string]:string} = {manage_app_group:"Manage App Group",edit_canvases:"Edit Canvases",edit_campaigns:"Edit Campaigns",edit_webhook_templates:"Edit Webhook Templates"};
const empty = {id:"",name:"",status:"Active",credentialEnv:"",allowedHost:"",includeSubdomains:false,scheme:"Bearer",headerName:"",headerReferences:[{headerName:"",credentialEnv:""}],updatedAt:""};

export default function WebhookCredentialsWorkspace({workspaceId}:{workspaceId:string}) {
  const [access,setAccess]=useState<Access>(),[rows,setRows]=useState<Record[]>([]),[draft,setDraft]=useState(empty);
  const [token,setToken]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const scope=new URLSearchParams({workspaceId}),accessUrl="/api/webhooks/access?"+scope,recordsUrl="/api/resources/webhook-credentials?"+scope;
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try {
        const state:Access=await fetch(accessUrl,{signal:controller.signal}).then(response=>response.json());
        const records=state.manage ? await fetch(recordsUrl,{signal:controller.signal}).then(response=>response.json()) : {};
        if(!controller.signal.aborted){setAccess(state);setRows(records.data??[]);}
      } catch { if(!controller.signal.aborted)setError("Could not load Webhook credential access."); }
    }
    void load();
    return()=>controller.abort();
  },[accessUrl,recordsUrl]);

  const send=async (url:string,method:string,body?:unknown)=>{
    setBusy(true);setError("");
    try {
      const response=await fetch(url,{method,headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error??"The operation could not be completed.");
      return result;
    } catch (error) { setError(error instanceof Error?error.message:"The operation could not be completed.");return null; }
    finally{setBusy(false);}
  };
  const session=async (event:FormEvent)=>{
    event.preventDefault();
    if(await send(accessUrl,"POST",{token})){setToken("");window.location.reload();}
  };
  const save=async (event:FormEvent)=>{
    event.preventDefault();
    const {id,name,status,credentialEnv,allowedHost,includeSubdomains,scheme,headerName,headerReferences,updatedAt}=draft;
    const result:Record|null=await send(recordsUrl,id?"PATCH":"POST",{
      ...(id?{id,expectedUpdatedAt:updatedAt}:{}),name,status,
      data:{...(scheme==="Headers"?{headerReferences}:{credentialEnv}),scheme,includeSubdomains,...(allowedHost?{allowedHost}:{}),...(scheme==="Header"?{headerName}:{})},
    });
    if(result){setRows(current=>id?current.map(row=>row.id===id?result:row):[...current,result]);setDraft(empty);}
  };
  const remove=async(row:Record)=>{
    if(!window.confirm(`Delete “${row.name}”? Webhooks using it will stop authenticating.`))return;
    if(await send(recordsUrl+"&"+new URLSearchParams({id:row.id,expectedUpdatedAt:row.updatedAt}),"DELETE")){
      setRows(current=>current.filter(item=>item.id!==row.id));
      if(draft.id===row.id)setDraft(empty);
    }
  };
  return <WorkspacePage title="Webhook Credentials" description="Manage reusable authentication for Webhooks in this workspace.">
    {error&&<Notice error>{error}</Notice>}
    <Card title="Workspace access">
      {!access?<p>Loading access…</p>:access.signedIn?<><p>{access.permissions.map(permission=>labels[permission]).join(", ")||"Viewer"}</p>
        <button type="button" disabled={busy} onClick={async()=>{if(await send(accessUrl,"DELETE"))window.location.reload();}}>Sign out</button></>:access.configured?
        <form className={styles.toolbar} onSubmit={session}><label>Workspace access token <input className={styles.input} type="password" autoComplete="off" required value={token} onChange={event=>setToken(event.target.value)}/></label><button className="primary" disabled={busy}>Sign in</button></form>:
        <p>Webhook workspace access has not been configured on this server.</p>}
    </Card>
    {access?.manage&&<>
      <Card title={draft.id?"Edit credential":"Add credential"}>
        <form className={styles.grid} onSubmit={save}>
          <label>Name<input className={styles.input} required value={draft.name} onChange={event=>setDraft({...draft,name:event.target.value})}/></label>
          <label>Destination hostname<input className={styles.input} required={!draft.id} placeholder="api.example.com" value={draft.allowedHost} onChange={event=>setDraft({...draft,allowedHost:event.target.value})}/></label>
          <label><input type="checkbox" checked={draft.includeSubdomains} onChange={event=>setDraft({...draft,includeSubdomains:event.target.checked})}/> Include subdomains</label>
          {draft.scheme!=="Headers"&&<label>Secret environment variable<input className={styles.input} required placeholder="BRAZE_WEBHOOK_SECRET_SERVICE" value={draft.credentialEnv} onChange={event=>setDraft({...draft,credentialEnv:event.target.value})}/></label>}
          <label>Authentication scheme<select value={draft.scheme} onChange={event=>setDraft({...draft,scheme:event.target.value})}><option>Bearer</option><option>Basic</option><option>Header</option><option value="Headers">Multiple headers</option></select></label>
          {draft.scheme==="Header"&&<label>Header name<input className={styles.input} required value={draft.headerName} onChange={event=>setDraft({...draft,headerName:event.target.value})}/></label>}
          {draft.scheme==="Headers"&&<WebhookCredentialHeaders rows={draft.headerReferences} change={headerReferences=>setDraft({...draft,headerReferences})}/>}
          <label>Status<select value={draft.status} onChange={event=>setDraft({...draft,status:event.target.value})}><option>Active</option><option>Archived</option></select></label>
          <div><button className="primary" disabled={busy}>Save credential</button>{draft.id&&<button type="button" onClick={()=>setDraft(empty)}>Cancel</button>}</div>
        </form>
      </Card>
      <Card title="Saved credentials">
        {rows.length?<ul>{rows.map(row=><li key={row.id}><strong>{row.name}</strong> · {row.data.allowedHost??"Legacy credential"} · {row.status}{" "}
          <button type="button" onClick={()=>setDraft({...empty,id:row.id,name:row.name,status:row.status,updatedAt:row.updatedAt,...row.data})}>Edit</button>{" "}
          <button type="button" disabled={busy} onClick={()=>void remove(row)}>Delete</button>
        </li>)}</ul>:<p>No credentials in this workspace.</p>}
      </Card>
    </>}
  </WorkspacePage>;
}
