import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import '../scripts/register-runtime.mjs';
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier,context,next){return specifier==='server-only'?{url:'data:text/javascript,export {}',shortCircuit:true}:next(specifier,context);}});
const {claimContentTask,dueContentTasks,taskController,initializeContentJobs}=await import('../lib/campaign-content-jobs.ts');

test('After the second 503 a killed delivery worker leaves one pinned recipient for two competing processes',async()=>{
 const file=join(mkdtempSync(join(tmpdir(),'content-recovery-')),'db.sqlite');
 function worker(action,at=''){
  return new Promise((resolve,reject)=>{
   const p=spawn(process.execPath,['--experimental-transform-types','tests/content-recovery-worker.mjs',action,at],{env:{...process.env,BRAZE_DATABASE_PATH:file}});
   let out='',errors='';
   p.stdout.on('data',chunk=>out+=chunk);p.stderr.on('data',chunk=>errors+=chunk);
   p.on('error',reject);
   p.on('close',(code,signal)=>{
    if(signal==='SIGKILL'&&action==='crash')return resolve();
    if(code!==0||action==='crash')return reject(Error(errors));
    try{resolve(JSON.parse(out.trim().split('\n').at(-1)));}catch{reject(Error(out+errors));}
   });
  });
 }
 const initial=await worker('launch');
 assert.equal(initial.waiting,1);
 assert.equal(initial.accepted,1);
 const db=new DatabaseSync(file);
 const task=()=>db.prepare("SELECT * FROM content_tasks WHERE user_id='worker_a'").get();
 const pinned=task().variant;
 await worker('crash',initial.nextDueAt);
 assert.equal(task().state,'Waiting');
 const at=task().due;
 await Promise.all([worker('resume',at),worker('resume',at)]);
 assert.equal(task().variant,pinned);
 assert.equal(task().state,'Completed');
 const log=readFileSync(file+'.calls','utf8').trim().split('\n');
 assert.equal(log.filter(s=>s==='worker_a').length,3);
 assert.equal(log.filter(s=>s==='worker_b').length,1);
 assert.equal(log.filter(s=>s==='dispatch').length,2);
 const sends=db.prepare("SELECT data_json FROM message_events WHERE user_id='worker_a' AND event_type='accepted'").all();
 assert.equal(sends.length,1);
 assert.equal(JSON.parse(sends[0].data_json).frequencyCounted,true);
 assert.equal(db.prepare("SELECT state FROM execution_runs WHERE id=?").get(initial.id).state,'completed');
 db.close();
});

test('Expired owners cannot submit or release another worker, unknown submissions are quarantined',()=>{
 const db=new DatabaseSync(':memory:');initializeContentJobs(db);
 const now=new Date().toISOString();
 db.prepare("INSERT INTO content_tasks(id,run,user_id,state,due) VALUES('t','r','u','Registered',?)").run(now);
 const old=taskController(db,claimContentTask(db,'t',now),now);
 db.exec('UPDATE content_tasks SET lease=0');
 const current=taskController(db,claimContentTask(db,'t',now),now);
 assert.throws(()=>old.submit(),/lease lost/);
 current.submit();
 db.exec('UPDATE content_tasks SET lease=0');
 assert.equal(dueContentTasks(db,now,1).length,0);
 assert.equal(db.prepare('SELECT state FROM content_tasks').get().state,'Reconcile');
 db.close();
});

test('429 and timeout failures exhaust exactly five retries across fresh leases',()=>{
 const db=new DatabaseSync(':memory:');initializeContentJobs(db);
 let at=new Date().toISOString();
 db.prepare("INSERT INTO content_tasks(id,run,user_id,state,due) VALUES('t','r','u','Registered',?)").run(at);
 for(let i=0;i<6;i++){
  const ticket=taskController(db,claimContentTask(db,'t',at),at);
  const request={url:'https://1.1.1.1',retry:true};
  ticket.controller.before('operation',request);
  assert.throws(()=>ticket.controller.after('operation',request,{cache:'miss',status:'Retryable',httpStatus:i%2?undefined:429}));
  assert.equal(ticket.state,i<5?'Waiting':'Aborted');
  at=db.prepare('SELECT due FROM content_tasks').get().due;
 }
 assert.equal(claimContentTask(db,'t',at),undefined);
 assert.equal(db.prepare('SELECT attempts FROM content_operations').get().attempts,6);
 db.close();
});
test('Non-idempotent POST followed by a retry is replayed only inside the original task',async t=>{
 const {renderWithConnectedContent,initializeConnectedContentCache}=await import('../lib/connected-content-cache.ts');
 const db=new DatabaseSync(':memory:');initializeContentJobs(db);initializeConnectedContentCache(db);
 const start='2026-12-12T10:00:00.000Z';
 db.prepare("INSERT INTO content_tasks(id,run,user_id,state,due) VALUES('t','r','u','Registered',?)").run(start);
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 const ids=[];let get=0;
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  if(opts.method==='POST'){ids.push(opts.headers.get('Idempotency-Key'));return Response.json({coupon:'one'});}
  if(!get++)return new Response('busy',{status:503});
  return Response.json({stock:42});
 });
 const render=at=>{
  const ticket=taskController(db,claimContentTask(db,'t',at),at);
  return renderWithConnectedContent(db,'local',at,'dispatch',resolve=>{
   const a=resolve({url:'https://1.1.1.1/coupon',method:'POST',retry:true});
   const b=resolve({url:'https://1.1.1.1/stock',method:'GET',retry:true});
   return a.coupon+b.stock;
  },true,ticket.controller);
 };
 try{
  await assert.rejects(render(start),/Waiting/);
  assert.equal(await render('2026-12-12T10:00:02.000Z'),'one42');
  assert.equal(ids.length,1);assert.ok(ids[0]);
  assert.equal(db.prepare('SELECT count(*) n FROM connected_content_cache').get().n,1);
 }finally{delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;db.close();}
});

test('Stopping an active Campaign cancels a due retry before another origin or gateway request',async t=>{
 const file=join(mkdtempSync(join(tmpdir(),'content-stop-')),'db.sqlite');
 process.env.BRAZE_DATABASE_PATH=file;
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 process.env.MESSAGE_DELIVERY_ENABLED='false';
 const store=await import('../lib/braze-store.ts');
 let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return new Response('',{status:503});});
 const id='cmp_stop_fixture';
 store.upsertCampaign({id,name:'Stop',channel:'push',subject:'Stop',body:'{% connected_content https://1.1.1.1/stop :retry :save item %}Inventory {{item.stock}}',
  config:{controlGroup:0,audienceGroups:[{id:'group',operator:'AND',exclude:false,rules:[{id:'one',field:'id',operator:'equals',value:'user_1'}]}]}});
 const {run}=await store.launchCampaign(id);
 assert.equal(run.waiting,1);
 store.stopCampaign(id);
 await store.processContentTasks(run.nextDueAt);
 assert.equal(calls,1);
 const progress=store.campaignContentProgress(id,'local',run.id);
 assert.equal(progress.waiting,0);assert.equal(progress.failed,1);
 assert.equal(store.predictiveDatabase().prepare('SELECT count(*) n FROM message_events WHERE campaign_id=?').get(id).n,0);
 delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;
});
