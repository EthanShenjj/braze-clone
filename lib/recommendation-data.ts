import type {DatabaseSync} from 'node:sqlite';
import {ML_MAX_EVENTS,ML_MAX_USERS,MLRuntimeError} from './ml-common';
import {selectCatalogRows,type CatalogFilter} from './catalog-model';
import {eligibleCatalogItem,realCatalogRecord as real} from './catalog-eligibility';
import {calendarMonths,validateBuild,type RecommendationConfig,type RecommendationEvent} from './recommendation-model';

export const resourceScope="COALESCE(json_extract(data_json,'$.workspaceId'),'local')=?";
export const recommendationEventTime="COALESCE(json_extract(data_json,'$.occurredAt'),json_extract(data_json,'$.createdAt'),json_extract(data_json,'$.timestamp'),json_extract(data_json,'$.time'))";
export const recommendationCustomEvent="COALESCE(json_extract(data_json,'$.source'),json_extract(data_json,'$.eventType'),CASE WHEN json_extract(data_json,'$.productId') IS NOT NULL THEN 'purchase' WHEN name='ecommerce.order_placed' THEN 'order' ELSE 'custom' END)";
export function customEventSuggestions(db:DatabaseSync,workspaceId:string){
  // The index supplies a bounded window before profile joins and full provenance checks.
  const rows=db.prepare(`WITH recent AS MATERIALIZED (
      SELECT name,data_json FROM resources INDEXED BY recommendation_event_picker
      WHERE type='user-events' AND ${recommendationCustomEvent}='custom' AND ${resourceScope}
      AND ${recommendationEventTime}<=? ORDER BY ${recommendationEventTime} DESC LIMIT 256
    ) SELECT recent.name,recent.data_json,u.attributes_json FROM recent
      JOIN users u ON u.id=json_extract(recent.data_json,'$.userId')
      WHERE COALESCE(json_extract(u.attributes_json,'$.workspaceId'),json_extract(u.attributes_json,'$.workspace_id'),'local')=?`).all(workspaceId,new Date().toISOString(),workspaceId);
  const names=new Set<string>();
  for(const row of rows){
    const event=JSON.parse(String(row.data_json)),profile=JSON.parse(String(row.attributes_json));
    const time=Date.parse(event.occurredAt??event.createdAt??event.timestamp??event.time);
    if(!event.message&&real(event)&&real(profile)&&Number.isFinite(time)&&time<=Date.now())names.add(String(row.name));
  }
  return [...names].sort();
}
const userScope="COALESCE(json_extract(attributes_json,'$.workspaceId'),json_extract(attributes_json,'$.workspace_id'),'local')=?";
type Item={id:string;name:string;fields:Record<string,unknown>};
type Selection={filters:CatalogFilter[];randomSort:boolean;sortField:string;sortDirection:string;resultLimit:number};
export function scopedProfile(db:DatabaseSync,workspaceId:string,id:string){
  const row=db.prepare('SELECT * FROM users WHERE id=? AND '+userScope).get(id,workspaceId);
  if(!row)throw new MLRuntimeError('User not found in this workspace.',404);
  const attrs=JSON.parse(String(row.attributes_json));if(!real(attrs))throw new MLRuntimeError('A real workspace user is required.',400);
  return{...attrs,user_id:id,first_name:row.first_name,country:row.country,email:row.email} as Record<string,unknown>;
}
export function catalogData(db:DatabaseSync,d:RecommendationConfig,profile?:Record<string,unknown>){
  const catalog=db.prepare("SELECT data_json FROM resources WHERE type='catalogs' AND id=? AND status<>'Archived' AND "+resourceScope).get(d.catalogId,d.workspaceId);
  if(!catalog)throw new MLRuntimeError('Catalog not found in this workspace.',404);
  const meta=JSON.parse(String(catalog.data_json));
  if(!real(meta))throw new MLRuntimeError('Choose a real workspace catalog.');
  let selection:Selection|null=null;
  let dynamic=false;
  if(d.selectionName){
    const row=db.prepare('SELECT * FROM catalog_selections WHERE catalog_id=? AND name=?').get(d.catalogId,d.selectionName);
    if(!row)throw new MLRuntimeError('The selected catalog Selection no longer exists.',409);
    selection={filters:JSON.parse(String(row.filters_json)),randomSort:Boolean(row.random_sort),sortField:String(row.sort_field),sortDirection:String(row.sort_direction),resultLimit:Number(row.result_limit)};
    dynamic=selection.filters.some(filter=>/{{|{%/.test(filter.value));
    if(dynamic&&d.recommendationType==='personalized')throw new MLRuntimeError('Dynamic Liquid Selection filters are unsupported for AI Personalized.');
    if(dynamic&&!profile)selection=null;
  }
  const rows=db.prepare('SELECT id,name,fields_json FROM catalog_items WHERE catalog_id=? ORDER BY id LIMIT 25001').all(d.catalogId);
  if(rows.length>25000)throw new MLRuntimeError('The local engine supports up to 25,000 catalog items.');
  const items:Item[]=[];
  for(const row of rows){
    const fields=JSON.parse(String(row.fields_json));
    if(!eligibleCatalogItem(meta,fields))continue;
    items.push({id:String(row.id),name:String(row.name),fields});
  }
  return selection?selectCatalogRows(items,selection,dynamic?profile:undefined,d.catalogId+':'+d.selectionName):items;
}
export function extractItems(name:string,record:Record<string,unknown>,config:RecommendationConfig):string[]{
  const source=record.source??record.eventType??(record.productId!=null?'purchase':name==='ecommerce.order_placed'?'order':'custom');
  const props=(record.properties??{}) as Record<string,unknown>;
  let path=config.propertyName.replace(/^properties\./,'');
  if(config.trackingType==='purchase_object'){
    if(source!=='purchase'||record.productId==null)return[];
    if(['product_id','productId'].includes(config.propertyName))return[String(record.productId)];
  }else if(config.trackingType==='order_placed'){
    if(source!=='order'||name!=='ecommerce.order_placed')return[];
    if(!path.includes('[]')&&!path.startsWith('products.'))path='products[].'+path;
  }else if(config.trackingType!=='custom_event'||source!=='custom'||name!==config.eventName)return[];
  const walk=(node:unknown,parts:string[]):unknown[]=>{
    if(!parts.length)return Array.isArray(node)?node:[node];
    if(!node||typeof node!=='object')return[];
    const [part,...rest]=parts,key=part.replace(/\[\]$/,'');
    if(!Object.hasOwn(node,key))return[];
    const root=(node as Record<string,unknown>)[key];
    if(Array.isArray(root))return root.flatMap(child=>walk(child,rest));
    return part.endsWith('[]')?[]:walk(root,rest);
  };
  return [...new Set(walk(props,path.split('.')).filter(v=>typeof v==='string'&&v.length>0||typeof v==='number'&&Number.isFinite(v)).map(String))];
}
export function interactionHistory(db:DatabaseSync,d:RecommendationConfig,at:string,userId?:string,allTime=false){
  const users=db.prepare('SELECT id,attributes_json FROM users WHERE '+userScope+(userId?' AND id=?':'')+' ORDER BY id LIMIT ?').all(d.workspaceId,...(userId?[userId]:[]),ML_MAX_USERS+1);
  if(users.length>ML_MAX_USERS)throw new MLRuntimeError('Workspace user limit exceeded.');
  const born=new Map<string,number>();
  for(const row of users){const attrs=JSON.parse(String(row.attributes_json));if(!real(attrs))continue;const created=Date.parse(attrs.created_at??attrs.createdAt);if(created>Date.parse(at))continue;born.set(String(row.id),Number.isFinite(created)?created:-Infinity);}
  const rows=db.prepare("SELECT name,data_json FROM resources WHERE type='user-events' AND "+resourceScope+(userId?" AND json_extract(data_json,'$.userId')=?":'')+' LIMIT ?').all(d.workspaceId,...(userId?[userId]:[]),ML_MAX_EVENTS+1);
  if(rows.length>ML_MAX_EVENTS)throw new MLRuntimeError('Workspace event limit exceeded.');
  const events:RecommendationEvent[]=[],cutoff=Date.parse(at),start=allTime?-Infinity:Date.parse(calendarMonths(at,-6));
  for(const row of rows){
    const r=JSON.parse(String(row.data_json)),id=String(r.userId),time=Date.parse(r.occurredAt??r.createdAt??r.timestamp??r.time??'');
    if(!born.has(id)||!Number.isFinite(time)||time>cutoff||time<start||time<born.get(id)!||r.message||!real(r))continue;
    for(const itemId of extractItems(String(row.name),r,d))events.push({userId:id,itemId,at:new Date(time).toISOString()});
    if(events.length>ML_MAX_EVENTS)throw new MLRuntimeError('Mapped interaction limit exceeded.');
  }
  return{users:[...born.keys()],events};
}
export function trainingData(db:DatabaseSync,d:RecommendationConfig,at:string){
  validateBuild(d);const items=catalogData(db,d).map(item=>item.id),eligible=new Set(items);
  const recent=d.recommendationType==='most_recent',history=interactionHistory(db,d,at,undefined,recent||d.excludePriorInteractions);
  const matched=history.events.filter(event=>eligible.has(event.itemId)),start=calendarMonths(at,-6);
  const events=recent?matched:matched.filter(e=>e.at>=start);
  const priorToWindow=d.excludePriorInteractions?itemsByUser(matched.filter(e=>e.at<start)):undefined;
  return{items,users:history.users,events,priorToWindow,excluded:d.excludePriorInteractions?itemsByUser(matched):undefined};
}

function itemsByUser(events:RecommendationEvent[]){
  const byUser=new Map<string,Set<string>>();
  for(const e of events){const ids=byUser.get(e.userId)??new Set<string>();ids.add(e.itemId);byUser.set(e.userId,ids);}
  return Object.fromEntries([...byUser].map(([u,ids])=>[u,[...ids]]));
}
