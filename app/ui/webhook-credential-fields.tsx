"use client";

import { FormField, styles } from "./workspace-kit";

export type HeaderReference = { headerName: string; credentialEnv: string };

export function WebhookCredentialHeaders({ rows, change }: { rows: HeaderReference[]; change: (rows: HeaderReference[]) => void }) {
  const patch = (index: number, data: Partial<HeaderReference>) => change(rows.map((row, i) => i === index ? {...row,...data} : row));
  return <fieldset className={styles.form}>
    <legend>Authentication headers</legend>
    {rows.map((row,index)=><div key={index} className={styles.toolbar}>
      <FormField label={`Header name ${index+1}`}><input required value={row.headerName}
        onChange={event=>patch(index,{headerName:event.target.value})}/></FormField>
      <FormField label={`Environment variable ${index+1}`}><input required placeholder="BRAZE_WEBHOOK_SECRET_SERVICE"
        value={row.credentialEnv} onChange={event=>patch(index,{credentialEnv:event.target.value})}/></FormField>
      <button type="button" className="secondary" disabled={rows.length===1} onClick={()=>change(rows.filter((_,i)=>i!==index))}>Remove header</button>
    </div>)}
    <div><button type="button" className="secondary" disabled={rows.length>=10}
      onClick={()=>change([...rows,{headerName:"",credentialEnv:""}])}>Add header</button></div>
  </fieldset>;
}
