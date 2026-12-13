"use client";
import {FrequencyCappingSummary,useFrequencyWorkspace} from "./frequency-capping-controls";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {ContactRound,Heart,CalendarDays,ChartNoAxesCombined,RotateCcw,Mail,UserRound,Smartphone,Download,MonitorSmartphone,MapPin,Users,MousePointerClick,Sparkles,Share2,ShoppingBag,ChevronRight} from "lucide-react";
import { allocation, campaignVariants, type AudienceGroup, type AudienceRule, type MessageDraft } from "@/lib/campaign-shared";
import {audienceCalculationSnapshot,audienceCalculationSignature,campaignChannelNames,type CampaignFormCapabilities,type AudienceStatistics,type AudienceCalculation} from "@/lib/campaign-audience-model";
import { campaignOptimizationEnabled, campaignOptimizationIssues, campaignOptimizationMinimum, campaignOptimizationMode, campaignOptimizationStopPolicy, campaignRepeats } from "@/lib/campaign-optimization";
import { winningVariantEnabled, winningVariantIssues, winningVariantMetrics, winningVariantMode, winningVariantSettings, type ExperimentMetric } from "@/lib/campaign-experiment";
import { campaignEmailSendMode, includeUnsubscribedEmail } from "@/lib/campaign-audience-model";
import { audienceFilterCatalog, otherAudienceFilters } from "@/lib/campaign-form-model";
import { sampleSegments } from "@/lib/sample-segments";
import { requestAppNavigation } from "@/lib/unsaved-navigation";
import { routeForPage } from "@/lib/navigation";
import { subscribeTagChanges } from "@/lib/tag-client";
import { MessageField, SubscriptionGroupField, type MessageEditorProps } from "./message-controls";
import controls from "./campaign-editors.module.css";
import styles from "./campaign-forms.module.css";
import AudienceRuleEditor from "./audience-rule-editor";
import { createAudienceRule } from "@/lib/audience-rule-schema";

type Resource = { id:string; name:string; data?:Record<string,unknown> };

function FormModal({ title, children, close, wide=false }: { title:string; children:ReactNode; close:()=>void; wide?:boolean }) {
  const ref = useRef<HTMLDivElement>(null), closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input,button,select,[tabindex='0']")?.focus();
    const keydown = (event:KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); closeRef.current(); }
      if (event.key === "Tab") {
        const items = ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],[tabindex='0']");
        if (!items?.length) return;
        const first=items[0],last=items[items.length-1];
        if (event.shiftKey&&document.activeElement===first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey&&document.activeElement===last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown",keydown); return () => { document.removeEventListener("keydown",keydown);previous?.focus(); };
  }, []);
  return <div className={styles.modalBackdrop} onMouseDown={e => { if (e.target === e.currentTarget) close(); }}><div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`${styles.modal} ${wide?styles.wideModal:""}`}><header><h2>{title}</h2><button aria-label={`Close ${title}`} className={styles.close} onClick={close}>×</button></header>{children}</div></div>;
}
function PolicyLink({ page, children }: {page:string;children:ReactNode}) {
  const router=useRouter(),params=useSearchParams();
  const path=`${routeForPage(page)}?locale=${params.get("locale")??"en"}`;
  return <a className={styles.link} href={path} onClick={e=>{e.preventDefault();requestAppNavigation(()=>router.push(path));}}>{children}</a>;
}
export function FilterCatalog({select,segments: _segments,events,attributes=[],capabilities: _capabilities,tagReceiptsOnly=false}:{select:(field:string)=>void;segments:string[];events:string[];attributes?:string[];capabilities:CampaignFormCapabilities|null;tagReceiptsOnly?:boolean}) {
  const [open,setOpen]=useState(false),[path,setPath]=useState<string[]>([]),[query,setQuery]=useState(""),[above,setAbove]=useState(false),[maxHeight,setMaxHeight]=useState(360),[active,setActive]=useState(0);
  const picker=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),catalogId=useId(),queryText=query.trim().toLowerCase();
  useEffect(()=>{if(!open)return;const place=()=>{const rect=picker.current?.getBoundingClientRect();if(!rect)return;const below=window.innerHeight-rect.bottom-84,up=rect.top-90,preferAbove=below<360&&up>below;setAbove(preferAbove);setMaxHeight(Math.max(80,Math.min(360,(preferAbove?up:below)-8)));};place();const outside=(event:PointerEvent)=>{if(!picker.current?.contains(event.target as Node))setOpen(false);};document.addEventListener('pointerdown',outside);window.addEventListener('resize',place);window.addEventListener('scroll',place,true);return()=>{document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};},[open]);
  useEffect(()=>{if(open)picker.current?.querySelector<HTMLElement>('[data-filter-active="true"]')?.scrollIntoView({block:'nearest'});},[active,open,path,query]);
  const categoryIcons=[ContactRound,Heart,CalendarDays,ChartNoAxesCombined,RotateCcw,Mail,UserRound,Smartphone,Download,MonitorSmartphone,MapPin,Users,MousePointerClick,Sparkles,Share2,ShoppingBag];
  type Choice=import("@/lib/campaign-filter-catalog").CampaignFilterChoice;
  const taggedChoices=(items:Choice[]):Choice[]=>items.flatMap(choice=>choice.field?.startsWith("receipt_tag_")?[choice]:choice.children?.length?((children)=>children.length?[{...choice,children}]:[])(taggedChoices(choice.children)):[]);
  const catalog=tagReceiptsOnly?audienceFilterCatalog.filter(category=>category.name==="Retargeting").map(category=>({...category,fields:taggedChoices(category.fields)})):audienceFilterCatalog;
  const choices=(name:string):Choice[]=>name==='Other Filters'?otherAudienceFilters:name==='Custom attributes'?attributes.map(label=>({label,field:`attr:${label}`})):name==='Custom events'?events.map(label=>({label,field:`event_count:${label}`})):catalog.find(category=>category.name===name)?.fields??[];
  const choose=(field:string)=>{select(field);setOpen(false);setQuery("");setPath([]);setActive(0);input.current?.focus();};
  const navigate=(next:string[])=>{setPath(next);setQuery('');setActive(0);};
  let fields=path.length?choices(path[0]):[];
  for(const name of path.slice(1))fields=fields.find(field=>field.label===name)?.children??[];
  type Item=Choice&{parents:string[];category?:string};
  const flatten=(items:Choice[],parents:string[]):Item[]=>items.flatMap(choice=>choice.children?.length?flatten(choice.children,[...parents,choice.label]):[{...choice,parents}]);
  const matches=queryText?catalog.flatMap(category=>flatten(choices(category.name),[category.name])).concat(tagReceiptsOnly?[]:flatten(otherAudienceFilters,['Other Filters'])).filter(choice=>`${choice.label} ${choice.description??''} ${choice.parents.join(' ')}`.toLowerCase().includes(queryText)):[];
  const root:Item[]=[...catalog.map(category=>({label:category.name,description:category.description,parents:[],category:category.name})),...(tagReceiptsOnly?[]:otherAudienceFilters.map(choice=>({...choice,parents:['Other Filters']})))];
  const items:Item[]=queryText?matches:path.length?fields.map(choice=>({...choice,parents:path})):root;
  const activate=(choice:Item)=>{if(choice.category)navigate([choice.category]);else if(choice.children?.length)navigate([...choice.parents,choice.label]);else if(choice.field)choose(choice.field);};
  const activeIndex=Math.min(active,Math.max(0,items.length-1));
  return <div ref={picker} className={styles.filterPicker} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOpen(false);}}><div className={styles.searchbox}><input ref={input} aria-label="Select filter" role="combobox" aria-expanded={open} aria-controls={catalogId} aria-autocomplete="list" aria-activedescendant={open&&items.length?`${catalogId}-${activeIndex}`:undefined} placeholder="Search filter…" value={query} onFocus={()=>setOpen(true)} onChange={event=>{setQuery(event.target.value);setPath([]);setActive(0);setOpen(true);}} onKeyDown={event=>{
    if(event.key==='Escape'){setOpen(false);event.stopPropagation();event.preventDefault();}
    else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if(!open)setOpen(true);else setActive(index=>items.length?(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length:0);}
    else if(event.key==='Home'&&open){event.preventDefault();setActive(0);}
    else if(event.key==='End'&&open){event.preventDefault();setActive(Math.max(0,items.length-1));}
    else if(event.key==='ArrowLeft'&&open&&path.length&&!query){event.preventDefault();navigate(path.slice(0,-1));}
    else if(event.key==='Enter'&&!open){event.preventDefault();setOpen(true);}
    else if((event.key==='Enter'||event.key==='ArrowRight')&&open&&items[activeIndex]){event.preventDefault();activate(items[activeIndex]);}
    else if(event.key==='Tab')setOpen(false);
  }}/><button className={styles.link} aria-label="Toggle filter catalog" aria-expanded={open} onMouseDown={event=>event.preventDefault()} onClick={()=>setOpen(!open)}>⌄</button></div>{open&&<div className={`${styles.catalog} ${styles.hierarchicalCatalog}`} style={{maxHeight,top:above?"auto":"calc(100% + 4px)",bottom:above?"calc(100% + 4px)":"auto"}}>
    {path.length>0&&!queryText&&<div className={styles.catalogHeader}><button aria-label="Back to filter categories" onMouseDown={event=>event.preventDefault()} onClick={()=>navigate(path.slice(0,-1))}>‹</button><strong>{path.at(-1)}</strong></div>}
    <div className={styles.categoryOptions} id={catalogId} role="listbox" aria-label={path.at(-1)??'Audience filters'}>{items.map((choice,index)=>{const Icon=choice.category?categoryIcons[audienceFilterCatalog.findIndex(item=>item.name===choice.category)]:undefined;return <div key={`${choice.parents.join('/')}/${choice.label}-${index}`}>{!path.length&&!queryText&&(index===0||index===catalog.length)&&<strong className={styles.catalogGroup}>{index===0?'All Categories':'Other Filters'}</strong>}{choice.group&&choice.group!==items[index-1]?.group&&<strong className={styles.catalogGroup}>{choice.group}</strong>}<button id={`${catalogId}-${index}`} type="button" role="option" aria-selected={activeIndex===index} data-filter-active={activeIndex===index} style={activeIndex===index?{background:"#f4effb"}:undefined} className={choice.category?styles.catalogCategory:undefined} onMouseDown={event=>event.preventDefault()} onPointerMove={()=>setActive(index)} onClick={()=>activate(choice)}>{Icon&&<Icon size={24} aria-hidden/>}<span>{choice.category?<><b>{choice.label}</b><small>{choice.description}</small></>:<>{choice.label}{choice.children?.length?<ChevronRight size={17} aria-hidden/>:null}</>}</span>{choice.category?<ChevronRight size={19} aria-hidden/>:null}{!choice.category&&choice.description&&<small>{choice.description}</small>}{queryText&&<small>{choice.parents.join(' › ')}</small>}</button></div>;})}{!items.length&&<p className={styles.info}>{queryText?'No matching filters.':path[0]==='Custom attributes'?'No custom attributes have been recorded in this workspace.':path[0]==='Custom events'?'No custom events have been recorded in this workspace.':'No filters are available.'}</p>}</div>
  </div>}</div>;
}

export default function CampaignAudience({draft,update,onCompose}:MessageEditorProps&{onCompose?:()=>void}) {
  const workspaceId=String(draft.config?.workspaceId??"local");
  const [segments,setSegments]=useState<Resource[]>([]),[events,setEvents]=useState<string[]>([]),[segmentQuery,setSegmentQuery]=useState(""),[segmentOpen,setSegmentOpen]=useState(false),[dragged,setDragged]=useState<string|null>(null);
  const [capabilities,setCapabilities]=useState<CampaignFormCapabilities|null>(null);
  const [lookupOpen,setLookupOpen]=useState(false),[lookup,setLookup]=useState(""),[lookupBusy,setLookupBusy]=useState(false),[lookupResult,setLookupResult]=useState<{exists:boolean;matchesFilters:boolean;eligible:boolean;reasons:string[]}|null>(null),[lookupError,setLookupError]=useState("");
  const router=useRouter(),params=useSearchParams();
  const selected=Array.isArray(draft.config?.audienceSegments)?draft.config.audienceSegments as string[]:draft.audience&&draft.audience!=="All Users"?[draft.audience]:[];
  const legacyGroups:AudienceGroup[]=[...(draft.config?.audienceCountry?[{id:"legacy_country",operator:"AND" as const,exclude:false,rules:[{id:"country",field:"country",operator:"equals" as const,value:String(draft.config.audienceCountry)}]}]:[]),...(draft.config?.audienceExcludeCountry?[{id:"legacy_excluded",operator:"AND" as const,exclude:true,rules:[{id:"exclude",field:"country",operator:"equals" as const,value:String(draft.config.audienceExcludeCountry)}]}]:[])];
  const storedGroups=Array.isArray(draft.config?.audienceGroups)?draft.config.audienceGroups as AudienceGroup[]:legacyGroups;
  const groups:AudienceGroup[]=storedGroups.length?storedGroups:[{id:"default",name:"Filter group",operator:"OR",exclude:false,rules:[]}];
  const split=allocation(draft),variants=campaignVariants(draft),total=split.control+split.weights.reduce((a,b)=>a+b,0);
  const set=(patch:Record<string,unknown>)=>update({config:{...draft.config,...patch}});
  const saveGroups=(next:AudienceGroup[])=>set({audienceGroups:next,audienceCountry:undefined,audienceExcludeCountry:undefined});
  const patchGroup=(id:string,patch:Partial<AudienceGroup>)=>saveGroups(groups.map(g=>g.id===id?{...g,...patch}:g));
  const patchRule=(group:AudienceGroup,id:string,patch:Partial<AudienceRule>)=>patchGroup(group.id,{rules:group.rules.map(r=>r.id===id?{...r,...patch}:r)});
  useEffect(()=>{const controller=new AbortController();setSegments([]);fetch("/api/resources/segments",{signal:controller.signal}).then(r=>r.json()).then(p=>setSegments((p.data??[]).filter((segment:Resource)=>String(segment.data?.workspaceId??"local")===workspaceId))).catch(()=>{});return()=>controller.abort();},[workspaceId]);
  useEffect(()=>{fetch("/api/workspace/delivery-metadata").then(r=>r.json()).then(p=>setEvents((p.events??[]).map((e:{name:string})=>e.name))).catch(()=>{});},[]);
  useEffect(()=>{
    const controller=new AbortController(),workspaceId=String(draft.config?.workspaceId??"local");let latest=0;
    const load=()=>{const request=++latest;void fetch(`/api/campaigns/form-capabilities?workspaceId=${encodeURIComponent(workspaceId)}`,{signal:controller.signal,cache:"no-store"}).then(r=>r.ok?r.json():Promise.reject()).then(value=>{if(request===latest&&!controller.signal.aborted)setCapabilities(value);}).catch(()=>{});};
    load();const unsubscribe=subscribeTagChanges(detail=>{if(detail.workspaceId===workspaceId)load();});
    return()=>{controller.abort();unsubscribe();};
  },[draft.config?.workspaceId]);
  const repeats=campaignRepeats(draft);
  const optimizing=campaignOptimizationEnabled(draft), winning=winningVariantEnabled(draft);
  const optimizationIssues=repeats?campaignOptimizationIssues(draft):winningVariantIssues(draft);
  const experiment=winningVariantSettings(draft), launchLocked=draft.status==="Active";
  const names=[...new Set([...(workspaceId==="local"?sampleSegments.map(s=>s.name):[]),...segments.map(s=>s.name)])];
  const setSegmentsList=(next:string[])=>update({audience:next[0]??"All Users",config:{...draft.config,audienceSegments:next}});
  const runLookup=async()=>{setLookupBusy(true);setLookupError("");setLookupResult(null);try{const r=await fetch("/api/campaigns/audience-preview",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({campaign:draft,lookup:lookup.trim()})}),p=await r.json();if(!r.ok)throw new Error(p.error);setLookupResult(p.lookup);}catch(e){setLookupError(e instanceof Error?e.message:"Lookup failed.");}finally{setLookupBusy(false);}};
  const compose=()=>{if(onCompose){onCompose();return;}router.push(`/engagement/campaigns/${draft.id}?step=compose&locale=${params.get("locale")??"en"}`);};
  return <div className={styles.workspace}>
    <section className={styles.card}><h2>Targeting Options</h2><p>Target users by choosing multiple segments they must fall into. Further refine your audience by adding additional filters.</p><h3>Target Users By Segment</h3><div className={styles.searchbox}>{selected.map(name=><button className={styles.chip} key={name} aria-label={`Remove segment ${name}`} onClick={()=>setSegmentsList(selected.filter(n=>n!==name))}>{name} ×</button>)}<input role="combobox" aria-label="Target Users By Segment" aria-expanded={segmentOpen} aria-controls="campaign-segment-results" placeholder="Search Segments…" value={segmentQuery} onChange={e=>{setSegmentQuery(e.target.value);setSegmentOpen(true);}} onFocus={()=>setSegmentOpen(true)} onKeyDown={e=>{if(e.key==="Escape"){setSegmentOpen(false);e.stopPropagation();}if(e.key==="Enter"){const match=names.find(n=>!selected.includes(n)&&n.toLowerCase().includes(segmentQuery.toLowerCase()));if(match){setSegmentsList([...selected,match]);setSegmentQuery("");}}}}/><button aria-label="Toggle segments" aria-expanded={segmentOpen} className={styles.link} onClick={()=>setSegmentOpen(!segmentOpen)}>⌄</button></div>{segmentOpen&&<div className={styles.searchResults} role="listbox" aria-label="Segments" id="campaign-segment-results" aria-multiselectable>{names.filter(n=>n.toLowerCase().includes(segmentQuery.toLowerCase())).map(name=><button role="option" aria-selected={selected.includes(name)} key={name} onClick={()=>{setSegmentsList(selected.includes(name)?selected.filter(n=>n!==name):[...selected,name]);setSegmentQuery("");}}><span aria-hidden>{selected.includes(name)?"☑":"☐"}</span>{name}</button>)}{!names.some(n=>n.toLowerCase().includes(segmentQuery.toLowerCase()))&&<p>No matching segments.</p>}</div>}{selected.length>1&&draft.config?.audienceSegmentOperator==="OR"&&<div className={styles.narrow}><MessageField label="Match selected segments"><select value={String(draft.config?.audienceSegmentOperator??"AND")} onChange={e=>set({audienceSegmentOperator:e.target.value})}><option value="AND">All selected segments (AND)</option><option value="OR">Any selected segment (OR)</option></select></MessageField></div>}
    <div className={styles.divider}/><h3>Additional Filters</h3>{groups.filter(group=>!group.exclude).length>1&&<MessageField label="Link filter groups"><select value={String(draft.config?.audienceGroupOperator??"AND")} onChange={e=>set({audienceGroupOperator:e.target.value})}><option>AND</option><option>OR</option></select></MessageField>}{groups.map((group,index)=><section className={styles.group} aria-label={group.exclude?"Exclusion group":"Filter group"} key={group.id} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!dragged||dragged===group.id)return;const next=groups.filter(g=>g.id!==dragged),item=groups.find(g=>g.id===dragged);if(item){next.splice(index,0,item);saveGroups(next);}setDragged(null);}}><div className={styles.groupHead}><span draggable aria-label="Drag filter group" title="Drag to reorder groups" onDragStart={()=>setDragged(group.id)} onDragEnd={()=>setDragged(null)}>⠿</span><input aria-label="Filter group title" value={group.name??(group.exclude?"Exclusion group":"Filter group")} onChange={e=>patchGroup(group.id,{name:e.target.value})}/><button className={styles.link} aria-label="Move group up" disabled={index===0} onClick={()=>{const next=[...groups];[next[index-1],next[index]]=[next[index],next[index-1]];saveGroups(next);}}>↑</button><button className={styles.link} aria-label="Move group down" disabled={index===groups.length-1} onClick={()=>{const next=[...groups];[next[index],next[index+1]]=[next[index+1],next[index]];saveGroups(next);}}>↓</button><select aria-label="Filter group operator" value={group.operator} onChange={e=>patchGroup(group.id,{operator:e.target.value as "AND"|"OR"})}><option>OR</option><option>AND</option></select></div><div className={styles.groupBody}>{group.rules.map(rule=><div key={rule.id} className={styles.rule}><AudienceRuleEditor rule={rule} capabilities={capabilities} workspaceId={workspaceId} change={patch=>patchRule(group,rule.id,patch)}/><button className={styles.link} onClick={()=>patchGroup(group.id,{rules:group.rules.filter(r=>r.id!==rule.id)})}>Remove filter</button></div>)}<div className={styles.buttonRow}><FilterCatalog segments={names} events={capabilities?.events??(workspaceId==="local"?events:[])} attributes={capabilities?.attributes??[]} capabilities={capabilities} select={field=>patchGroup(group.id,{rules:[...group.rules,createAudienceRule(field)]})}/><button className={styles.close} aria-label="Remove filter group" disabled={!storedGroups.length} onClick={()=>saveGroups(groups.filter(g=>g.id!==group.id))}>×</button></div></div></section>)}<div className={styles.buttonRow}>{[false,true].map(exclude=><button key={String(exclude)} className={styles.link} onClick={()=>saveGroups([...storedGroups,{id:crypto.randomUUID(),operator:"OR",name:exclude?"Exclusion group":"Filter group",exclude,rules:[]}])}>＋ Add {exclude?"exclusion":"filter"} group</button>)}</div>
    <div className={styles.divider}/><h3>Audience Summary</h3><p>{selected.length?selected.join(` ${String(draft.config?.audienceSegmentOperator??"AND")} `):"No segments selected"} · {groups.reduce((n,g)=>n+g.rules.length,0)} filters</p><h3>User Lookup</h3><p>Check if a user matches the segment, filter, and app criteria.</p><button className={controls.button} onClick={()=>setLookupOpen(true)}>Lookup User</button>
    <div className={styles.divider}/><div className={styles.fields}><MessageField label="Send to these users"><select value={draft.channel==="email"?campaignEmailSendMode(draft.config?.subscribeEligibility):String(draft.config?.subscribeEligibility??"subscribed")} onChange={e=>set({subscribeEligibility:e.target.value})}><option value="subscribed">users who are subscribed or opted in</option><option value="opted-in">users who are opted in</option>{draft.channel==="email"?<option value={includeUnsubscribedEmail}>all users, including unsubscribed users</option>:<option value="all">all eligible users (excludes global unsubscribes)</option>}</select></MessageField>{["email","sms","line"].includes(draft.channel)&&<SubscriptionGroupField draft={draft} update={update} channel={({email:"Email",sms:"SMS",line:"LINE"} as Record<string,string>)[draft.channel]}/>}</div><label className={styles.choice}><input type="checkbox" checked={draft.config?.limitVolume===true} onChange={e=>set({limitVolume:e.target.checked})}/>Limit the number of people who will receive this Campaign</label>{draft.config?.limitVolume===true&&<div className={styles.narrow}><MessageField label="Maximum users"><input type="number" min={1} value={Number(draft.config?.maxUsers??100)} onChange={e=>set({maxUsers:Number(e.target.value)})}/></MessageField></div>}<label className={styles.choice}><input type="checkbox" checked={draft.config?.rateLimitEnabled===true} onChange={e=>set({rateLimitEnabled:e.target.checked})}/>Limit the rate at which this Campaign sends</label>{draft.config?.rateLimitEnabled===true&&<div className={styles.narrow}><MessageField label="Messages per minute"><input type="number" min={1} value={Number(draft.config?.rateLimit??100)} onChange={e=>set({rateLimit:Number(e.target.value)})}/></MessageField></div>}</section>
    <section className={styles.card}>
    <div className={styles.toolbar}>
      <h2>A/B Testing</h2>
      <label className={styles.choice}><input type="checkbox" checked={optimizing||winning}
        disabled={launchLocked || !optimizing&&!winning&&optimizationIssues.length>0}
        onChange={e=>set({optimizationMode:e.target.checked?(repeats?campaignOptimizationMode:winningVariantMode):"manual",
          ...(e.target.checked&&repeats&&!draft.config?.optimizationStopPolicy?{optimizationStopPolicy:"confidence"}:{}),brazeAIOptimization:false})}/>
        {repeats?"Optimize for conversions":"Automatically send the winning variant"}
      </label>
    </div>
    {optimizationIssues.length>0?<div className={controls.notice}>{optimizationIssues[0]} {variants.length<2&&<button className={styles.link} onClick={compose}>Compose messages</button>}</div>
      :repeats?<p>Use mature primary conversions to adjust allocations on a 12-hour review cycle. Each active variant needs at least {campaignOptimizationMinimum} sends. The control group keeps its assigned share.</p>
      :null}
    {optimizing&&<MessageField label="When to stop optimizing"><select value={campaignOptimizationStopPolicy(draft)} disabled={launchLocked} onChange={event=>set({optimizationStopPolicy:event.target.value})}>
      <option value="confidence">Send the winner after 95% confidence</option><option value="continuous">Keep optimizing</option>
    </select></MessageField>}
    {winning&&<fieldset className={styles.fields} disabled={launchLocked}>
      <MessageField label="Optimization event"><select value={experiment.metric} onChange={event=>{
        const metric=event.target.value as ExperimentMetric;
        set({winningVariant:{...experiment,metric,hours:metric==="conversion"?24:4}});
      }}>{winningVariantMetrics(draft).map(metric=><option value={metric} key={metric}>{({opened:"Unique opens",clicked:"Unique clicks",conversion:"Primary conversion"})[metric]}</option>)}</select></MessageField>
      <MessageField label="Experiment duration (hours)"><input type="number" min={1} max={720} list="winning-variant-hours" value={experiment.hours} onChange={event=>set({winningVariant:{...experiment,hours:Number(event.target.value)}})}/><datalist id="winning-variant-hours"><option value="4"/><option value="24"/><option value="72"/></datalist></MessageField>
      <MessageField label="Treatment audience in initial test (%)"><input type="number" min={1} max={99} value={experiment.samplePercent} onChange={event=>set({winningVariant:{...experiment,samplePercent:Number(event.target.value)}})}/></MessageField>
      <MessageField label="Without a significant winner"><select value={experiment.fallback} onChange={event=>set({winningVariant:{...experiment,fallback:event.target.value}})}><option value="send-best">Send the best observed variant</option><option value="pause">Pause the remaining send</option></select></MessageField>
    </fieldset>}
    <p>{optimizing?"Set starting allocations for the variants and control group.":"Set your own variant split and control group."}</p><div className={styles.allocation}><div><MessageField label="% Control Group"><input type="number" min={0} max={100} step={0.1} value={split.control} onChange={e=>{const control=Number(e.target.value),remaining=100-control,totalWeights=split.weights.reduce((a,b)=>a+b,0);set({controlGroup:control,variantSplits:split.weights.map(w=>totalWeights?w/totalWeights*remaining:remaining/variants.length)});}}/></MessageField></div>{variants.map((v,i)=><div key={v.id}><MessageField label={`% ${v.name}`}><input type="number" min={0} max={100} step={0.1} value={Number(split.weights[i].toFixed(4))} onChange={e=>set({variantSplits:split.weights.map((w,j)=>i===j?Number(e.target.value):w)})}/></MessageField></div>)}</div><p role="status" className={Math.abs(total-100)>.01?styles.validation:styles.info}>Total: {total.toFixed(2)}%</p><div className={styles.buttonRow}><button className={styles.link} onClick={()=>set({controlGroup:0,variantSplits:variants.map(()=>100/variants.length)})}>Remove Control Group</button><button className={styles.link} onClick={()=>set({variantSplits:variants.map(()=>(100-split.control)/variants.length)})}>Distribute Variants Evenly</button></div></section>
    <WorkspacePolicySummary section="suppression"/><CampaignAudienceStatistics draft={draft}/>
    {lookupOpen&&<FormModal title="User Lookup" close={()=>setLookupOpen(false)}><h3>Check if a user matches the segment, filter, and app criteria</h3><form onSubmit={e=>{e.preventDefault();void runLookup();}}><div className={styles.lookup}><input autoComplete="off" aria-label="Search by External User ID or Braze ID" placeholder="Search by External User ID or Braze ID" value={lookup} onChange={e=>{setLookup(e.target.value);setLookupResult(null);}}/><button className={controls.button} type="submit" disabled={!lookup.trim()||lookupBusy}>{lookupBusy?"Searching…":"Search"}</button></div></form>{lookupResult&&<div role="status" className={controls.notice}>{!lookupResult.exists?"User not found.":lookupResult.eligible?"User matches and is eligible for this Campaign.":`User is not eligible: ${lookupResult.reasons.join("; ")}`}</div>}{lookupError&&<p className={styles.validation} role="alert">{lookupError}</p>}</FormModal>}
  </div>;
}

export function WorkspacePolicySummary({section="all"}:{section?:"all"|"frequency"|"suppression"}) {
  const workspaceId=useFrequencyWorkspace();
  const [suppression,setSuppression]=useState<Resource[]|null>(null),[error,setError]=useState("");
  useEffect(()=>{if(section==="frequency")return;const controller=new AbortController();fetch("/api/resources/suppression-lists",{signal:controller.signal}).then(async response=>{const result=await response.json();if(!response.ok)throw new Error(result.error??"Could not load suppression lists.");setSuppression(result.data??[]);}).catch(failure=>{if(!controller.signal.aborted)setError(failure.message);});return()=>controller.abort();},[section]);
  if(section==="frequency")return <FrequencyCappingSummary workspaceId={workspaceId}/>;
  return <section className={styles.card}><h2>Suppression Lists</h2>{suppression?<>{suppression.length?<><p>{suppression.length} workspace suppression {suppression.length===1?"entry applies":"entries apply"} to this Campaign.</p><ul>{suppression.map(row=><li key={row.id}>{row.name}</li>)}</ul></>:<p>There are no suppression lists applied.</p>}<p>To manage suppression for this Campaign, visit <PolicyLink page="suppression-lists">Suppression Lists</PolicyLink>.</p></>:<p>Loading suppression lists…</p>}{section!=="suppression"&&<FrequencyCappingSummary workspaceId={workspaceId}/>} {error&&<p role="alert" className={styles.validation}>{error}</p>}</section>;
}

export type ReachState = "pending" | "calculating" | "failed" | number;
export function CampaignAudienceStatistics({draft,onReach}:{draft:MessageDraft;onReach?:(state:ReachState)=>void}) {
  const [estimate,setEstimate]=useState<AudienceStatistics|null>(null),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[additional,setAdditional]=useState(false),[queueOpen,setQueueOpen]=useState(false);
  const [queue,setQueue]=useState<AudienceCalculation[]>([]),[history,setHistory]=useState<AudienceCalculation[]>([]),[active,setActive]=useState<AudienceCalculation|null>(null);
  const force=useRef(false),signature=audienceCalculationSignature(draft);
  const queueURL=`/api/campaigns/audience-calculations?${draft.id?`campaignId=${encodeURIComponent(draft.id)}`:`workspaceId=${encodeURIComponent(String(draft.config?.workspaceId??'local'))}`}`;
  const loadQueue=async(signal?:AbortSignal)=>{const response=await fetch(queueURL,{signal}),payload=await response.json();if(!response.ok)throw new Error(payload.error??'Could not load calculation queue.');setQueue(payload.queue??[]);setHistory(payload.history??[]);};
  useEffect(()=>{
    const controller=new AbortController();
    onReach?.("pending");
    setEstimate(null);setError('');setActive(null);
    const timer=setTimeout(async()=>{
      setBusy(true);onReach?.("calculating");
      try{
        const shouldForce=force.current;force.current=false;
        const response=await fetch('/api/campaigns/audience-calculations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({campaign:audienceCalculationSnapshot(draft),force:shouldForce}),signal:controller.signal}),payload=await response.json();if(!response.ok)throw new Error(payload.error??'Could not request audience statistics.');
        let calculation=payload.calculation as AudienceCalculation;
        while(!controller.signal.aborted){
          setActive(calculation);
          if(calculation.status==='Completed'){
            if(!calculation.result || !Number.isFinite(calculation.result.reachable)) throw new Error("Reachable audience unavailable.");
            setEstimate(calculation.result);
            onReach?.(calculation.result.reachable);
            break;
          }
          if(calculation.status==='Failed'||calculation.status==='Cancelled')throw new Error(calculation.error??`Calculation ${calculation.status.toLowerCase()}.`);
          await new Promise<void>(resolve=>setTimeout(resolve,300));if(controller.signal.aborted)return;
          const poll=await fetch(`/api/campaigns/audience-calculations?id=${encodeURIComponent(calculation.id)}`,{signal:controller.signal}),next=await poll.json();if(!poll.ok)throw new Error(next.error??'Could not load calculation status.');calculation=next.calculation;
        }
        await loadQueue(controller.signal).catch(cause=>{if(!controller.signal.aborted)setError(cause.message);});
      }catch(cause){if(!controller.signal.aborted){
        onReach?.("failed");
        setError(cause instanceof Error?cause.message:'Could not calculate audience.');
      }}
      finally{if(!controller.signal.aborted)setBusy(false);}
    },180);
    return()=>{clearTimeout(timer);controller.abort();};
  },[signature,refresh,onReach]);
  useEffect(()=>{
    if(!queueOpen)return;const controller=new AbortController();
    const poll=()=>{void loadQueue(controller.signal).catch(cause=>{if(!controller.signal.aborted)setError(cause.message);});};poll();const interval=setInterval(poll,1500);return()=>{controller.abort();clearInterval(interval);};
  },[queueOpen,queueURL]);
  const cancel=async(id:string)=>{try{const response=await fetch('/api/campaigns/audience-calculations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'cancel',id})}),payload=await response.json();if(!response.ok)throw new Error(payload.error);await loadQueue();}catch(cause){setError(cause instanceof Error?cause.message:'Could not cancel calculation.');}};
  const percentage=estimate?.total?estimate.matching/estimate.total*100:0;
  const breakdown=estimate?.channelBreakdown?.length?estimate.channelBreakdown:[{channel:draft.channel,reachable:estimate?.reachable??0,ltv:estimate?.ltv}];
  return <section className={styles.card}><h2>Total Population</h2><div className={styles.population}>
    <div className={styles.exact}><b>Exact users</b><strong>{estimate?estimate.matching.toLocaleString():busy?'Calculating…':'—'}</strong><span><b>{estimate?percentage.toFixed(2)+'%':'—'}</b> of total users</span><progress aria-label="Percent of total users" max={100} value={estimate?percentage:undefined}/><small>Last calculated: {estimate?.calculatedAt?new Date(estimate.calculatedAt).toLocaleString():'Not calculated'}</small><button className={styles.link} disabled={busy} onClick={()=>{force.current=true;setRefresh(n=>n+1);}}>↻ Refresh exact statistics</button><button className={styles.link} onClick={()=>setQueueOpen(true)}>☷ View calculation queue</button>{busy&&active&&<small role="status">{active.status} · {active.progress}%</small>}</div>
    <div><h4>Channel breakdown</h4><table className={styles.table}><thead><tr><th/>{breakdown.map(row=><th key={row.channel}>{campaignChannelNames[row.channel]??row.channel}</th>)}</tr></thead><tbody><tr><td>Reachable Users</td>{breakdown.map(row=><td key={row.channel}>{estimate?row.reachable.toLocaleString():'—'}</td>)}</tr>{additional&&<><tr><td>% of Workspace</td>{breakdown.map(row=><td key={row.channel}>{estimate?.total?`${(row.reachable/estimate.total*100).toFixed(2)}%`:'—'}</td>)}</tr><tr><td>LTV <span title="Tracked lifetime purchase value for matching users">ⓘ</span></td>{breakdown.map(row=><td key={row.channel}>{row.ltv==null?'—':`${row.ltv.toLocaleString()}${estimate?.ltvCurrency?` ${estimate.ltvCurrency}`:''}`}</td>)}</tr></>}</tbody></table><button className={styles.link} aria-expanded={additional} onClick={()=>setAdditional(!additional)}>{additional?'⊖ Hide':'⊕ Show'} Additional Statistics</button></div>
    </div>{error&&<p className={styles.validation} role="alert">{error}</p>}
    {queueOpen&&<FormModal title="Calculation Queue" close={()=>setQueueOpen(false)} wide><p>View all calculations currently ahead of yours in the queue. Processing speed may be slower if multiple calculations are running for the same workspace.</p><div className={styles.tableScroll}><table className={styles.table}><thead><tr>{['Name','Type','Progress','Estimated time left','Initiator',''].map((heading,i)=><th key={i}>{heading}</th>)}</tr></thead><tbody>{queue.map(item=><tr key={item.id}><td>{item.name}</td><td>{item.type}</td><td>{item.status} · {item.progress}%</td><td>{item.estimatedSecondsLeft==null?'—':`${item.estimatedSecondsLeft}s`}</td><td>{item.initiator}</td><td><button className={styles.link} onClick={()=>void cancel(item.id)}>Cancel</button></td></tr>)}{!queue.length&&<tr><td colSpan={6}>No calculations are waiting.</td></tr>}</tbody></table></div><details><summary>Calculation history</summary><div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Name</th><th>Requested</th><th>Status</th><th>Exact users</th></tr></thead><tbody>{history.filter(item=>!['Queued','Running'].includes(item.status)).map(item=><tr key={item.id}><td>{item.name}</td><td>{new Date(item.requestedAt).toLocaleString()}</td><td title={item.error}>{item.status}</td><td>{item.result?.matching.toLocaleString()??'—'}</td></tr>)}</tbody></table></div></details><div className={styles.modalActions}><button className={controls.button} onClick={()=>setQueueOpen(false)}>Done</button></div></FormModal>}
  </section>;
}
