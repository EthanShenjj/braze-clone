import type {DatabaseSync,SQLInputValue} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {defaultDecisioningConfig,type DecisioningConfig} from './decisioning-model';
import {MLRuntimeError,mlAtomic,mlRevision} from './ml-common';
import {isRealPredictiveRecord} from './predictive-data';
import {newArm,readArm,type Arm} from './decisioning-engine';

export const engineId='linucb-v1';
export const scope="COALESCE(json_extract(data_json,'$.workspaceId'),'local')";
export const profileScope="COALESCE(json_extract(u.attributes_json,'$.workspaceId'),json_extract(u.attributes_json,'$.workspace_id'),'local')";
export type AgentData={workspaceId:string;engine:string;config:DecisioningConfig;versionId:string|null;comparisonEpoch:string|null;legacyConfiguration?:unknown};
export type Agent={id:string;name:string;status:string;description:string;updatedAt:string;data:AgentData;versionId:string|null;comparisonEpoch:string|null;error:string|null};
type AgentRow={id:string;name:string;status:string;description:string;updated_at:string;data_json:string};
export type DecisionRow={id:string;workspace_id:string;agent_id:string;version_id:string;epoch:string;day:string;user_id:string;cohort:'AI'|'Random';created_at:string;due_at:string;dispatch_id:string;action_id:string;action_json:string;expected_campaign_id:string|null;candidate_json:string;context_json:string;probability:number;policy_version:number;state:string;reason:string|null;lease:string|null;lease_until:string|null;exposed_at:string|null;mature_at:string|null;reward:number|null;trained_at:string|null;cost:number};
export function initializeDecisioning(db:DatabaseSync){
 db.exec(`
 CREATE TABLE IF NOT EXISTS decisioning_versions(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,epoch TEXT NOT NULL,created_at TEXT NOT NULL,config_json TEXT NOT NULL,audience_hash TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS decisioning_members(workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,user_id TEXT NOT NULL,source_key TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(workspace_id,agent_id,user_id,source_key));
 CREATE TABLE IF NOT EXISTS decisioning_audience_members(workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,epoch TEXT NOT NULL,user_id TEXT NOT NULL,PRIMARY KEY(workspace_id,agent_id,epoch,user_id));
 CREATE TABLE IF NOT EXISTS decisioning_daily(workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,epoch TEXT NOT NULL,day TEXT NOT NULL,user_id TEXT NOT NULL,cohort TEXT NOT NULL,checked_version TEXT,checked_hour INTEGER,next_check_at TEXT,PRIMARY KEY(workspace_id,agent_id,epoch,day,user_id));
 CREATE TABLE IF NOT EXISTS decisioning_metric_audience(workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,epoch TEXT NOT NULL,metric_key TEXT NOT NULL,day TEXT NOT NULL,user_id TEXT NOT NULL,cohort TEXT NOT NULL,PRIMARY KEY(workspace_id,agent_id,epoch,metric_key,day,user_id));
 CREATE TABLE IF NOT EXISTS decisioning_decisions(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,version_id TEXT NOT NULL,epoch TEXT NOT NULL,day TEXT NOT NULL,user_id TEXT NOT NULL,cohort TEXT NOT NULL,created_at TEXT NOT NULL,due_at TEXT NOT NULL,dispatch_id TEXT UNIQUE NOT NULL,action_id TEXT NOT NULL,action_json TEXT NOT NULL,expected_campaign_id TEXT,attempted_at TEXT,candidate_json TEXT NOT NULL,context_json TEXT NOT NULL,probability REAL NOT NULL,policy_version INTEGER NOT NULL,state TEXT NOT NULL,reason TEXT,lease TEXT,lease_until TEXT,exposed_at TEXT,mature_at TEXT,reward REAL,trained_at TEXT,last_polled TEXT,cost REAL NOT NULL,UNIQUE(workspace_id,agent_id,day,user_id));
 CREATE INDEX IF NOT EXISTS decisioning_user_history ON decisioning_decisions(workspace_id,agent_id,user_id,due_at);
 CREATE INDEX IF NOT EXISTS decisioning_pending ON decisioning_decisions(workspace_id,state,due_at);
 CREATE TABLE IF NOT EXISTS decisioning_rewards(workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,event_id TEXT NOT NULL,decision_id TEXT NOT NULL,occurred_at TEXT NOT NULL,value REAL NOT NULL,PRIMARY KEY(workspace_id,agent_id,event_id));
 CREATE INDEX IF NOT EXISTS decisioning_reward_decision ON decisioning_rewards(decision_id);
 CREATE TABLE IF NOT EXISTS decisioning_policies(version_id TEXT NOT NULL,workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,action_id TEXT NOT NULL,generation INTEGER NOT NULL,state_json TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(version_id,action_id,generation));
 CREATE TABLE IF NOT EXISTS decisioning_policy_lineage(version_id TEXT NOT NULL,action_id TEXT NOT NULL,source_version_id TEXT NOT NULL,PRIMARY KEY(version_id,action_id));
 CREATE INDEX IF NOT EXISTS decisioning_policy_agent_generation ON decisioning_policies(workspace_id,agent_id,generation);
 CREATE TABLE IF NOT EXISTS decisioning_features(workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,user_id TEXT NOT NULL,feature_key TEXT NOT NULL,value REAL NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(workspace_id,agent_id,user_id,feature_key));
 CREATE TABLE IF NOT EXISTS decisioning_worker_state(agent_id TEXT PRIMARY KEY,last_scan TEXT,error TEXT);
 CREATE TABLE IF NOT EXISTS decisioning_dispatch_turn(agent_id TEXT PRIMARY KEY,turn INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS decisioning_dispatch_turn_order ON decisioning_dispatch_turn(turn);
 CREATE INDEX IF NOT EXISTS decisioning_agent_due ON decisioning_decisions(workspace_id,agent_id,version_id,due_at,id) WHERE state='scheduled';
 CREATE TABLE IF NOT EXISTS decisioning_demo_runs(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,version_id TEXT NOT NULL,created_at TEXT NOT NULL,result_json TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS decisioning_message_dispatch ON message_events(COALESCE(json_extract(data_json,'$.runtimeDispatchId'),json_extract(data_json,'$.attributes.runtimeDispatchId')),user_id,created_at);
 CREATE INDEX IF NOT EXISTS decisioning_business_dispatch ON resources(COALESCE(json_extract(data_json,'$.properties.runtimeDispatchId'),json_extract(data_json,'$.runtimeDispatchId'),json_extract(data_json,'$.properties.dispatchId')),name) WHERE type='user-events';`);
 if(!db.prepare('PRAGMA table_info(decisioning_decisions)').all().some(r=>r.name==='last_polled'))db.exec('ALTER TABLE decisioning_decisions ADD COLUMN last_polled TEXT');
 const decisionColumns=db.prepare('PRAGMA table_info(decisioning_decisions)').all().map(row=>row.name);
 for(const column of ['expected_campaign_id','attempted_at'])if(!decisionColumns.includes(column))db.exec('ALTER TABLE decisioning_decisions ADD COLUMN '+column+' TEXT');
 if(!db.prepare('PRAGMA table_info(decisioning_daily)').all().some(row=>row.name==='next_check_at'))db.exec('ALTER TABLE decisioning_daily ADD COLUMN next_check_at TEXT');
 db.exec('CREATE TABLE IF NOT EXISTS decisioning_planning_cursor(workspace_id TEXT NOT NULL,agent_id TEXT NOT NULL,epoch TEXT NOT NULL,user_id TEXT NOT NULL,PRIMARY KEY(workspace_id,agent_id,epoch))');
 const legacy=db.prepare("SELECT * FROM resources WHERE type='ai-decisioning' AND COALESCE(json_extract(data_json,'$.engine'),'')<>?").all(engineId) as AgentRow[];
 for(const r of legacy){const prev=JSON.parse(r.data_json),data={engine:engineId,workspaceId:String(prev.workspaceId??'local'),config:defaultDecisioningConfig(),versionId:null,comparisonEpoch:null,legacyConfiguration:prev};
  db.prepare("UPDATE resources SET data_json=?,status='Draft',updated_at=? WHERE id=? AND data_json=?").run(JSON.stringify(data),mlRevision(r.updated_at),r.id,r.data_json);}
}
function map(r:AgentRow):Agent{
 const data=JSON.parse(r.data_json) as AgentData;
 return {id:r.id,name:r.name,status:r.status,description:r.description,updatedAt:r.updated_at,data,versionId:data.versionId,comparisonEpoch:data.comparisonEpoch,error:null};
}
export function isLocalDecisioningAgent(db:DatabaseSync,id:string,ws:string){
 return Boolean(db.prepare(`SELECT 1 FROM resources WHERE type='ai-decisioning' AND id=? AND ${scope}=? AND json_extract(data_json,'$.engine')=?`).get(id,ws,engineId));
}
export function requireAgent(db:DatabaseSync,id:string,ws:string){
 const row=db.prepare(`SELECT * FROM resources WHERE type='ai-decisioning' AND id=? AND ${scope}=? AND json_extract(data_json,'$.engine')=?`).get(id,ws,engineId) as AgentRow|undefined;
 if(!row)throw new MLRuntimeError('Decisioning agent not found in this workspace.',404);
 const agent=map(row);agent.error=(db.prepare('SELECT error FROM decisioning_worker_state WHERE agent_id=?').get(id)?.error as string|null)??null;return agent;
}
export function listAgents(db:DatabaseSync,ws:string){
 return (db.prepare(`SELECT * FROM resources WHERE type='ai-decisioning' AND ${scope}=? AND json_extract(data_json,'$.engine')=? ORDER BY updated_at DESC,id`).all(ws,engineId) as AgentRow[]).map(map);
}
export function expected(agent:Agent,revision:unknown){
 if(agent.updatedAt!==revision)throw new MLRuntimeError('The agent changed. Refresh before saving or running this action.',409);
}
export function writeAgent(db:DatabaseSync,agent:Agent){
 db.prepare('UPDATE resources SET name=?,status=?,description=?,updated_at=?,data_json=? WHERE id=?').run(agent.name,agent.status,agent.description,mlRevision(agent.updatedAt),JSON.stringify(agent.data),agent.id);
 return requireAgent(db,agent.id,agent.data.workspaceId);
}
export function version(db:DatabaseSync,id:string,agentId:string,ws:string){
 const row=db.prepare('SELECT config_json,audience_hash FROM decisioning_versions WHERE id=? AND agent_id=? AND workspace_id=?').get(id,agentId,ws) as {config_json:string;audience_hash:string}|undefined;
 if(!row)throw new MLRuntimeError('Published configuration is unavailable.',409);return {config:JSON.parse(row.config_json) as DecisioningConfig,audienceHash:row.audience_hash};
}
export function realProfile(attributes:Record<string,unknown>){return isRealPredictiveRecord(attributes)&&!['demo','test','preview','synthetic','seed'].includes(String(attributes.mode??'').toLowerCase());}
export function profile(db:DatabaseSync,ws:string,userId:string){
 const r=db.prepare(`SELECT u.id,u.email,u.first_name,u.country,u.lifecycle,u.email_subscription_status,u.reachable,u.attributes_json FROM users u WHERE u.id=? AND ${profileScope}=?`).get(userId,ws) as {id:string;email:string;first_name:string;country:string;lifecycle:string;email_subscription_status:string;reachable:number;attributes_json:string}|undefined;
 if(!r)return null;const attributes=JSON.parse(r.attributes_json) as Record<string,unknown>;return realProfile(attributes)?{...r,attributes}:null;
}
export function enrollDecisioningMember(db:DatabaseSync,ws:string,agentId:string,userId:string,sourceKey:string,at=new Date().toISOString()){
 return mlAtomic(db,()=>{const agent=requireAgent(db,agentId,ws);
  if(agent.status!=='Active'||!agent.versionId||version(db,agent.versionId,agent.id,ws).config.mode!=='real')throw new MLRuntimeError('Choose an active real Decisioning agent.',409);
  if(!profile(db,ws,userId))throw new MLRuntimeError('Choose a real user from this workspace.',404);
  if(!sourceKey||sourceKey.length>512||!Number.isFinite(Date.parse(at)))throw new MLRuntimeError('Provide a valid enrollment source and time.');
  return {enrolled:!!db.prepare('INSERT OR IGNORE INTO decisioning_members VALUES(?,?,?,?,?)').run(ws,agentId,userId,sourceKey,at).changes,agentId,userId};
 });
}
export function decisioningMembershipSQL(db:DatabaseSync,agentId:string,values:SQLInputValue[],ws:string){
 const a=requireAgent(db,agentId,ws);if(a.status==='Archived'||a.data.config.mode==='demo')return '0';
 values.push(ws,agentId,ws,agentId,a.comparisonEpoch??'');
 // Membership reads materialized facts only. A Segment filtering on an agent never recursively evaluates itself.
 return "(EXISTS(SELECT 1 FROM decisioning_members dm WHERE dm.workspace_id=? AND dm.agent_id=? AND dm.user_id=u.id) OR EXISTS(SELECT 1 FROM decisioning_audience_members dd WHERE dd.workspace_id=? AND dd.agent_id=? AND dd.epoch=? AND dd.user_id=u.id))";
}
export function armFor(db:DatabaseSync,ws:string,agent:string,v:string,action:string,size:number):Arm{
 const row=db.prepare('SELECT state_json FROM decisioning_policies WHERE workspace_id=? AND agent_id=? AND version_id=? AND action_id=? ORDER BY generation DESC LIMIT 1').get(ws,agent,policySource(db,v,action),action);
 return row?readArm(String(row.state_json),size):newArm(size);
}
export function policySource(db:DatabaseSync,versionId:string,actionId:string){
 const inherited=db.prepare('SELECT source_version_id FROM decisioning_policy_lineage WHERE version_id=? AND action_id=?').get(versionId,actionId);
 return inherited?String(inherited.source_version_id):versionId;
}
export function generation(db:DatabaseSync,v:string){
 return Number(db.prepare(`SELECT COALESCE(MAX(p.generation),0) n FROM decisioning_policies p
  WHERE p.version_id=? OR EXISTS(SELECT 1 FROM decisioning_policy_lineage l WHERE l.version_id=? AND l.source_version_id=p.version_id AND l.action_id=p.action_id)`).get(v,v)!.n);
}
export function policyObservations(db:DatabaseSync,workspaceId:string,agentId:string,versionId:string,actionIds:string[]){
 return Number(db.prepare(`SELECT COALESCE(SUM((SELECT json_extract(p.state_json,'$.n') FROM decisioning_policies p
  WHERE p.workspace_id=? AND p.agent_id=? AND p.version_id=COALESCE(l.source_version_id,?) AND p.action_id=a.value
  ORDER BY p.generation DESC LIMIT 1)),0) n
  FROM json_each(?) a LEFT JOIN decisioning_policy_lineage l ON l.version_id=? AND l.action_id=a.value`).get(workspaceId,agentId,versionId,JSON.stringify(actionIds),versionId)!.n);
}
export function scopedId(prefix:string){return prefix+'_'+randomUUID();}
