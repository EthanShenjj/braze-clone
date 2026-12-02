import 'server-only';
import {isDeepStrictEqual} from 'node:util';
import type {DatabaseSync,SQLInputValue} from 'node:sqlite';
import {predictiveDatabase} from './braze-store';
import {parseAudienceCsv} from './audience-import-model';
import {resolveGoActions} from './decisioning-creatives';
import {decisioningCampaignId,decisioningDestinations,dispatchDecision,type DecisionDispatchInput,type DecisionDispatchResult} from './decisioning-dispatch';
import {mlAtomic,mlRevision,MLRuntimeError,mlWorkerStatus,mlWorkspace} from './ml-common';
import {configIssues,defaultDecisioningConfig,type DecisioningConfig,type DecisioningAction} from './decisioning-model';
import {armFor,engineId,expected,generation,listAgents,policyObservations,policySource,profile,requireAgent,scope,scopedId,version,writeAgent,enrollDecisioningMember,type Agent,type DecisionRow} from './decisioning-store';
import {actionVector,audienceHash,candidates,genuine,metricKey,referenceIssues,smsGroups,snapshotAudience,syncFeedback} from './decisioning-data';
import {bucket,choose,cohortFor,DAY,newArm,probabilities,readArm,scoreArm,updateArm,type Cohort,type Arm} from './decisioning-engine';
type Input=Record<string,unknown>;
const now=()=>new Date().toISOString();
const db=predictiveDatabase;
function persistentRuntime(){if(process.env.VERCEL)throw new MLRuntimeError('Decisioning execution requires a persistent self-hosted worker.',503);}
function requireEditable(agent:Agent){if(agent.status==='Archived')throw new MLRuntimeError('Restore the archived agent first.',409);}
function readDraft(input:Input,existing?:Agent){
 const data=input.data as {config?:DecisioningConfig}|undefined,config=data?.config??(existing?existing.data.config:defaultDecisioningConfig());
 const issues=configIssues(config,false);if(issues.length)throw new MLRuntimeError(issues.join(' '));
 const name=input.name??existing?.name,description=input.description??existing?.description??'';
 if(typeof name!=='string'||!name.trim()||name.length>200||typeof description!=='string'||description.length>5000)throw new MLRuntimeError('Provide a name and valid description.');
 if(existing?.versionId&&(config.tier!==existing.data.config.tier||config.mode!==existing.data.config.mode))throw new MLRuntimeError('A published agent retains its tier and execution mode.',409);
 return {config,name:name.trim(),description};
}
export function listDecisioning(workspaceId:string){
 const ws=mlWorkspace(workspaceId),conn=db(),worker=mlWorkerStatus(conn,'decisioning'),ml=mlWorkerStatus(conn,'ml');
 return {agents:listAgents(conn,ws),segments:conn.prepare(`SELECT id,name FROM resources WHERE type='segments' AND status<>'Archived' AND ${scope}=? ORDER BY name`).all(ws),subscriptionGroups:smsGroups(conn,ws),destinations:decisioningDestinations(ws),runtime:{available:!process.env.VERCEL,workerActive:worker.active,mlWorkerActive:ml.active,deliveryEnabled:process.env.MESSAGE_DELIVERY_ENABLED==='true',error:process.env.VERCEL?'A persistent self-hosted worker is required.':worker.error??ml.error??null}};
}
export function createDecisioningDraft(input:Input){
 const ws=mlWorkspace(input.workspaceId),{config,name,description}=readDraft(input),conn=db(),id=scopedId('agent');
 return mlAtomic(conn,()=>{conn.prepare("INSERT INTO resources VALUES(?,'ai-decisioning',?,'Draft',?,?,?)").run(id,name,description,now(),JSON.stringify({workspaceId:ws,engine:engineId,config,versionId:null,comparisonEpoch:null}));return requireAgent(conn,id,ws);});
}
export function saveDecisioningDraft(id:string,input:Input){
 const ws=mlWorkspace(input.workspaceId),conn=db();return mlAtomic(conn,()=>{const a=requireAgent(conn,id,ws);expected(a,input.expectedUpdatedAt);requireEditable(a);
  const {config,name,description}=readDraft(input,a);a.name=name;a.description=description;a.data.config=config;return writeAgent(conn,a);
 });
}
export function checkDecisioning(id:string,workspaceId:string){
 const conn=db(),ws=mlWorkspace(workspaceId),a=requireAgent(conn,id,ws),issues=configIssues(a.data.config,true);
 if(!issues.length)issues.push(...referenceIssues(conn,ws,a.data.config,id));return {valid:issues.length===0,issues};
}
function cancelScheduled(conn:DatabaseSync,id:string,reason:string){conn.prepare("UPDATE decisioning_decisions SET state='canceled',reason=? WHERE agent_id=? AND state='scheduled'").run(reason,id);}
function carryCompatiblePolicies(conn:DatabaseSync,previousId:string,nextId:string,previous:DecisioningConfig,next:DecisioningConfig){
 const sameLearningContext=next.mode==='real'&&previous.mode==='real'&&next.tier===previous.tier&&metricKey(next)===metricKey(previous)&&isDeepStrictEqual(next.features,previous.features);
 if(!sameLearningContext)return;
 const previousActions=new Map(resolveGoActions(previous).map(action=>[action.id,action]));
 const carry=conn.prepare('INSERT INTO decisioning_policy_lineage VALUES(?,?,?)');
 for(const action of resolveGoActions(next)){
  const prior=previousActions.get(action.id);
  if(prior&&isDeepStrictEqual({...prior,name:''},{...action,name:''})){
   carry.run(nextId,action.id,policySource(conn,previousId,action.id));
  }
 }
}
export function promoteDecisioning(id:string,input:Input){
 const conn=db(),ws=mlWorkspace(input.workspaceId);return mlAtomic(conn,()=>{
  const a=requireAgent(conn,id,ws);expected(a,input.expectedUpdatedAt);requireEditable(a);
  const {issues}=checkDecisioning(id,ws);if(issues.length)throw new MLRuntimeError(issues.join(' '));
  const c=a.data.config,hash=audienceHash(conn,ws,c),last=a.versionId?version(conn,a.versionId,a.id,ws):null;
  if(last?.audienceHash===hash&&JSON.stringify(last.config)===JSON.stringify(c))return a;
  const epoch=a.comparisonEpoch&&last?.audienceHash===hash?a.comparisonEpoch:scopedId('epoch'),v=scopedId('version');
  conn.prepare('INSERT INTO decisioning_versions VALUES(?,?,?,?,?,?,?)').run(v,ws,id,epoch,now(),JSON.stringify(c),hash);
  if(last&&a.versionId&&epoch===a.comparisonEpoch)carryCompatiblePolicies(conn,a.versionId,v,last.config,c);
  a.data.versionId=v;a.data.comparisonEpoch=epoch;if(a.status==='Draft')a.status='Ready';
  cancelScheduled(conn,id,'A new configuration was promoted.');return writeAgent(conn,a);
 });
}
function simulate(conn:DatabaseSync,a:Agent,c:DecisioningConfig){
 if(c.mode!=='demo'||!a.versionId)throw new MLRuntimeError('Promote an isolated demo configuration before simulating.',409);
 const resultId=scopedId('simulation'),arms:Record<string,Arm>=Object.create(null),trace=[];
 const actions=resolveGoActions(c);
 const old=conn.prepare('SELECT result_json FROM decisioning_demo_runs WHERE workspace_id=? AND agent_id=? AND version_id=? ORDER BY created_at DESC LIMIT 1').get(a.data.workspaceId,a.id,a.versionId);
 if(old){const state=JSON.parse(String(old.result_json)).arms as Record<string,Arm>;for(const action of actions){if(Object.hasOwn(state,action.id))arms[action.id]=readArm(JSON.stringify(state[action.id]),10+c.features.length);}}
 let rewardTotal=0;for(let i=0;i<128;i++){
  const userId='demo-person-'+(i%32),cohort=cohortFor(a.comparisonEpoch!,userId,c.randomPercent),high=bucket([a.id,userId])>.5;
  const context={mail:{opened:high?20:0,clicked:high?9:0,delivered:20},custom:Object.fromEntries(c.features.map(f=>[f.key,high?1:-1]))};
  const vectors=actions.map(ac=>actionVector(ac,context,{},c.features));
  const scores=actions.map((ac,j)=>ac.channel==='none'?0:scoreArm(arms[ac.id]??=newArm(vectors[j].length),vectors[j])),weights=probabilities(scores,cohort),j=choose(weights,bucket([resultId,i,'pick'])),chosen=actions[j];
  const reward=chosen.channel==='none'?0:Number(bucket([resultId,i,'response'])<(j%2===Number(high)?.8:.2));
  if(chosen.channel!=='none')arms[chosen.id]=updateArm(arms[chosen.id],vectors[j],reward);
  rewardTotal+=reward;trace.push({userId,cohort,actionId:chosen.id,probability:weights[j],reward});
 }
 const result={simulated:true,decisions:trace.length,rewardTotal,trace,arms};conn.prepare('INSERT INTO decisioning_demo_runs VALUES(?,?,?,?,?,?)').run(resultId,a.data.workspaceId,a.id,a.versionId,now(),JSON.stringify(result));
}
export function decisioningAction(id:string,input:Input){
 const conn=db(),ws=mlWorkspace(input.workspaceId);return mlAtomic(conn,()=>{
  const a=requireAgent(conn,id,ws);expected(a,input.expectedUpdatedAt);
  switch(input.action){
   case 'launch':{persistentRuntime();requireEditable(a);if(!a.versionId)throw new MLRuntimeError('Promote a configuration before launching.',409);
    const c=version(conn,a.versionId,id,ws).config;if(c.mode==='demo')throw new MLRuntimeError('Use Simulate for an isolated demo agent.',409);
    const issues=referenceIssues(conn,ws,c,id);if(issues.length)throw new MLRuntimeError(issues.join(' '));a.status='Active';break;}
   case 'pause':if(a.status!=='Active')throw new MLRuntimeError('Only an active agent can be paused.',409);a.status='Paused';cancelScheduled(conn,id,'Agent paused.');break;
   case 'archive':requireEditable(a);a.status='Archived';cancelScheduled(conn,id,'Agent archived.');break;
   case 'restore':if(a.status!=='Archived')throw new MLRuntimeError('Only an archived agent can be restored.',409);a.status=a.versionId?'Paused':'Draft';break;
   case 'simulate':requireEditable(a);if(!a.versionId)throw new MLRuntimeError('Promote before simulating.',409);simulate(conn,a,version(conn,a.versionId,id,ws).config);break;
   default:throw new MLRuntimeError('Choose a supported agent action.');
  }return writeAgent(conn,a);
 });
}
export function previewDecisioning(id:string,input:Input){
 const ws=mlWorkspace(input.workspaceId),conn=db(),a=requireAgent(conn,id,ws);
 if(a.data.config.mode==='demo')throw new MLRuntimeError('Demo agents use only the isolated simulator.');
 const c=a.data.config,issues=configIssues(c,true);if(issues.length)throw new MLRuntimeError(issues.join(' '));
 const live=a.versionId?version(conn,a.versionId,a.id,ws).config:null;
 const preview=live&&JSON.stringify(live)!==JSON.stringify(c)?{...a,versionId:null}:a;
 return candidates(conn,preview,c,String(input.userId??''),now());
}
export function decisioningMembers(id:string,input:Input){
 const ws=mlWorkspace(input.workspaceId),ids=input.userIds;if(!Array.isArray(ids)||!ids.length||ids.length>1000||ids.some(x=>typeof x!=='string'||!x))throw new MLRuntimeError('Provide 1–1,000 user IDs.');
 return mlAtomic(db(),()=>({enrolled:[...new Set(ids as string[])].map(user=>enrollDecisioningMember(db(),ws,id,user,'manual',now())).filter(entry=>entry.enrolled).length}));
}
export function decisioningFeatures(id:string,input:Input){
 const ws=mlWorkspace(input.workspaceId),conn=db();return mlAtomic(conn,()=>{
  const a=requireAgent(conn,id,ws);requireEditable(a);const c=a.data.config;
  if(c.tier!=='pro'||c.mode!=='real')throw new MLRuntimeError('Batch features require a real Pro agent.');
  let rows=input.rows;
  if(typeof input.csv==='string'){try{rows=parseAudienceCsv(input.csv,1000,33).records.map(({userId,...values})=>({userId,values:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,v.trim()?Number(v):null]))}));}catch(e){throw new MLRuntimeError((e as Error).message);}}
  if(!Array.isArray(rows)||rows.length<1||rows.length>1000)throw new MLRuntimeError('Upload 1–1,000 feature rows.');
  const keys=new Map<string,string>();for(const f of c.features.filter(f=>f.source==='batch')){
   for(const k of [f.key,f.path||f.key]){if(keys.has(k)&&keys.get(k)!==f.key)throw new MLRuntimeError('Batch source columns must identify one feature.');keys.set(k,f.key);}
  }
  const put=conn.prepare('INSERT INTO decisioning_features VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id,agent_id,user_id,feature_key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at');
  let written=0;for(const row of rows){
   if(!row||typeof row.userId!=='string'||!profile(conn,ws,row.userId)||!row.values||typeof row.values!=='object'||Array.isArray(row.values)||!Object.keys(row.values).length)throw new MLRuntimeError('Choose a real workspace user and mapped feature values.');
   for(const [key,value] of Object.entries(row.values)){if(!keys.has(key)||typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1e12)throw new MLRuntimeError('Upload finite numbers for mapped batch keys.');put.run(ws,id,row.userId,keys.get(key)!,value,now());written++;}
  }return {rows:rows.length,values:written};
 });
}
export function decisioningFeedback(id:string,input:Input){
 const ws=mlWorkspace(input.workspaceId),conn=db();
 return mlAtomic(conn,()=>{const a=requireAgent(conn,id,ws);requireEditable(a);
  if(Object.hasOwn(input,'reward')||Object.hasOwn(input,'value'))throw new MLRuntimeError('Reward values are derived from verified events.');
  if(!genuine(input)||typeof input.eventId!=='string'||typeof input.dispatchId!=='string')throw new MLRuntimeError('Provide a genuine stored event ID and matching dispatch ID.');
  const d=conn.prepare('SELECT * FROM decisioning_decisions WHERE workspace_id=? AND agent_id=? AND dispatch_id=?').get(ws,id,input.dispatchId) as DecisionRow|undefined;
  if(!d||!profile(conn,ws,d.user_id)||input.userId&&d.user_id!==input.userId)throw new MLRuntimeError('Dispatch not found for this user and workspace.',404);
  const find=()=>conn.prepare('SELECT value FROM decisioning_rewards WHERE workspace_id=? AND agent_id=? AND decision_id=? AND event_id=?').get(ws,id,d.id,String(input.eventId));
  const prior=find();if(prior)return {recorded:true,duplicate:true};
  if(d.trained_at)throw new MLRuntimeError('The decision outcome is already finalized.',409);
  syncFeedback(conn,d,version(conn,d.version_id,id,ws).config,now());
  if(!find())throw new MLRuntimeError('The event does not match a genuine outcome and accepted dispatch.');
  return {recorded:true,duplicate:false};
 });
}

type WorkOptions={workspaceId?:string;agentId?:string;limit?:number;at?:string;dispatch?:(d:DecisionDispatchInput)=>Promise<DecisionDispatchResult>};
function bounded(v:unknown,fallback:number){if(v===undefined)return fallback;if(typeof v!=='number'||!Number.isInteger(v)||v<1||v>250)throw new MLRuntimeError('Choose a work limit between 1 and 250.');return v;}
function logError(conn:DatabaseSync,id:string,error:unknown){
 const message=(error instanceof Error?error.message:String(error)).slice(0,1000);
 conn.prepare('INSERT INTO decisioning_worker_state VALUES(?,NULL,?) ON CONFLICT(agent_id) DO UPDATE SET error=excluded.error').run(id,message);return message;
}
function planAudience(conn:DatabaseSync,a:Agent,c:DecisioningConfig,at:string,limit:number){
 const ws=a.data.workspaceId,stamp=Math.floor(Date.parse(at)/3600000);
 // Daily audience includes every member, even when reachability or scheduling prevents sending.
 snapshotAudience(conn,a,c,at);
 const oldest=new Date(Date.parse(at)-DAY).toISOString().slice(0,10),latest=new Date(Date.parse(at)+DAY).toISOString().slice(0,10);
 const cursor=String(conn.prepare('SELECT user_id FROM decisioning_planning_cursor WHERE workspace_id=? AND agent_id=? AND epoch=?').get(ws,a.id,a.comparisonEpoch!)?.user_id??'');
 const rows=conn.prepare(`SELECT day,user_id FROM decisioning_daily dd WHERE workspace_id=? AND agent_id=? AND epoch=? AND day BETWEEN ? AND ? AND (next_check_at IS NULL OR next_check_at<=? OR checked_version IS NOT ?) AND NOT EXISTS(SELECT 1 FROM decisioning_decisions d WHERE d.workspace_id=dd.workspace_id AND d.agent_id=dd.agent_id AND d.day=dd.day AND d.user_id=dd.user_id) ORDER BY CASE WHEN user_id>? THEN 0 ELSE 1 END,user_id,day DESC LIMIT ?`).all(ws,a.id,a.comparisonEpoch!,oldest,latest,at,a.versionId!,cursor,limit) as {day:string;user_id:string}[];
 const actions=resolveGoActions(c);
 const actionById=new Map(actions.map(action=>[action.id,action]));
 let planned=0,lastError:string|null=null;
 const nextHour=new Date((stamp+1)*3600000).toISOString();
 const checked=conn.prepare('UPDATE decisioning_daily SET checked_version=?,checked_hour=?,next_check_at=? WHERE workspace_id=? AND agent_id=? AND epoch=? AND day=? AND user_id=?');
 const advance=conn.prepare('INSERT INTO decisioning_planning_cursor VALUES(?,?,?,?) ON CONFLICT(workspace_id,agent_id,epoch) DO UPDATE SET user_id=excluded.user_id');
 function mark(row:{day:string;user_id:string},next:string){
  checked.run(a.versionId!,stamp,next,ws,a.id,a.comparisonEpoch!,row.day,row.user_id);
  advance.run(ws,a.id,a.comparisonEpoch!,row.user_id);
 }
 for(const row of rows){try{mlAtomic(conn,()=>{
  const fresh=requireAgent(conn,a.id,ws);if(fresh.status!=='Active'||fresh.versionId!==a.versionId)return;
  if(!profile(conn,ws,row.user_id)){mark(row,nextHour);return;}
  const result=candidates(conn,a,c,row.user_id,at,'',actions),allowed=result.candidates.filter(r=>r.probability>0);
  const next=result.candidates.reduce((earliest,r)=>r.retryAt&&r.retryAt<earliest?r.retryAt:earliest,nextHour);
  mark(row,row.day<result.day?'9999-12-31T00:00:00.000Z':next);
  if(result.day!==row.day||!allowed.length)return;
  const id=scopedId('decision'),dispatch=scopedId('dispatch'),choice=allowed[choose(allowed.map(r=>r.probability),bucket([id,'policy']))],action=actionById.get(choice.actionId)!;
  const inserted=conn.prepare(`INSERT OR IGNORE INTO decisioning_decisions(id,workspace_id,agent_id,version_id,epoch,day,user_id,cohort,created_at,due_at,dispatch_id,action_id,action_json,candidate_json,context_json,probability,policy_version,state,cost) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'scheduled',?)`).run(id,ws,a.id,a.versionId!,a.comparisonEpoch!,row.day,row.user_id,result.cohort,at,choice.dueAt!,dispatch,action.id,JSON.stringify(action),JSON.stringify(result.candidates),JSON.stringify({...result.context,x:choice.x,timeZone:result.timeZone}),choice.probability,generation(conn,a.versionId!),action.cost);
  planned+=Number(inserted.changes);
 });}catch(error){
  // A malformed profile or policy must not block the following members.
  mlAtomic(conn,()=>mark(row,nextHour));
  lastError=logError(conn,a.id,error);
 }}
 return {planned,lastError};
}
async function dispatchOne(conn:DatabaseSync,d:DecisionRow,send:NonNullable<WorkOptions['dispatch']>){
 const lease=scopedId('lease');
 const claim=mlAtomic(conn,()=>{
  const a=requireAgent(conn,d.agent_id,d.workspace_id),at=now();
  if(a.status!=='Active'||a.versionId!==d.version_id)return 'agent_fenced';
  const published=version(conn,d.version_id,a.id,d.workspace_id),c=published.config;if(c.mode!=='real'||published.audienceHash!==audienceHash(conn,d.workspace_id,c))return 'agent_fenced';
  if(!conn.prepare("SELECT 1 FROM decisioning_decisions WHERE id=? AND state='scheduled' AND due_at<=?").get(d.id,at))return false;
  const result=profile(conn,d.workspace_id,d.user_id)?candidates(conn,a,c,d.user_id,at,d.id):null;
  const option=result?.candidates.find(r=>r.actionId===d.action_id),action=JSON.parse(d.action_json) as DecisioningAction;
  if(result?.day===d.day&&option&&!option.reasons.length&&option.dueAt&&option.dueAt>at){
   // The published-version fence and reservation update share the same writer transaction.
   // Keep the original decision, chosen action, context, probability and dispatch identity.
   conn.prepare("UPDATE decisioning_decisions SET due_at=? WHERE id=? AND version_id=? AND state='scheduled'").run(option.dueAt,d.id,d.version_id);
   return false;
  }
  if(!result||result.day!==d.day||!option||option.reasons.length||option.dueAt!==at){
   conn.prepare("UPDATE decisioning_decisions SET state='skipped',reason=? WHERE id=?").run(option?.reasons.join(' ')||'User or delivery window no longer eligible.',d.id);return false;
  }
  if(action.channel==='none'){conn.prepare("UPDATE decisioning_decisions SET state='no_send',attempted_at=? WHERE id=?").run(at,d.id);return false;}
  d.expected_campaign_id=decisioningCampaignId(d.agent_id,action);
  conn.prepare("UPDATE decisioning_decisions SET state='sending',lease=?,lease_until=?,expected_campaign_id=?,attempted_at=? WHERE id=? AND state='scheduled'").run(lease,new Date(Date.now()+120000).toISOString(),d.expected_campaign_id,at,d.id);
  return true;
 });
 if(claim==='agent_fenced')return {id:d.id,state:claim};
 if(!claim)return {id:d.id,state:String(conn.prepare('SELECT state FROM decisioning_decisions WHERE id=?').get(d.id)?.state)};
 const at=now();
 const fence=conn.prepare(`SELECT 1 FROM decisioning_decisions d JOIN resources r ON r.id=d.agent_id WHERE d.id=? AND d.state='sending' AND d.lease=? AND d.lease_until>? AND r.status='Active' AND json_extract(r.data_json,'$.versionId')=d.version_id AND json_extract(r.data_json,'$.workspaceId')=d.workspace_id`).get(d.id,lease,at);
 if(!fence)return {id:d.id,state:'fenced'};
 let result:DecisionDispatchResult;
 try{result=await send({workspaceId:d.workspace_id,agentId:d.agent_id,decisionId:d.id,dispatchId:d.dispatch_id,userId:d.user_id,action:JSON.parse(d.action_json),expectedCampaignId:d.expected_campaign_id!,at});}
 catch(e){result={accepted:false,status:'unknown',reason:(e as Error).message};}
 return mlAtomic(conn,()=>{
  const time=now(),owned=conn.prepare("SELECT id FROM decisioning_decisions WHERE id=? AND lease=? AND lease_until>? AND state='sending'").get(d.id,lease,time);
  if(!owned)return {id:d.id,state:'fenced'};
  const c=version(conn,d.version_id,d.agent_id,d.workspace_id).config;
  const proof=syncFeedback(conn,d,c,time);
  const state=proof?'accepted':result.accepted?'unknown':['available','prepared','rejected','failed','suppressed','deferred','unknown','aborted','skipped'].includes(result.status)?result.status:'rejected';
  conn.prepare('UPDATE decisioning_decisions SET state=?,reason=?,lease=NULL,lease_until=NULL WHERE id=?').run(state,result.reason??(result.accepted&&!proof?'No durable acceptance proof.':null),d.id);
  return {id:d.id,state};
 });
}
export async function processDecisioningWork(options:WorkOptions={}){
 persistentRuntime();
 if(options.at!==undefined&&(!Number.isFinite(Date.parse(options.at))||Math.abs(Date.parse(options.at)-Date.now())>60000))throw new MLRuntimeError('Dispatch requires the current server clock.',409);
 const conn=db(),limit=bounded(options.limit,20),ws=options.workspaceId?mlWorkspace(options.workspaceId):null;
 const conditions=["r.type='ai-decisioning'","r.status='Active'","json_extract(r.data_json,'$.engine')=?","json_extract(r.data_json,'$.config.mode')='real'"],values:SQLInputValue[]=[engineId];
 if(ws){conditions.push("json_extract(r.data_json,'$.workspaceId')=?");values.push(ws);}if(options.agentId){conditions.push('r.id=?');values.push(options.agentId);}
 const rows=conn.prepare(`SELECT r.id,json_extract(r.data_json,'$.workspaceId') ws FROM resources r LEFT JOIN decisioning_worker_state s ON s.agent_id=r.id WHERE ${conditions.join(' AND ')} ORDER BY COALESCE(s.last_scan,''),r.id LIMIT ?`).all(...values,limit) as {id:string;ws:string}[];
 const results:{id:string;state:string;error?:string}[]=[],planningErrors:{id:string;error:string}[]=[];
 let planned=0;
 for(const [index,row] of rows.entries()){
  let error:string|null=null;
  try{
   const a=requireAgent(conn,row.id,row.ws),published=version(conn,a.versionId!,a.id,row.ws),c=published.config;
   if(published.audienceHash!==audienceHash(conn,row.ws,c))throw new MLRuntimeError('The published Segment changed. Promote the current audience to begin a new comparison epoch.',409);
   // An expired in-flight lease may have crossed the provider boundary. Only durable facts can resolve it.
   conn.prepare("UPDATE decisioning_decisions SET state='unknown',lease=NULL,lease_until=NULL,reason='Dispatch lease expired; awaiting verified provider evidence.' WHERE workspace_id=? AND agent_id=? AND state='sending' AND lease_until<=?").run(row.ws,row.id,now());
   const allowance=Math.floor(limit/rows.length)+Number(index<limit%rows.length);
   const plan=planAudience(conn,a,c,now(),allowance);planned+=plan.planned;error=plan.lastError;
  }catch(e){error=logError(conn,row.id,e);planningErrors.push({id:row.id,error});}
  mlAtomic(conn,()=>{
   const last=conn.prepare('SELECT MAX(last_scan) last FROM decisioning_worker_state').get()?.last;
   conn.prepare('INSERT INTO decisioning_worker_state VALUES(?,?,?) ON CONFLICT(agent_id) DO UPDATE SET last_scan=excluded.last_scan,error=excluded.error').run(row.id,typeof last==='string'?mlRevision(last,now()):now(),error);
  });
 }
 const excluded=new Set(planningErrors.map(failure=>failure.id));
 for(let attempts=0;attempts<limit;attempts++){
  const d=mlAtomic(conn,()=>{
   // Each agent with a due live decision gets a turn before any agent repeats.
   const next=conn.prepare(`SELECT d.* FROM resources r LEFT JOIN decisioning_dispatch_turn t ON t.agent_id=r.id
    JOIN decisioning_decisions d ON d.id=(SELECT q.id FROM decisioning_decisions q WHERE
      q.workspace_id=json_extract(r.data_json,'$.workspaceId') AND q.agent_id=r.id AND q.version_id=json_extract(r.data_json,'$.versionId')
      AND q.state='scheduled' AND q.due_at<=? AND q.id NOT IN (SELECT value FROM json_each(?))
      ORDER BY q.due_at,q.id LIMIT 1)
    WHERE ${conditions.join(' AND ')} AND r.id NOT IN (SELECT value FROM json_each(?))
    ORDER BY COALESCE(t.turn,0),r.id LIMIT 1`).get(now(),JSON.stringify(results.map(r=>r.id)),...values,JSON.stringify([...excluded])) as DecisionRow|undefined;
   if(next)conn.prepare(`INSERT INTO decisioning_dispatch_turn VALUES (?,(SELECT COALESCE(MAX(turn),0)+1 FROM decisioning_dispatch_turn))
    ON CONFLICT(agent_id) DO UPDATE SET turn=excluded.turn`).run(next.agent_id);
   return next;
  });
  if(!d)break;
  try{
   const result=await dispatchOne(conn,d,options.dispatch??dispatchDecision);results.push(result);
   if(result.state==='agent_fenced')excluded.add(d.agent_id);
  }catch(failure){
   const error=logError(conn,d.agent_id,failure);
   conn.prepare("UPDATE decisioning_decisions SET state='failed',reason=? WHERE id=? AND state='scheduled'").run(error,d.id);
   results.push({id:d.id,state:'Failed',error});
  }
 }
 return {processed:results.length,planned,results,planningErrors,...(planningErrors.length?{error:'Decisioning planning failed for one or more agents. Inspect agent details.'}:{})};
}
export function processDecisioningLearning(options:{workspaceId?:string;limit?:number;at?:string}={}){
 persistentRuntime();const conn=db(),requested=options.at===undefined?Date.now():Date.parse(options.at),limit=bounded(options.limit,50);
 if(!Number.isFinite(requested))throw new MLRuntimeError('Invalid learning cutoff.');
 const at=new Date(Math.min(requested,Date.now())).toISOString();
 const args:SQLInputValue[]=[at,at];
 let filter='';if(options.workspaceId){filter=' AND d.workspace_id=?';args.push(mlWorkspace(options.workspaceId));}
 const decisions=conn.prepare(`SELECT d.* FROM decisioning_decisions d JOIN resources r ON r.id=d.agent_id WHERE d.trained_at IS NULL AND d.state IN ('unknown','available','accepted','sending','failed') AND (d.state<>'sending' OR d.lease_until<=?) AND d.created_at<=? AND r.status<>'Archived' ${filter} ORDER BY CASE WHEN d.mature_at IS NOT NULL AND d.mature_at<=? AND (d.last_polled IS NULL OR d.last_polled<d.mature_at) THEN 0 ELSE 1 END,COALESCE(d.last_polled,''),d.created_at,d.id LIMIT ?`).all(...args,at,limit) as DecisionRow[];
 const results:{id:string;state:string;error?:string}[]=[];
 for(const d of decisions){try{
  const state=mlAtomic(conn,()=>{
   const current=conn.prepare('SELECT * FROM decisioning_decisions WHERE id=? AND trained_at IS NULL').get(d.id) as DecisionRow|undefined;if(!current)return 'already_processed';
   const a=requireAgent(conn,d.agent_id,d.workspace_id);if(a.status==='Archived')return 'archived';
   conn.prepare('UPDATE decisioning_decisions SET last_polled=? WHERE id=?').run(now(),d.id);
   const c=version(conn,d.version_id,d.agent_id,d.workspace_id).config;
   if(c.mode!=='real'||!profile(conn,d.workspace_id,d.user_id)){conn.prepare("UPDATE decisioning_decisions SET state='excluded' WHERE id=?").run(d.id);return 'excluded';}
   const exposure=syncFeedback(conn,d,c,at);
   if(!exposure||at<exposure.horizon)return 'pending';
   const total=Number(conn.prepare('SELECT COALESCE(SUM(value),0) total FROM decisioning_rewards WHERE decision_id=? AND workspace_id=? AND agent_id=?').get(d.id,d.workspace_id,d.agent_id)?.total);
   const reward=c.objective.type==='click'||c.objective.type==='conversion'?Number(total>0):total;
   const x=JSON.parse(d.context_json).x as number[];
   const arm=armFor(conn,d.workspace_id,d.agent_id,d.version_id,d.action_id,x.length);
   const next=updateArm(arm,x,reward),policyVersion=policySource(conn,d.version_id,d.action_id);
   const gen=Number(conn.prepare('SELECT COALESCE(MAX(generation),0) n FROM decisioning_policies WHERE workspace_id=? AND agent_id=?').get(d.workspace_id,d.agent_id)!.n)+1;
   conn.prepare('INSERT INTO decisioning_policies VALUES(?,?,?,?,?,?,?)').run(policyVersion,d.workspace_id,d.agent_id,d.action_id,gen,JSON.stringify(next),at);
   conn.prepare('UPDATE decisioning_decisions SET reward=?,trained_at=? WHERE id=? AND trained_at IS NULL').run(reward,at,d.id);return 'learned';
  });results.push({id:d.id,state});
 }catch(e){conn.prepare('UPDATE decisioning_decisions SET last_polled=? WHERE id=?').run(at,d.id);results.push({id:d.id,state:'Failed',error:logError(conn,d.agent_id,e)});}}
 return {processed:results.length,learned:results.filter(r=>r.state==='learned').length,results};
}

function metric(){return {audience:0,exposures:0,clickers:0,reward:0,mature:0,rate:null as number|null};}
type Metric=ReturnType<typeof metric>;
const uplift=(ai:Metric,random:Metric)=>ai.rate!==null&&random.rate!==null&&random.rate>0?(ai.rate-random.rate)/random.rate:null;
function reportFor(conn:DatabaseSync,a:Agent,c:DecisioningConfig){
 const ws=a.data.workspaceId,epoch=a.comparisonEpoch??'',v=a.versionId??'',cohorts={AI:metric(),Random:metric()},cutoff=now();
 const days=new Map<string,{day:string;AI:Metric;Random:Metric;provisional:boolean;uplift:number|null}>();
 const comparable=conn.prepare('SELECT id,config_json FROM decisioning_versions WHERE workspace_id=? AND agent_id=? AND epoch=?').all(ws,a.id,epoch).filter(v=>metricKey(JSON.parse(String(v.config_json)))===metricKey(c)).map(v=>v.id);
 const rows=conn.prepare(`WITH rewards AS (
  SELECT decision_id,SUM(value) amount FROM decisioning_rewards WHERE workspace_id=? AND agent_id=? GROUP BY decision_id
 ) SELECT dd.day,dd.cohort,COUNT(*) audience,COUNT(d.exposed_at) exposures,COUNT(d.trained_at) mature,
 SUM(CASE WHEN d.exposed_at IS NOT NULL AND rw.amount>0 THEN 1 ELSE 0 END) responders,
 COALESCE(SUM(COALESCE(d.reward,CASE WHEN ? IN ('click','conversion') THEN CASE WHEN rw.amount>0 THEN 1 ELSE 0 END ELSE rw.amount END)),0) reward,
 MAX(d.mature_at) last_maturity
 FROM decisioning_metric_audience dd LEFT JOIN decisioning_decisions d ON d.workspace_id=dd.workspace_id AND d.agent_id=dd.agent_id AND d.user_id=dd.user_id AND d.day=dd.day AND d.epoch=dd.epoch AND d.version_id IN (SELECT value FROM json_each(?))
 LEFT JOIN rewards rw ON rw.decision_id=d.id
 WHERE dd.workspace_id=? AND dd.agent_id=? AND dd.epoch=? AND dd.metric_key=? GROUP BY dd.day,dd.cohort ORDER BY dd.day`).all(ws,a.id,c.objective.type,JSON.stringify(comparable),ws,a.id,epoch,metricKey(c)) as {day:string;cohort:Cohort;audience:number;exposures:number;mature:number;responders:number;reward:number;last_maturity:string|null}[];
 for(const row of rows){const d=days.get(row.day)??{day:row.day,AI:metric(),Random:metric(),provisional:false,uplift:null};
  const m=d[row.cohort];Object.assign(m,{audience:row.audience,exposures:row.exposures,mature:row.mature,clickers:c.objective.type==='click'?row.responders:0,reward:row.reward,rate:row.reward/row.audience});
  for(const key of ['audience','exposures','clickers','reward','mature'] as const)cohorts[row.cohort][key]+=m[key];
  d.provisional||=(row.last_maturity!==null&&row.last_maturity>cutoff)||Date.parse(row.day+'T00:00:00Z')+(c.objective.horizonDays+1)*DAY>Date.parse(cutoff);d.uplift=uplift(d.AI,d.Random);days.set(row.day,d);
 }
 for(const m of Object.values(cohorts))m.rate=m.audience?m.reward/m.audience:null;
 const learned=policyObservations(conn,ws,a.id,v,resolveGoActions(c).map(action=>action.id));
 return {stage:learned===0?'Collecting evidence':learned<100?'Learning':'Learning with 100+ mature outcomes',policyUpdates:learned,objective:c.objective.type,currency:c.objective.type==='revenue'?c.objective.currency:null,comparisonEpoch:a.comparisonEpoch,cohorts,uplift:uplift(cohorts.AI,cohorts.Random),daily:[...days.values()].slice(-180)};
}
export function getDecisioningReport(id:string,workspaceId:string){
 const conn=db(),ws=mlWorkspace(workspaceId),a=requireAgent(conn,id,ws),c=a.versionId?version(conn,a.versionId,a.id,ws).config:a.data.config;
 if(c.mode==='demo'){
  const row=conn.prepare('SELECT created_at,result_json FROM decisioning_demo_runs WHERE workspace_id=? AND agent_id=? AND version_id=? ORDER BY created_at DESC LIMIT 1').get(ws,id,a.versionId??'');
  const demo=row?JSON.parse(String(row.result_json)):null;
  return {simulated:true,stage:demo?'Simulated':'Awaiting simulation',createdAt:row?.created_at??null,decisions:demo?.decisions??0,rewardTotal:demo?.rewardTotal??null};
 }
 return reportFor(conn,a,c);
}
export function getDecisioningDetail(id:string,workspaceId:string){
 const conn=db(),ws=mlWorkspace(workspaceId),a=requireAgent(conn,id,ws),liveConfig=a.versionId?version(conn,a.versionId,a.id,ws).config:null;
 const log=conn.prepare('SELECT * FROM decisioning_decisions WHERE workspace_id=? AND agent_id=? ORDER BY created_at DESC,id DESC LIMIT 100').all(ws,id) as DecisionRow[];
 return {...a,liveConfig,report:getDecisioningReport(id,ws),decisionLog:log.map(d=>({id:d.id,createdAt:d.created_at,dueAt:d.due_at,userId:d.user_id,cohort:d.cohort,actionId:d.action_id,actionName:JSON.parse(d.action_json).name,dispatchId:d.dispatch_id,status:d.state,reason:d.reason,probability:d.probability,configVersion:d.version_id,policyVersion:d.policy_version,comparisonEpoch:d.epoch,context:JSON.parse(d.context_json),candidates:JSON.parse(d.candidate_json),exposedAt:d.exposed_at,matureAt:d.mature_at,reward:d.reward,trainedAt:d.trained_at}))};
}
