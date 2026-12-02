import 'server-only';
import {createHash} from 'node:crypto';
import {getCampaign,getResource,listCampaigns,listResources,type CampaignRecord,type ResourceRecord} from './braze-store';
import {campaignVariants,variantDraft,type MessageDraft} from './campaign-shared';
import {isCanvasGraph,type CanvasNode} from './canvas-model';
import {defaultGoCreative,type GoCreativeOrigin} from './decisioning-creatives';
import {escapeHtml} from './email-editor-model';
import {MLRuntimeError,mlWorkspace} from './ml-common';

type SourceType=GoCreativeOrigin['type'];
type SourceIdentity=Omit<GoCreativeOrigin,'revision'>;
type Snapshot={source:GoCreativeOrigin;subject:string;body:string};
const sourceTypes:SourceType[]=['template','campaign','canvas'];
const limit=150;
const sourceWorkspace=(row:ResourceRecord)=>String(row.data.workspaceId??'local');
const campaignWorkspace=(row:CampaignRecord)=>String(row.config.workspaceId??'local');

function sourceType(value:string|null){
 if(value===null)return null;
 if(!sourceTypes.includes(value as SourceType))throw new MLRuntimeError('Choose an email template, Campaign, or Canvas message.');
 return value as SourceType;
}

function snapshot(identity:SourceIdentity,subject:unknown,raw:unknown,editorMode:unknown,editedAt:string):Snapshot|null{
 if(typeof raw!=='string'||!raw.trim()||raw.length>50000)return null;
 const body=editorMode==='plain'?`<pre>${escapeHtml(raw)}</pre>`:raw;
 if(body.length>50000||typeof subject==='string'&&subject.length>2048)return null;
 const label=identity.label.slice(0,600),text=typeof subject==='string'?subject:'';
 const revision=createHash('sha256').update(JSON.stringify([label,editedAt,text,body])).digest('hex');
 return {source:{...identity,label,revision},subject:text,body};
}

function fromTemplate(row:ResourceRecord):Snapshot|null{
 if(row.type!=='email-templates'||row.status==='Archived')return null;
 const config=row.data.config as Record<string,unknown>|undefined;
 return snapshot({type:'template',id:row.id,label:row.name},row.data.subject,row.data.body,row.data.emailEditorMode??config?.emailEditorMode,row.updatedAt);
}

function fromMessage(message:MessageDraft,base:SourceIdentity,editedAt:string,index:number):Snapshot|null{
 if(message.channel!=='email'||message.config?.decisioning)return null;
 const variants=campaignVariants(message);
 if(index<0||index>=variants.length||index>=32)return null;
 const draft=variantDraft(message,index);
 const label=variants.length>1?`${base.label} · ${variants[index].name}`:base.label;
 return snapshot({...base,label,variantIndex:index},draft.subject,draft.body,draft.config?.emailEditorMode,editedAt);
}

function fromCampaign(campaign:CampaignRecord,index:number):Snapshot|null{
 if(campaign.status==='Archived')return null;
 return fromMessage(campaign,{type:'campaign',id:campaign.id,label:campaign.name},campaign.edited,index);
}

function canvasMessage(row:ResourceRecord,node:CanvasNode):{message:MessageDraft;editedAt:string}|null{
 if(node.kind!=='message'||node.config?.channel!=='email')return null;
 const linked=node.config.linkedCampaignId?getCampaign(node.config.linkedCampaignId):null;
 if(node.config.linkedCampaignId&&(!linked||linked.status==='Archived'||campaignWorkspace(linked)!==sourceWorkspace(row)||linked.channel!=='email'))return null;
 const message={channel:'email',subject:linked?.subject??node.config.subject,body:linked?.body??node.config.message,config:{...node.config,...linked?.config}};
 return {message,editedAt:linked?`${row.updatedAt}:${linked.edited}`:row.updatedAt};
}

function fromCanvas(row:ResourceRecord,node:CanvasNode,index:number){
 const candidate=canvasMessage(row,node);
 return candidate?fromMessage(candidate.message,{type:'canvas',id:row.id,stepId:node.id,label:`${row.name} · ${node.label}`},candidate.editedAt,index):null;
}

function listSources(workspaceId:string,type:SourceType|null,query:string){
 const sources:GoCreativeOrigin[]=[];
 const include=(candidate:Snapshot|null)=>{
  if(candidate&&candidate.source.label.toLowerCase().includes(query)&&sources.length<limit)sources.push(candidate.source);
 };
 if(type===null||type==='template'){
  for(const row of listResources('email-templates',query)){
   if(sourceWorkspace(row)===workspaceId)include(fromTemplate(row));
   if(sources.length===limit)break;
  }
 }
 if((type===null||type==='campaign')&&sources.length<limit){
  for(const row of listCampaigns({workspaceId,limit:1000}).data){
   if(row.channel!=='email')continue;
   for(let index=0;index<Math.min(32,campaignVariants(row).length)&&sources.length<limit;index++)include(fromCampaign(row,index));
   if(sources.length===limit)break;
  }
 }
 if((type===null||type==='canvas')&&sources.length<limit){
  for(const row of listResources('canvas')){
   if(sourceWorkspace(row)!==workspaceId||row.status==='Archived'||!isCanvasGraph(row.data))continue;
   for(const node of row.data.nodes){
    const candidate=canvasMessage(row,node);
    if(!candidate)continue;
    for(let index=0;index<Math.min(32,campaignVariants(candidate.message).length)&&sources.length<limit;index++){
     include(fromMessage(candidate.message,{type:'canvas',id:row.id,stepId:node.id,label:`${row.name} · ${node.label}`},candidate.editedAt,index));
    }
    if(sources.length===limit)break;
   }
   if(sources.length===limit)break;
  }
 }
 return {sources};
}

export function decisioningCreativeSources(params:URLSearchParams){
 const workspaceId=mlWorkspace(params.get('workspaceId'));
 const type=sourceType(params.get('type'));
 const id=params.get('id');
 if(!id){
  const query=(params.get('q')??'').trim().toLowerCase();
  if(query.length>150)throw new MLRuntimeError('Search terms must be at most 150 characters.');
  return listSources(workspaceId,type,query);
 }
 const stepId=params.get('stepId');
 const requestedIndex=params.get('variantIndex')??'0';
 if(!type||id.length>200||(stepId?.length??0)>200||!/^(?:[0-9]|[12][0-9]|3[01])$/.test(requestedIndex))throw new MLRuntimeError('Choose a valid source and email variant.');
 const index=Number(requestedIndex);
 let result:Snapshot|null=null;
 if(type==='campaign'){
  const campaign=getCampaign(id);
  if(campaign&&campaignWorkspace(campaign)===workspaceId)result=fromCampaign(campaign,index);
 }else{
  const row=getResource(id);
  if(row&&sourceWorkspace(row)===workspaceId&&row.status!=='Archived'){
   if(type==='template'&&index===0)result=fromTemplate(row);
   if(type==='canvas'&&row.type==='canvas'&&isCanvasGraph(row.data)){
    const node=row.data.nodes.find(node=>node.id===stepId);
    if(node)result=fromCanvas(row,node,index);
   }
  }
 }
 if(!result)throw new MLRuntimeError('No available email content was found for this source in your workspace.',404);
 const revision=params.get('revision');
 if(revision&&revision!==result.source.revision)throw new MLRuntimeError('This source changed. Search again before importing.',409);
 return {creative:{...defaultGoCreative(),name:result.source.label.slice(0,150),...result}};
}
