import 'server-only';
import type {DatabaseSync} from 'node:sqlite';

export function initializeMessageHistory(db:DatabaseSync){
 db.exec(`
  CREATE TABLE IF NOT EXISTS message_origins(event TEXT PRIMARY KEY,original TEXT,legacy INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS original_messages ON message_origins(original,event);
  CREATE TRIGGER IF NOT EXISTS remember_origin AFTER INSERT ON message_events BEGIN
   INSERT OR IGNORE INTO message_origins(event,original) VALUES(NEW.id,NEW.user_id);
  END;
  CREATE TRIGGER IF NOT EXISTS forget_origin AFTER DELETE ON message_events BEGIN
   DELETE FROM message_origins WHERE event=OLD.id;
  END;
  CREATE TABLE IF NOT EXISTS optimizer_assignments(
    id TEXT PRIMARY KEY, workspace TEXT,canvas TEXT,node TEXT,run TEXT,original TEXT,entered TEXT,
    version TEXT,selections TEXT,labels TEXT,channel TEXT
  );
  CREATE INDEX IF NOT EXISTS optimizer_scope ON optimizer_assignments(workspace,canvas,node,run,original);
  CREATE TRIGGER IF NOT EXISTS remember_selection AFTER INSERT ON resources
  WHEN NEW.type='canvas-runtime-state' AND json_extract(NEW.data_json,'$.kind')='optimizer-selection'
  BEGIN
   INSERT OR IGNORE INTO optimizer_assignments SELECT NEW.id,json_extract(NEW.data_json,'$.workspaceId'),
    json_extract(NEW.data_json,'$.canvasId'),json_extract(NEW.data_json,'$.nodeId'),json_extract(NEW.data_json,'$.runId'),
    json_extract(NEW.data_json,'$.userId'),json_extract(NEW.data_json,'$.enteredAt'),json_extract(NEW.data_json,'$.version'),
    json_extract(NEW.data_json,'$.selections'),json_extract(NEW.data_json,'$.labels'),json_extract(NEW.data_json,'$.channel');
  END;
 `);
 if(!db.prepare('SELECT 1 FROM message_origins LIMIT 1').get()){
  db.exec('INSERT OR IGNORE INTO message_origins SELECT id,user_id,1 FROM message_events');
 }
 db.exec(`INSERT OR IGNORE INTO optimizer_assignments
  SELECT id,json_extract(data_json,'$.workspaceId'),json_extract(data_json,'$.canvasId'),json_extract(data_json,'$.nodeId'),
   json_extract(data_json,'$.runId'),json_extract(data_json,'$.userId'),json_extract(data_json,'$.enteredAt'),
   json_extract(data_json,'$.version'),json_extract(data_json,'$.selections'),json_extract(data_json,'$.labels'),json_extract(data_json,'$.channel')
  FROM resources WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='optimizer-selection'`);
}

export function historyRows(db:DatabaseSync,user:string,workspace:string,at=Date.now()){
 return db.prepare(`WITH facts AS (
 SELECT e.*,o.legacy,coalesce(c.name,r.name) campaign_name,
  coalesce(e.data_json->>'$.nodeId',e.data_json->>'$.canvasNodeId',e.data_json->>'$.attributes.nodeId','') node,
  coalesce(e.data_json->>'$.canvasRunId',e.data_json->>'$.runId',e.data_json->>'$.attributes.canvasRunId',e.data_json->>'$.attributes.runId') execution,
  coalesce(e.data_json->>'$.runtimeDispatchId',e.data_json->>'$.frequencyDispatchId',e.data_json->>'$.attributes.runtimeDispatchId',
    e.data_json->>'$.providerId',e.data_json->>'$.delivery.providerId',e.data_json->>'$.attributes.providerId',e.id) dispatch,
  CASE WHEN e.channel='whatsapp' AND e.event_type='opened' AND
   coalesce(e.data_json->>'$.attributes.receiptSource',e.data_json->>'$.receiptSource')='meta' AND
   coalesce(e.data_json->>'$.attributes.providerStatus',e.data_json->>'$.providerStatus')='read' THEN 'read' ELSE e.event_type END kind
 FROM message_origins o JOIN message_events e ON e.id=o.event
 LEFT JOIN campaigns c ON c.id=e.campaign_id LEFT JOIN resources r ON r.id=e.campaign_id
 WHERE o.original=? AND e.created_at BETWEEN ? AND ? AND (c.id IS NOT NULL OR r.id IS NOT NULL)
 AND coalesce(c.config_json->>'$.workspaceId',r.data_json->>'$.workspaceId','local')=?
 AND coalesce(e.data_json->>'$.workspaceId',?)=?
 AND coalesce(e.data_json->>'$.test',0)=0 AND coalesce(e.data_json->>'$.seed',0)=0
 AND coalesce(e.data_json->>'$.simulated',0)=0 AND e.event_type NOT LIKE 'test_%'
 ), sends AS (
 SELECT *,row_number() OVER(PARTITION BY campaign_id,channel,node,coalesce(execution,dispatch) ORDER BY created_at,id) seq
 FROM facts WHERE kind IN ('accepted','sent','delivered')
 ), events AS (
 SELECT id,channel,kind AS event_type,created_at,campaign_id,campaign_name,data_json,legacy,node,execution
 FROM facts WHERE kind NOT IN ('accepted','sent') OR (kind='accepted' AND channel IN ('line','kakao'))
 UNION ALL
 SELECT id,channel,'sent',created_at,campaign_id,campaign_name,data_json,legacy,node,execution FROM sends WHERE seq=1
 ), ranked AS (
 SELECT *,row_number() OVER(PARTITION BY channel,event_type ORDER BY created_at DESC,id DESC) n FROM events
 )
 SELECT * FROM ranked WHERE n<=1000 ORDER BY created_at DESC,id DESC`)
 .all(user,new Date(at-30*86400000).toISOString(),new Date(at).toISOString(),workspace,workspace,workspace) as Array<{
 id:string;channel:string;event_type:string;created_at:string;campaign_id:string;campaign_name:string;data_json:string;legacy:number;node:string;execution:string}>;
}

export function userMessageHistory(db:DatabaseSync,user:string,workspace:string,at=Date.now()){
 const hasOptimizer=db.prepare('SELECT 1 FROM optimizer_assignments WHERE workspace=? AND canvas=? AND node=? LIMIT 1');
 const match=db.prepare(`SELECT version,selections,labels FROM optimizer_assignments
  WHERE workspace=? AND canvas=? AND node=? AND run=? AND original=? AND entered<=? LIMIT 2`);
 return historyRows(db,user,workspace,at).map(row=>{
  const data=JSON.parse(row.data_json);
  delete data.optimizer;
  if(row.legacy)data.originalIdentity='unverified';
  if(row.node&&row.event_type==='sent'){
   const assignments=match.all(workspace,row.campaign_id,row.node,row.execution??'',user,row.created_at);
   const a=assignments.length===1?assignments[0]:null;
   if(a||hasOptimizer.get(workspace,row.campaign_id,row.node))data.optimizer=a?{node:row.node,version:a.version,selections:JSON.parse(String(a.selections??'{}')),labels:JSON.parse(String(a.labels??'{}'))}:{node:row.node,unknown:true};
  }
  return {...row,data_json:JSON.stringify(data)};
 });
}
