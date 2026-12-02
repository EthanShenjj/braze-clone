import {createHash,randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {MLRuntimeError,mlAtomic,mlRevision} from './ml-common';
import {catalogData,interactionHistory,resourceScope,scopedProfile,recommendationCustomEvent,recommendationEventTime} from './recommendation-data';
import {nextDates,recommendationConfig,type RecommendationModel} from './recommendation-model';
import type {EngineResult} from './recommendation-engine';

const ready=new WeakSet<DatabaseSync>();
export function initializeRecommendations(db:DatabaseSync){
  if(ready.has(db))return;
  db.exec(`CREATE TABLE IF NOT EXISTS recommendation_state(
    model_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1,version_id TEXT,generation_id TEXT,
    last_trained_at TEXT,last_refreshed_at TEXT,next_train_at TEXT,next_refresh_at TEXT,error TEXT);
  CREATE TABLE IF NOT EXISTS recommendation_cadence(model_id TEXT PRIMARY KEY,plan TEXT NOT NULL);
  INSERT OR IGNORE INTO recommendation_cadence
    SELECT r.id,COALESCE(json_extract(r.data_json,'$.plan'),'pro') FROM resources r
    JOIN recommendation_state s ON s.model_id=r.id WHERE r.type='recommendations' AND s.last_trained_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS recommendation_event_picker ON resources
    (COALESCE(json_extract(data_json,'$.workspaceId'),'local'),${recommendationEventTime} DESC)
    WHERE type='user-events' AND ${recommendationCustomEvent}='custom';
  CREATE TABLE IF NOT EXISTS recommendation_jobs(
    id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,model_id TEXT NOT NULL,revision INTEGER NOT NULL,
    kind TEXT NOT NULL,state TEXT NOT NULL,due_at TEXT NOT NULL,lease_token TEXT,lease_until TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,error TEXT,finished_at TEXT,worker_id TEXT);
  CREATE INDEX IF NOT EXISTS recommendation_jobs_due ON recommendation_jobs(state,due_at,lease_until);
  CREATE UNIQUE INDEX IF NOT EXISTS recommendation_one_pending ON recommendation_jobs(model_id) WHERE state IN ('Queued','Running');
  CREATE TABLE IF NOT EXISTS recommendation_versions(
    id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,model_id TEXT NOT NULL,revision INTEGER NOT NULL,
    at TEXT NOT NULL,config_json TEXT NOT NULL,artifact_json TEXT NOT NULL,metrics_json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS recommendation_generations(
    id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,model_id TEXT NOT NULL,version_id TEXT NOT NULL,at TEXT NOT NULL,metrics_json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS recommendation_ranks(
    generation_id TEXT NOT NULL,audience TEXT NOT NULL,user_id TEXT NOT NULL,items_json TEXT NOT NULL,PRIMARY KEY(generation_id,audience,user_id));
  CREATE TABLE IF NOT EXISTS recommendation_samples(
    workspace_id TEXT NOT NULL,model_id TEXT NOT NULL,user_id TEXT NOT NULL,dispatch_id TEXT NOT NULL,
    seed TEXT NOT NULL,generation_id TEXT NOT NULL,version_id TEXT NOT NULL,PRIMARY KEY(workspace_id,model_id,user_id,dispatch_id));
  CREATE TABLE IF NOT EXISTS recommendation_sample_items(
    workspace_id TEXT NOT NULL,model_id TEXT NOT NULL,user_id TEXT NOT NULL,dispatch_id TEXT NOT NULL,
    catalog_id TEXT NOT NULL,type TEXT NOT NULL,items_json TEXT NOT NULL,fallback_json TEXT NOT NULL,
    PRIMARY KEY(workspace_id,model_id,user_id,dispatch_id));`);
  ready.add(db);
}
type Row=Record<string,unknown>;
const selectModel=`SELECT r.id,r.name,r.description,r.status,r.updated_at,r.data_json,s.revision,s.version_id,s.generation_id,
 s.last_trained_at,s.last_refreshed_at,s.next_train_at,s.next_refresh_at,s.error,c.plan AS cadence_plan FROM resources r
 LEFT JOIN recommendation_state s ON s.model_id=r.id LEFT JOIN recommendation_cadence c ON c.model_id=r.id WHERE r.type='recommendations' AND `+resourceScope;
function model(row:Row,workspaceId:string):RecommendationModel{
  const raw=JSON.parse(String(row.data_json)),data=recommendationConfig(raw,workspaceId);
  const changedTier=row.cadence_plan&&row.cadence_plan!==data.plan;
  const train=changedTier&&row.next_train_at&&row.last_trained_at?nextDates(data,String(row.last_trained_at)).nextTrainAt:row.next_train_at;
  const refresh=changedTier&&row.next_refresh_at&&row.last_refreshed_at?nextDates(data,String(row.last_refreshed_at)).nextRefreshAt:row.next_refresh_at;
  return{id:String(row.id),type:'recommendations',name:String(row.name),description:String(row.description),updatedAt:String(row.updated_at),status:row.status==='Archived'?'Archived':!row.revision?'Draft':String(row.status),
    revision:Number(row.revision??1),data,versionId:row.version_id as string|null,generationId:row.generation_id as string|null,lastTrainedAt:row.last_trained_at as string|null,lastRefreshedAt:row.last_refreshed_at as string|null,nextTrainAt:train as string|null,nextRefreshAt:refresh as string|null,error:row.error as string|null};
}
export function recommendationModels(db:DatabaseSync,workspaceId:string){return db.prepare(selectModel+' ORDER BY r.updated_at DESC,r.id').all(workspaceId).map(row=>model(row,workspaceId));}
export function requireRecommendation(db:DatabaseSync,id:string,workspaceId:string){
  const row=db.prepare(selectModel+' AND r.id=?').get(workspaceId,id);if(!row)throw new MLRuntimeError('Recommendation not found in this workspace.',404);return model(row,workspaceId);
}
export function assertExpected(m:RecommendationModel,revision:unknown){if(m.updatedAt!==revision)throw new MLRuntimeError('The recommendation changed. Reload before saving.',409);}
function setStatus(db:DatabaseSync,m:RecommendationModel,status:string,at:string){
  db.prepare('UPDATE resources SET status=?,updated_at=? WHERE id=?').run(status,mlRevision(m.updatedAt,at),m.id);
}
export function cancelRecommendationWork(db:DatabaseSync,id:string,at:string){
  db.prepare("UPDATE recommendation_jobs SET state='Canceled',lease_token=NULL,lease_until=NULL,finished_at=? WHERE model_id=? AND state IN ('Queued','Running')").run(at,id);
}
export function invalidateRecommendation(db:DatabaseSync,m:RecommendationModel,status:'Draft'|'Archived',at:string){
  cancelRecommendationWork(db,m.id,at);
  db.prepare('INSERT OR IGNORE INTO recommendation_state(model_id) VALUES(?)').run(m.id);
  db.prepare('UPDATE recommendation_state SET revision=revision+1,version_id=NULL,generation_id=NULL,last_trained_at=NULL,last_refreshed_at=NULL,next_refresh_at=NULL,next_train_at=NULL,error=NULL WHERE model_id=?').run(m.id);
  setStatus(db,m,status,at);
}
export function enqueueRecommendation(db:DatabaseSync,m:RecommendationModel,kind:'train'|'refresh',at:string){
  if(m.status==='Archived')throw new MLRuntimeError('Restore the archived recommendation before building.',409);
  if(db.prepare("SELECT id FROM recommendation_jobs WHERE model_id=? AND state IN ('Queued','Running')").get(m.id))throw new MLRuntimeError('This recommendation already has pending work.',409);
  if(kind==='refresh'&&(!m.versionId||m.status!=='Active'||!['most_recent','personalized'].includes(m.data.recommendationType)))throw new MLRuntimeError('Only published per-user recommendations support refresh. Rebuild global rankings.',409);
  const competing=db.prepare(`SELECT COUNT(*) AS count
    FROM resources r JOIN recommendation_state s ON s.model_id=r.id WHERE r.type='recommendations' AND r.id<>?
    AND r.status IN ('Active','Training') AND json_extract(data_json,'$.recommendationType')=? AND `+resourceScope).get(m.id,m.data.recommendationType,m.data.workspaceId)!;
  const limit=m.data.plan==='free'?1:100;
  if(m.status!=='Active'&&Number(competing.count)>=limit)throw new MLRuntimeError('The recommendation plan limit is '+limit+' per type. Archive another model.',409);
  db.prepare('INSERT OR IGNORE INTO recommendation_state(model_id) VALUES(?)').run(m.id);
  db.prepare("INSERT INTO recommendation_jobs(id,workspace_id,model_id,revision,kind,state,due_at) VALUES(?,?,?,?,?,'Queued',?)").run(randomUUID(),m.data.workspaceId,m.id,m.revision,kind,at);
  if(kind==='train')setStatus(db,m,'Training',at);else setStatus(db,m,'Active',at);
}
export type RecommendationJob={id:string;workspace_id:string;model_id:string;revision:number;kind:'train'|'refresh';due_at:string;lease_token:string};
export function claimRecommendationJob(db:DatabaseSync,at:string,workerId:string,workspaceId?:string,includePersonalized=true,permittedScopes?:string[]){
  return mlAtomic(db,()=>{
    const now=new Date().toISOString();
    const filters=["due_at<=?", "(state='Queued' OR (state='Running' AND lease_until<=?))"];
    const args=[at,now];
    if(workspaceId){filters.push('workspace_id=?');args.push(workspaceId);}
    if(permittedScopes){filters.push('workspace_id IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(permittedScopes));}
    if(!includePersonalized)filters.push("EXISTS (SELECT 1 FROM resources r WHERE r.id=recommendation_jobs.model_id AND json_extract(r.data_json,'$.recommendationType')<>'personalized')");
    const row=db.prepare('SELECT id FROM recommendation_jobs WHERE '+filters.join(' AND ')+' ORDER BY due_at,id LIMIT 1').get(...args);
    if(!row)return null;
    const token=randomUUID(),until=new Date(Date.now()+180000).toISOString();
    return db.prepare("UPDATE recommendation_jobs SET state='Running',lease_token=?,lease_until=?,worker_id=?,attempts=attempts+1 WHERE id=? RETURNING *").get(token,until,workerId,row.id) as RecommendationJob;
  });
}
function owned(db:DatabaseSync,job:RecommendationJob){
  return db.prepare("SELECT id FROM recommendation_jobs WHERE id=? AND state='Running' AND lease_token=? AND lease_until>?").get(job.id,job.lease_token,new Date().toISOString());
}
export function finishRecommendationJob(db:DatabaseSync,job:RecommendationJob,result:EngineResult|Error,at:string){
  // Serialize the large payload before acquiring SQLite's writer lock.
  const payload=result instanceof Error?null:{artifact:JSON.stringify(result.artifact),metrics:JSON.stringify(result.metrics),ranks:result.ranks.map(r=>[r.audience,r.userId,JSON.stringify(r.items)])};
  return mlAtomic(db,()=>{
    if(!owned(db,job))return 'Superseded';
    const current=db.prepare(selectModel+' AND r.id=?').get(job.workspace_id,job.model_id);
    if(!current||Number(current.revision)!==job.revision||current.status==='Archived'){
      db.prepare("UPDATE recommendation_jobs SET state='Canceled',lease_token=NULL,lease_until=NULL,finished_at=?,error=? WHERE id=?").run(at,'Model changed or was removed.',job.id);
      return 'Superseded';
    }
    const m=model(current,job.workspace_id);
    const dates=nextDates(m.data,at);
    if(result instanceof Error){
      const failed=job.kind==='train';
      db.prepare('UPDATE recommendation_state SET error=?,next_train_at=?,next_refresh_at=? WHERE model_id=?').run(result.message,failed?null:m.nextTrainAt,failed?null:dates.nextRefreshAt,m.id);
      setStatus(db,m,failed?'Failed':'Active',at);
    }else if(payload){
      const version=job.kind==='train'?randomUUID():m.versionId,gen=randomUUID();
      if(!version)throw new MLRuntimeError('A refresh requires a published version.',409);
      if(job.kind==='train')db.prepare('INSERT INTO recommendation_versions VALUES(?,?,?,?,?,?,?,?)').run(version,job.workspace_id,m.id,m.revision,at,JSON.stringify(m.data),payload.artifact,payload.metrics);
      db.prepare('INSERT INTO recommendation_generations VALUES(?,?,?,?,?,?)').run(gen,job.workspace_id,m.id,version,at,payload.metrics);
      const insert=db.prepare('INSERT INTO recommendation_ranks VALUES(?,?,?,?)');
      for(const [audience,id,items] of payload.ranks)insert.run(gen,audience,id,items);
      db.prepare('UPDATE recommendation_state SET version_id=?,generation_id=?,last_trained_at=?,last_refreshed_at=?,next_train_at=?,next_refresh_at=?,error=NULL WHERE model_id=?').run(version,gen,job.kind==='train'?at:m.lastTrainedAt,at,job.kind==='train'?dates.nextTrainAt:m.nextTrainAt,dates.nextRefreshAt,m.id);
      setStatus(db,m,'Active',at);
    }
    db.prepare('INSERT OR REPLACE INTO recommendation_cadence VALUES(?,?)').run(m.id,m.data.plan);
    const state=result instanceof Error?'Failed':'Succeeded';
    if(!owned(db,job))throw new MLRuntimeError('The recommendation job lease expired before publication.',409);
    db.prepare('UPDATE recommendation_jobs SET state=?,lease_token=NULL,lease_until=NULL,error=?,finished_at=? WHERE id=?').run(state,result instanceof Error?result.message:null,at,job.id);
    return state;
  });
}
function readRanks(db:DatabaseSync,generation:string,audience:string,user=''){
  const row=db.prepare('SELECT items_json FROM recommendation_ranks WHERE generation_id=? AND audience=? AND user_id=?').get(generation,audience,user);
  return row?JSON.parse(String(row.items_json)) as string[]:[];
}
function weighted(ids:string[],seed:string){
  return ids.map((id,index)=>{
    const bytes=createHash('sha256').update(JSON.stringify([seed,id])).digest();
    return{id,key:-Math.log((bytes.readUInt32BE(0)+1)/4294967297)/(ids.length-index)};
  }).sort((a,b)=>a.key-b.key).map(entry=>entry.id);
}
export function resolveRecommendationItems(db:DatabaseSync,workspaceId:string,reference:string,userId:string,options:{dispatchId?:string;limit?:number;mode?:string}={}){
  if(options.mode!==undefined&&!['real','preview'].includes(options.mode))throw new MLRuntimeError('Choose real targeting or scoped user preview.');
  initializeRecommendations(db);
  const found=db.prepare(selectModel+' AND (r.id=? OR r.name=? COLLATE NOCASE) ORDER BY (r.id=?) DESC LIMIT 2').all(workspaceId,reference,reference,reference);
  if(!found.length)throw new MLRuntimeError('Recommendation not found in this workspace.',404);
  const m=model(found[0],workspaceId),d=m.data;
  if(found.length>1&&m.id!==reference)throw new MLRuntimeError('The recommendation name is ambiguous. Reference its ID.',409);
  if(!m.versionId||!m.generationId||!['Training','Active'].includes(m.status)||m.status==='Training'&&m.error)throw new MLRuntimeError('Recommendation '+m.name+' is unavailable ('+m.status+'). '+(m.error??'Publish a successful build.'),409);
  const publication=db.prepare('SELECT v.config_json FROM recommendation_versions v JOIN recommendation_generations g ON g.version_id=v.id AND g.workspace_id=v.workspace_id AND g.model_id=v.model_id WHERE v.workspace_id=? AND v.model_id=? AND v.revision=? AND v.id=? AND g.id=?').get(workspaceId,m.id,m.revision,m.versionId,m.generationId);
  if(!publication||JSON.stringify(recommendationConfig(JSON.parse(String(publication.config_json)),workspaceId))!==JSON.stringify(d))throw new MLRuntimeError('Published recommendation configuration is unavailable. Rebuild the model.',409);
  const profile=scopedProfile(db,workspaceId,userId);
  const limit=options.limit??30;if(!Number.isInteger(limit)||limit<1||limit>30)throw new MLRuntimeError('Choose a recommendation limit from 1 to 30.');
  const generation=m.generationId,version=m.versionId;
  const dispatch=options.mode==='preview'?undefined:options.dispatchId;
  const key=[workspaceId,m.id,userId,dispatch??''];
  const saved=()=>db.prepare(`SELECT s.version_id,s.generation_id,i.catalog_id,i.type,i.items_json,i.fallback_json
    FROM recommendation_samples s LEFT JOIN recommendation_sample_items i USING(workspace_id,model_id,user_id,dispatch_id)
    WHERE s.workspace_id=? AND s.model_id=? AND s.user_id=? AND s.dispatch_id=?`).get(...key);
  const items=catalogData(db,d,profile),byId=new Map(items.map(item=>[item.id,item]));
  const exclude=d.excludePriorInteractions?new Set(interactionHistory(db,d,new Date().toISOString(),userId,true).events.map(e=>e.itemId)):new Set<string>();
  const eligible=(id:string)=>byId.has(id)&&!exclude.has(id);
  function render(ids:string[],fallback:string[],type:string,versionId:string,generationId:string,sampled:boolean){
    const chosen=ids.slice(0,limit),fallbackCount=chosen.filter(id=>fallback.includes(id)).length;
    return{items:chosen.map(id=>{const row=byId.get(id)!;return{...row.fields,name:row.fields.name??row.name,id};}),metadata:{modelId:m.id,versionId,generationId,source:!chosen.length?'no_eligible_items':fallbackCount===chosen.length?'popular_fallback':fallbackCount?'mixed':type,fallbackCount,sampled}};
  }
  function reuse(row:Row){
    // Seed-only rows from older releases cannot prove which items actually rendered.
    if(row.items_json==null)throw new MLRuntimeError('The original recommendation selection could not be verified.',409);
    const ids=JSON.parse(String(row.items_json)) as string[];
    if(row.catalog_id!==d.catalogId||ids.slice(0,limit).some(id=>!eligible(id)))throw new MLRuntimeError('An originally selected recommendation item is no longer eligible.',409);
    return render(ids,JSON.parse(String(row.fallback_json)),String(row.type),String(row.version_id),String(row.generation_id),true);
  }
  const previous=dispatch?saved():undefined;
  if(previous)return reuse(previous);
  const perUser=['personalized','most_recent'].includes(d.recommendationType);
  const primary=readRanks(db,generation,perUser?'user':d.recommendationType==='trending'?'global':'popular',perUser?userId:'').filter(eligible);
  const fallback=perUser?readRanks(db,generation,'popular').filter(eligible):[];
  const unique=[...new Set([...primary,...fallback])].slice(0,30);
  const primarySet=new Set(primary),fallbackIds=unique.filter(id=>!primarySet.has(id));
  if(!d.sampling)return render(unique,fallbackIds,d.recommendationType,version,generation,false);
  if(!dispatch)return render(weighted(unique,JSON.stringify([generation,userId,options.dispatchId??'preview'])),fallbackIds,d.recommendationType,version,generation,true);
  const seed=randomUUID(),chosen=weighted(unique,seed);
  const concurrent=mlAtomic(db,()=>{
    const existing=saved();
    if(existing)return existing;
    const current=requireRecommendation(db,m.id,workspaceId);
    if(current.generationId!==generation||current.versionId!==version||current.status!==m.status||current.error!==m.error)throw new MLRuntimeError('The recommendation changed during rendering. Retry with its current publication.',409);
    db.prepare('INSERT INTO recommendation_samples VALUES(?,?,?,?,?,?,?)').run(...key,seed,generation,version);
    db.prepare('INSERT INTO recommendation_sample_items VALUES(?,?,?,?,?,?,?,?)').run(...key,d.catalogId,d.recommendationType,JSON.stringify(chosen),JSON.stringify(fallbackIds));
  });
  return concurrent?reuse(concurrent):render(chosen,fallbackIds,d.recommendationType,version,generation,true);
}
