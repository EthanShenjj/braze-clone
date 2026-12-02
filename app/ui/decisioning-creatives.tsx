'use client';

import {useEffect,useRef,useState} from 'react';
import {Plus} from 'lucide-react';
import {defaultGoCreative,goActionLimit,goCreativeCombinationCount,goCreativeId,type GoCreative,type GoCreativeOrigin} from '@/lib/decisioning-creatives';
import {aiRequest} from './ai-workspace-api';
import styles from './predictive-events.module.css';

type CreativeLibraryProps={
 workspaceId:string;
 value:GoCreative[];
 onChange:(value:GoCreative[])=>void;
 hours?:number[];
};
type CreativeSourceResponse={sources?:GoCreativeOrigin[];creative?:GoCreative};
const labelFor:Record<GoCreativeOrigin['type'],string>={template:'Email template',campaign:'Email Campaign',canvas:'Canvas email step'};

export function DecisioningCreatives({workspaceId,value,onChange,hours}:CreativeLibraryProps){
 const [sourceType,setSourceType]=useState<GoCreativeOrigin['type']>('template');
 const [query,setQuery]=useState('');
 const [sources,setSources]=useState<GoCreativeOrigin[]|null>(null);
 const [selected,setSelected]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const pending=useRef<AbortController|null>(null);
 const combinationCount=hours?goCreativeCombinationCount(value,hours):null;

 useEffect(()=>{
  setSources(null);
  setSelected('');
  setError('');
  setNotice('');
  setBusy(false);
  return()=>pending.current?.abort();
 },[workspaceId]);

 async function requestSource(params:Record<string,string>,apply:(data:CreativeSourceResponse)=>void){
  pending.current?.abort();
  const controller=new AbortController();
  pending.current=controller;
  setBusy(true);
  setError('');
  setNotice('');
  try{
   const response=await aiRequest<CreativeSourceResponse>(`/api/decisioning/creative-sources?${new URLSearchParams({workspaceId,...params})}`,{signal:controller.signal});
   if(!controller.signal.aborted)apply(response);
  }catch(failure){
   if(!controller.signal.aborted)setError((failure as Error).message);
  }finally{
   if(!controller.signal.aborted)setBusy(false);
  }
 }

 function search(){
  setSources(null);
  setSelected('');
  void requestSource({type:sourceType,q:query},response=>setSources(response.sources??[]));
 }

 function importCreative(){
  if(!selected||!sources)return;
  const source=sources[Number(selected)];
  if(!source)return;
  const {type,id,revision,stepId,variantIndex}=source;
  void requestSource({type,id,revision,...(stepId?{stepId}:{}),...(variantIndex===undefined?{}:{variantIndex:String(variantIndex)})},response=>{
   if(!response.creative)throw new Error('The source returned no email content.');
   onChange([...value,response.creative]);
   setNotice(`Imported ${source.label}. Save the draft to keep the copy.`);
  });
 }

 return <section aria-label="Go creative library">
  <h3>Email creative library</h3>
  <p>Build a base email, then add alternatives for the subject, call to action, or image. Go considers every combination at the allowed send hours.</p>
  <fieldset className={styles.group} disabled={busy}>
   <legend>Import a saved email</legend>
   <div className={styles.twoColumns}>
    <label className={styles.field}>Source type<select value={sourceType} onChange={event=>{
     setSourceType(event.target.value as GoCreativeOrigin['type']);setSources(null);setSelected('');setError('');setNotice('');
    }}>{Object.entries(labelFor).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label className={styles.field}>Search by name<input type="search" maxLength={150} value={query} onChange={event=>setQuery(event.target.value)}/></label>
   </div>
   <button type="button" className="secondary" onClick={search}>{busy?'Working…':'Find email sources'}</button>
   {sources!==null&&(sources.length?<div>
    <label className={styles.field}>Email source<select value={selected} onChange={event=>setSelected(event.target.value)}>
     <option value="">Choose a source</option>
     {sources.map((source,i)=><option key={JSON.stringify([source.type,source.id,source.stepId,source.variantIndex])} value={i}>{source.label}</option>)}
    </select></label>
    <button type="button" className="secondary" disabled={!selected||value.length>=32} onClick={importCreative}>Import email</button>
   </div>:<p>No saved emails match this search.</p>)}
   {error&&<p className={styles.error} role="alert">{error}</p>}
   {notice&&<p role="status">{notice}</p>}
  </fieldset>
  <fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
   {value.map((creative,index)=><CreativeEditor key={creative.id} creative={creative} index={index}
    update={next=>onChange(value.map(item=>item.id===creative.id?next:item))}
    remove={()=>onChange(value.filter(item=>item.id!==creative.id))}/>)}
   <button type="button" className="secondary" disabled={value.length>=32} onClick={()=>onChange([...value,defaultGoCreative()])}><Plus size={15}/> Add base email</button>
  </fieldset>
  {combinationCount!==null&&value.length>0&&<p className={combinationCount>goActionLimit?styles.error:styles.muted}>
   {combinationCount>goActionLimit?`Reduce your options to ${goActionLimit} combinations or fewer. `:''}
   {combinationCount.toLocaleString()} possible creative and send-time combinations.
  </p>}
 </section>;
}

function CreativeEditor({creative,index,update,remove}:{creative:GoCreative;index:number;update:(creative:GoCreative)=>void;remove:()=>void}){
 const patch=(change:Partial<GoCreative>)=>update({...creative,...change});
 return <fieldset className={styles.group}>
  <legend>{creative.name||`Base email ${index+1}`}</legend>
  <div className={styles.inline}>
   {creative.source&&<span className={styles.muted}>Copied from {labelFor[creative.source.type]} · {creative.source.label}</span>}
   <button type="button" className={styles.link} onClick={remove}>Remove base email</button>
  </div>
  <TextField label="Creative name" value={creative.name} maxLength={150} change={name=>patch({name})}/>
  <TextField label="Base subject" value={creative.subject} change={subject=>patch({subject})}/>
  <label className={styles.field}>Email HTML<textarea rows={8} value={creative.body} maxLength={50000} onChange={event=>patch({body:event.target.value})}/></label>
  <p className={styles.muted}>Place a call to action or image inside the template with <code>{'{{ decisioning.cta_text }}'}</code>, <code>{'{{ decisioning.cta_url }}'}</code> and <code>{'{{ decisioning.image_url }}'}</code>. Without these slots, Go adds configured assets after the message content.</p>
  <details>
   <summary>Base call to action and image</summary>
   <TextField label="Base CTA text" value={creative.ctaText} change={ctaText=>patch({ctaText})}/>
   <TextField label="Base CTA destination" value={creative.ctaUrl} change={ctaUrl=>patch({ctaUrl})}/>
   <TextField label="Base image URL" value={creative.imageUrl} change={imageUrl=>patch({imageUrl})}/>
  </details>
  <p className={styles.muted}>A component with no alternatives uses the base value.</p>
  <div>
   <strong>Subject options</strong>
   {creative.subjects.map((option,i)=><div className={styles.rule} key={option.id}>
    <TextField label={`Subject option ${i+1}`} value={option.value} change={value=>patch({subjects:creative.subjects.map(item=>item.id===option.id?{...item,value}:item)})}/>
    <button type="button" className={styles.link} onClick={()=>patch({subjects:creative.subjects.filter(item=>item.id!==option.id)})}>Remove subject option {i+1}</button>
   </div>)}
   <div className={styles.inline}><button type="button" className="secondary" disabled={creative.subjects.length>=32} onClick={()=>patch({subjects:[...creative.subjects,{id:goCreativeId(),value:creative.subjects.length?'':creative.subject}]})}>Add subject option</button></div>
  </div>
  <div className={styles.rule}>
   <strong>CTA options</strong>
   {creative.ctas.map((option,i)=><div className={styles.rule} key={option.id}>
    <TextField label={`CTA option ${i+1} text`} value={option.text} change={text=>patch({ctas:creative.ctas.map(item=>item.id===option.id?{...item,text}:item)})}/>
    <TextField label={`CTA option ${i+1} destination (optional if base destination is set)`} value={option.url} change={url=>patch({ctas:creative.ctas.map(item=>item.id===option.id?{...item,url}:item)})}/>
    <button type="button" className={styles.link} onClick={()=>patch({ctas:creative.ctas.filter(item=>item.id!==option.id)})}>Remove CTA option {i+1}</button>
   </div>)}
   <div className={styles.inline}><button type="button" className="secondary" disabled={creative.ctas.length>=32} onClick={()=>patch({ctas:[...creative.ctas,{id:goCreativeId(),text:creative.ctas.length?'':creative.ctaText,url:''}]})}>Add CTA option</button></div>
  </div>
  <div className={styles.rule}>
   <strong>Image options</strong>
   {creative.images.map((option,i)=><div className={styles.rule} key={option.id}>
    <TextField label={`Image option ${i+1} URL`} value={option.value} change={value=>patch({images:creative.images.map(item=>item.id===option.id?{...item,value}:item)})}/>
    <button type="button" className={styles.link} onClick={()=>patch({images:creative.images.filter(item=>item.id!==option.id)})}>Remove image option {i+1}</button>
   </div>)}
   <div className={styles.inline}><button type="button" className="secondary" disabled={creative.images.length>=32} onClick={()=>patch({images:[...creative.images,{id:goCreativeId(),value:creative.images.length?'':creative.imageUrl}]})}>Add image option</button></div>
  </div>
 </fieldset>;
}

function TextField({label,value,change,maxLength=2048}:{label:string;value:string;change:(value:string)=>void;maxLength?:number}){
 return <label className={styles.field}>{label}<input value={value} maxLength={maxLength} onChange={event=>change(event.target.value)}/></label>;
}
