"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { newExtensionCondition, type SegmentExtensionCondition, type SegmentExtensionDefinition } from "@/lib/segment-extension-model";
import { Card, Empty, FormField, Modal, Notice, WorkspacePage, requestJson, styles } from "./workspace-kit";

import { requestAppNavigation } from "@/lib/unsaved-navigation";
import TagSingleSelect from "./tag-single-select";
import { DataPlatformPanel } from "./data-platform-panel";

type Extension = {
  id: string; name: string; updatedAt: string; definition: SegmentExtensionDefinition | null; status: string;
  lastRefreshAt: string | null; nextRefreshAt: string | null; members: number; version: number; error: string;
};
type Snapshot = { data: Extension[]; events: string[]; eventProperties: Record<string,string[]>; segments: { id: string; name: string }[] };
const newDefinition = (): SegmentExtensionDefinition => ({ baseSegmentId: "", daily: false, operator: "AND", conditions: [newExtensionCondition()] });
const extensionTypes = [
  { id: "behavior", name: "Behavior filters", description: "Use event history and event properties to define membership." },
  { id: "full", name: "SQL full refresh", description: "Replace membership with the complete query result on each refresh." },
  { id: "incremental", name: "SQL incremental refresh", description: "Apply the additions and removals returned by your query." },
] as const;
const choices = (values: string[], selected: string) =>
  [...new Set([...values, ...(selected ? [selected] : [])])].map(value=>({id:value,label:value}));
const date = (at: string | null) => at ? new Date(at).toLocaleString() : "—";

export default function SegmentExtensions({ workspaceId }: { workspaceId: string }) {
  const [createOpen,setCreateOpen]=useState(false);
  const [createType,setCreateType]=useState<typeof extensionTypes[number]["id"]>("behavior");
  const [sqlCreate,setSqlCreate]=useState<{mode:"full"|"incremental";id:number}>();
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [selected,setSelected]=useState<Extension|null>(null);
  const [editing,setEditing]=useState(false);
  const [name,setName]=useState("");
  const [definition,setDefinition]=useState(newDefinition);
  const [baseline,setBaseline]=useState("");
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
    const initial=row?.definition??newDefinition();
    setBaseline(JSON.stringify([row?.name??"",initial]));
    setSelected(row);setName(row?.name??"");setDefinition(initial);setEditing(true);setPreview(null);setError("");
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
    actions={<button type="button" className="primary" aria-haspopup="dialog" onClick={()=>setCreateOpen(true)} disabled={busy}>Create extension</button>}>
    {createOpen&&<Modal title="Choose a Segment Extension type" onClose={()=>setCreateOpen(false)}>
      <div className={styles.form}>
        {extensionTypes.map(type=><label className={styles.rule} key={type.id}>
          <input type="radio" name="extension-type" checked={createType===type.id} onChange={()=>setCreateType(type.id)} autoFocus={createType===type.id}/>
          <strong>{type.name}</strong><small className={styles.description}>{type.description}</small>
        </label>)}
        <div className={styles.buttonRow}>
          <button type="button" className="secondary" onClick={()=>setCreateOpen(false)}>Cancel</button>
          <button type="button" className="primary" onClick={()=>{
            setCreateOpen(false);
            if(createType==="behavior")open(null);
            else {
              setEditing(false);
              setSqlCreate({mode:createType,id:Date.now()});
              document.getElementById("sql-extension-configurations")?.scrollIntoView({block:"nearest"});
            }
          }}>Continue</button>
        </div>
      </div>
    </Modal>}
    {error&&!editing&&<Notice error>{error}</Notice>}
    {editing&&<Modal busy={busy} dirty={JSON.stringify([name,definition])!==baseline} title={selected?"Edit extension":"New extension"} onClose={()=>{if(!busy)setEditing(false);}}>
      {error&&<Notice error>{error}</Notice>}
      <form className={styles.form} onSubmit={save}>
        <div className={styles.grid}>
          <FormField label="Name"><input required maxLength={200} value={name} onChange={event=>setName(event.target.value)}/></FormField>
          <div className={styles.field}><span>Base segment</span><TagSingleSelect searchable label="Base segment"
            value={definition.baseSegmentId} options={[
              {id:"",label:"All users in this workspace"},
              ...(snapshot?.segments??[]).map(row=>({id:row.id,label:row.name})),
              ...(definition.baseSegmentId&&snapshot&&!snapshot.segments.some(row=>row.id===definition.baseSegmentId)?
                [{id:definition.baseSegmentId,label:"Segment unavailable"}]:[]),
            ]} change={value=>patch({baseSegmentId:value})}/></div>
          <FormField label="Match conditions"><select value={definition.operator} onChange={event=>patch({operator:event.target.value as "AND"|"OR"})}>
            <option value="AND">All conditions</option><option value="OR">Any condition</option>
          </select></FormField>
          <FormField label="Refresh schedule"><select value={definition.daily?"daily":"manual"} onChange={event=>patch({daily:event.target.value==="daily"})}>
            <option value="manual">Manual</option><option value="daily">Daily at 00:00 UTC</option>
          </select></FormField>
        </div>
        {definition.conditions.map((rule,index)=><fieldset className={styles.rule} key={rule.id}>
          <legend>Event condition {index+1}</legend>
          <div className={styles.grid}>
            <div className={styles.field}><span>Event name</span><TagSingleSelect searchable allowCustom label="Event name"
              value={rule.event} options={choices(snapshot?.events??[],rule.event)}
              change={event=>{if(event!==rule.event)updateCondition(rule.id,{event,property:"",value:""});}}/></div>
            <FormField label="Lookback days"><input type="number" min={1} max={730} required value={rule.days} onChange={event=>updateCondition(rule.id,{days:Number(event.target.value)})}/></FormField>
            <FormField label="Occurrence comparison"><select value={rule.operator} onChange={event=>updateCondition(rule.id,{operator:event.target.value as SegmentExtensionCondition["operator"]})}>
              <option value="at_least">At least</option><option value="fewer_than">Fewer than</option>
            </select></FormField>
            <FormField label="Occurrences"><input type="number" required min={0} value={rule.count} onChange={event=>updateCondition(rule.id,{count:Number(event.target.value)})}/></FormField>
            <div className={styles.field}><span>Event property</span><TagSingleSelect searchable allowCustom label="Event property"
              value={rule.property} disabled={!rule.event} options={[
                {id:"",label:"Any event property"},...choices(snapshot?.eventProperties?.[rule.event]??[],rule.property),
              ]} change={property=>{if(property!==rule.property)updateCondition(rule.id,{property,value:""});}}/></div>
            <FormField label="Property equals"><input maxLength={500} disabled={!rule.property.trim()} value={rule.value} onChange={event=>updateCondition(rule.id,{value:event.target.value})}/></FormField>
          </div>
          <button type="button" className="secondary small" disabled={definition.conditions.length===1} onClick={()=>patch({conditions:definition.conditions.filter(value=>value.id!==rule.id)})}>Remove condition</button>
        </fieldset>)}
        <div className={styles.buttonRow}>
          <button type="button" className="secondary" disabled={definition.conditions.length>=20} onClick={()=>patch({conditions:[...definition.conditions,newExtensionCondition()]})}>Add condition</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>void action("preview")}>Preview members</button>
          {preview!==null&&<span role="status">{preview.toLocaleString()} matching users</span>}
        </div>
        <div className={styles.formFooter}>
          <button type="button" className="secondary" disabled={busy} onClick={()=>requestAppNavigation(()=>setEditing(false))}>Close editor</button>
          <button type="submit" className="primary" disabled={busy}>Save extension</button>
        </div>
      </form>
    </Modal>}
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
