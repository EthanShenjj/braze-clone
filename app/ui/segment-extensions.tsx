"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { newExtensionCondition, type SegmentExtensionCondition, type SegmentExtensionDefinition } from "@/lib/segment-extension-model";
import { Card, Empty, FormField, Notice, WorkspacePage, requestJson, styles } from "./workspace-kit";

import { DataPlatformPanel } from "./data-platform-panel";

type Extension = {
  id: string; name: string; updatedAt: string; definition: SegmentExtensionDefinition | null; status: string;
  lastRefreshAt: string | null; nextRefreshAt: string | null; members: number; version: number; error: string;
};
type Snapshot = { data: Extension[]; events: string[]; segments: { id: string; name: string }[] };
const newDefinition = (): SegmentExtensionDefinition => ({ baseSegmentId: "", daily: false, operator: "AND", conditions: [newExtensionCondition()] });
const date = (at: string | null) => at ? new Date(at).toLocaleString() : "—";

export default function SegmentExtensions({ workspaceId }: { workspaceId: string }) {
  const [createOpen,setCreateOpen]=useState(false);
  const [sqlCreate,setSqlCreate]=useState<{mode:"full"|"incremental";id:number}>();
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [selected,setSelected]=useState<Extension|null>(null);
  const [editing,setEditing]=useState(false);
  const [name,setName]=useState("");
  const [definition,setDefinition]=useState(newDefinition);
  const [preview,setPreview]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const reload=useCallback(async(signal?:AbortSignal)=>{
    try {
      const result=await requestJson<Snapshot>(`/api/audience/segment-extensions?${new URLSearchParams({workspaceId})}`,{signal});
      if(!signal?.aborted){setSnapshot(result);setError("");}
    }catch(error){if(!signal?.aborted)setError(error instanceof Error?error.message:"Unable to load extensions.");}
  },[workspaceId]);
  useEffect(()=>{const controller=new AbortController();void reload(controller.signal);return()=>controller.abort();},[reload]);
  const open=(row:Extension|null)=>{
    setSelected(row);setName(row?.name??"");setDefinition(row?.definition??newDefinition());setEditing(true);setPreview(null);setError("");
  };
  const patch=(value:Partial<SegmentExtensionDefinition>)=>{
    setPreview(null);setDefinition(current=>({...current,...value}));
  };
  const updateCondition=(id:string,value:Partial<SegmentExtensionCondition>)=>patch({conditions:definition.conditions.map(rule=>rule.id===id?{...rule,...value}:rule)});
  const action=async(kind:"preview"|"save"|"refresh",row=selected)=>{
    setBusy(true);setError("");
    try{
      const result=await requestJson<Extension|{members:number}>("/api/audience/segment-extensions",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({workspaceId,action:kind,id:row?.id,expectedUpdatedAt:row?.updatedAt,name,definition})});
      if(kind==="preview"){setPreview(result.members);return;}
      const saved=result as Extension;
      await reload();
      if(kind==="save")open(saved);
      else if(selected?.id===saved.id)setSelected(saved);
      if(saved.error)setError(saved.error);
    }catch(error){setError(error instanceof Error?error.message:"Unable to update the extension.");}
    finally{setBusy(false);}
  };
  const save=(event:FormEvent)=>{event.preventDefault();void action("save");};
  return <WorkspacePage title="Segment Extensions" description="Build an audience from historical activity and publish a reusable member snapshot."
    actions={<div>
      <button type="button" className="primary" aria-expanded={createOpen} onClick={()=>setCreateOpen(value=>!value)} disabled={busy}>Create extension</button>
      {createOpen&&<div className={styles.toolbar} aria-label="Extension type">
        <button type="button" className="secondary" onClick={()=>{setCreateOpen(false);open(null);}}>Behavior filters</button>
        {(["full","incremental"] as const).map(mode=><button type="button" className="secondary" key={mode}
          onClick={()=>{setCreateOpen(false);setEditing(false);setSqlCreate({mode,id:Date.now()});document.getElementById("sql-extension-configurations")?.scrollIntoView({block:"nearest"});}}>
          {mode==="full"?"SQL full refresh":"SQL incremental refresh"}
        </button>)}
      </div>}
    </div>}>
    {error&&<Notice error>{error}</Notice>}
    {editing&&<Card title={selected?"Edit extension":"New extension"}>
      <form className={styles.form} onSubmit={save}>
        <div className={styles.grid}>
          <FormField label="Name"><input required maxLength={200} value={name} onChange={event=>setName(event.target.value)}/></FormField>
          <FormField label="Base segment"><select value={definition.baseSegmentId} onChange={event=>patch({baseSegmentId:event.target.value})}>
            <option value="">All users in this workspace</option>
            {snapshot?.segments.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
          </select></FormField>
          <FormField label="Match conditions"><select value={definition.operator} onChange={event=>patch({operator:event.target.value as "AND"|"OR"})}>
            <option value="AND">All conditions</option><option value="OR">Any condition</option>
          </select></FormField>
          <FormField label="Refresh schedule"><select value={definition.daily?"daily":"manual"} onChange={event=>patch({daily:event.target.value==="daily"})}>
            <option value="manual">Manual</option><option value="daily">Daily at 00:00 UTC</option>
          </select></FormField>
        </div>
        <datalist id="extension-events">{snapshot?.events.map(event=><option key={event} value={event}/>)}</datalist>
        {definition.conditions.map((rule,index)=><fieldset className={styles.rule} key={rule.id}>
          <legend>Event condition {index+1}</legend>
          <div className={styles.grid}>
            <FormField label="Event name"><input list="extension-events" required maxLength={200} value={rule.event} onChange={event=>updateCondition(rule.id,{event:event.target.value})}/></FormField>
            <FormField label="Lookback days"><input type="number" min={1} max={730} required value={rule.days} onChange={event=>updateCondition(rule.id,{days:Number(event.target.value)})}/></FormField>
            <FormField label="Occurrence comparison"><select value={rule.operator} onChange={event=>updateCondition(rule.id,{operator:event.target.value as SegmentExtensionCondition["operator"]})}>
              <option value="at_least">At least</option><option value="fewer_than">Fewer than</option>
            </select></FormField>
            <FormField label="Occurrences"><input type="number" required min={0} value={rule.count} onChange={event=>updateCondition(rule.id,{count:Number(event.target.value)})}/></FormField>
            <FormField label="Event property"><input maxLength={200} placeholder="Optional" value={rule.property} onChange={event=>updateCondition(rule.id,{property:event.target.value})}/></FormField>
            <FormField label="Property equals"><input maxLength={500} disabled={!rule.property.trim()} value={rule.value} onChange={event=>updateCondition(rule.id,{value:event.target.value})}/></FormField>
          </div>
          <button type="button" className="secondary small" disabled={definition.conditions.length===1} onClick={()=>patch({conditions:definition.conditions.filter(value=>value.id!==rule.id)})}>Remove condition</button>
        </fieldset>)}
        <div className={styles.buttonRow}>
          <button type="button" className="secondary" disabled={definition.conditions.length>=20} onClick={()=>patch({conditions:[...definition.conditions,newExtensionCondition()]})}>Add condition</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>void action("preview")}>Preview members</button>
          {preview!==null&&<span role="status">{preview.toLocaleString()} matching users</span>}
          <button type="submit" className="primary" disabled={busy}>Save extension</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>setEditing(false)}>Close editor</button>
        </div>
      </form>
    </Card>}
    <Card title="Published audiences">
      {snapshot?.data.length?<div className={styles.tableWrap}><table>
        <thead><tr><th>Name</th><th>Members</th><th>Status</th><th>Last successful refresh</th><th>Next refresh</th><th>Actions</th></tr></thead>
        <tbody>{snapshot.data.map(row=><tr key={row.id}><th scope="row">{row.name}</th><td>{row.members.toLocaleString()}</td>
          <td>{row.status}{row.version>0&&<small> · v{row.version}</small>}{row.error&&<p>{row.error}</p>}</td>
          <td>{date(row.lastRefreshAt)}</td><td>{date(row.nextRefreshAt)}</td><td className={styles.buttonRow}>
            <button type="button" className="secondary small" disabled={busy} onClick={()=>open(row)}>Edit</button>
            <button type="button" className="secondary small" disabled={busy||!row.definition} onClick={()=>void action("refresh",row)}>Refresh now</button>
          </td></tr>)}</tbody>
      </table></div>:<Empty>{snapshot?"No Segment Extensions yet.":"Loading Segment Extensions…"}</Empty>}
    </Card>
    <div id="sql-extension-configurations"><DataPlatformPanel workspaceId={workspaceId} kind="extension" create={sqlCreate}/></div>
  </WorkspacePage>;
}
