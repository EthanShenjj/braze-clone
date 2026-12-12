"use client";

import { useState, type FormEvent } from "react";
import { FormField, Notice, requestJson, styles } from "./workspace-kit";

export type UserLabelUpdate = { id: string; labels: string[] };

export default function UserLabelEditor({ workspaceId, ids, labels, saved }: {
  workspaceId: string; ids: string[]; labels?: string[]; saved: (users: UserLabelUpdate[])=>void;
}) {
  const [mode,setMode]=useState<"add"|"remove">("add");
  const [entry,setEntry]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const submit=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");
    try{
      const result=await requestJson<{updated:UserLabelUpdate[]}>("/api/audience/users/labels",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({workspaceId,ids,mode,labels:entry.split(",").map(value=>value.trim()).filter(Boolean)})});
      saved(result.updated);setEntry("");
    }catch(error){setError(error instanceof Error?error.message:"Unable to update labels.");}
    finally{setBusy(false);}
  };
  return <form className={styles.form} onSubmit={submit}>
    {labels&&<div className={styles.inline}>{labels.length?labels.map(value=><span key={value} className={styles.badge}>{value}</span>):<span>No labels yet.</span>}</div>}
    <div className={styles.toolbar}>
      <FormField label="Label action"><select value={mode} onChange={event=>setMode(event.target.value as "add"|"remove")}>
        <option value="add">Add labels</option><option value="remove">Remove labels</option>
      </select></FormField>
      <FormField label="User labels"><input required placeholder="VIP, Returning customer" value={entry} onChange={event=>setEntry(event.target.value)}/></FormField>
      <button type="submit" className="secondary" disabled={busy||!ids.length||!entry.trim()}>Apply to {ids.length} {ids.length===1?"user":"users"}</button>
    </div>
    {error&&<Notice error>{error}</Notice>}
  </form>;
}
