import 'server-only';
import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {ConnectedContentRead,ContentRetryController} from './connected-content-cache';

export function initializeContentJobs(db:DatabaseSync){
 db.exec(`
  CREATE TABLE IF NOT EXISTS content_runs(
   id TEXT PRIMARY KEY,workspace TEXT,campaign TEXT,snapshot TEXT,parent_job TEXT,created TEXT,settled INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS content_tasks(
   id TEXT PRIMARY KEY,run TEXT,user_id TEXT,variant INTEGER,state TEXT,due TEXT,owner TEXT,lease INTEGER,
   generation INTEGER DEFAULT 0,reason TEXT,result TEXT,UNIQUE(run,user_id)
  );
  CREATE INDEX IF NOT EXISTS content_due ON content_tasks(state,due,lease);
  CREATE TABLE IF NOT EXISTS content_operations(
   task TEXT,operation TEXT,attempts INTEGER,state TEXT,code INTEGER,layer TEXT,reason TEXT,updated TEXT,
   PRIMARY KEY(task,operation)
  );
 `);
}
export type ContentTask={id:string;run:string;user_id:string;variant:number;owner:string;generation:number};
export function claimContentTask(db:DatabaseSync,id:string,at:string){
 return db.prepare(`UPDATE content_tasks SET state='Rendering',owner=?,lease=?,generation=generation+1
 WHERE id=? AND ((state IN ('Registered','Waiting') AND due<=?) OR (state='Rendering' AND lease<=?))
 RETURNING *`).get(randomUUID(),Date.now()+60000,id,at,Date.now()) as ContentTask|undefined;
}
export function dueContentTasks(db:DatabaseSync,at:string,limit:number){
 db.prepare("UPDATE content_tasks SET state='Reconcile',reason='Submission outcome unknown' WHERE state='Submitting' AND lease<=?").run(Date.now());
 return db.prepare(`SELECT id FROM content_tasks WHERE (state IN ('Registered','Waiting') AND due<=?)
  OR (state='Rendering' AND lease<=?) ORDER BY due,rowid LIMIT ?`).all(at,Date.now(),limit) as {id:string}[];
}
// Single-dispatch scratch space. Entries are never visible to the host or cluster
// cache and cannot be reused by a different task or after a credential rotation.
const postReplay=new Map<string,{expires:number;task:string;response:ConnectedContentRead}>();
export function taskController(db:DatabaseSync,task:ContentTask,at:string){
 let state='Rendering';
 const update=(next:string,reason='',due=at,result='{}')=>{
  const changed=db.prepare(`UPDATE content_tasks SET state=?,reason=?,due=?,result=?,lease=? WHERE id=? AND owner=? AND generation=? AND state=? AND lease>?`)
   .run(next,reason,due,result,Date.now()+60000,task.id,task.owner,task.generation,state,Date.now());
  if(!changed.changes){state='Stale';throw Error('Content task lease lost');}
  state=next;
  if(!['Rendering','Waiting'].includes(next)){
   for(const [key,item] of postReplay)if(item.task===task.id||item.expires<=Date.now())postReplay.delete(key);
  }
 };
 const controller:ContentRetryController={
  before(operation,request){
   update('Rendering');
   const old=db.prepare('SELECT attempts,state FROM content_operations WHERE task=? AND operation=?').get(task.id,operation);
   const known=postReplay.get(operation);
   if(known&&task.id===known.task&&Date.now()<known.expires)return known.response;
   if(request.method==='POST'&&['Fetching','Completed'].includes(String(old?.state))&&
    !(process.env.BRAZE_CC_IDEMPOTENT_POST_HOSTS??'').split(',').includes(new URL(request.url).hostname)){
    update('Reconcile','POST outcome unknown');throw Error('POST outcome unknown');
   }
   if(Number(old?.attempts)>=6&&old?.state!=='Completed'){
    update('Aborted','Connected Content retries exhausted');throw Error('Connected Content retries exhausted');
   }
   db.prepare(`INSERT INTO content_operations(task,operation,attempts,state,updated) VALUES(?,?,1,'Fetching',?)
    ON CONFLICT(task,operation) DO UPDATE SET attempts=attempts+1,state='Fetching',updated=excluded.updated`).run(task.id,operation,at);
  },
  after(operation,request,result){
   update('Rendering');
   const {attempts}=db.prepare(`UPDATE content_operations SET state=?,code=?,layer=?,reason=?,updated=?
     WHERE task=? AND operation=? RETURNING attempts`).get(result.status,result.httpStatus??null,result.layer??null,result.reason??null,at,task.id,operation) as {attempts:number};
   if(request.method==='POST'&&result.status==='Completed'){
    postReplay.set(operation,{task:task.id,response:result,expires:Date.now()+300000});
    if(postReplay.size>64)postReplay.delete(postReplay.keys().next().value!);
   }
   if(result.status!=='Retryable'||!request.retry)return;
   if(request.method==='POST'&&!result.httpStatus&&!(process.env.BRAZE_CC_IDEMPOTENT_POST_HOSTS??'').split(',').includes(new URL(request.url).hostname)){
    update('Reconcile','POST outcome unknown');throw Error('POST outcome unknown');
   }
   const reason=result.httpStatus?'HTTP '+result.httpStatus:'Transport failure';
   if(attempts>=6)update('Aborted','Retries exhausted · '+reason);
   else update('Waiting',reason,new Date(Date.parse(at)+1000*2**attempts).toISOString());
   throw Error('Connected Content '+state);
  }
 };
 return {
  controller,get state(){return state;},
  submit:()=>update('Submitting'),
  defer:(due:string,reason:string)=>update('Waiting',reason,due),
  finish:(outcome:string,result:unknown={})=>update('Completed',outcome,at,JSON.stringify(result)),
  stop:(reason:string)=>update(state==='Submitting'?'Reconcile':'Cancelled',reason)
 };
}
export function contentProgress(db:DatabaseSync,run:string){
 const rows=db.prepare(`SELECT state,due,reason,result FROM content_tasks WHERE run=?`).all(run) as {state:string;due:string;reason:string;result:string}[];
 const pending=rows.filter(t=>['Registered','Rendering','Waiting','Submitting'].includes(t.state));
 const due=pending.filter(t=>t.state==='Waiting').map(t=>t.due).sort();
 const reasons=[...new Set(rows.filter(t=>['Aborted','Cancelled','Reconcile'].includes(t.state)).map(t=>t.reason))];
 const totals={delivered:0,prepared:0,accepted:0,available:0,failed:0,frequencyCapped:0,deferred:0,suppressionListHits:0};
 for(const row of rows){
  const result=JSON.parse(row.result||'{}');
  for(const k of Object.keys(totals) as (keyof typeof totals)[])totals[k]+=Number(result[k]??0);
  if(['Aborted','Cancelled'].includes(row.state))totals.failed++;
 }
 return {...totals,id:run,waiting:pending.length,nextDueAt:due[0]??null,reasons,
  reconciliation:rows.filter(t=>t.state==='Reconcile').length,aborted:rows.filter(t=>t.state==='Aborted').length};
}
