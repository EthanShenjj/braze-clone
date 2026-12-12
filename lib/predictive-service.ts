import 'server-only';
import {randomUUID} from 'node:crypto';
import {mlWorkerStatus} from './ml-common';
import {predictiveDatabase,configuredAudienceUsers,createResource,upsertCampaign,listResources} from './braze-store';
import {audienceRuleIssues} from './campaign-shared';
import {PredictiveError,assertPredictionKind,CHURN_MIN_TRAIN_PER_CLASS,CHURN_MIN_VALID_PER_CLASS,validatePredictiveDefinition,PREDICTIVE_MIN_POSITIVE,PREDICTIVE_MAX_USERS,PREDICTIVE_MAX_EVENTS,DAY,type PredictiveDefinition,type PredictiveModel,type PredictiveKind,type PredictiveMode} from './predictive-model';
import {initializePredictive,listPredictiveModels,requirePredictiveModel,createPredictiveDraft,savePredictiveDraft,enqueuePredictive,archivePredictive,restorePredictive,listPredictiveJobs,getPredictiveAnalytics,publishedPredictiveScores,claimPredictiveJob,heartbeatPredictiveJob,assertPredictiveLease,predictiveVersion,publishPredictiveGeneration,failPredictiveJob,recordPredictiveSchedulingFailure,predictiveTransaction,type PredictiveJob} from './predictive-store';
import {churnEventSource,featureRows,outcomesForWindow,userHoldout,analyticsFromPredictions,demoPredictiveData,isRealPredictiveRecord,FEATURE_NAMES,type PredictiveUser,type PredictiveEvent,type FeatureRow} from './predictive-data';
import {lightGBMProtocol,trainLightGBM,predictLightGBM,predictivePython} from './predictive-engine';

type Row=Record<string,unknown>;
const db=()=>{const d=predictiveDatabase();initializePredictive(d);return d;};
function scope(value:unknown){if(typeof value!=='string'||!value.trim()||value.length>150)throw new PredictiveError('Provide a workspace ID.');return value;}
export function canEditPredictive(){return process.env.BRAZE_PREDICTIVE_READ_ONLY!=='1';}
function edit(){if(!canEditPredictive())throw new PredictiveError('This workspace is read only for predictions.',403);}
function runtimeRequired(){if(process.env.VERCEL)throw new PredictiveError('Predictive training is unavailable on this Vercel runtime. Use persistent self-hosting with Python LightGBM and the predictive worker.',503);}
let healthPromise:Promise<{available:boolean;error?:string;engineVersion?:string}>|undefined,healthAt=0,healthInterpreter="";
export async function predictiveRuntime(workspaceId?:string,kind?:PredictiveKind){const persistent=!process.env.VERCEL;
 if(!persistent)return{available:false,persistent:false,error:'Vercel uses ephemeral SQLite and has no persistent prediction worker. Run this feature on the local / self-hosted deployment.'};
 const interpreter=predictivePython();
 if(!healthPromise||Date.now()-healthAt>60000||healthInterpreter!==interpreter){
  healthAt=Date.now();healthInterpreter=interpreter;
  healthPromise=lightGBMProtocol({action:'health'},interpreter).then(result=>({available:true,engineVersion:String(result.version??"")})).catch(error=>({available:false,error:error.message}));
 }
 const health=await healthPromise,conn=db(),heartbeat=conn.prepare('SELECT * FROM predictive_runtime WHERE id=1').get() as Row|undefined,queue=conn.prepare(`SELECT count(*) AS n FROM predictive_jobs j JOIN predictive_models m ON m.id=j.model_id AND m.workspace_id=j.workspace_id WHERE j.state IN ('Queued','Running') ${workspaceId?'AND m.workspace_id=?':''} ${kind?'AND m.kind=?':''}`).get(...(workspaceId?[workspaceId]:[]),...(kind?[kind]:[])) as {n:number};
 const composite=mlWorkerStatus(conn,'ml'),predictionHeartbeat=heartbeat?String(heartbeat.heartbeat_at):null,heartbeatAt=composite.active?composite.heartbeatAt:predictionHeartbeat,workerActive=composite.active||Boolean(predictionHeartbeat&&String(heartbeat?.worker_id??'').startsWith('predictive-')&&Date.now()-Date.parse(predictionHeartbeat)>=0&&Date.now()-Date.parse(predictionHeartbeat)<60000);
 return{...health,persistent,interpreter:process.env.PREDICTIVE_PYTHON?"PREDICTIVE_PYTHON":"PATH python3",heartbeatAt,workerActive,queueCount:queue.n,...(!workerActive&&health.available?{warning:'No recent prediction worker heartbeat. Start npm run ml:worker (or predictive:worker) or explicitly process pending work.'}:{})};
}
const workspaceUserSQL="COALESCE(json_extract(attributes_json,'$.workspaceId'),json_extract(attributes_json,'$.workspace_id'),'local')=?";
function currentUsers(workspaceId:string):PredictiveUser[]{const rows=db().prepare(`SELECT id,attributes_json FROM users WHERE ${workspaceUserSQL} ORDER BY id`).all(workspaceId) as Row[];if(rows.length>PREDICTIVE_MAX_USERS)throw new PredictiveError(`This local engine supports at most ${PREDICTIVE_MAX_USERS.toLocaleString()} workspace users. Partition the data before training.`,400);
 return rows.flatMap(r=>{const attributes=JSON.parse(String(r.attributes_json));if(!isRealPredictiveRecord(attributes))return[];return[{id:String(r.id),attributes,createdAt:String(attributes.created_at??attributes.createdAt??'')}];});}
function selectedUsers(d:PredictiveDefinition,workspaceId:string,all:PredictiveUser[]):PredictiveUser[]{if(!d.audience.length)return all;const ids=new Set(configuredAudienceUsers({channel:'push',config:{workspaceId,audienceGroups:d.audience}}).map(u=>u.id));return all.filter(u=>ids.has(u.id));}
function requiresCollection(d:PredictiveDefinition){return d.fullFilter||d.audience.some(g=>g.rules.length>0);}
function assertNoPredictiveRecursion(d:PredictiveDefinition,workspaceId:string,ownId?:string){
 if(!ownId)return;
 const resources=listResources('segments').filter(r=>String(r.data.workspaceId??'local')===workspaceId),seenResources=new Set<string>();
 const visit=(value:unknown,path:Set<string>)=>{if(!value||typeof value!=='object')return;if(Array.isArray(value)){for(const item of value)visit(item,path);return;}
  const object=value as Record<string,unknown>,params=object.params&&typeof object.params==='object'?object.params as Record<string,unknown>:{};
  if(['event_likelihood_score','event_likelihood_category','churn_risk_score'].includes(String(object.field))){const id=String(params.predictionId??'');if(path.has(id))throw new PredictiveError('Prediction audiences cannot recursively reference their own scores.');if(id){const referenced=requirePredictiveModel(db(),id,workspaceId);visit(referenced.definition,new Set([...path,id]));}}
  const segmentId=String(params.segmentId??(String(object.field).startsWith('segment:')?String(object.field).slice(8):''));if(segmentId&&!seenResources.has(segmentId)){seenResources.add(segmentId);const source=resources.find(r=>r.id===segmentId||r.name===segmentId);if(source)visit(source.data,path);}
  for(const [key,nested] of Object.entries(object))if(key!=='params')visit(nested,path);
 };
 visit(d,new Set([ownId]));
}
function validateDefinitionForWorkspace(value:unknown,workspaceId:string,ownId?:string){const d=validatePredictiveDefinition(value);assertNoPredictiveRecursion(d,workspaceId,ownId);for(const g of d.audience)for(const r of g.rules){const issues=audienceRuleIssues(r);if(issues.length)throw new PredictiveError(issues.join(' '));if(ownId&&r.params?.predictionId===ownId)throw new PredictiveError('A prediction cannot use its own scores to define its training audience.');}
 // Compile every rule now; this reuses the actual Segment / Campaign / Canvas evaluator,
 // validating workspace-bound resources and indirect recursion before creating a job.
 if(d.audience.length){try{configuredAudienceUsers({channel:'push',config:{workspaceId,audienceGroups:d.audience}});}catch(error){if(error instanceof PredictiveError)throw error;throw new PredictiveError(error instanceof Error?error.message:'The prediction audience is invalid.');}}
 d.fullFilter=requiresCollection(d);
 const customNames=d.churn?d.churn.rules.filter(r=>r.eventType==='custom').map(r=>r.eventName):d.eventType==='custom'?[d.eventName]:[];
 if(customNames.length){const catalog=eventCatalog(workspaceId,d.churn?'churn':'event');if(customNames.some(name=>!catalog.includes(name)))throw new PredictiveError('Choose a custom event recorded in this workspace.');}return d;}
export function eventCatalog(workspaceId:string,kind:PredictiveKind='event'){
 const names=new Set<string>();
 for(const row of db().prepare("SELECT name,data_json FROM resources WHERE type='user-events' AND COALESCE(json_extract(data_json,'$.workspaceId'),'local')=? AND json_extract(data_json,'$.productId') IS NULL").all(workspaceId) as Row[]){const event=JSON.parse(String(row.data_json));if(!event.message&&isRealPredictiveRecord(event)&&(kind==='event'||churnEventSource({name:String(row.name),source:eventSource(event)})==='custom'))names.add(String(row.name));}
 return[...names].sort();
}
function eventSource(details:Row):PredictiveEvent['source']{
 const source=details.source??details.eventType??details.event_type??details.sourceType;
 return ['purchase','session','order','uninstall','custom'].includes(String(source))?source as PredictiveEvent['source']:undefined;
}
export function loadPredictiveHistory(workspaceId:string,at:string,kind:PredictiveKind='event'):{users:PredictiveUser[];events:PredictiveEvent[]}{
 const conn=db(),users=currentUsers(workspaceId),ids=new Set(users.map(u=>u.id)),events:PredictiveEvent[]=[];
 const count=conn.prepare("SELECT count(*) AS n FROM resources WHERE type='user-events' AND COALESCE(json_extract(data_json,'$.workspaceId'),'local')=?").get(workspaceId) as {n:number};if(count.n>PREDICTIVE_MAX_EVENTS)throw new PredictiveError(`This local engine supports at most ${PREDICTIVE_MAX_EVENTS.toLocaleString()} historical records. No silent sampling is performed.`);
 for(const r of conn.prepare("SELECT name,data_json FROM resources WHERE type='user-events' AND COALESCE(json_extract(data_json,'$.workspaceId'),'local')=? ORDER BY id").all(workspaceId) as Row[]){const d=JSON.parse(String(r.data_json)),time=String(d.createdAt??d.timestamp??d.time??'');if(!ids.has(String(d.userId))||!isRealPredictiveRecord(d)||!Number.isFinite(Date.parse(time))||Date.parse(time)>Date.parse(at))continue;
  const price=Number(d.price??d.properties?.total_price??d.properties?.total??d.properties?.revenue??0),quantity=Number(d.quantity??1);events.push({userId:String(d.userId),workspaceId,name:String(r.name),at:new Date(time).toISOString(),amount:Number.isFinite(price*quantity)?price*quantity:0,purchase:d.productId!==undefined&&d.productId!==null,...(kind==='churn'?{source:eventSource(d),message:d.message===true}:{})});
 }
 if(kind==='churn'){
  const logged=new Set(events.filter(e=>churnEventSource(e)==='uninstall').map(e=>JSON.stringify([e.userId,e.at])));
  for(const user of users){
   const timestamp=user.attributes?.uninstall_date??user.attributes?.uninstalled_at;
   if(typeof timestamp!=='string')continue;
   const time=Date.parse(timestamp);
   if(Number.isFinite(time)&&time<=Date.parse(at)&&!logged.has(JSON.stringify([user.id,new Date(time).toISOString()]))){
    events.push({userId:user.id,workspaceId,source:'uninstall',name:'app_uninstalled',at:new Date(time).toISOString(),amount:0});
   }
  }
 }
 // Message history must be real, timestamped, and scoped by source workspace as well as user.
 const messageRows=conn.prepare(`SELECT e.user_id,e.event_type,e.created_at,e.data_json,c.config_json,r.data_json AS source_json FROM message_events e LEFT JOIN campaigns c ON c.id=e.campaign_id LEFT JOIN resources r ON r.id=e.campaign_id WHERE e.created_at<=? AND e.event_type IN ('opened','clicked','engaged','conversion') AND (COALESCE(json_extract(c.config_json,'$.workspaceId'),json_extract(r.data_json,'$.workspaceId'),'local')=?) ORDER BY e.id LIMIT ?`).all(at,workspaceId,PREDICTIVE_MAX_EVENTS+1) as Row[];
 if(messageRows.length+events.length>PREDICTIVE_MAX_EVENTS)throw new PredictiveError('The workspace exceeds the local historical record budget.');
 for(const r of messageRows){const details=JSON.parse(String(r.data_json)),time=String(r.created_at);if(!ids.has(String(r.user_id))||!isRealPredictiveRecord(details)||!Number.isFinite(Date.parse(time)))continue;if(details.workspaceId!==undefined&&details.workspaceId!==workspaceId)continue;events.push({userId:String(r.user_id),workspaceId,name:'message_'+String(r.event_type),at:new Date(time).toISOString(),amount:0,message:true});}
 const earliest=new Map<string,string>();for(const e of events){if(!earliest.has(e.userId)||e.at<earliest.get(e.userId)!)earliest.set(e.userId,e.at);}
 // Attribute creation timestamps are immutable account-age metadata; no cumulative attributes
 // enter features. If absent, the first actual event establishes an observed existence bound.
 for(const u of users){if(!Number.isFinite(Date.parse(u.createdAt)))u.createdAt=earliest.get(u.id)??at;}
 return{users,events};
}
function trainingData(d:PredictiveDefinition,workspaceId:string,at:string,mode:PredictiveMode){const history=mode==='demo'?demoPredictiveData(at,d):loadPredictiveHistory(workspaceId,at,d.churn?'churn':'event'),effectiveWorkspace=mode==='demo'?'__demo__':workspaceId;
 const users=mode==='demo'?history.users:selectedUsers(d,workspaceId,history.users);
 return{users,events:history.events,effectiveWorkspace};}
function historicalSplits(users:PredictiveUser[],events:PredictiveEvent[],d:PredictiveDefinition,workspaceId:string,at:string){const validAt=new Date(Date.parse(at)-d.windowDays*DAY).toISOString(),trainAt=new Date(Date.parse(at)-2*d.windowDays*DAY).toISOString();const train=featureRows(users,events,d,workspaceId,trainAt),valid=featureRows(users,events,d,workspaceId,validAt);return{train,valid,trainAt,validAt};}
function splitIssues(rows:FeatureRow[],label:string,minimum=2){
 const positive=rows.filter(r=>r.y===1).length,negative=rows.length-positive;
 return positive<minimum||negative<minimum?[`${label} needs at least ${minimum} positive and ${minimum} negative mature samples (found ${positive} and ${negative}).`]:[];
}
function collectionMinimum(d:PredictiveDefinition){
 return d.churn?2*(CHURN_MIN_TRAIN_PER_CLASS+CHURN_MIN_VALID_PER_CLASS):PREDICTIVE_MIN_POSITIVE+4;
}
export function checkPredictiveData(input:{workspaceId:string;definition:unknown;mode?:PredictiveMode},at=new Date().toISOString(),kind?:PredictiveKind){
 const workspaceId=scope(input.workspaceId),mode=input.mode??'full';
 if(!['full','preview','demo'].includes(mode))throw new PredictiveError('Choose a valid prediction mode.');
 const d=mode==='demo'?validatePredictiveDefinition(input.definition):validateDefinitionForWorkspace(input.definition,workspaceId);
 if(kind)assertPredictionKind(d,kind);
 const {users,events,effectiveWorkspace}=trainingData(d,workspaceId,at,mode),needsCollection=mode!=='demo'&&requiresCollection(d);
 const split=historicalSplits(users,events,d,effectiveWorkspace,at);
 const positive=split.train.filter(r=>r.y===1).length,negative=split.train.length-positive;
 const realChurn=Boolean(d.churn)&&mode!=='demo',minPositive=mode==='demo'?0:d.churn?CHURN_MIN_TRAIN_PER_CLASS:PREDICTIVE_MIN_POSITIVE;
 const minValidationPerClass=realChurn?CHURN_MIN_VALID_PER_CLASS:2;
 const warnings:string[]=[];
 if(!d.churn&&mode!=='demo'&&positive<PREDICTIVE_MIN_POSITIVE)warnings.push(needsCollection?`Historical target users: ${positive.toLocaleString()}. Collection can start now; at least ${PREDICTIVE_MIN_POSITIVE.toLocaleString()} positive users and both classes are required after the saved window matures.`:`At least ${PREDICTIVE_MIN_POSITIVE.toLocaleString()} distinct target-event users in the mature training window are required; found ${positive.toLocaleString()}.`);
 const eligible=d.churn||needsCollection?featureRows(users,events,d,effectiveWorkspace,at).length:users.length;
 const required=collectionMinimum(d);
 let canBuild:boolean;
 if(needsCollection){
  warnings.push('Full Filter Mode saves the current eligible audience and features, then waits one complete window for labels. The first report uses disjoint user holdout validation.');
  if(realChurn)warnings.push(`The mature cohort needs ${CHURN_MIN_TRAIN_PER_CLASS} training and ${minValidationPerClass} validation users per class.`);
  if(eligible<required)warnings.push(`Full Filter collection requires at least ${required.toLocaleString()} eligible snapshot users.`);
  canBuild=eligible>=required;
 }else{
  if(users.length<8)warnings.push('At least eight eligible users are required for independent two-class validation.');
  warnings.push(...splitIssues(split.train,'Training window',realChurn?CHURN_MIN_TRAIN_PER_CLASS:2),...splitIssues(split.valid,'Validation window',minValidationPerClass));
  canBuild=warnings.length===0;
 }
 const validationPositive=split.valid.filter(row=>row.y===1).length;
 return{eligible,positive,negative,validationPositive,validationNegative:split.valid.length-validationPositive,canBuild,warnings,needsCollection,
   labelWindowDays:d.windowDays,maturesAt:needsCollection?new Date(Date.parse(at)+d.windowDays*DAY).toISOString():at,
   validationMode:needsCollection?'user_holdout':'out_of_time',dataCutoff:at,minPositive,minValidationPerClass,historyStart:events.length?events.reduce((first,e)=>e.at<first?e.at:first,events[0].at):null};
}
export async function listPredictiveEvents(workspaceId:string,kind:PredictiveKind='event'){
 scope(workspaceId);return{models:listPredictiveModels(db(),workspaceId,kind),events:eventCatalog(workspaceId,kind),runtime:await predictiveRuntime(workspaceId,kind),capabilities:{maxActive:5,minPositive:kind==='churn'?CHURN_MIN_TRAIN_PER_CLASS:PREDICTIVE_MIN_POSITIVE,minValidationPerClass:kind==='churn'?CHURN_MIN_VALID_PER_CLASS:2,canEdit:canEditPredictive()}};
}
function scoreRange(min:unknown=0,max:unknown=100){const a=Number(min),b=Number(max);if(!Number.isFinite(a)||!Number.isFinite(b)||a<0||b>100||a>b)throw new PredictiveError('Choose an ordered score range between 0 and 100.');return[a,b];}
export function predictiveReferences(id:string,workspaceId:string){const conn=db();requirePredictiveModel(conn,id,workspaceId);const resources=conn.prepare("SELECT id,name,status,type FROM resources WHERE type IN ('segments','canvas') AND status<>'Archived' AND COALESCE(json_extract(data_json,'$.workspaceId'),'local')=? AND EXISTS(SELECT 1 FROM json_tree(data_json) WHERE key='predictionId' AND value=?)").all(workspaceId,id) as Row[];const campaigns=conn.prepare("SELECT id,name,status FROM campaigns WHERE status<>'Archived' AND COALESCE(json_extract(config_json,'$.workspaceId'),'local')=? AND EXISTS(SELECT 1 FROM json_tree(config_json) WHERE key='predictionId' AND value=?)").all(workspaceId,id) as Row[];return{segments:resources.filter(r=>r.type==='segments'),canvases:resources.filter(r=>r.type==='canvas'),campaigns};}
function historicalBacktest(model:PredictiveModel,minScore:number,maxScore:number,maxExclusive:boolean){
 const conn=db(),now=new Date().toISOString(),currentTime=Date.parse(now);
 const generations=conn.prepare(`SELECT g.generation_id,g.version_id,g.scored_at,g.score_count,v.revision,v.analytics_json
  FROM predictive_generations g JOIN predictive_versions v ON v.id=g.version_id AND v.workspace_id=g.workspace_id AND v.model_id=g.model_id
  WHERE g.model_id=? AND g.workspace_id=? ORDER BY julianday(g.scored_at) DESC,g.rowid DESC`).all(model.id,model.workspaceId) as Row[];
 const candidates=generations.flatMap(row=>{
  const analytics=JSON.parse(String(row.analytics_json)) as {definition?:PredictiveDefinition;validation?:{score:number;label:number}[]};
  const definition=analytics.definition??(Number(row.revision)===model.definitionRevision?model.definition:undefined);
  if(!definition||!Number.isInteger(definition.windowDays)||definition.windowDays<1||definition.windowDays>60)return[];
  const end=Date.parse(String(row.scored_at))+definition.windowDays*DAY;
  return Number.isFinite(end)?[{row,definition,validation:analytics.validation??[],end}]:[];
 });
 // Daily refresh must not reset the outcome clock of previous generations.
 const mature=model.mode!=='demo'?candidates.find(c=>c.end<=currentTime):undefined;
 const selected=mature??candidates[0];
 const scores=selected?publishedPredictiveScores(conn,{...model,generationId:String(selected.row.generation_id)}):[];
 const matches=(score:number)=>score>=minScore&&(maxExclusive?score<maxScore:score<=maxScore);
 const range=scores.filter(s=>matches(s.score)),validation=selected?.validation.filter(v=>matches(v.score))??[];
 const precision=validation.length?validation.filter(v=>v.label===1).length/validation.length:null;
 let positive=0,actualPositive:number|null=null;
 if(mature){const history=loadPredictiveHistory(model.workspaceId,now,model.kind),start=Date.parse(String(mature.row.scored_at));
  const positives=outcomesForWindow(scores.map(s=>s.userId),history.events,mature.definition,model.workspaceId,start,mature.end);
  positive=scores.filter(s=>positives.has(s.userId)).length;actualPositive=range.filter(s=>positives.has(s.userId)).length;
 }
 return{generationId:selected?String(selected.row.generation_id):model.generationId,versionId:selected?String(selected.row.version_id):model.versionId,scoredAt:selected?String(selected.row.scored_at):model.lastScoredAt,windowEnd:selected?new Date(selected.end).toISOString():null,mature:mature?scores.length:0,positive,pending:mature?0:selected?scores.length:model.scoreCount,selection:{minScore,maxScore,maxExclusive,count:range.length,actualPositive,actualNegative:actualPositive===null?null:range.length-actualPositive,expectedPositive:precision===null?null:range.length*precision,expectedNegative:precision===null?null:range.length*(1-precision),validationCount:validation.length}};
}
export function getPredictiveEvent(id:string,workspaceId:string,minScore?:unknown,maxScore?:unknown,maxExclusive=false,kind:PredictiveKind='event'){scope(workspaceId);const conn=db(),model=requirePredictiveModel(conn,id,workspaceId,kind),[min,max]=scoreRange(minScore,maxScore),analytics=getPredictiveAnalytics(conn,model,min,max,maxExclusive);
 if(model.lastScoredAt)analytics.backtest=historicalBacktest(model,min,max,maxExclusive);
 return{model,analytics,jobs:listPredictiveJobs(conn,id,workspaceId),references:predictiveReferences(id,workspaceId)};}

export function createPredictiveEvent(input:Record<string,unknown>,kind:PredictiveKind=(input.kind??'event') as PredictiveKind){edit();
 if(input.kind!==undefined&&input.kind!==kind)throw new PredictiveError('The request must match the prediction kind.');
 const workspaceId=scope(input.workspaceId),mode=(input.mode??'full') as PredictiveMode,definition=mode==='demo'?validatePredictiveDefinition(input.definition):validateDefinitionForWorkspace(input.definition,workspaceId);return{model:createPredictiveDraft(db(),{workspaceId,kind,name:String(input.name??''),description:String(input.description??''),mode,definition})};}
export function updatePredictiveEvent(id:string,input:Record<string,unknown>,kind:PredictiveKind='event'){edit();const workspaceId=scope(input.workspaceId),m=requirePredictiveModel(db(),id,workspaceId,kind),definition=m.mode==='demo'?validatePredictiveDefinition(input.definition):validateDefinitionForWorkspace(input.definition,workspaceId,id);return{model:savePredictiveDraft(db(),id,{workspaceId,name:String(input.name??''),description:String(input.description??''),definition,expectedUpdatedAt:input.expectedUpdatedAt})};}
function collectSnapshot(model:PredictiveModel,at:string){
 const data=trainingData(model.definition,model.workspaceId,at,model.mode),rows=featureRows(data.users,data.events,model.definition,data.effectiveWorkspace,at).map(r=>({...r,y:0}));
 if(model.mode!=='demo'&&rows.length<collectionMinimum(model.definition))throw new PredictiveError(`Full Filter collection requires at least ${collectionMinimum(model.definition).toLocaleString()} eligible snapshot users.`);
 return{rows,dueAt:new Date(Date.parse(at)+model.definition.windowDays*DAY).toISOString()};
}
export async function predictiveAction(id:string,input:Record<string,unknown>,at=new Date().toISOString(),kind:PredictiveKind='event'):Promise<Record<string,unknown>>{
 edit();const workspaceId=scope(input.workspaceId),conn=db(),m=requirePredictiveModel(conn,id,workspaceId,kind),expected=input.expectedUpdatedAt;
 if(input.action==='archive'){const references=predictiveReferences(id,workspaceId);return{model:archivePredictive(conn,id,workspaceId,expected,at),references};}
 if(input.action==='restore')return{model:restorePredictive(conn,id,workspaceId,expected,at)};
 if(['build','retrain','refresh'].includes(String(input.action))){runtimeRequired();const runtime=await predictiveRuntime();if(!runtime.available)throw new PredictiveError(runtime.error??'Python LightGBM is unavailable.',503);
  if(input.action==='refresh')return{model:enqueuePredictive(conn,m,'score',expected,at)};
  if(input.action==='retrain'&&!m.versionId)throw new PredictiveError('Build this prediction before retraining it.');const check=checkPredictiveData({workspaceId,definition:m.definition,mode:m.mode},at);if(!check.canBuild)throw new PredictiveError(check.warnings.join(' '));
  return{model:enqueuePredictive(conn,m,'train',expected,at,check.needsCollection?collectSnapshot(m,at):undefined)};
 }
 if(['create-segment','create-campaign'].includes(String(input.action))){if(expected!==m.updatedAt)throw new PredictiveError('The prediction changed. Refresh before creating an audience.',409);if(m.mode!=='full'||!m.generationId||!['Active','Training','Collecting'].includes(m.status))throw new PredictiveError('Only successfully built full predictions can create targeting audiences.',403);const[min,max]=scoreRange(input.minScore,input.maxScore),maxExclusive=input.maxExclusive===true,field=m.kind==='churn'?'churn_risk_score':'event_likelihood_score',rules=maxExclusive?[{id:randomUUID(),field,operator:'greater_or_equal' as const,value:String(min),params:{predictionId:id}},{id:randomUUID(),field,operator:'less_than' as const,value:String(max),params:{predictionId:id}}]:[{id:randomUUID(),field,operator:'between' as const,value:String(min),value2:String(max),params:{predictionId:id}}],groups=[{id:randomUUID(),operator:'AND' as const,exclude:false,rules}];
  if(input.action==='create-segment'){const resource=createResource({type:'segments',name:`${m.name}: ${min}–${max}`,status:'Draft',data:{workspaceId,audienceGroups:groups,filters:rules,filterOperator:'AND',predictionId:id}});return{model:m,resource,url:`/engagement/segmenter/edit/${resource.id}/${encodeURIComponent(workspaceId)}`};}
  const resource=upsertCampaign({id:'campaign_'+randomUUID(),name:`${m.name}: ${min}–${max}`,channel:'email',status:'Draft',schedule:'Scheduled',config:{workspaceId,audienceGroups:groups},audience:'All Users',sent:0,edited:at});return{model:m,resource,url:`/engagement/campaigns/${resource.id}?step=compose&workspace=${encodeURIComponent(workspaceId)}`};
 }
 throw new PredictiveError('Unknown prediction action.');
}
export function exportPredictiveScores(id:string,workspaceId:string,kind:PredictiveKind='event'){scope(workspaceId);const conn=db(),m=requirePredictiveModel(conn,id,workspaceId,kind),cell=(s:unknown)=>`"${String(s??'').replaceAll('"','""')}"`;return['Prediction,User ID,Score,Category,Scored At,Version,Mode',...publishedPredictiveScores(conn,m).map(r=>[m.name,r.userId,r.score,r.category,r.scoredAt,r.versionId,m.mode].map(cell).join(','))].join('\r\n');}

function schedulePredictive(at:string,workspaceId?:string,kind?:PredictiveKind){const conn=db(),models=(conn.prepare(`SELECT id,workspace_id FROM predictive_models WHERE status IN ('Active','Collecting','Training') ${workspaceId?'AND workspace_id=?':''} ${kind?'AND kind=?':''}`).all(...(workspaceId?[workspaceId]:[]),...(kind?[kind]:[])) as Row[]).map(r=>requirePredictiveModel(conn,String(r.id),String(r.workspace_id)));
 let queued=0;const failures:{modelId:string;workspaceId:string;error:string}[]=[];
 for(const model of models){
  const pending=conn.prepare("SELECT kind FROM predictive_jobs WHERE model_id=? AND state IN ('Queued','Running')").all(model.id) as {kind:string}[];
  const trainDue=model.mode==='full'&&model.status==='Active'&&!pending.some(j=>j.kind==='train')&&model.nextTrainAt&&model.nextTrainAt<=at,scoreDue=Boolean(model.generationId)&&!pending.some(j=>j.kind==='score')&&model.mode==='full'&&model.nextScoreAt&&model.nextScoreAt<=at;
  if(!trainDue&&!scoreDue)continue;
  const kind=trainDue?'train':'score';
  try{enqueuePredictive(conn,model,kind,model.updatedAt,at,trainDue&&requiresCollection(model.definition)?collectSnapshot(model,at):undefined);queued++;}
  catch(error){
   failures.push({modelId:model.id,workspaceId:model.workspaceId,error:error instanceof Error?error.message:'Prediction scheduling failed.'});
   // Bad audience dependencies / capacity in one model must not block unrelated queues.
   // The short transaction fences archive/edit races and backs off both due schedules.
   try{recordPredictiveSchedulingFailure(conn,model,kind,error,at);}catch{}
  }
 }
 return{queued,failures};
}

function snapshotSplit(job:PredictiveJob,model:PredictiveModel,data:ReturnType<typeof trainingData>,at:string){const snapshots=db().prepare('SELECT * FROM predictive_snapshots WHERE model_id=? AND workspace_id=? AND revision=? AND due_at<=? ORDER BY observed_at').all(model.id,model.workspaceId,job.revision,at) as Row[];if(!snapshots.length)throw new PredictiveError('Full Filter snapshot labels are not mature yet.');
 const label=(snapshot:Row):FeatureRow[]=>{const rows=JSON.parse(String(snapshot.rows_json)) as FeatureRow[],start=Date.parse(String(snapshot.observed_at)),end=Date.parse(String(snapshot.due_at)),positive=outcomesForWindow(rows.map(r=>r.userId),data.events,model.definition,data.effectiveWorkspace,start,end);return rows.map(r=>({...r,y:positive.has(r.userId)?1:0}));};
 const latest=snapshots[snapshots.length-1],earlier=[...snapshots].reverse().find(s=>String(s.due_at)<=String(latest.observed_at)&&s.id!==latest.id);
 if(earlier)return{train:label(earlier),valid:label(latest),validationMode:'out_of_time' as const,trainAt:String(earlier.observed_at),validAt:String(latest.observed_at)};
 return{...userHoldout(label(latest),model.kind==='churn'?CHURN_MIN_TRAIN_PER_CLASS:2,model.kind==='churn'?CHURN_MIN_VALID_PER_CLASS:2),validationMode:'user_holdout' as const,trainAt:String(latest.observed_at),validAt:String(latest.observed_at)};
}
async function executePredictiveJob(job:PredictiveJob,at:string){const conn=db(),model=assertPredictiveLease(conn,job),definition=model.definition;
 // A scoring job also fences against an intervening retraining version publication.
 const startingVersion=model.versionId,data=trainingData(definition,model.workspaceId,at,model.mode),current=featureRows(data.users,data.events,definition,data.effectiveWorkspace,at);
 let artifact:null|{modelText:string;featureNames:string[];analytics:ReturnType<typeof analyticsFromPredictions>;validation:ReturnType<typeof analyticsFromPredictions>['validation'];engine:string}=null;
 let modelText:string;
 if(job.kind==='train'){
  const split=model.mode!=='demo'&&requiresCollection(definition)?snapshotSplit(job,model,data,at):{...historicalSplits(data.users,data.events,definition,data.effectiveWorkspace,at),validationMode:'out_of_time' as const};
  const realChurn=model.kind==='churn'&&model.mode!=='demo';
  const issues=[...splitIssues(split.train,'Training set',realChurn?CHURN_MIN_TRAIN_PER_CLASS:2),...splitIssues(split.valid,'Validation set',realChurn?CHURN_MIN_VALID_PER_CLASS:2)];if(issues.length)throw new PredictiveError(issues.join(' '));
  if(model.mode!=='demo'&&model.kind==='event'){const positive=new Set((split.validationMode==='user_holdout'?[...split.train,...split.valid]:split.train).filter(r=>r.y===1).map(r=>r.userId)).size;if(positive<PREDICTIVE_MIN_POSITIVE)throw new PredictiveError(`At least ${PREDICTIVE_MIN_POSITIVE} distinct target-event users in the mature training window are required.`);}
  const fit=await trainLightGBM({trainX:split.train.map(r=>r.x),trainY:split.train.map(r=>r.y),validX:split.valid.map(r=>r.x),validY:split.valid.map(r=>r.y),featureNames:FEATURE_NAMES});
  const analytics=analyticsFromPredictions(split.train,split.valid,fit.validationPredictions,split.validationMode,at);analytics.definition=structuredClone(definition);analytics.engine=`Official LightGBM ${fit.version} binary GBDT`;analytics.parameters=fit.parameters;analytics.trainingInterval={observedAt:split.trainAt,labelEnd:new Date(Date.parse(split.trainAt)+definition.windowDays*DAY).toISOString()};analytics.validationInterval={observedAt:split.validAt,labelEnd:new Date(Date.parse(split.validAt)+definition.windowDays*DAY).toISOString()};artifact={modelText:fit.modelText,featureNames:FEATURE_NAMES,analytics,validation:analytics.validation,engine:'lightgbm'};modelText=fit.modelText;
 }else{const version=predictiveVersion(conn,model);if(!version)throw new PredictiveError('The published LightGBM artifact is missing. Rebuild the model.');const names=JSON.parse(String(version.feature_names_json));if(JSON.stringify(names)!==JSON.stringify(FEATURE_NAMES))throw new PredictiveError('The model feature schema changed. Retrain before scoring.');modelText=String(version.model_text);}
 const probabilities=await predictLightGBM(modelText,current.map(r=>r.x));if(probabilities.length!==current.length)throw new PredictiveError('LightGBM did not return one score per audience user.');
 if(artifact){const mean=probabilities.length?probabilities.reduce((sum,p)=>sum+p,0)/probabilities.length:0;artifact.analytics.correlations=FEATURE_NAMES.map((name,index)=>{const matching=current.flatMap((row,i)=>row.x[index]>0&&(!name.startsWith('days_since')||row.x[index]<30)?[probabilities[i]]:[]);return{name,count:matching.length,ratio:mean&&matching.length?matching.reduce((sum,p)=>sum+p,0)/matching.length/mean:0};}).filter(r=>r.count>0&&Number.isFinite(r.ratio)).sort((a,b)=>b.ratio-a.ratio);}
 if(job.kind==='score'&&requirePredictiveModel(conn,model.id,model.workspaceId).versionId!==startingVersion)throw new PredictiveError('A newer trained version replaced this scoring job. Retry scores.',409);
 return publishPredictiveGeneration(conn,job,artifact,current.map((r,i)=>({userId:r.userId,probability:probabilities[i]})),at);
}
export async function processPredictiveWork(options:{at?:string;limit?:number;workspaceId?:string;workerId?:string;kind?:PredictiveKind}={}){
 runtimeRequired();const at=options.at??new Date().toISOString();if(!Number.isFinite(Date.parse(at)))throw new PredictiveError('Provide a valid worker time.');const limit=options.limit??1;if(!Number.isInteger(limit)||limit<1||limit>5)throw new PredictiveError('A worker pass can process 1–5 jobs.');const conn=db(),workerId=options.workerId??`process-${process.pid}`;
 const heartbeat=()=>conn.prepare('INSERT INTO predictive_runtime VALUES(1,?,?,NULL) ON CONFLICT(id) DO UPDATE SET heartbeat_at=excluded.heartbeat_at,worker_id=excluded.worker_id,error=NULL').run(new Date().toISOString(),workerId);heartbeat();let queued=0;let schedulerErrors:{modelId:string;workspaceId:string;error:string}[]=[];const results:{id:string;state:string;error?:string}[]=[];
 try{const scheduled=schedulePredictive(at,options.workspaceId,options.kind);queued=scheduled.queued;schedulerErrors=scheduled.failures;for(let i=0;i<limit;i++){const job=claimPredictiveJob(conn,at,options.workspaceId,undefined,options.kind);if(!job)break;
  const interval=setInterval(()=>{try{heartbeat();heartbeatPredictiveJob(conn,job);}catch{}},10000);
  try{await executePredictiveJob(job,at);results.push({id:job.id,state:'Succeeded'});}catch(error){failPredictiveJob(conn,job,error,at);results.push({id:job.id,state:'Failed',error:error instanceof Error?error.message:'Prediction job failed.'});}finally{clearInterval(interval);heartbeat();}
 }}catch(error){conn.prepare('UPDATE predictive_runtime SET error=? WHERE id=1').run(error instanceof Error?error.message:'Prediction worker failed.');throw error;}
 return{queued,processed:results.length,results,schedulerErrors,at};
}
export async function runPredictiveEvents(input:Record<string,unknown>,kind:PredictiveKind='event'){edit();const workspaceId=scope(input.workspaceId);return processPredictiveWork({workspaceId,limit:1,kind});}
export async function predictiveResponse(operation:()=>unknown|Promise<unknown>){try{return Response.json(await operation(),{headers:{'Cache-Control':'no-store'}});}catch(error){return Response.json({error:error instanceof Error?error.message:'Predictive Events request failed.'},{status:error instanceof PredictiveError?error.status:500,headers:{'Cache-Control':'no-store'}});}}
export async function predictiveBody(request:Request):Promise<Record<string,unknown>>{const text=await request.text();if(text.length>200000)throw new PredictiveError('The prediction request is too large.');let input:unknown;try{input=JSON.parse(text);}catch{throw new PredictiveError('Provide a valid JSON body.');}if(!input||typeof input!=='object'||Array.isArray(input))throw new PredictiveError('Provide a JSON object.');return input as Record<string,unknown>;}
