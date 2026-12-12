"use client";

import { useId, useState } from "react";
import type { MessageDraft } from "@/lib/campaign-shared";
import { Notice, requestJson, styles } from "./workspace-kit";

export default function ShareMessagePreview({source, sourceId, workspaceId, draft, language, plain}: {
  source:"campaign"|"canvas"|"content-block"; sourceId:string; workspaceId:string; draft:MessageDraft; language?:string; plain?:boolean;
}) {
  const tooltipId=useId();
  const [result,setResult]=useState<{url:string;expiresAt:number;copied:boolean}>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const copy = async () => {
    setBusy(true);
    setError("");
    try {
      const shared=await requestJson<{url:string;expiresAt:number}>("/api/preview-shares",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({source,sourceId,workspaceId,kind:draft.channel,subject:draft.subject,body:draft.body,
          ...(draft.channel==="push"?{config:{channelValues:draft.config?.channelValues}}:{}),language,plain}),
      });
      const url=new URL(shared.url,location.origin).href;
      const copied=await navigator.clipboard?.writeText(url).then(()=>true,()=>false)??false;
      setResult({...shared,url,copied});
      setConfirm(false);
    } catch(error) {setError(error instanceof Error?error.message:"Could not create a preview link.");}
    finally {setBusy(false);}
  };
  return <div className={styles.form}>
    <div><button type="button" className="secondary small" disabled={busy} aria-expanded={confirm}
      aria-describedby={confirm?tooltipId:undefined} onClick={()=>setConfirm(value=>!value)}>
      {result?"Regenerate preview link":"Share preview"}
    </button></div>
    {confirm&&<div className={styles.form}>
      <p id={tooltipId}>Anyone with the link can see a read-only snapshot for seven days. The preview uses sample profile data.</p>
      <div><button type="button" className="primary" disabled={busy} onClick={()=>void copy()}>
        {busy?"Creating…":"Create and copy link"}
      </button></div>
    </div>}
    {result&&<p role="status">{result.copied?"Copied. ":""}<a href={result.url} target="_blank" rel="noreferrer">Open shared preview</a>
      {" · Expires "}{new Date(result.expiresAt).toLocaleString()}</p>}
    {error&&<Notice error>{error}</Notice>}
  </div>;
}
