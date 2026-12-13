"use client";
import { useState } from "react";
import { FormField, Notice, styles } from "./workspace-kit";
import { useUiText } from "./ui-locale";

function actionsFor(source: string): string[] | null {
  try {
    const value = JSON.parse(source);
    if (Array.isArray(value) && value.every(item => typeof item==="string" && item.trim())) return value;
  } catch { /* Keep incomplete editor input intact. */ }
  return null;
}

export function AgentOutputFields({data, patch}: {
  data: Record<string,unknown>; patch:(key:string,value:string)=>void;
}) {
  const t=useUiText();
  const raw=String(data.allowedActions ?? "[]");
  const selected=actionsFor(raw);
  const [choices,setChoices]=useState(()=>Array.from(new Set(["draft_message", ...(selected??[])])));
  const [advanced,setAdvanced]=useState(!selected);
  const fallback=String(data.fallbackOutput ?? "null");
  const [jsonMode,setJsonMode]=useState(()=>{
    try {const value=JSON.parse(fallback); return value!=null && typeof value!=="string";}catch{return true;}
  });
  let value:unknown;
  try { value=JSON.parse(fallback); } catch { value=undefined; }
  const textMode=value===null || typeof value==="string";
  return <>
    <fieldset>
      <legend>{t("Allowed actions")}</legend>
      {advanced ? <>
        <FormField label="Actions (JSON)"><textarea rows={4} value={raw} aria-invalid={!selected}
          onChange={e=>patch("allowedActions",e.target.value)}/></FormField>
        {!selected && <Notice error>{t("Enter a JSON array of action names.")}</Notice>}
      </> : choices.map(action=><label key={action} className={styles.checkRow}>
        <input type="checkbox" checked={selected?.includes(action)??false}
          onChange={event=>patch("allowedActions",JSON.stringify(event.target.checked?
            [...(selected??[]),action]:selected?.filter(item=>item!==action)))}/>
        {action==="draft_message"?t("Draft message"):action}
      </label>)}
      <button type="button" className="secondary small" disabled={!selected}
        onClick={()=>{setChoices(old=>Array.from(new Set([...old,...(selected??[])])));setAdvanced(!advanced);}}>
        {t(advanced?"Use checklist":"Edit actions as JSON")}
      </button>
    </fieldset>
    {jsonMode ? <FormField label="Fallback output (JSON)" help={t('Examples by output type: "Welcome", 42, true, ["A"], {"path":"A"}. Use null for no fallback.')}>
      <textarea rows={4} value={fallback} aria-invalid={value===undefined}
        onChange={event=>patch("fallbackOutput",event.target.value)}/>
    </FormField> : <FormField label="Fallback text" help={t("Optional. Use Liquid to personalize the fallback.")}>
      <textarea rows={3} value={typeof value==="string"?value:""}
        onChange={event=>patch("fallbackOutput",JSON.stringify(event.target.value || null))}/>
    </FormField>}
    {value===undefined && <Notice error>{t("Enter valid JSON.")}</Notice>}
    <div className={styles.buttonRow}>
      <button type="button" className="secondary small" disabled={jsonMode&&!textMode}
        onClick={()=>setJsonMode(!jsonMode)}>{t(jsonMode?"Use text editor":"Edit fallback as JSON")}</button>
    </div>
  </>;
}
