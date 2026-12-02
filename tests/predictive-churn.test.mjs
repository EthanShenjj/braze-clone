import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){
 if(s==='server-only')return {url:'data:text/javascript,export {}',shortCircuit:true};
 if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);
 if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}
 return n(s,c);
}});
process.env.BRAZE_DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'churn-suite-')),'fixture.sqlite');
process.env.MESSAGE_DELIVERY_ENABLED='false';
const model=await import('../lib/predictive-model.ts'),data=await import('../lib/predictive-data.ts'),store=await import('../lib/predictive-store.ts');
const service=await import('../lib/predictive-service.ts'),braze=await import('../lib/braze-store.ts');
const db=braze.predictiveDatabase();store.initializePredictive(db);
const base=model.defaultPredictiveDefinition(),at='2026-10-01T00:00:00.000Z';
const day=offset=>new Date(Date.parse(at)+offset*86400000).toISOString();
const rule=(action,eventType,eventName=eventType)=>({id:action+eventName,action,eventType,eventName});
const def=(rules=[rule('do_not','session')],operator='AND')=>({...base,windowDays:1,churn:{operator,rules}});
const user=(id,ws,attributes={})=>db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json) VALUES(?,?,?,?,?,?,?,?)').run(id,id+'@example.invalid','Churn','QA','New',1,1,JSON.stringify({workspaceId:ws,created_at:day(-100),...attributes}));
const record=(id,ws,name,offset,extras={})=>db.prepare('INSERT INTO resources VALUES(?,?,?,?,?,?,?)').run(crypto.randomUUID(),'user-events',name,'Recorded','fixture',at,JSON.stringify({workspaceId:ws,userId:id,createdAt:day(offset),...extras}));
const request=(body,method='POST')=>new Request('http://localhost/api',{method,body:JSON.stringify(body)});
const ctx=id=>({params:Promise.resolve({id})});
const read=async (verb,...args)=>{const response=await verb(...args);const json=await response.json();assert.equal(response.status,200,JSON.stringify(json));return json;};

test('legacy migration changes no definition, revision, generation or clocks',()=>{
 const conn=new DatabaseSync(':memory:');
 conn.exec("CREATE TABLE predictive_models(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,name TEXT NOT NULL,description TEXT,mode TEXT,status TEXT,definition_json TEXT,revision INTEGER,created_at TEXT,updated_at TEXT,last_trained_at TEXT,last_scored_at TEXT,next_score_at TEXT,next_train_at TEXT,generation_id TEXT,version_id TEXT,error TEXT,score_count INTEGER,collection_due_at TEXT)");
 conn.prepare("INSERT INTO predictive_models VALUES('old','legacy','Old','','full','Active',?,3,?,?,?,?,?,?,'g','v',NULL,10,NULL)").run(JSON.stringify(base),at,at,at,at,day(1),day(14));
 store.initializePredictive(conn);store.initializePredictive(conn);
 const old=store.requirePredictiveModel(conn,'old','legacy');assert.equal(old.kind,'event');assert.equal(old.updatedAt,at);
 const renamed=store.savePredictiveDraft(conn,'old',{workspaceId:'legacy',name:'Renamed',definition:old.definition,expectedUpdatedAt:at},at);
 assert.equal(renamed.generationId,'g');assert.equal(renamed.versionId,'v');assert.equal(renamed.definitionRevision,3);assert.equal(renamed.lastScoredAt,at);
 assert.equal(conn.prepare('SELECT definition_json FROM predictive_models').get().definition_json,JSON.stringify(base));
});

test('composite prior eligibility and future labels use half-open windows and event source',()=>{
 const users=['a','b','c','d'].map(id=>({id,createdAt:day(-12)}));
 const e=(userId,name,n,other={})=>({userId,name,at:day(n),workspaceId:'w',amount:0,...other});
 const events=[e('a','session_start',-.5),e('a','cancel',0),e('a','session_start',1),e('b','cancel',-.5),e('c','cancel',0,{purchase:true}),e('d','cancel',0),e('d','session_start',.25)];
 const rules=[rule('do_not','session'),rule('do','custom','cancel')];
 const labels=d=>Object.fromEntries(data.featureRows(users,events,d,'w',at).map(r=>[r.userId,r.y]));
 assert.deepEqual(labels(def(rules)),{a:1,c:0,d:0});
 assert.deepEqual(labels(def(rules,'OR')),{a:1});
 assert.deepEqual(labels(def([rule('do_not','session')])),{a:1});
 const result=data.featureRows(users,events,def(rules),'w',at);
 assert.deepEqual(result.find(r=>r.userId==='a').x,data.featureRows(users,events.filter(e=>e.at<at),def(rules),'w',at).find(r=>r.userId==='a').x);
});

test('only timestamped uninstall records label users including dates on profiles',()=>{
 const ws='churn-uninstall';user('u_flag',ws,{uninstalled:true});user('u_date',ws,{uninstall_date:day(.4)});user('u_log',ws);user('u_wrong',ws);record('u_log',ws,'app_uninstalled',.2);record('u_wrong',ws,'app_uninstalled',.2,{productId:'app_uninstalled'});
 const h=service.loadPredictiveHistory(ws,day(1),'churn');
 assert.deepEqual(Object.fromEntries(data.featureRows(h.users,h.events,def([rule('do','uninstall')]),ws,at).map(r=>[r.userId,r.y])),{u_flag:0,u_date:1,u_log:1,u_wrong:0});
});
test('monthly schedules clamp the day and consume ambiguous wall times even after rollback',()=>{
 const schedule={...base.schedule,frequency:'monthly',monthDay:31,hour:9,timeZone:'America/New_York'};
 assert.equal(model.nextPredictiveScoreAt(schedule,'2028-02-01T01:00:00Z'),'2028-02-29T14:00:00.000Z');
 assert.equal(model.nextPredictiveScoreAt({...schedule,monthDay:1,hour:1,minute:30},'2026-11-01T06:05:00Z'),'2026-12-01T06:30:00.000Z');
 assert.throws(()=>model.validatePredictiveDefinition({...def(),schedule:{...schedule,monthDay:32}}),/month/i);
});

test('real churn gates require 100 and 20 samples of each independent mature class',()=>{
 const ws='churn-gates',d=def([rule('do','custom','cancel')]);
 db.exec('BEGIN');for(let i=0;i<220;i++){const id='gate_'+i;user(id,ws);if(i<99)record(id,ws,'cancel',-1.5);if(i>=100&&i<119)record(id,ws,'cancel',-.5);}db.exec('COMMIT');
 const check=()=>service.checkPredictiveData({workspaceId:ws,definition:d},at);
 assert.equal(check().canBuild,false);assert.equal(check().minPositive,100);
 record('gate_99',ws,'cancel',-1.5);assert.equal(check().canBuild,false);
 record('gate_119',ws,'cancel',-.5);assert.equal(check().canBuild,true);
 assert.deepEqual([check().positive,check().negative],[100,120]);
});

test('Churn API scopes all routes, runs independent queues, validates definition kind and archives/restores',async()=>{
 const ws='churn-api',churn=await import('../app/api/predictive-churn/route.ts'),events=await import('../app/api/predictive-events/route.ts');
 const c=await read(churn.POST,request({workspaceId:ws,name:'Churn',mode:'demo',definition:model.defaultChurnDefinition()}));
 const e=await read(events.POST,request({workspaceId:ws,name:'Event',mode:'demo',definition:base}));
 assert.equal(c.model.kind,'churn');assert.equal(e.model.kind,'event');
 assert.deepEqual((await read(events.GET,new Request('http://localhost/?workspaceId='+ws))).models.map(m=>m.id),[e.model.id]);
 assert.deepEqual((await read(churn.GET,new Request('http://localhost/?workspaceId='+ws))).models.map(m=>m.id),[c.model.id]);
 assert.equal((await events.POST(request({workspaceId:ws,name:'Smuggled',kind:'churn',definition:def()}))).status,400);
 for(const [family,foreign] of [['predictive-events',c],['predictive-churn',e]]){
  const detail=await import('../app/api/'+family+'/[id]/route.ts'),actions=await import('../app/api/'+family+'/[id]/actions/route.ts'),exp=await import('../app/api/'+family+'/[id]/export/route.ts'),check=await import('../app/api/'+family+'/check/route.ts');
  const query=new Request('http://localhost/?workspaceId='+ws);
  assert.equal((await detail.GET(query,ctx(foreign.model.id))).status,404);
  assert.equal((await detail.PATCH(request({workspaceId:ws,name:'Bad edit',definition:foreign.model.definition}),ctx(foreign.model.id))).status,404);
  assert.equal((await actions.POST(request({workspaceId:ws,action:'archive',expectedUpdatedAt:foreign.model.updatedAt}),ctx(foreign.model.id))).status,404);
  assert.equal((await exp.GET(query,ctx(foreign.model.id))).status,404);
  assert.equal((await check.POST(request({workspaceId:ws,mode:'demo',definition:foreign.model.definition}))).status,400);
 }
 const act=await import('../app/api/predictive-churn/[id]/actions/route.ts'),run=await import('../app/api/predictive-events/run/route.ts'),runChurn=await import('../app/api/predictive-churn/run/route.ts');
 const action=(m,action)=>read(act.POST,request({workspaceId:ws,action,expectedUpdatedAt:m.updatedAt}),ctx(m.id));
 await action(c.model,'build');assert.equal((await read(run.POST,request({workspaceId:ws}))).processed,0);
 assert.equal((await read(runChurn.POST,request({workspaceId:ws}))).results[0].state,'Succeeded');
 const active=store.requirePredictiveModel(db,c.model.id,ws);assert.ok(active.scoreCount>0);assert.deepEqual(store.getPredictiveUserScores(db,ws,'demo_user_0000'),[]);
 const archived=await action(active,'archive');assert.equal((await action(archived.model,'restore')).model.status,'Active');
});
test('first full-filter churn holdout learns both classes, reloads the artifact, targets only scored users, and backtests absence',async()=>{
 const ws='churn-snapshot',d={...def(),fullFilter:true};
 db.exec('BEGIN');for(let i=0;i<240;i++){const id='snapshot_'+i;user(id,ws);record(id,ws,'session_start',-.25);if(i>=120)record(id,ws,'session_start',.25);if(i>=180)record(id,ws,'session_start',1.25);}user('snapshot_already',ws);db.exec('COMMIT');
 let m=service.createPredictiveEvent({workspaceId:ws,name:'Snapshot churn',kind:'churn',mode:'full',definition:d}).model;
 const action=(action,at)=>service.predictiveAction(m.id,{workspaceId:ws,action,expectedUpdatedAt:m.updatedAt},at,'churn');
 m=(await action('build',at)).model;assert.equal(m.status,'Collecting');
 assert.equal(JSON.parse(db.prepare('SELECT rows_json FROM predictive_snapshots WHERE model_id=?').get(m.id).rows_json).length,240);
 assert.equal((await service.processPredictiveWork({workspaceId:ws,at:day(.5)})).processed,0);
 const pass=await service.processPredictiveWork({workspaceId:ws,at:day(1)});assert.equal(pass.results[0].state,'Succeeded',JSON.stringify(pass));
 const detail=service.getPredictiveEvent(m.id,ws,0,100,false,'churn');m=detail.model;
 assert.equal(detail.analytics.trainCount,200);assert.equal(detail.analytics.validationCount,40);assert.equal(detail.analytics.positive,20);assert.equal(detail.analytics.negative,20);
 assert.equal(m.scoreCount,120);assert.match(store.predictiveVersion(db,m).model_text,/tree\nversion=/);
 assert.equal(detail.analytics.backtest.positive,60);assert.equal(detail.analytics.backtest.mature,120);
 const matches=(operator,value)=>{const args=[];const sql=store.predictionRuleSQL(db,{field:'churn_risk_score',operator,value,params:{predictionId:m.id}},args,ws);return db.prepare('SELECT u.id FROM users u WHERE json_extract(u.attributes_json,\'$.workspaceId\')=? AND '+sql).all(ws,...args);};
 assert.equal(matches('not_exists').length,121);assert.equal(matches('greater_or_equal','0').length,120);
 assert.throws(()=>store.predictionRuleSQL(db,{field:'event_likelihood_score',operator:'exists',params:{predictionId:m.id}},[],ws),/kind|type|not found/i);
 assert.equal(store.getPredictiveUserScores(db,ws,'snapshot_180')[0].kind,'churn');
 const segment=await action('create-segment',day(1));assert.equal(segment.resource.data.filters[0].field,'churn_risk_score');
 const old=m;await action('refresh',day(2));assert.equal((await service.processPredictiveWork({workspaceId:ws,at:day(2)})).results[0].state,'Succeeded');
 m=store.requirePredictiveModel(db,m.id,ws);assert.equal(m.versionId,old.versionId);assert.notEqual(m.generationId,old.generationId);assert.equal(m.scoreCount,60);
});
test('independent full and preview limits allow both prediction families in one workspace',()=>{
 const conn=new DatabaseSync(':memory:');store.initializePredictive(conn);const ws='churn-quotas';
 for(const mode of ['full','preview'])for(const kind of ['event','churn']){
  const limit=mode==='full'?5:1;
  for(let i=0;i<=limit;i++){
   const m=store.createPredictiveDraft(conn,{workspaceId:ws,mode,kind,definition:kind==='event'?base:def(),name:kind+mode+i},at);
   const start=()=>store.enqueuePredictive(conn,m,'train',m.updatedAt,at);
   if(i<limit)start();else assert.throws(start,/quota/i);
  }
 }
});
test('list runtime counts only pending jobs of the requested family and workspace',async()=>{
 const ws='churn-counts';
 for(const [workspaceId,kind] of [[ws,'event'],[ws,'churn'],['other-counts','churn']]){
  const draft=store.createPredictiveDraft(db,{workspaceId,kind,mode:'preview',name:kind,definition:kind==='event'?base:def()},at);store.enqueuePredictive(db,draft,'train',draft.updatedAt,at);
 }
 assert.equal((await service.listPredictiveEvents(ws,'churn')).runtime.queueCount,1);
});
test('churn source identity distinguishes purchase objects, orders, typed custom sessions and message engagement',()=>{
 const users=['u'].map(id=>({id,createdAt:day(-20)}));
 const event=(name,extra)=>({userId:'u',workspaceId:'s',at:day(.5),amount:0,name,...extra});
 const is=(r,events)=>data.featureRows(users,events,def([rule('do',...r)]),'s',at)[0].y;
 const purchase=event('ecommerce.order_placed',{purchase:true}),order=event('ecommerce.order_placed',{}),custom=event('session_start',{source:'custom'}),message=event('ecommerce.order_placed',{message:true});
 assert.equal(is(['purchase'],[purchase]),1);assert.equal(is(['order'],[purchase,message]),0);
 assert.equal(is(['order'],[order]),1);assert.equal(is(['custom','ecommerce.order_placed'],[order]),0);
 assert.equal(is(['custom','session_start'],[custom]),1);assert.equal(is(['session'],[custom]),0);
});
test('churn historical source features count distinct purchase, order and session identities',()=>{
 const named=(name,extra)=>({userId:'r',workspaceId:'w',at:day(-.5),name,amount:10,...extra});
 const history=[named('session_start',{purchase:true}),named('ecommerce.order_placed',{source:'custom'}),named('Start Session',{source:'session'})];
 const [row]=data.featureRows([{id:'r',createdAt:day(-10)}],history,def([rule('do','uninstall')]),'w',at);
 assert.equal(row.x[data.FEATURE_NAMES.indexOf('sessions_7d')],1);
 assert.equal(row.x[data.FEATURE_NAMES.indexOf('purchases_30d')],1);
 assert.equal(row.x[data.FEATURE_NAMES.indexOf('purchase_amount_30d')],10);
});

test('SDK endpoint persists custom reserved names separately from native sessions',async()=>{
 const sdk=await import('../app/api/sdk/route.ts');
 const id='sdk-source-identity';
 const appId=braze.createResource({type:'app-settings',name:'SDK fixture',status:'Active',data:{platform:'Web',packageId:'churn.example.invalid',apiIdentifier:'churn-test-sdk'}}).data.apiIdentifier;
 const response=await sdk.POST(new Request('http://localhost/api/sdk',{method:'POST',headers:{'x-app-identifier':appId},body:JSON.stringify({external_id:id,session:true,event:'session_start'})}));
 assert.equal(response.status,200,await response.text());
 const history=service.loadPredictiveHistory('local',new Date().toISOString(),'churn').events.filter(e=>e.userId===id);
 assert.deepEqual(history.map(data.churnEventSource).sort(),['custom','session']);
 assert.ok(service.eventCatalog('local','churn').includes('session_start'));
 for(const [source,event] of [['order','ecommerce.order_placed'],['custom','ecommerce.order_placed'],['uninstall','app_uninstalled']]){
  const logged=await sdk.POST(new Request('http://localhost/api/sdk',{method:'POST',headers:{'x-app-identifier':appId},body:JSON.stringify({external_id:id,event,source,time:at})}));
  assert.equal(logged.status,200,await logged.text());
 }
 const backfilled=service.loadPredictiveHistory('local',at,'churn').events.filter(e=>e.userId===id&&e.at===at);
 assert.deepEqual(backfilled.map(data.churnEventSource).sort(),['custom','order','uninstall']);
});
test('integration track endpoint preserves historical occurrence times and rejects invalid batches atomically',async()=>{
 const route=await import('../app/api/integration/users/track/route.ts'),auth=await import('../lib/integration-auth.ts');
 const key=auth.issueIntegrationKey('Ingestion fixture',['events.track','purchases.track']).key;
 const send=body=>route.POST(new Request('http://localhost/api/integration/users/track',{method:'POST',headers:{authorization:'Bearer '+key},body:JSON.stringify(body)}));
 const external_id='rest-backfill';user(external_id,'churn-imports');
 const event={external_id,name:'renewal-cancelled',time:'2026-10-01T02:30:00+02:00'},purchase={external_id,product_id:'item',price:4,quantity:2,currency:'USD',time:day(-.25)};
 const response=await send({events:[event],purchases:[purchase]});assert.equal(response.status,200,await response.text());
 const history=service.loadPredictiveHistory('churn-imports',day(1),'churn');
 assert.deepEqual(history.events.map(e=>[data.churnEventSource(e),e.at]).sort(),[['custom','2026-10-01T00:30:00.000Z'],['purchase',day(-.25)]]);
 const [row]=data.featureRows(history.users,history.events,def([rule('do','custom','renewal-cancelled')]),'churn-imports',at);
 assert.equal(row.y,1);assert.equal(row.x[data.FEATURE_NAMES.indexOf('purchases_30d')],1);
 assert.equal((await send({events:[event],purchases:[{...purchase,time:'invalid'}]})).status,400);
 assert.equal(service.loadPredictiveHistory('churn-imports',day(1),'churn').events.length,2);
});
test('historical reports select a matured empty generation, and migration recovers prior scored and current empty cohorts',()=>{
 const ws='churn-empty',d=def();
 let m=store.createPredictiveDraft(db,{workspaceId:ws,kind:'churn',name:'Zero remaining',mode:'full',definition:d},day(-4));
 function publish(rows,at,train=false){
  store.enqueuePredictive(db,m,train?'train':'score',m.updatedAt,at);
  const job=store.claimPredictiveJob(db,at,ws,at);
  m=store.publishPredictiveGeneration(db,job,train?{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{definition:d},validation:[]}:null,rows,at,at);
  return m.generationId;
 }
 const first=publish([{userId:'abc',probability:.25}],day(-4),true);
 const empty=publish([],day(-2));
 const current=service.getPredictiveEvent(m.id,ws,0,100,false,'churn').analytics.backtest;
 assert.equal(current.generationId,empty);assert.equal(current.mature,0);assert.equal(current.selection.actualPositive,0);
 db.exec('DROP TABLE predictive_generations');store.initializePredictive(db);store.initializePredictive(db);
 const metadata=db.prepare('SELECT generation_id,score_count FROM predictive_generations WHERE workspace_id=? AND model_id=? ORDER BY scored_at').all(ws,m.id);
 assert.deepEqual(metadata.map(row=>[row.generation_id,row.score_count]),[[first,1],[empty,0]]);
 const pending=publish([],new Date().toISOString());
 assert.notEqual(pending,empty);assert.equal(service.getPredictiveEvent(m.id,ws,0,100,false,'churn').analytics.backtest.generationId,empty);
});
