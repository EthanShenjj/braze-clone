import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {decisioningActionChannelEligible,decisioningCampaignId,resolveDecisioningDestination} from './decisioning-dispatch';
import {canvasWorkspaceQuietHours,decisioningSegmentPredicate,messagePublicOrigin} from './braze-store';
import {recommendationLiquidObject,renderBrazeLiquid} from './email-liquid';
import {resolveRecommendationItems} from './recommendation-store';
import {resolveEligibleCatalogItem} from './catalog-eligibility';
import {isRealPredictiveRecord} from './predictive-data';
import {MLRuntimeError,ML_MAX_USERS,mlAtomic} from './ml-common';
import {armFor,profile,realProfile,profileScope,scope,version,type Agent,type DecisionRow} from './decisioning-store';
import type {DecisioningConfig,DecisioningAction} from './decisioning-model';
import {resolveGoActions} from './decisioning-creatives';
import {readWarehouseFeatures} from './decisioning-warehouse-data';
import {DAY,cohortFor,localClock,quiet,probabilities,scoreArm} from './decisioning-engine';

type Obj=Record<string,unknown>;
const obj=(v:unknown):Obj=>v&&typeof v==='object'&&!Array.isArray(v)?v as Obj:{};
type CreativeField='message'|'payload';
const automatedFlags=new Set(['seed','isseed','seedlist','ismachineopen','ismachine','unsubscribed','unsubscribe','isunsubscribe','machineclick','ismachineclick','isbotclick','preview','ispreview']);
const eventLabels=new Set(['alias','linkAlias','url','href','linkType','type','kind','mode','event','name','action']);
export function genuine(data:unknown,compiledField?:CreativeField):boolean{
 if(!data||typeof data!=='object')return true;
 const pending:object[]=[data];
 while(pending.length){
  const current=pending.pop()!,scalars:Obj={};
  for(const [key,value] of Object.entries(current)){
   // A native dispatch carries compiled content at the envelope root only. Identically
   // named fields inside first-party properties or tracking metadata retain provenance.
   if(current===data&&key===compiledField)continue;
   if(value&&typeof value==='object'){pending.push(value);continue;}
   scalars[key]=value;
   if(automatedFlags.has(key.replaceAll('_','').toLowerCase())&&[true,1,'true','1'].includes(value))return false;
   if(typeof value!=='string'||!eventLabels.has(key))continue;
   if(/unsubscrib|opt[-_ ]?out|preference.center|^test$|^demo$|^seed$|^synthetic$|^preview$/i.test(value))return false;
  }
  if(!isRealPredictiveRecord(scalars))return false;
 }
 return true;
}
function nativeCreativeField(type:string,data:Obj):CreativeField|undefined{
 return data.external!==true&&!data.sdkEvent&&['accepted','delivered','prepared','available'].includes(type)?'message':undefined;
}
export function metricKey(c:DecisioningConfig){
 const o=c.objective;return JSON.stringify([o.type,o.type==='click'?'':o.eventName,['numeric','revenue'].includes(o.type)?o.property:'',o.type==='revenue'?o.currency:'',o.horizonDays]);
}
export function audienceHash(db:DatabaseSync,ws:string,c:DecisioningConfig){
 if(c.mode==='demo')return JSON.stringify(['demo',c.randomPercent]);
 // Include nested Segment revisions so promoting an edited Segment starts a new comparison.
 const values:(string|number)[]=[];const predicate=decisioningSegmentPredicate(c.segmentId,values,ws);
 return createHash('sha256').update(JSON.stringify([c.segmentId,c.randomPercent,predicate,values])).digest('hex');
}
export function smsGroups(db:DatabaseSync,ws:string){
 return db.prepare("SELECT g.id,g.name FROM subscription_groups g WHERE g.status='Active' AND g.channel='SMS' AND COALESCE((SELECT json_extract(r.data_json,'$.workspaceId') FROM resources r WHERE r.type='subscription-group-metadata' AND json_extract(r.data_json,'$.groupId')=g.id LIMIT 1),'local')=? ORDER BY g.name").all(ws) as {id:string;name:string}[];
}
/** Validate published dependencies by identity, including empty-audience and indirect cycles. */
function validateAudienceGraph(db:DatabaseSync,ws:string,agentId:string,segmentId:string){
 const visiting=new Set([agentId]),complete=new Set<string>();
 function visit(reference:string,kind:'segments'|'ai-decisioning'){
  const row=db.prepare(`SELECT id,type,data_json FROM resources WHERE type=? AND ${scope}=? AND status<>'Archived' AND (id=? OR (type='segments' AND name=?)) ORDER BY (id=?) DESC LIMIT 1`).get(kind,ws,reference,reference,reference) as {id:string;data_json:string}|undefined;
  if(!row)return;
  if(visiting.has(row.id))throw new MLRuntimeError('The audience contains a circular Segment or Decisioning agent membership.');
  if(complete.has(row.id))return;
  if(visiting.size>64)throw new MLRuntimeError('Audience dependencies exceed the local depth limit.');
  visiting.add(row.id);const data=JSON.parse(row.data_json);
  if(kind==='ai-decisioning'){
   if(data.versionId){const config=version(db,data.versionId,row.id,ws).config;if(config.mode==='real')visit(config.segmentId,'segments');}
  }else{
   const rules=data.audienceGroups===undefined?data.filters??[]:(data.audienceGroups as {rules?:unknown[]}[]).flatMap(g=>g.rules??[]);
   for(const rule of rules){
    const field=String(rule.field??'');if(field.startsWith('segment:'))visit(field.slice(8),'segments');
    if(field==='membership:segment')visit(String(rule.params?.segmentId??''),'segments');
    if(field.replace(/[- ]/g,'_').toLowerCase()==='cohort:decisioning_studio_agent')visit(String(rule.params?.cohortId??''),'ai-decisioning');
   }
  }
  visiting.delete(row.id);complete.add(row.id);
 }
 visit(segmentId,'segments');
}
export function referenceIssues(db:DatabaseSync,ws:string,c:DecisioningConfig,agentId:string){
 if(c.mode==='demo')return [];
 const issues:string[]=[];
 try{validateAudienceGraph(db,ws,agentId,c.segmentId);}catch(error){issues.push((error as Error).message);}
 try{audienceHash(db,ws,c);}catch{issues.push('Choose an available Segment in this workspace with valid membership rules.');}
 if(c.actions.some(a=>a.channel==='sms'&&!a.destination&&!smsGroups(db,ws).some(g=>g.id===a.subscriptionGroupId)))issues.push('Choose an active SMS group from this workspace.');
 if(c.actions.some(a=>a.destination&&!resolveDecisioningDestination(ws,a)))issues.push('Choose an active API-triggered Campaign or Canvas destination for the action channel in this workspace.');
 if(c.actions.some(a=>a.itemId&&!resolveEligibleCatalogItem(db,ws,a.itemId)))issues.push('Choose an available item from a catalog in this workspace.');
 for(const f of c.features)if(f.source==='prediction'&&!db.prepare("SELECT 1 FROM predictive_models WHERE workspace_id=? AND id=? AND mode='full' AND status IN ('Active','Collecting','Training') AND generation_id IS NOT NULL").get(ws,f.predictionId))issues.push('Choose a published full prediction from this workspace.');
 return issues;
}
function audienceQuery(db:DatabaseSync,agent:Agent,c:DecisioningConfig){
 const ws=agent.data.workspaceId,values:(string|number)[]=[ws],segment=decisioningSegmentPredicate(c.segmentId,values,ws);
 values.push(ws,agent.id);
 return {sql:` FROM users u WHERE ${profileScope}=? AND ((${segment}) OR EXISTS(SELECT 1 FROM decisioning_members dm WHERE dm.workspace_id=? AND dm.agent_id=? AND dm.user_id=u.id))`,values};
}
export function isMember(db:DatabaseSync,agent:Agent,c:DecisioningConfig,userId:string){
 const query=audienceQuery(db,agent,c);return !!db.prepare('SELECT 1'+query.sql+' AND u.id=?').get(...query.values,userId);
}
function zone(attrs:Obj,c:DecisioningConfig){
 const value=attrs.timezone??attrs.time_zone;if(typeof value==='string'&&value){try{new Intl.DateTimeFormat('en-US',{timeZone:value});return value;}catch{}}
 return c.schedule.timeZone;
}
export function snapshotAudience(db:DatabaseSync,agent:Agent,c:DecisioningConfig,at:string){
 const q=audienceQuery(db,agent,c),users=db.prepare('SELECT u.id,u.attributes_json'+q.sql+' LIMIT ?').all(...q.values,ML_MAX_USERS+1) as {id:string;attributes_json:string}[];
 if(users.length>ML_MAX_USERS)throw new MLRuntimeError('The audience exceeds the local 25,000-user limit.');
 const members:{day:string;id:string;cohort:string}[]=[];
 const days=new Map<string,string>();
 for(const u of users){const attrs=JSON.parse(u.attributes_json);if(!realProfile(attrs))continue;
  const tz=zone(attrs,c);let day=days.get(tz);if(!day){day=localClock(at,tz).day;days.set(tz,day);}
  members.push({day,id:u.id,cohort:cohortFor(agent.comparisonEpoch!,u.id,c.randomPercent)});
 }
 // Targeting uses the latest observed membership, independent of the members' local dates.
 mlAtomic(db,()=>{
  const live=db.prepare("SELECT 1 FROM resources WHERE id=? AND status='Active' AND json_extract(data_json,'$.versionId')=?").get(agent.id,agent.versionId!);
  if(!live)return;
  const ids=JSON.stringify(members.map(m=>m.id)),ws=agent.data.workspaceId,epoch=agent.comparisonEpoch!;
  db.prepare('INSERT OR IGNORE INTO decisioning_audience_members SELECT ?,?,?,value FROM json_each(?)').run(ws,agent.id,epoch,ids);
  db.prepare('DELETE FROM decisioning_audience_members WHERE workspace_id=? AND agent_id=? AND epoch=? AND user_id NOT IN (SELECT value FROM json_each(?))').run(ws,agent.id,epoch,ids);
 });
 // Resolve membership without a writer lock, then fence and publish small batches.
 for(let start=0;start<members.length;start+=500)mlAtomic(db,()=>{
  const live=db.prepare("SELECT 1 FROM resources WHERE id=? AND status='Active' AND json_extract(data_json,'$.versionId')=?").get(agent.id,agent.versionId!);
  if(!live)return;
  const chunk=JSON.stringify(members.slice(start,start+500)),ws=agent.data.workspaceId,epoch=agent.comparisonEpoch!;
  db.prepare(`INSERT OR IGNORE INTO decisioning_daily(workspace_id,agent_id,epoch,day,user_id,cohort) SELECT ?,?,?,json_extract(value,'$.day'),json_extract(value,'$.id'),json_extract(value,'$.cohort') FROM json_each(?)`).run(ws,agent.id,epoch,chunk);
  db.prepare(`INSERT OR IGNORE INTO decisioning_metric_audience SELECT ?,?,?,?,json_extract(value,'$.day'),json_extract(value,'$.id'),json_extract(value,'$.cohort') FROM json_each(?)`).run(ws,agent.id,epoch,metricKey(c),chunk);
 });

}
function numericPath(attributes:Obj,path:string){let value:unknown=attributes;for(const key of path.split('.')){if(!Object.hasOwn(obj(value),key))return null;value=obj(value)[key];}return typeof value==='number'&&Number.isFinite(value)?value:null;}
function mailHistory(db:DatabaseSync,ws:string,userId:string,at:string){
 const rows=db.prepare(`SELECT event_type,data_json FROM message_events e WHERE user_id=? AND channel='email' AND created_at>=? AND created_at<? AND event_type IN ('opened','clicked','delivered','accepted') AND COALESCE(json_extract(e.data_json,'$.workspaceId'),(SELECT COALESCE(json_extract(config_json,'$.workspaceId'),'local') FROM campaigns c WHERE c.id=e.campaign_id))=? ORDER BY created_at DESC LIMIT 5001`).all(userId,new Date(Date.parse(at)-30*DAY).toISOString(),at,ws) as {event_type:string;data_json:string}[];
 if(rows.length>5000)throw new MLRuntimeError('The profile exceeds the 5,000-event mail history limit.');
 const counts={opened:0,clicked:0,delivered:0};
 for(const r of rows){const data=JSON.parse(r.data_json);if(genuine(data,nativeCreativeField(r.event_type,data)))counts[r.event_type==='accepted'?'delivered':r.event_type as keyof typeof counts]++;}
 return counts;
}
export function contextFor(db:DatabaseSync,agent:Agent,c:DecisioningConfig,user:NonNullable<ReturnType<typeof profile>>,at:string){
 const ws=agent.data.workspaceId,mail=mailHistory(db,ws,user.id,at),custom:Record<string,number|null>={};
 const warehouse=c.features.some(feature=>feature.source==='warehouse')?readWarehouseFeatures(db,ws,agent.id,user.id,c,at):{};
 for(const f of c.features){
  let value:unknown;
  if(f.source==='attribute')value=numericPath(user.attributes,f.path.replace(/^attributes\./,''));
  else if(f.source==='prediction')value=db.prepare("SELECT s.score FROM predictive_models m JOIN predictive_scores s ON m.id=s.model_id AND m.workspace_id=s.workspace_id AND m.generation_id=s.generation_id WHERE m.status IN ('Active','Training','Collecting') AND m.mode='full' AND m.workspace_id=? AND m.id=? AND s.user_id=? AND s.scored_at<=?").get(ws,f.predictionId,user.id,at)?.score;
  else if(f.source==='warehouse')value=warehouse[f.key];
  else value=db.prepare('SELECT value FROM decisioning_features WHERE workspace_id=? AND agent_id=? AND user_id=? AND feature_key=? AND updated_at<=?').get(ws,agent.id,user.id,f.key,at)?.value;
  custom[f.key]=typeof value==='number'&&Number.isFinite(value)?value:f.source==='prediction'?null:f.defaultValue;
 }
 return {mail,custom};
}
const scale=(v:number)=>Math.sign(v)*Math.log1p(Math.abs(v))/(1+Math.log1p(Math.abs(v)));
export function actionVector(action:DecisioningAction,ctx:ReturnType<typeof contextFor>,attributes:Obj,features:DecisioningConfig['features'],variables:Obj={},itemId=action.itemId){
 const lengths=[action.subject,action.body,action.ctaText,action.imageUrl].map(value=>scale((value.includes('{')?renderBrazeLiquid(value,attributes,{...variables,event_properties:{offer_id:action.offerId,item_id:itemId,item_reference:action.itemId}}):value).length));
 return [1,scale(ctx.mail.opened),scale(ctx.mail.clicked),scale(ctx.mail.delivered),...lengths,Math.sin(2*Math.PI*action.sendHour/24),Math.cos(2*Math.PI*action.sendHour/24),...features.map(f=>scale(ctx.custom[f.key]??f.defaultValue))];
}
export function timeSlot(at:string,tz:string,s:DecisioningConfig['schedule'],sendHour:number,workspaceQuiet?:{start:string;end:string;configured:boolean}){
 const clock=localClock(at,tz);if(!s.days.includes(clock.weekday)||!s.hours.includes(sendHour)||sendHour<clock.hour)return null;
 const windows=[[s.quietStart,s.quietEnd],...(workspaceQuiet?.configured?[[workspaceQuiet.start,workspaceQuiet.end]]:[])];
 function available(instant:string,local:ReturnType<typeof localClock>){
  if(local.hour!==sendHour)return null;
  const minute=Number(local.minute.slice(3));
  for(let next=minute;next<60;next++){
   const wall=local.minute.slice(0,3)+String(next).padStart(2,'0');if(windows.some(([start,end])=>quiet(wall,start,end)))continue;
   if(next===minute)return instant;
   const date=new Date(instant);date.setUTCSeconds(0,0);
   const result=new Date(date.getTime()+(next-minute)*60000).toISOString(),check=localClock(result,tz);
   if(check.day===local.day&&check.minute===wall)return result;
  }return null;
 }
 if(sendHour===clock.hour)return available(at,clock);
 // Walk actual instants, preserving skipped and repeated DST hours and fractional UTC offsets.
 const start=Date.parse(at)-Number(clock.minute.slice(3))*60000-new Date(at).getUTCSeconds()*1000-new Date(at).getUTCMilliseconds();
 for(let ms=start+1800000;ms<=start+25*3600000;ms+=1800000){
  const t=new Date(ms).toISOString(),local=localClock(t,tz);if(local.day!==clock.day)break;
  const slot=available(t,local);if(slot)return slot;
 }return null;
}
export function candidates(db:DatabaseSync,agent:Agent,c:DecisioningConfig,userId:string,at:string,ignoreDecision='',actions=resolveGoActions(c)){
 const ws=agent.data.workspaceId,user=profile(db,ws,userId);if(!user)throw new MLRuntimeError('Choose a real user from this workspace.',404);
 const timeZone=zone(user.attributes,c),clock=localClock(at,timeZone),context=contextFor(db,agent,c,user,at),cohort=cohortFor(agent.comparisonEpoch??agent.id,userId,c.randomPercent);
 const workspaceQuiet=canvasWorkspaceQuietHours(ws),member=isMember(db,agent,c,userId),history=db.prepare("SELECT action_id,COALESCE(exposed_at,attempted_at,due_at) due_at,action_json FROM decisioning_decisions WHERE workspace_id=? AND agent_id=? AND user_id=? AND id<>? AND state IN ('scheduled','sending','accepted','available','unknown','no_send') AND due_at>=?").all(ws,agent.id,userId,ignoreDecision,new Date(Date.parse(at)-366*DAY).toISOString()) as Pick<DecisionRow,'action_id'|'due_at'|'action_json'>[];
 const slots=new Map<number,string|null>(),variables={product_recommendation:recommendationLiquidObject(reference=>resolveRecommendationItems(db,ws,reference,user.id,{mode:'preview'}).items)};
 const rows=actions.map(action=>{
  const reasons:string[]=[];if(!member)reasons.push('Outside the current audience.');
  const hour=action.channel==='none'?(c.schedule.hours.find(h=>h>=clock.hour)??-1):action.sendHour;
  if(!slots.has(hour))slots.set(hour,timeSlot(at,timeZone,c.schedule,hour,workspaceQuiet));
  let dueAt=slots.get(hour)??null;
  let sharedRelease=0,repeatRelease=0;
  for(const priorDecision of history){
   const prior=JSON.parse(priorDecision.action_json) as DecisioningAction,last=Date.parse(priorDecision.due_at);
   sharedRelease=Math.max(sharedRelease,last+DAY*Math.max(c.schedule.frequencyDays,c.tier==='pro'?prior.frequencyDays:0));
   const sameContent=action.creativeKey||prior.creativeKey
    ? (action.creativeKey||action.id)===(prior.creativeKey||prior.id)
    : (['channel','subject','body','ctaText','ctaUrl','imageUrl','itemId','offerId'] as const).every(k=>prior[k]===action[k])&&prior.destination?.kind===action.destination?.kind&&prior.destination?.id===action.destination?.id;
   if(sameContent)repeatRelease=Math.max(repeatRelease,last+DAY*c.repeatDays);
   if(c.tier==='pro'&&prior.id===action.id)repeatRelease=Math.max(repeatRelease,last+DAY*action.frequencyDays);
  }
  const activeFrom=action.activeFrom?Date.parse(action.activeFrom):0;
  const release=Math.max(activeFrom,sharedRelease,repeatRelease);
  const retryAt=release>Date.parse(at)?new Date(release).toISOString():null;
  // Reserve the first eligible minute inside the action's slot, even if the hour just opened.
  if(dueAt&&release>Date.parse(dueAt)&&retryAt&&localClock(retryAt,timeZone).day===clock.day){
   const later=timeSlot(retryAt,timeZone,c.schedule,hour,workspaceQuiet);if(later)dueAt=later;
  }
  if(!dueAt)reasons.push('Outside the local delivery schedule or within quiet hours.');
  const t=Date.parse(dueAt??at);
  if(t<activeFrom||action.activeUntil&&t>=Date.parse(action.activeUntil))reasons.push('Action is outside its availability window.');
  if(t<sharedRelease)reasons.push('Shared frequency limit.');
  if(t<repeatRelease)reasons.push('Repeat content or action frequency limit.');
  if(action.channel!=='none'&&!decisioningActionChannelEligible(ws,user.id,action))reasons.push('Channel subscription, reachability, destination, control or suppression guard.');
  if(action.eligibility){
   const {featureKey,operator,value}=action.eligibility,v=context.custom[featureKey];
   if(typeof v!=='number'||!(operator==='gte'?v>=value:operator==='lte'?v<=value:v===value))reasons.push('The profile does not satisfy the action eligibility rule.');
  }
  const itemId=action.itemId?resolveEligibleCatalogItem(db,ws,action.itemId):'';
  if(itemId===null)reasons.push('Catalog item unavailable.');
  if(c.dailyBudget!==null){const day=(dueAt??at).slice(0,10),spent=Number(db.prepare("SELECT COALESCE(SUM(cost),0) amount FROM decisioning_decisions WHERE workspace_id=? AND agent_id=? AND id<>? AND due_at>=? AND due_at<? AND state IN ('scheduled','sending','accepted','available','unknown')").get(ws,agent.id,ignoreDecision,day+'T00:00:00.000Z',new Date(Date.parse(day+'T00:00:00Z')+DAY).toISOString())?.amount);
   if(spent+action.cost>c.dailyBudget)reasons.push('Daily budget exhausted.');
  }
  let x:number[]=[];try{x=actionVector(action,context,{...user.attributes,id:user.id,user_id:user.id,email:user.email,first_name:user.first_name,country:user.country,lifecycle:user.lifecycle},c.features,variables,itemId??'');}catch{reasons.push('Authored content could not be resolved.');}
  const score=action.channel==='none'?0:x.length?scoreArm(armFor(db,ws,agent.id,agent.versionId??'',action.id,x.length),x):null;
  return {actionId:action.id,actionName:action.name,reasons,dueAt,retryAt,x,score,probability:0};
 });
 const allowed=rows.filter(r=>r.reasons.length===0),weights=probabilities(allowed.map(r=>r.score!),cohort);allowed.forEach((r,i)=>r.probability=weights[i]);
 return {userId,cohort,day:clock.day,hour:clock.hour,timeZone,context,candidates:rows};
}

const dispatchPath="COALESCE(json_extract(data_json,'$.runtimeDispatchId'),json_extract(data_json,'$.attributes.runtimeDispatchId'))";
type NativeFact={id:string;campaign_id:string;event_type:string;created_at:string;data_json:string;channel:string};
function matches(d:DecisionRow,data:Obj,compiledField?:CreativeField){
 const attributes=obj(data.attributes),metadata=obj(data.decisioning??attributes.decisioning);
 return (data.workspaceId??attributes.workspaceId)===d.workspace_id&&(data.runtimeDispatchId??attributes.runtimeDispatchId)===d.dispatch_id&&metadata.agentId===d.agent_id&&metadata.decisionId===d.id&&genuine(data,compiledField);
}
function boundTrackingProof(db:DatabaseSync,fact:NativeFact,decision:DecisionRow,data:Obj,runId?:string){
 const attributes=obj(data.attributes),email=fact.channel==='email',sms=fact.channel==='sms';
 if(fact.event_type!=='clicked'||!email&&!sms)return false;
 const id=email?attributes.trackingTokenId:attributes.linkId;
 if(typeof id!=='string'||!id)return false;
 const row=db.prepare("SELECT data_json FROM resources WHERE id=? AND type=?").get(id,email?'email-tracking-token':'message-links');
 if(!row)return false;
 const proof=JSON.parse(String(row.data_json)),metadata=obj(proof.decisioning);
 return proof.userId===decision.user_id&&proof.campaignId===fact.campaign_id&&proof.runtimeDispatchId===decision.dispatch_id&&
  metadata.agentId===decision.agent_id&&metadata.decisionId===decision.id&&(!runId||proof.canvasRunId===runId&&proof.nodeId===data.nodeId)&&
  (email||proof.url===attributes.url)&&genuine(proof);
}
export function nativeFacts(db:DatabaseSync,d:DecisionRow,at:string){
 const action=JSON.parse(d.action_json) as DecisioningAction,owner=decisioningCampaignId(d.agent_id,action);
 if(d.expected_campaign_id&&d.expected_campaign_id!==owner)return [];
 const linkedRun=action.destination?.kind==='canvas'?db.prepare(`SELECT b.run_id FROM decisioning_canvas_runs b
  JOIN canvas_runs r ON r.id=b.run_id AND r.canvas_id=b.canvas_id
  WHERE b.dispatch_id=? AND b.workspace_id=? AND b.agent_id=? AND b.decision_id=? AND b.canvas_id=? AND b.user_id=? AND b.channel=?`)
  .get(d.dispatch_id,d.workspace_id,d.agent_id,d.id,owner,d.user_id,action.channel):undefined;
 if(action.destination?.kind==='canvas'&&!linkedRun)return [];
 const runId=linkedRun?String(linkedRun.run_id):undefined;
 const facts=db.prepare(`SELECT id,campaign_id,event_type,created_at,data_json,channel FROM message_events WHERE ${dispatchPath}=? AND campaign_id=? AND user_id=? AND created_at>=? AND created_at<=? ORDER BY created_at,id LIMIT 5001`).all(d.dispatch_id,owner,d.user_id,d.created_at,at) as NativeFact[];
 if(facts.length>5000)throw new MLRuntimeError('A dispatch exceeds the 5,000-event attribution limit.');
 return facts.filter(f=>{
  const data=JSON.parse(f.data_json);
  if(f.channel!==action.channel||!matches(d,data,nativeCreativeField(f.event_type,data)))return false;
  if(action.destination&&data.external===true)return boundTrackingProof(db,f,d,data,runId);
  return !runId||data.canvasRunId===runId;
 });
}
function sdkReceipt(db:DatabaseSync,f:NativeFact,d:DecisionRow,event:string){
 const data=JSON.parse(f.data_json);
 if(data.external===true||data.sdkEvent!==event||typeof data.sdkMessageId!=='string')return false;
 const resource=db.prepare("SELECT data_json FROM resources WHERE type='sdk-messages' AND id=?").get(data.sdkMessageId),message=resource?JSON.parse(String(resource.data_json)):null;
 return !!message&&message.campaignId===f.campaign_id&&message.channel===f.channel&&message.userId===d.user_id&&message.canvasRunId===data.canvasRunId&&matches(d,message,'payload');
}
function isExposure(db:DatabaseSync,f:NativeFact,d:DecisionRow){
 if(!['accepted','delivered'].includes(f.event_type))return false;const data=JSON.parse(f.data_json);
 if(data.external===true)return false;
 if(f.channel==='iam')return f.event_type==='delivered'&&sdkReceipt(db,f,d,'impression');
 return true;
}
function genuineEmailTarget(db:DatabaseSync,tracking:Obj,decision:DecisionRow,fact:NativeFact){
 const {url,...provenance}=tracking;
 if(typeof url!=='string'||!genuine(provenance))return false;
 // Only URLs produced by this installation can refer to one of its subscription resources.
 const base=new URL(messagePublicOrigin()+'/email/subscription/');
 let destination:URL;try{destination=new URL(url);}catch{return false;}
 if(destination.origin!==base.origin||!destination.pathname.startsWith(base.pathname))return genuine({url});
 const encoded=destination.pathname.slice(base.pathname.length).replace(/\/$/,'');
 if(!encoded||encoded.includes('/'))return genuine({url});
 let id:string;try{id=decodeURIComponent(encoded);}catch{return false;}
 const record=db.prepare("SELECT data_json FROM resources WHERE type='email-subscription-token' AND id=?").get(id);
 if(!record)return genuine({url});
 const subscription=JSON.parse(String(record.data_json));
 // Native opt-in tokens historically contain just recipient, expiry, preview flag and action.
 // Honor any additional scope supplied by later token formats.
 return subscription.action==='optIn'&&subscription.userId===decision.user_id&&
  (subscription.workspaceId===undefined||subscription.workspaceId===decision.workspace_id)&&
  (subscription.campaignId===undefined||subscription.campaignId===fact.campaign_id)&&
  (subscription.runtimeDispatchId===undefined||subscription.runtimeDispatchId===decision.dispatch_id)&&
  subscription.previewOnly!==true&&Number.isFinite(subscription.expiresAt)&&subscription.expiresAt>=Date.parse(fact.created_at)&&genuine(subscription);
}
export function syncFeedback(db:DatabaseSync,d:DecisionRow,c:DecisioningConfig,at:string){
 const facts=nativeFacts(db,d,at),proof=facts.find(f=>isExposure(db,f,d));if(!proof)return null;
 const horizon=new Date(Date.parse(proof.created_at)+c.objective.horizonDays*DAY).toISOString();
 db.prepare("UPDATE decisioning_decisions SET state='accepted',exposed_at=?,mature_at=?,lease=NULL,lease_until=NULL WHERE id=? AND trained_at IS NULL").run(proof.created_at,horizon,d.id);
 const put=db.prepare('INSERT OR IGNORE INTO decisioning_rewards VALUES(?,?,?,?,?,?)');
 const save=(id:string,time:string,val:number)=>{const instant=Date.parse(time);if(!Number.isFinite(instant))return;time=new Date(instant).toISOString();if(time>=proof.created_at&&time<horizon&&time<=at&&Number.isFinite(val)&&Math.abs(val)<=1e12)put.run(d.workspace_id,d.agent_id,id,d.id,time,val);};
 if(c.objective.type==='click'){
  const bound=Boolean((JSON.parse(d.action_json) as DecisioningAction).destination);
  const sentLinks=new Map<string,string>(),sdkImpressions=new Map<string,string>();
  if(bound)for(const exposure of facts.filter(f=>isExposure(db,f,d))){
   const data=JSON.parse(exposure.data_json);
   if(typeof data.sdkMessageId==='string'&&!sdkImpressions.has(data.sdkMessageId))sdkImpressions.set(data.sdkMessageId,exposure.created_at);
   for(const match of JSON.stringify(data.message??{}).matchAll(/\/api\/(?:email-tracking|message-links)\/(res_[a-f0-9]+)\b/g)){
    if(!sentLinks.has(match[1]))sentLinks.set(match[1],exposure.created_at);
   }
  }
  for(const f of facts){
   if(f.event_type!=='clicked'||f.campaign_id!==proof.campaign_id)continue;
   const data=JSON.parse(f.data_json),attributes=obj(data.attributes),tokenId=attributes.trackingTokenId;
   if(f.channel==='iam'&&!sdkReceipt(db,f,d,'clicked'))continue;
   if(bound){
    const trackedAt=f.channel==='iam'?sdkImpressions.get(String(data.sdkMessageId)):sentLinks.get(String(tokenId??attributes.linkId));
    if(!trackedAt||trackedAt>f.created_at)continue;
   }
   if(f.channel==='email'&&(data.external===true||tokenId!==undefined)){
    if(typeof tokenId!=='string'||!tokenId)continue;
    const row=db.prepare("SELECT data_json FROM resources WHERE type='email-tracking-token' AND id=?").get(tokenId),token=row?JSON.parse(String(row.data_json)):null;
    if(!token||token.userId!==d.user_id||token.campaignId!==f.campaign_id||token.runtimeDispatchId!==d.dispatch_id||token.decisioning?.agentId!==d.agent_id||token.decisioning?.decisionId!==d.id||(token.workspaceId!==undefined&&token.workspaceId!==d.workspace_id)||!Number.isFinite(token.expiresAt)||token.expiresAt<Date.parse(f.created_at)||(attributes.alias!==undefined&&attributes.alias!==token.alias)||!genuineEmailTarget(db,token,d,f))continue;
   }
   save(f.id,f.created_at,1);
  }
 }else{
  const rows=db.prepare(`SELECT id,data_json,name FROM resources WHERE type='user-events' AND name=? AND ${scope}=? AND json_extract(data_json,'$.userId')=? AND COALESCE(json_extract(data_json,'$.properties.runtimeDispatchId'),json_extract(data_json,'$.runtimeDispatchId'),json_extract(data_json,'$.properties.dispatchId'))=? LIMIT 5001`).all(c.objective.eventName,d.workspace_id,d.user_id,d.dispatch_id) as {id:string;data_json:string}[];
  if(rows.length>5000)throw new MLRuntimeError('A dispatch exceeds the 5,000-event outcome limit.');
  for(const row of rows){const data=JSON.parse(row.data_json),p=obj(data.properties);if(!genuine(data))continue;
   if(c.objective.type==='revenue'&&(p.currency??data.currency)!==c.objective.currency)continue;
   const value=c.objective.type==='conversion'?1:numericPath(p,c.objective.property)??numericPath(data,c.objective.property);
   if(value!==null)save(row.id,String(data.createdAt),value);
  }
 }
 return {proof:proof.id,horizon};
}
