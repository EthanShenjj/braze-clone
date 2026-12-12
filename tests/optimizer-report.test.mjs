import test from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/register-runtime.mjs';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
registerHooks({resolve(name,context,next){return name==='server-only'?{url:'data:text/javascript,export {}',shortCircuit:true}:next(name,context);}});
const {optimizerObservations,aggregateOptimizerAnalytics}=await import('../lib/canvas-optimizer-analytics.ts');
const {optimizerReport,reportCsv,sourceKey}=await import('../lib/optimizer-report.ts');
const {initializeMessageHistory,userMessageHistory}=await import('../lib/message-history.ts');
const {dashboardAccess}=await import('../lib/workspace-feature-auth.ts');
const sources=['email','email','push'].map((channel,i)=>({canvasId:i===2?'B':'A',nodeId:'step'+i,canvasName:'Canvas',label:'Welcome',channel}));
const options={steps:sources.map(sourceKey),zone:'America/Los_Angeles',group:'components'};
const sentAt='2026-03-08T07:30:00.000Z';
function set(size,clicks,channel='email'){
 return Array.from({length:size},(_,i)=>({id:String(i),channel,version:'V1',runId:String(i),sentAt,enteredAt:sentAt,userId:'user',
  selections:{title:'A',body:'B'},exposures:1,clicks:Number(i<clicks),opens:0,reads:0}));
}
test('Two canvases and three steps share IDs but totals are weighted once per logical send',()=>{
 const sets=[set(10,5),set(90,9),set(1,0,'push')];
 const result=optimizerReport(sources,sets,options);
 assert.equal(result.rows.length,6);
 assert.equal(result.summary[0].clickRate,.14);
 assert.equal(result.summary[0].sends,100);
 assert.equal(result.summary[1].sends,1);
 assert.equal(result.summary[1].clickRate,null);
 assert.equal(result.rows[0].date,'2026-03-07');
 assert.equal(optimizerReport(sources,sets,{...options,lastFrom:'2026-03-08'}).count,0);
 assert.equal(optimizerReport(sources,sets,{...options,to:'2026-03-06'}).count,0);
});
test('101 combinations survive full CSV export',()=>{
 const items=set(101,10).map((item,i)=>({...item,selections:{body:'variant-'+i}}));
 const result=optimizerReport(sources.slice(0,1),[items],{...options,group:'combinations'});
 assert.equal(result.rows.length,101);
 assert.equal(reportCsv(result.rows).split('\r\n').length,102);
});
test('Out-of-order push device receipts, a seven day edge, no bots and uncertain RCS read denominator',()=>{
 const item=set(1,0,'push')[0];
 const fact=(event_type,offset=0,data={})=>({user_id:item.userId,runId:item.runId,channel:item.channel,event_type,data,created_at:new Date(Date.parse(sentAt)+offset).toISOString()});
 const observe=(events,assignment=item)=>optimizerObservations([assignment],events,'2026-03-30T00:00:00Z')[0];
 const edge=7*86400000;
 const result=observe([fact('opened',edge),fact('delivered',500),fact('accepted'),fact('accepted',100),fact('opened',100)]);
 assert.equal(result.exposures,1);assert.equal(result.opens,1);
 assert.equal(observe([fact('accepted'),fact('opened',edge)]).opens,1);
 assert.equal(observe([fact('accepted'),fact('opened',edge+1),fact('opened',1,{bot:true})]).opens,0);
 const rcs={...item,channel:'rcs'};
 const a=observe([fact('accepted'),fact('read',1)],rcs);
 const b=observe([fact('accepted',0,{readReceiptsEnabled:true}),fact('read',2)],rcs);
 assert.equal(aggregateOptimizerAnalytics([a,b]).totals.readRate,null);
 assert.equal(aggregateOptimizerAnalytics([b]).totals.readRate,1);
});
function history(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE resources(id TEXT PRIMARY KEY,name TEXT,type TEXT,data_json TEXT);
 CREATE TABLE campaigns(id TEXT PRIMARY KEY,name TEXT,config_json TEXT);
 CREATE TABLE message_events(id TEXT PRIMARY KEY,campaign_id TEXT,channel TEXT,user_id TEXT,event_type TEXT,created_at TEXT,data_json TEXT);
 INSERT INTO campaigns VALUES('c','Cart','{}');`);
 initializeMessageHistory(db);
 return db;
}
test('Per-channel caps are independent, scoped to 30 days, and immutable on merge',()=>{
 const db=history(),at=Date.now(),date=new Date(at).toISOString();
 const insert=db.prepare("INSERT INTO message_events VALUES(?,'c',?,'A',?,?,?)");
 for(let i=0;i<1001;i++)insert.run(String(i),'email','sent',date,'{}');
 for(let i=0;i<3;i++)insert.run('open'+i,'email','opened',date,'{}');
 insert.run('old','email','opened',new Date(at-30*86400000-1).toISOString(),'{}');
 insert.run('meta','whatsapp','opened',date,JSON.stringify({attributes:{receiptSource:'meta',providerStatus:'read'}}));
 db.exec("UPDATE message_events SET user_id='B'");
 const rows=userMessageHistory(db,'A','local',at);
 assert.equal(rows.filter(r=>r.event_type==='sent').length,1000);
 assert.equal(rows.filter(r=>r.event_type==='opened').length,3);
 assert.equal(rows.filter(r=>r.event_type==='read').length,1);
 assert.equal(userMessageHistory(db,'B','local',at).length,0);
 db.close();
});
test('Reverse delivery order and variant edits cannot rewrite a send snapshot',()=>{
 const db=history(),at=Date.now(),date=new Date(at).toISOString();
 for(const run of ['a','b']){
  const detail={kind:'optimizer-selection',workspaceId:'local',canvasId:'c',nodeId:'node',runId:run,userId:'A',enteredAt:date,version:run,selections:{body:run}};
  db.prepare("INSERT INTO resources VALUES(?,'x','canvas-runtime-state',?)").run(run,JSON.stringify(detail));
 }
 for(const runId of ['b','a'])for(const kind of ['accepted','sent','delivered']){
  db.prepare("INSERT INTO message_events VALUES(?,'c','push','A',?,?,?)").run(runId+kind,kind,date,JSON.stringify({runId,nodeId:'node'}));
 }
 db.exec("UPDATE resources SET data_json='{}'");
 const sends=userMessageHistory(db,'A','local',at).filter(r=>r.event_type==='sent');
 assert.equal(sends.length,2);
 for(const send of sends)assert.equal(JSON.parse(send.data_json).optimizer.selections.body,send.execution);
 db.close();
});
test('Workspace, team, read/edit/delete, PII and revocation rechecked per request',()=>{
 const token='t'.repeat(40),tokenHash=createHash('sha256').update(token).digest('hex');
 const request=new Request('https://example.test/',{headers:{authorization:'Bearer '+token}});
 const grant={tokenHash,workspaces:{local:['reports.read','data.read']},teams:{local:['a']}};
 process.env.BRAZE_WORKSPACE_FEATURE_ACCESS=JSON.stringify([grant]);
 try{
  const rights=dashboardAccess(request,'local');
  assert.ok(rights.has('reports.read'));assert.ok(rights.visible(['a']));assert.ok(!rights.visible(['a','b']));
  for(const scope of ['reports.edit','reports.delete','data.pii','data.export','messaging.send'])assert.ok(!rights.has(scope));
  assert.ok(!dashboardAccess(request,'remote').has('reports.read'));
  process.env.BRAZE_WORKSPACE_FEATURE_ACCESS='[]';
  assert.equal(dashboardAccess(request,'local').deny('reports.read').status,401);
 }finally{delete process.env.BRAZE_WORKSPACE_FEATURE_ACCESS;}
});
