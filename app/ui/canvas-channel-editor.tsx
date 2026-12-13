"use client";
import { navigateTabs } from "./tab-strip";
import { canvasMessageChannels } from "@/lib/canvas-message-channels";
import {useEffect,useRef,useState} from 'react';
import {Bell,Code2,LayoutDashboard,Mail,MessageSquare,Sparkles} from 'lucide-react';
import type {CanvasNode} from '@/lib/canvas-model';
import type {MessageDraft} from '@/lib/campaign-shared';
import type {Locale} from '@/lib/i18n';
import {canvasOptimizerCombinations,canvasOptimizerComponents} from '@/lib/canvas-builder-model';
import {selectedCampaignPreview} from '@/lib/campaign-preview-model';
import {normalizeWebhookVariants} from '@/lib/webhook-model';
import {registerUnsavedNavigation} from '@/lib/unsaved-navigation';
import {CampaignMessageEditor} from './campaign-message-editor';
import ShareMessagePreview from "./share-message-preview";
import {NativeMessagePreview,type TestRequest} from './message-controls';
import WebhookEditor from './webhook-editor';
import InAppCampaignCompose from './in-app-message';
import {EmailMessageEditor,EmailTemplateGallery} from './email-dnd-editor';
import {EmailSendingEditor,type EmailEditorMode} from './dashboard';
import CanvasMessageDelivery from './canvas-message-delivery';
import {CanvasAIAssist,EmailSuggestionReview} from './canvas-ai-assist';
import CanvasOptimizerSettings from './canvas-optimizer-settings';
import {CanvasStepStandards} from './canvas-standards';
import styles from './canvas-step-editor.module.css';
import starter from './email-starter.module.css';

const channels=canvasMessageChannels;
export function CanvasEditorPreview({draft,variantId,profile,language}:{draft:MessageDraft;variantId?:string;profile?:Record<string, unknown>;language?:string}){
 return <NativeMessagePreview draft={selectedCampaignPreview(draft,variantId)} profile={profile} language={language}/>;
}
function CanvasWebhookTest({canvasId,nodeId,workspaceId,draft,request}:{canvasId:string;nodeId:string;workspaceId:string;draft:MessageDraft;request:TestRequest}){
 const [mode,setMode]=useState("custom"),[user,setUser]=useState(""),[busy,setBusy]=useState(false);
 const [result,setResult]=useState<{statusCode:number|null;responseBody:string;error:string}|null>(null);
 const [error,setError]=useState("");
 const variants=normalizeWebhookVariants(draft),variant=variants.find(row=>row.id===request.variantId)??variants[0];
 const send=async()=>{
  setBusy(true);setError("");setResult(null);
  try{
   const response=await fetch(`/api/canvases/${encodeURIComponent(canvasId)}/webhook-test`,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({workspaceId,nodeId,mode,user,variant,profile:request.customUser,locale:mode==="custom"?request.locale:undefined})});
   const data=await response.json();
   if(!response.ok)throw new Error(data.error??"The Webhook test could not run.");
   const attempt=data.webhook?.attempts?.at(-1);
   if(!attempt)throw new Error("The test returned no delivery result.");
   setResult(attempt);
  }catch(error){setError(error instanceof Error?error.message:"The Webhook test could not run.");}
  finally{setBusy(false);}
 };
 return <section className={styles.card} aria-label="Webhook test delivery">
  <label>Test profile<select value={mode} disabled={busy} onChange={event=>setMode(event.target.value)}>
   <option value="custom">Custom profile from preview</option><option value="specific">Existing workspace user</option><option value="random">Random workspace user</option>
  </select></label>
  {mode==="specific"&&<label>External ID or email<input value={user} disabled={busy} onChange={event=>setUser(event.target.value)}/></label>}
  <button type="button" className={styles.primary} disabled={busy||mode==="specific"&&!user.trim()} onClick={()=>void send()}>{busy?"Sending test…":"Send test webhook"}</button>
  {error&&<p role="alert">{error}</p>}
  {result&&<div role="status"><strong>{result.statusCode? `HTTP ${result.statusCode}` : "Request not sent"}</strong>
    {result.error&&<p>{result.error}</p>}{result.responseBody&&<pre>{result.responseBody}</pre>}</div>}
 </section>;
}
type Config=NonNullable<CanvasNode['config']>;
export default function CanvasChannelEditor({node,canvasId,locale,workspaceId,connected,quietEnabled=false,onDone,onChannel,channelControls}:{node:CanvasNode;canvasId:string;locale:Locale;workspaceId:string;connected:boolean;quietEnabled?:boolean;onDone:(config:Config,label:string)=>void;onChannel:(channel:string,config:Config)=>void;channelControls?:(config:Config,label:string)=>React.ReactNode}){
 const optimizer=node.kind==='optimizer';
 const [name,setName]=useState(node.label),[draft,setDraft]=useState<MessageDraft>(()=>({id:`canvas_${canvasId}_${node.id}`,name:node.label,channel:node.config?.channel??'',subject:node.config?.subject??'',body:node.config?.message??'',config:{...node.config,workspaceId}}));
 const [section,setSection]=useState('Messaging channels'),[mode,setMode]=useState<EmailEditorMode|null>(null),[sending,setSending]=useState(false),[test,setTest]=useState<TestRequest|null>(null),[gallery,setGallery]=useState(false),[switching,setSwitching]=useState(false);
 const [assist,setAssist]=useState(false);
 const [emailUndo,setEmailUndo]=useState<{before:MessageDraft;after:{subject?:string;body?:string}}>();
 const aiContext={workspaceId,canvasId,nodeId:node.id};
 const canReplaceBody=!['drag','plain'].includes(String(draft.config?.emailEditorMode??'html'));
 const initial=useRef(JSON.stringify({name,draft})),dirty=JSON.stringify({name,draft})!==initial.current;
 useEffect(()=>{
  if(!dirty)return;
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
  window.addEventListener('beforeunload',warn);
  const unregister=registerUnsavedNavigation(action=>{if(window.confirm('Discard unsaved Canvas changes?'))action();});
  return()=>{window.removeEventListener('beforeunload',warn);unregister();};
 },[dirty]);
 const openTest=(request:TestRequest={})=>setTest(request);
 const change=(patch:Partial<MessageDraft>)=>setDraft(current=>({...current,...patch,config:patch.config?{...current.config,...patch.config}:current.config}));
 const patchConfig=(patch:Record<string,unknown>)=>change({config:patch});
 const config=()=>({...draft.config,channel:draft.channel,subject:draft.subject??'',message:draft.body??''});
 const campaign={id:draft.id!,name,channel:draft.channel as Parameters<typeof EmailSendingEditor>[0]['draft']['channel'],status:'Draft' as const,schedule:'One time',sent:0,edited:'',subject:draft.subject,body:draft.body,config:draft.config};
 const save=async(patch:Partial<MessageDraft>)=>{change(patch);return true;};
 const start=(editor:EmailEditorMode)=>{patchConfig({emailEditorMode:editor});setMode(editor);};
 const chooseChannel=(channel:string)=>{setSwitching(false);if(optimizer){change({channel,config:{channel}});}else if(channel!==draft.channel)onChannel(channel,config());};
 const finish=()=>onDone(config(),name.trim()||node.label);
 if(sending)return <div className={styles.backdrop}><EmailSendingEditor locale={locale} draft={campaign} sending={draft.config?.emailSending as Parameters<typeof EmailSendingEditor>[0]['sending']} save={save} onClose={()=>setSending(false)} onOpenContent={()=>{setSending(false);setMode((draft.config?.emailEditorMode as EmailEditorMode)??'html');}} onOpenTest={()=>{setSending(false);openTest();}}/></div>;
 if(mode)return <div className={styles.backdrop}><EmailMessageEditor assistContext={aiContext} locale={locale} mode={mode} variantName={name} draft={campaign} save={save} onClose={()=>setMode(null)} onSendingSettings={()=>{setMode(null);setSending(true);}} onModeChange={value=>{patchConfig({emailEditorMode:value});setMode(value);}} onOpenTest={()=>{setMode(null);openTest();}}/></div>;
 return <div className={styles.backdrop}><section className={styles.dialog} role="dialog" aria-modal="true" aria-label={optimizer?'Content Optimizer step editor':'Message step editor'}><aside className={styles.side}><div className={styles.card}><div className={styles.name}><input aria-label="Step name" value={name} onChange={event=>setName(event.target.value)}/></div>{!connected&&<div className={styles.disconnected}>DISCONNECTED</div>}<div className={styles.type}>{optimizer?'Content Optimizer':'Message'}<div className={styles.summary}>{optimizer&&<><div>{draft.config?.optimizationEvent==='opens'?'Opens':'Clicks'}</div><div>{canvasOptimizerCombinations(canvasOptimizerComponents(draft.config??{}))} combinations</div></>}{channels.find(([id])=>id===draft.channel)?.[1]}</div>{draft.config?.intelligentTiming===true&&<small>Intelligent Timing: ON</small>}{quietEnabled&&draft.config?.messageQuietHours!==false&&<small>Quiet hours: ON</small>}</div><p className={styles.stepAdvance}>All users who enter this step {draft.config?.deliveryValidationEnabled===true?'and meet delivery validations ':''}advance to the next step</p></div><button className={styles.done} onClick={finish}>Done</button></aside><main className={styles.main}><header className={styles.header}>{optimizer?'Content Optimizer setup':'Set up Messages'}</header><div className={styles.body}><div className={styles.tabs} role="tablist" onKeyDown={navigateTabs} aria-label="Message step">{['Messaging channels','Delivery settings',...(optimizer?['Content Optimizer settings']:[]),'Agentic Standards results'].map(value=><button role="tab" aria-selected={section===value} tabIndex={section===value ? 0 : -1} disabled={value==='Content Optimizer settings'&&!draft.channel} onClick={()=>setSection(value)} key={value}>{value}</button>)}</div>
 {section==='Delivery settings'?<CanvasMessageDelivery config={draft.config??{}} workspaceId={workspaceId} quietEnabled={quietEnabled} change={patchConfig}/>:section==='Content Optimizer settings'?<CanvasOptimizerSettings config={draft.config??{}} change={patchConfig} context={aiContext}/>:section==='Agentic Standards results'?<CanvasStepStandards workspaceId={workspaceId} canvasId={canvasId} nodeId={node.id}/>:<>
 {!draft.channel||switching?<>{optimizer&&<div className={styles.notice}><div><strong>You&apos;re using the free version of Content Optimizer</strong><p>Each workspace can have one active Content Optimizer step. You can continue editing this Canvas, but launching another active step isn&apos;t available until you stop or archive an existing one.</p></div></div>}<h3>Select Message Channel</h3><p>Start by choosing your first message channel for this step.</p><div className={styles.actions}>{channels.filter(([id])=>!optimizer||['email','push','sms'].includes(id)).map(([id,label])=><button className={styles.channelChoice} key={id} onClick={()=>chooseChannel(id)}>{id==='email'?<Mail/>:id==='push'?<Bell/>:<MessageSquare/>}{label}</button>)}</div></>:<>{channelControls?channelControls(config(),name):<><h4>Channels</h4><div className={styles.tabs} role="group" aria-label="Channels"><span className={styles.currentChannel}>{channels.find(([id])=>id===draft.channel)?.[1]??draft.channel}</span>{!optimizer&&<button onClick={()=>setSwitching(true)}>Change channel</button>}</div></>}{test?<><h3>Preview Message</h3><CanvasEditorPreview draft={draft} variantId={test.variantId} profile={test.customUser} language={test.locale}/>
 {["email","push"].includes(draft.channel)&&<ShareMessagePreview source="canvas" sourceId={canvasId} workspaceId={workspaceId}
  draft={selectedCampaignPreview(draft,test.variantId)} language={test.locale} plain={draft.config?.emailEditorMode==="plain"}/>}{draft.channel==='webhook'&&<CanvasWebhookTest canvasId={canvasId} nodeId={node.id} workspaceId={workspaceId} draft={draft} request={test}/>}<button className={styles.link} onClick={()=>setTest(null)}>Back to Compose</button></>:draft.channel==='email'?<>
 {!draft.body&&!draft.config?.emailEditorMode?<div className={starter.starter}><h3>Create new email</h3><p>How would you like to start?</p><div className={starter.options}><button className={starter.option} onClick={()=>setAssist(true)}><span><Sparkles size={18}/></span><b>Create with Operator</b><small>Generate a custom email</small></button><button className={starter.option} onClick={()=>start('drag')}><span><LayoutDashboard size={19}/></span><b>Drag-and-drop editor</b><small>Start from scratch</small></button><button className={starter.option} onClick={()=>start('html')}><span><Code2 size={19}/></span><b>HTML code editor</b><small>Start from scratch</small></button><button className={starter.option} onClick={()=>setGallery(true)}><span><Code2 size={19}/></span><b>Templates</b><small>Choose a template</small></button></div><label className={starter.upload}>Upload file<input type="file" accept=".html,.htm" onChange={async event=>{const file=event.target.files?.[0];if(file){change({body:await file.text(),config:{emailEditorMode:'html'}});setMode('html');}}}/></label></div>:null}
 <div className={styles.actions}><button className={styles.button} onClick={()=>setSending(true)}>Edit sending settings</button>{(Boolean(draft.body)||Boolean(draft.config?.emailEditorMode))&&<button className={styles.button} onClick={()=>setMode((draft.config?.emailEditorMode as EmailEditorMode)??'html')}>Edit email</button>}<button className={styles.button} onClick={()=>openTest()}>Preview</button>
 {(draft.body||draft.config?.emailEditorMode)?<button className={styles.button} onClick={()=>setAssist(true)}>Create with Operator</button>:null}
 {emailUndo&&draft.subject===emailUndo.after.subject&&draft.body===emailUndo.after.body&&<button className={styles.button} onClick={()=>{
  const {before}=emailUndo;
  change({subject:before.subject,body:before.body,config:{emailEditorMode:before.config?.emailEditorMode}});
  setEmailUndo(undefined);
 }}>Undo applied email</button>}</div>{(Boolean(draft.body)||Boolean(draft.config?.emailEditorMode))&&<><div className={styles.field}><span>Subject</span><input aria-label="Subject" value={draft.subject??''} onChange={event=>change({subject:event.target.value})}/></div><NativeMessagePreview draft={draft}/></>}
 </>:draft.channel==='webhook'?<WebhookEditor surface="canvas" ownerId={canvasId} nodeId={node.id} draft={draft} update={change} openTest={openTest}/>:draft.channel==='iam'?<InAppCampaignCompose draft={campaign} update={change} saveCampaign={save}/>:<CampaignMessageEditor draft={draft} update={change} openTest={openTest} smsContext={{kind:'canvas',ownerId:canvasId,nodeId:node.id,workspaceId}}/>}</>}
 </>}
 </div></main></section>
 {assist&&<CanvasAIAssist title="Create with Operator" context={aiContext} channel="email" operation="canvas-email" onClose={()=>setAssist(false)}>
  {(result,close)=>typeof result.subject==='string'&&typeof result.html==='string'&&<EmailSuggestionReview
   current={{subject:draft.subject??'',html:draft.body??''}} suggestion={{subject:result.subject,html:result.html}} canReplaceBody={canReplaceBody}
   apply={value=>{
    const patch={subject:value.subject??draft.subject,body:value.html??draft.body};
    setEmailUndo({before:draft,after:patch});
    change({...patch,...(value.html!==undefined?{config:{emailEditorMode:'html'}}:{})});
    close();
   }}/>}
 </CanvasAIAssist>}
 {gallery&&<EmailTemplateGallery locale={locale} onApply={template=>{change({subject:template.subject??draft.subject,body:template.html??template.plain??'',config:template.rows?{emailRows:template.rows,emailEditorMode:'drag'}:{emailEditorMode:template.plain?'plain':'html'}});setGallery(false);setMode(template.rows?'drag':template.plain?'plain':'html');}} onClose={()=>setGallery(false)}/>}</div>;
}
