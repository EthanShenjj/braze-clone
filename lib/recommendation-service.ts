import {randomUUID} from 'node:crypto';
import {predictiveDatabase} from './braze-store';
import {MLRuntimeError,mlAtomic,mlRevision,mlWorkerStatus,mlWorkspace} from './ml-common';
import {customEventSuggestions,resourceScope,trainingData} from './recommendation-data';
import {recommendationConfig,validateBuild,workspaceRecommendationPlan} from './recommendation-model';
import {computeRecommendation,recommendationEngineHealth} from './recommendation-engine';
import {assertExpected,claimRecommendationJob,enqueueRecommendation,finishRecommendationJob,initializeRecommendations,invalidateRecommendation,recommendationModels,requireRecommendation,resolveRecommendationItems} from './recommendation-store';
import type {DatabaseSync} from 'node:sqlite';

type Input=Record<string,unknown>;
function database(){const db=predictiveDatabase();initializeRecommendations(db);return db;}
function persistent(){if(process.env.VERCEL)throw new MLRuntimeError('Vercel cannot persist recommendation jobs. Use a self-hosted ML worker.',503);}
function edit(){if(process.env.BRAZE_RECOMMENDATION_READ_ONLY==='1')throw new MLRuntimeError('Recommendation editing is disabled.',403);}
function names(db:DatabaseSync,scope:string,input:unknown,except=''){
  if(typeof input!=='string'||!input.trim()||input.trim().length>150)throw new MLRuntimeError('Provide a recommendation name of 1–150 characters.');
  const name=input.trim();
  if(db.prepare("SELECT id FROM resources WHERE type='recommendations' AND name=? COLLATE NOCASE AND id<>? AND "+resourceScope).get(name,except,scope))throw new MLRuntimeError('This recommendation name is already in use.',409);
  return name;
}
function description(value:unknown){if(typeof value!=='string'||value.length>4000)throw new MLRuntimeError('Provide a description up to 4,000 characters.');return value;}
export function createRecommendationDraft(input:Input,legacyId?:string){
  edit();const db=database(),scope=mlWorkspace(input.workspaceId),at=new Date().toISOString();
  return mlAtomic(db,()=>{
    const id=legacyId??'rec_'+randomUUID(),name=names(db,scope,input.name??('New Recommendation - '+at+' '+id.slice(-4)));
    if(db.prepare('SELECT id FROM resources WHERE id=?').get(id))throw new MLRuntimeError('The recommendation ID already exists.',409);
    const data=recommendationConfig(input.data,scope);
    db.prepare("INSERT INTO resources VALUES(?,'recommendations',?,'Draft',?,?,?)").run(id,name,description(input.description??''),at,JSON.stringify(data));
    db.prepare('INSERT INTO recommendation_state(model_id) VALUES(?)').run(id);
    return requireRecommendation(db,id,scope);
  });
}
export function updateRecommendationDraft(id:string,input:Input){
  edit();const db=database(),scope=mlWorkspace(input.workspaceId),at=new Date().toISOString();
  return mlAtomic(db,()=>{
    const m=requireRecommendation(db,id,scope);assertExpected(m,input.expectedUpdatedAt);
    if(m.status==='Archived')throw new MLRuntimeError('Restore this recommendation before editing.',409);
    if(input.data!==undefined&&(!input.data||typeof input.data!=='object'||Array.isArray(input.data)))throw new MLRuntimeError('Provide a configuration object.');
    const data=recommendationConfig({...m.data,...input.data as Input},scope),name=names(db,scope,input.name??m.name,id);
    if(JSON.stringify(data)!==JSON.stringify(m.data))invalidateRecommendation(db,m,'Draft',at);
    db.prepare('UPDATE resources SET name=?,description=?,data_json=?,updated_at=? WHERE id=?').run(name,description(input.description??m.description),JSON.stringify(data),mlRevision(m.updatedAt,at),id);
    return requireRecommendation(db,id,scope);
  });
}
export function recommendationRuntime(){
  const worker=mlWorkerStatus(database(),'ml');
  const health=(worker.details.recommendations as {engineHealth?:{available:boolean;engine?:string}}|undefined)?.engineHealth;
  const engineHealth=typeof health?.available==='boolean'?{
    available:health.available,
    ...(health.available&&typeof health.engine==='string'?{engine:health.engine}:{}),
  }:null;
  const available=!process.env.VERCEL;
  // Readiness covers all ML domains. Neural job delegation needs a live worker with a known engine.
  return{available,persistent:available,workerActive:worker.active,heartbeatAt:worker.heartbeatAt,engineHealth,personalizedAvailable:worker.live?engineHealth?.available??null:null,
    error:!available?'Vercel has no persistent local model store or ML worker.':worker.error??(worker.active&&engineHealth?.available===false?'The recommendation engine is unavailable. Inspect worker logs.':undefined)};
}
export function listRecommendations(workspaceId:string){
  const db=database(),scope=mlWorkspace(workspaceId),free=workspaceRecommendationPlan(scope)==='free';
  return{models:recommendationModels(db,scope),events:customEventSuggestions(db,scope),catalogs:db.prepare("SELECT id,name FROM resources WHERE type='catalogs' AND status<>'Archived' AND "+resourceScope+' ORDER BY name').all(scope),runtime:recommendationRuntime(),capabilities:{plan:free?'Free':'Pro',maxPerType:free?1:100}};
}
export function getRecommendationDetail(id:string,workspaceId:string){
  const db=database(),scope=mlWorkspace(workspaceId),m=requireRecommendation(db,id,scope);
  const metrics=db.prepare('SELECT v.metrics_json AS training,g.metrics_json AS generation FROM recommendation_versions v JOIN recommendation_generations g ON g.version_id=v.id WHERE v.workspace_id=? AND v.model_id=? AND g.id=?').get(scope,id,m.generationId);
  return{...m,jobs:db.prepare('SELECT id,kind,state,due_at AS dueAt,finished_at AS finishedAt,attempts,error FROM recommendation_jobs WHERE workspace_id=? AND model_id=? ORDER BY rowid DESC LIMIT 100').all(scope,id),analytics:metrics?{...JSON.parse(String(metrics.training)),...JSON.parse(String(metrics.generation))}:null};
}
export function checkRecommendation(input:Input,at=new Date().toISOString()){
  const d=recommendationConfig(input.data,mlWorkspace(input.workspaceId)),data=trainingData(database(),d,at);
  let canBuild=Boolean(data.events.length&&data.items.length);
  let reason=canBuild?'Eligible interactions found.':'No eligible interactions match the source, property and catalog.';
  if(canBuild&&d.recommendationType==='personalized'){
    const ordered=[...data.events].sort((a,b)=>a.at.localeCompare(b.at));
    let cutoff=ordered[Math.min(ordered.length-1,Math.floor(ordered.length*.8))].at;
    if(cutoff===ordered[0].at)cutoff=ordered.find(e=>e.at>ordered[0].at)?.at??cutoff;
    const train=ordered.filter(e=>e.at<cutoff);
    canBuild=new Set(train.map(e=>e.itemId)).size>=2;
    if(!canBuild)reason='AI training needs two distinct earlier items and a separate later validation period.';
    else if(d.excludePriorInteractions){
      const seen=new Map(Object.entries(data.priorToWindow??{}).map(([user,ids])=>[user,new Set(ids)]));
      for(const e of train){const items=seen.get(e.userId)??new Set<string>();items.add(e.itemId);seen.set(e.userId,items);}
      canBuild=ordered.some(e=>e.at>=cutoff&&!seen.get(e.userId)?.has(e.itemId));
      if(!canBuild)reason='No eligible held-out subsequent interactions remain for validation.';
    }
  }
  return{canBuild,reason,eligibleItems:data.items.length,matchedInteractions:data.events.length,interactingUsers:new Set(data.events.map(e=>e.userId)).size,checkedAt:at};
}
export function recommendationAction(id:string,input:Input,at=new Date().toISOString()){
  edit();const db=database(),scope=mlWorkspace(input.workspaceId);
  return mlAtomic(db,()=>{
    const m=requireRecommendation(db,id,scope);assertExpected(m,input.expectedUpdatedAt);
    if(input.action==='archive'||input.action==='restore'){
      if((input.action==='restore')!==(m.status==='Archived'))throw new MLRuntimeError('Invalid archive transition.',409);
      invalidateRecommendation(db,m,input.action==='archive'?'Archived':'Draft',at);
    }else{
      if(input.action!=='build'&&input.action!=='refresh')throw new MLRuntimeError('Choose a recommendation action.');
      persistent();validateBuild(m.data);
      // The worker performs the potentially large catalog/history scan outside the writer transaction.
      const catalog=db.prepare("SELECT id FROM resources WHERE type='catalogs' AND id=? AND status<>'Archived' AND "+resourceScope).get(m.data.catalogId,scope);
      if(!catalog)throw new MLRuntimeError('Catalog not found in this workspace.',404);
      enqueueRecommendation(db,m,input.action==='build'?'train':'refresh',at);
    }
    return requireRecommendation(db,id,scope);
  });
}
function recommendationWorkerScopes(db:DatabaseSync,scope?:string){
  const permitted=new Map<string,'free'|'pro'>(),errors:Array<{workspaceId:string;error:string}>=[];
  if(scope){
    permitted.set(scope,workspaceRecommendationPlan(scope));
  }else{
    const rows=db.prepare(`SELECT COALESCE(json_extract(data_json,'$.workspaceId'),'local') AS workspace_id
      FROM resources WHERE type='recommendations' AND status='Active'
      UNION SELECT workspace_id FROM recommendation_jobs WHERE state IN ('Queued','Running')`).all();
    for(const row of rows){
      const workspaceId=String(row.workspace_id);
      try{permitted.set(workspaceId,workspaceRecommendationPlan(workspaceId));}
      catch(error){errors.push({workspaceId,error:error instanceof Error?error.message:String(error)});}
    }
  }
  return{permitted,errors};
}
function schedule(db:DatabaseSync,at:string,permitted:ReadonlyMap<string,'free'|'pro'>,scope?:string){
  const rows=db.prepare(`SELECT r.id,COALESCE(json_extract(r.data_json,'$.workspaceId'),'local') AS workspace,c.plan,s.next_train_at,s.next_refresh_at
    FROM recommendation_state s JOIN resources r ON r.id=s.model_id AND r.type='recommendations'
    LEFT JOIN recommendation_cadence c ON c.model_id=r.id WHERE r.status='Active'
    AND NOT EXISTS (SELECT 1 FROM recommendation_jobs j WHERE j.model_id=r.id AND j.state IN ('Queued','Running'))`+(scope?' AND '+resourceScope:'')).all(...(scope?[scope]:[]));
  for(const row of rows){
    const plan=permitted.get(String(row.workspace));
    if(!plan)continue;
    if(row.plan===plan&&String(row.next_train_at??'9999')>at&&String(row.next_refresh_at??'9999')>at)continue;
    mlAtomic(db,()=>{
      const m=requireRecommendation(db,String(row.id),String(row.workspace));
      if(m.status!=='Active'||db.prepare("SELECT id FROM recommendation_jobs WHERE model_id=? AND state IN ('Queued','Running')").get(m.id))return;
      if(row.plan!==m.data.plan){
        db.prepare('UPDATE recommendation_state SET next_train_at=?,next_refresh_at=? WHERE model_id=?').run(m.nextTrainAt,m.nextRefreshAt,m.id);
        db.prepare('INSERT OR REPLACE INTO recommendation_cadence VALUES(?,?)').run(m.id,m.data.plan);
      }
      if(m.nextTrainAt&&m.nextTrainAt<=at)enqueueRecommendation(db,m,'train',at);
      else if(m.nextRefreshAt&&m.nextRefreshAt<=at)enqueueRecommendation(db,m,'refresh',at);
    });
  }
}
export async function processRecommendationWork(options:{at?:string;limit?:number;workspaceId?:string;workerId?:string}={}){
  persistent();const db=database(),at=options.at??new Date().toISOString(),scope=options.workspaceId===undefined?undefined:mlWorkspace(options.workspaceId);
  const limit=options.limit??1;if(!Number.isInteger(limit)||limit<1||limit>5||!Number.isFinite(Date.parse(at)))throw new MLRuntimeError('Choose a valid worker timestamp and job limit (1–5).');
  const engineHealth=await recommendationEngineHealth();
  // A lightweight Web container must not fail a neural job that the live ML worker can execute.
  const delegateNeural=!options.workerId&&!engineHealth.available&&recommendationRuntime().personalizedAvailable===true;
  const {permitted,errors:workspaceErrors}=recommendationWorkerScopes(db,scope);
  schedule(db,at,permitted,scope);
  const allowedScopes=scope?undefined:[...permitted.keys()];
  const results=[];
  for(let n=0;n<limit;n++){
    const job=claimRecommendationJob(db,at,options.workerId??'manual',scope,!delegateNeural,allowedScopes);if(!job)break;
    try{
      const m=requireRecommendation(db,job.model_id,job.workspace_id),d=m.data;
      if(d.recommendationType==='personalized'&&!engineHealth.available)throw new MLRuntimeError(engineHealth.error??'PyTorch is unavailable on this worker.',503);
      const data=trainingData(db,d,at);
      let existing:Record<string,unknown>|undefined;
      if(job.kind==='refresh'){
        const version=db.prepare('SELECT artifact_json FROM recommendation_versions WHERE model_id=? AND workspace_id=? AND id=? AND revision=?').get(m.id,job.workspace_id,m.versionId,m.revision);
        if(!version)throw new MLRuntimeError('Published recommendation weights are unavailable.');
        existing=JSON.parse(String(version.artifact_json));
      }
      const result=await computeRecommendation(d,data,at,existing);
      results.push({id:job.id,state:finishRecommendationJob(db,job,result,at)});
    }catch(e){const error=e instanceof Error?e:new Error(String(e));results.push({id:job.id,state:finishRecommendationJob(db,job,error,at),error:error.message});}
  }
  const error=workspaceErrors.map(issue=>issue.workspaceId+' — '+issue.error).join(' | ');
  return{processed:results.length,results,engineHealth,workspaceErrors,...(error?{error}:{})};
}
export function runRecommendationJobs(input:Input){edit();return processRecommendationWork({workspaceId:mlWorkspace(input.workspaceId),limit:Number(input.limit??1)});}
export function previewRecommendation(id:string,input:Input){
  const scope=mlWorkspace(input.workspaceId);if(typeof input.userId!=='string'||!input.userId.trim())throw new MLRuntimeError('Provide a workspace user ID.');
  return resolveRecommendationItems(database(),scope,id,input.userId,{limit:input.limit===undefined?10:Number(input.limit),mode:'preview'});
}
export function exportRecommendation(id:string,workspaceId:string){
  const db=database(),m=requireRecommendation(db,id,mlWorkspace(workspaceId));
  if(!m.generationId||!m.versionId||!['Active','Training'].includes(m.status))throw new MLRuntimeError('A published generation is required for export.',409);
  const rows=db.prepare('SELECT audience,user_id,items_json FROM recommendation_ranks WHERE generation_id=? ORDER BY audience,user_id').all(m.generationId);
  const csv=['Model ID,Version,Generation,Audience,User ID,Rank,Item ID'];
  const cell=(v:unknown)=>'"'+String(v).replaceAll('"','""')+'"';
  for(const row of rows)for(const [index,item] of (JSON.parse(String(row.items_json)) as string[]).slice(0,30).entries())csv.push([m.id,m.versionId,m.generationId,row.audience,row.user_id,index+1,item].map(cell).join(','));
  return csv.join('\r\n');
}
