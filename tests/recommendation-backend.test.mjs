import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {mkdtempSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'recommendation-service-')),'fixture.sqlite');
const {predictiveDatabase}=await import('../lib/braze-store.ts');
const svc=await import('../lib/recommendation-service.ts');
const {resolveRecommendationItems}=await import('../lib/recommendation-store.ts');
const db=predictiveDatabase(),workspaceId='fixture',at='2026-10-20T12:00:00.000Z',catalogId='rec_fixture_catalog';
const data={catalogId,selectionName:'',recommendationType:'most_popular',trackingType:'purchase_object',propertyName:'product_id',plan:'pro'};
let serial=0;
function resource(type,name,data,id='fixture_'+(++serial)){db.prepare('INSERT INTO resources VALUES(?,?,?,?,?,?,?)').run(id,type,name,'Active','',at,JSON.stringify({workspaceId,...data}));}
resource('catalogs','Catalog',{},catalogId);
for(const id of ['A','B','C','D','E'])db.prepare('INSERT INTO catalog_items VALUES(?,?,?,?,?)').run(id,catalogId,id,JSON.stringify({in_stock:true}),at);
for(const [id,attrs] of [['u1',{}],['u2',{}],['cold',{}],['demo',{demo:true}],['other',{workspaceId:'elsewhere'}]])db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json) VALUES(?,?,?,?,?,?,?,?)').run(id,id+'@x.test','','','',1,1,JSON.stringify({workspaceId,...attrs}));
const event=(userId,source,props,daysAgo=1,name='purchase')=>resource('user-events',name,{userId,source,createdAt:new Date(Date.parse(at)-daysAgo*86400000).toISOString(),...props});
for(let i=0;i<10;i++)event('u2','purchase',{productId:'A'},40);
for(let i=0;i<6;i++)event('u2','purchase',{productId:'B'},2);
event('u1','purchase',{productId:'C'},30);event('u1','purchase',{productId:'D'},5);event('u1','purchase',{productId:'D'},3);
event('u1','custom',{properties:{product_id:'E'}},1,'ecommerce.order_placed');event('u1','order',{properties:{products:[{product_id:'B'},{product_id:'E'}]}},1,'ecommerce.order_placed');
for(const u of ['other','demo'])event(u,'purchase',{productId:'E'});
event('u1','purchase',{productId:'E'},-1);event('u1','purchase',{productId:'E',properties:{is_test:true}});event('u1','purchase',{productId:'E'},190);
async function build(type,extra={}){const m=svc.createRecommendationDraft({workspaceId,name:'Model '+(++serial),data:{...data,recommendationType:type,...extra}});await svc.recommendationAction(m.id,{workspaceId,action:'build',expectedUpdatedAt:m.updatedAt},at);const result=await svc.processRecommendationWork({workspaceId,at,limit:1});assert.equal(result.results[0].state,'Succeeded',JSON.stringify(result));return svc.getRecommendationDetail(m.id,workspaceId);}
const ids=output=>output.items.map(item=>item.id);
test('actual global, recent and trend ranks and source boundaries',async()=>{
 const popular=await build('most_popular'),recent=await build('most_recent'),trend=await build('trending');
 const read=(m,u='u1')=>resolveRecommendationItems(db,workspaceId,m.name,u);
 assert.deepEqual(ids(read(popular)),['A','B','D','C']);assert.deepEqual(ids(read(recent)),['D','C','E','A','B']);assert.deepEqual(ids(read(trend)),['B']);
 assert.equal(read(recent,'cold').metadata.source,'popular_fallback');assert.throws(()=>read(recent,'demo'),/user/i);assert.throws(()=>read(popular,'other'),/user/i);
 const order=await build('most_popular',{trackingType:'order_placed',propertyName:'products[].product_id'});assert.deepEqual(ids(read(order)),['B','E']);
 const custom=await build('most_popular',{trackingType:'custom_event',eventName:'ecommerce.order_placed'});assert.deepEqual(ids(read(custom)),['E']);
 db.prepare("UPDATE catalog_items SET fields_json=? WHERE catalog_id=? AND id='D'").run('{"in_stock":false}',catalogId);
 assert.deepEqual(ids(read(recent)),['C','E','A','B']);
});
test('legacy drafts, fencing, quotas and durable sampling',async()=>{
 resource('recommendations','Legacy',{workspaceId:undefined,recommendationType:'recently_viewed',trackingType:'purchase_event'},'old-rec');
 const legacy=svc.getRecommendationDetail('old-rec','local');assert.equal(legacy.data.recommendationType,'most_recent');assert.equal(legacy.status,'Draft');
 assert.throws(()=>svc.getRecommendationDetail('old-rec',workspaceId),/not found/i);
 const old=svc.listRecommendations(workspaceId).models.find(m=>m.data.recommendationType==='most_recent');
 await svc.recommendationAction(old.id,{workspaceId,action:'archive',expectedUpdatedAt:old.updatedAt},at);
 const free=await build('most_recent',{plan:'free',sampling:true});assert.ok(free.nextRefreshAt);const a=resolveRecommendationItems(db,workspaceId,free.id,'cold',{dispatchId:'sample-1'});assert.deepEqual(a,resolveRecommendationItems(db,workspaceId,free.id,'cold',{dispatchId:'sample-1'}));
 assert.throws(()=>svc.updateRecommendationDraft(free.id,{workspaceId,expectedUpdatedAt:'stale',name:'Bad'}),/changed|conflict|stale/i);
});

test('neural publication, reload-only refresh, fallback, exclusion and failed retraining',async()=>{
 const ai=await build('personalized',{excludePriorInteractions:true});
 assert.equal(ai.analytics.trainingInteractions+ai.analytics.validationInteractions,ai.analytics.matchedInteractions);
 assert.ok(ai.analytics.trainThrough<ai.analytics.validationFrom);
 for(const key of ['recallAtK','ndcgAtK','coverage','popularFallbackRate'])assert.ok(ai.analytics[key]>=0&&ai.analytics[key]<=1);
 const artifact=JSON.parse(db.prepare('SELECT artifact_json FROM recommendation_versions WHERE id=?').get(ai.versionId).artifact_json);
 assert.equal(artifact.format,'two_tower_safetensors_v1');assert.ok(artifact.weights.length>200);
 const cold=svc.previewRecommendation(ai.id,{workspaceId,userId:'cold'});assert.equal(cold.metadata.source,'popular_fallback');
 const own=svc.previewRecommendation(ai.id,{workspaceId,userId:'u1'});assert.ok(own.items.length);assert.ok(!ids(own).includes('C'));assert.equal(own.metadata.source,'personalized');
 const later=new Date(Date.parse(at)+60000).toISOString();
 svc.recommendationAction(ai.id,{workspaceId,action:'refresh',expectedUpdatedAt:ai.updatedAt},later);
 assert.equal((await svc.processRecommendationWork({workspaceId,at:later})).results[0].state,'Succeeded');
 const refreshed=svc.getRecommendationDetail(ai.id,workspaceId);
 assert.equal(refreshed.versionId,ai.versionId);assert.notEqual(refreshed.generationId,ai.generationId);assert.equal(refreshed.lastTrainedAt,at);assert.equal(refreshed.nextTrainAt,ai.nextTrainAt);
 db.prepare("UPDATE catalog_items SET fields_json=? WHERE catalog_id=? AND id<>'A'").run('{"in_stock":false}',catalogId);
 svc.recommendationAction(ai.id,{workspaceId,action:'build',expectedUpdatedAt:refreshed.updatedAt},later);
 const failed=await svc.processRecommendationWork({workspaceId,at:later});assert.equal(failed.results[0].state,'Failed');
 assert.throws(()=>svc.previewRecommendation(ai.id,{workspaceId,userId:'cold'}),/Failed/);
 assert.throws(()=>svc.exportRecommendation(ai.id,workspaceId),/published/i);
 db.prepare("UPDATE catalog_items SET fields_json=? WHERE catalog_id=?").run('{"in_stock":true}',catalogId);
});
test('current Selection, item removal, Free quota and revisions survive competing claims',async()=>{
 const {claimRecommendationJob,finishRecommendationJob}=await import('../lib/recommendation-store.ts');
 const model=svc.listRecommendations(workspaceId).models.find(m=>m.data.recommendationType==='most_recent'&&m.status==='Active');
 const other=svc.createRecommendationDraft({workspaceId,name:'Over quota',data:{...data,recommendationType:'most_recent'}});
 process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS=JSON.stringify({[workspaceId]:'free'});
 try{assert.throws(()=>svc.recommendationAction(other.id,{workspaceId,action:'build',expectedUpdatedAt:other.updatedAt},at),/limit/);}finally{delete process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS;}
 const m=svc.createRecommendationDraft({workspaceId,name:'Leased',data:{...data,selectionName:'Shelf'}});
 db.prepare('INSERT INTO catalog_selections VALUES(?,?,?,?,?,?,?,?,?)').run(catalogId,'Shelf','',JSON.stringify([{field:'id',operator:'not_equals',value:'C'}]),0,'id','ascending',50,at);
 svc.recommendationAction(m.id,{workspaceId,action:'build',expectedUpdatedAt:m.updatedAt},at);
 const lease=claimRecommendationJob(db,at,'crashed',workspaceId);assert.ok(lease);
 assert.equal(claimRecommendationJob(db,at,'other',workspaceId),null);
 db.prepare('UPDATE recommendation_jobs SET lease_until=? WHERE id=?').run('2000-01-01T00:00:00Z',lease.id);
 assert.equal(finishRecommendationJob(db,lease,new Error('obsolete failure'),at),'Superseded');
 assert.equal((await svc.processRecommendationWork({workspaceId,at})).results[0].state,'Succeeded');
 assert.equal(svc.getRecommendationDetail(m.id,workspaceId).jobs[0].attempts,2);
 assert.ok(!ids(svc.previewRecommendation(m.id,{workspaceId,userId:'cold'})).includes('C'));
 db.prepare('UPDATE catalog_selections SET filters_json=? WHERE catalog_id=? AND name=?').run(JSON.stringify([{field:'id',operator:'equals',value:'B'}]),catalogId,'Shelf');
 assert.deepEqual(ids(svc.previewRecommendation(m.id,{workspaceId,userId:'cold'})),['B']);
 db.prepare('DELETE FROM catalog_items WHERE catalog_id=? AND id=?').run(catalogId,'B');
 assert.deepEqual(ids(svc.previewRecommendation(m.id,{workspaceId,userId:'cold'})),[]);
 const archived=svc.recommendationAction(model.id,{workspaceId,action:'archive',expectedUpdatedAt:model.updatedAt},at);
 const restored=svc.recommendationAction(archived.id,{workspaceId,action:'restore',expectedUpdatedAt:archived.updatedAt},at);
 assert.equal(restored.status,'Draft');assert.throws(()=>svc.previewRecommendation(model.id,{workspaceId,userId:'cold'}),/unavailable/);
});
test('HTTP routes reject malformed, over-size, stale, wrong workspace and invalid actions',async()=>{
 const list=await import('../app/api/recommendations/route.ts'),detail=await import('../app/api/recommendations/[id]/route.ts'),action=await import('../app/api/recommendations/[id]/actions/route.ts'),check=await import('../app/api/recommendations/check/route.ts'),preview=await import('../app/api/recommendations/[id]/preview/route.ts');
 const request=body=>new Request('http://localhost/api/recommendations',{method:'POST',body:typeof body==='string'?body:JSON.stringify(body)});
 for(const invalid of ['{','[]'])assert.equal((await list.POST(request(invalid))).status,400);
 assert.equal((await list.POST(request({name:'X'.repeat(200001)}))).status,413);
 const created=await list.POST(request({workspaceId,name:'API draft',data}));assert.equal(created.status,201);const draft=await created.json(),ctx={params:Promise.resolve({id:draft.id})};
 assert.equal((await detail.GET(new Request('http://localhost/api/recommendations/id?workspaceId=elsewhere'),ctx)).status,404);
 assert.equal((await detail.PATCH(request({workspaceId,expectedUpdatedAt:'old'}),ctx)).status,409);
 assert.equal((await action.POST(request({workspaceId,expectedUpdatedAt:draft.updatedAt,action:'publish-fake'}),ctx)).status,400);
 assert.equal((await preview.POST(request({workspaceId,userId:'cold'}),ctx)).status,409);
 assert.equal((await check.POST(request({workspaceId,data:{...data,trackingType:'purchase_event'}}))).status,400);
 assert.equal((await check.POST(request({workspaceId:'elsewhere',data}))).status,404);
 const rows=await (await list.GET(new Request('http://localhost/api/recommendations?workspaceId='+workspaceId))).json();
 assert.ok(rows.models.some(m=>m.id===draft.id));assert.equal(rows.runtime.workerActive,false);
 assert.ok(rows.events.includes('ecommerce.order_placed'));assert.ok(!rows.events.includes('purchase'));
 process.env.VERCEL='1';try{assert.equal(svc.recommendationRuntime().available,false);assert.equal((await action.POST(request({workspaceId,expectedUpdatedAt:draft.updatedAt,action:'build'}),ctx)).status,503);}finally{delete process.env.VERCEL;}
});
test('cross-workspace published references, scope tampering, dynamic AI selection and render modes fail closed',async()=>{
 const m=svc.listRecommendations(workspaceId).models.find(m=>m.status==='Active'&&m.data.recommendationType==='most_popular'&&!m.data.selectionName);
 assert.throws(()=>resolveRecommendationItems(db,'elsewhere',m.id,'other'),/not found/);
 assert.throws(()=>resolveRecommendationItems(db,workspaceId,m.id,'cold',{mode:'demo'}),/targeting|preview/);
 db.prepare("UPDATE resources SET data_json=json_set(data_json,'$.propertyName','wrong') WHERE id=?").run(m.id);
 assert.throws(()=>resolveRecommendationItems(db,workspaceId,m.id,'cold'),/configuration is unavailable/);
 db.prepare("UPDATE resources SET data_json=json_set(data_json,'$.propertyName','product_id') WHERE id=?").run(m.id);
 db.prepare('UPDATE catalog_selections SET filters_json=? WHERE catalog_id=? AND name=?').run(JSON.stringify([{field:'id',operator:'equals',value:'{{custom_attribute.${favorite}}}'}]),catalogId,'Shelf');
 assert.throws(()=>svc.checkRecommendation({workspaceId,data:{...data,recommendationType:'personalized',selectionName:'Shelf'}},at),/Dynamic Liquid/);
 const {calendarMonths,nextDates}=await import('../lib/recommendation-model.ts');
 assert.equal(calendarMonths('2026-08-31T05:00:00.000Z',-6),'2026-02-28T05:00:00.000Z');
 assert.deepEqual(nextDates({...data,plan:'free'},'2026-01-31T05:00:00.000Z'),{nextTrainAt:'2026-02-28T05:00:00.000Z',nextRefreshAt:null});
});
test('an orphaned job is retired once and another model publishes in the same pass',async()=>{
 const old=svc.createRecommendationDraft({workspaceId,name:'Removed while queued',data});
 const next=svc.createRecommendationDraft({workspaceId,name:'Unblocked model',data});
 const earlier=new Date(Date.parse(at)-2000).toISOString(),later=new Date(Date.parse(at)-1000).toISOString();
 svc.recommendationAction(old.id,{workspaceId,action:'build',expectedUpdatedAt:old.updatedAt},earlier);
 db.prepare('DELETE FROM resources WHERE id=?').run(old.id);
 svc.recommendationAction(next.id,{workspaceId,action:'build',expectedUpdatedAt:next.updatedAt},later);
 const result=await svc.processRecommendationWork({workspaceId,limit:2,at});
 assert.deepEqual(result.results.map(r=>r.state),['Superseded','Succeeded']);
 assert.equal(db.prepare('SELECT state FROM recommendation_jobs WHERE model_id=?').get(old.id).state,'Canceled');
});
test('review: generic model listings default to local and honor explicit scope',async()=>{
 const route=await import('../app/api/resources/[type]/route.ts');
 for(const type of ['recommendations','ai-decisioning']){
  resource(type,'local owned',{workspaceId:undefined});
  resource(type,'foreign owned',{workspaceId:'review-foreign'});
  const get=async suffix=>(await (await route.GET(new Request('http://localhost/api/resources/'+type+suffix),{params:Promise.resolve({type})})).json()).data;
  assert.ok((await get('?workspaceId=review-foreign')).some(m=>m.name==='foreign owned'));
  const local=await get('');assert.ok(local.some(m=>m.name==='local owned'));assert.ok(local.every(m=>!m.data.workspaceId||m.data.workspaceId==='local'));
 }
});
function reviewFixture(scope){
 const cat='cat-'+scope,user='user-'+scope;
 resource('catalogs','Review catalog',{workspaceId:scope},cat);
 db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json) VALUES(?,?,?,?,?,?,?,?)').run(user,'user@example.test','','','',1,1,JSON.stringify({workspaceId:scope}));
 for(const item of ['A','B','C','E'])db.prepare('INSERT INTO catalog_items VALUES(?,?,?,?,?)').run(item,cat,item,'{}',at);
 const interaction=(item,daysAgo)=>event(user,'purchase',{productId:item,workspaceId:scope},daysAgo);
 return{data:{...data,catalogId:cat},user,interaction};
}
test('review: workspace tier owns all quotas and cadence, while published ranks survive a tier change',async()=>{
 const scope='review-entitlement',fx=reviewFixture(scope);
 fx.interaction('A',1);
 process.env.BRAZE_RECOMMENDATION_PLAN='pro';
 process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS=JSON.stringify({[scope]:'free'});
 try{
  assert.deepEqual(svc.listRecommendations(scope).capabilities,{plan:'Free',maxPerType:1});
  const draft=(name,type)=>svc.createRecommendationDraft({workspaceId:scope,name,data:{...fx.data,recommendationType:type,plan:'pro'}});
  const run=async m=>{svc.recommendationAction(m.id,{workspaceId:scope,action:'build',expectedUpdatedAt:m.updatedAt},at);assert.equal((await svc.processRecommendationWork({workspaceId:scope,at})).results[0].state,'Succeeded');return svc.getRecommendationDetail(m.id,scope);};
  const seen=await run(draft('Recent','most_recent'));assert.equal(seen.data.plan,'free');assert.equal(seen.nextRefreshAt,'2026-10-27T12:00:00.000Z');assert.equal(seen.nextTrainAt,'2026-11-20T12:00:00.000Z');
  await run(draft('Popular','most_popular'));
  const extra=draft('Extra','most_popular');assert.throws(()=>svc.recommendationAction(extra.id,{workspaceId:scope,action:'build',expectedUpdatedAt:extra.updatedAt},at),/limit/);
  delete process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS;
  assert.equal(svc.listRecommendations(scope).capabilities.plan,'Pro');
  assert.equal(svc.getRecommendationDetail(seen.id,scope).nextRefreshAt,'2026-10-21T12:00:00.000Z');
  assert.equal(resolveRecommendationItems(db,scope,seen.id,fx.user).metadata.versionId,seen.versionId);
  const pass=await svc.processRecommendationWork({workspaceId:scope,at:'2026-10-21T12:00:00.000Z'});
  assert.equal(pass.processed,1);assert.equal(svc.getRecommendationDetail(seen.id,scope).versionId,seen.versionId);
 }finally{delete process.env.BRAZE_RECOMMENDATION_PLAN;delete process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS;}
});
test('review: check and actual neural validation exclude seven-month-old repeats, preserving new held-out items',async()=>{
 const scope='review-holdout',fx=reviewFixture(scope),config={...fx.data,recommendationType:'personalized',excludePriorInteractions:true};
 fx.interaction('C',215);for(let i=0;i<8;i++)fx.interaction(i%2?'A':'B',30-i);fx.interaction('C',1);fx.interaction('C',1);
 const run=async name=>{const m=svc.createRecommendationDraft({workspaceId:scope,name,data:config});svc.recommendationAction(m.id,{workspaceId:scope,action:'build',expectedUpdatedAt:m.updatedAt},at);return(await svc.processRecommendationWork({workspaceId:scope,at})).results[0];};
 const badCheck=svc.checkRecommendation({workspaceId:scope,data:config},at),bad=await run('ineligible');
 assert.deepEqual([badCheck.canBuild,bad.state],[false,'Failed']);assert.match(bad.error,/held-out/);
 fx.interaction('E',1);
 assert.equal(svc.checkRecommendation({workspaceId:scope,data:config},at).canBuild,true);
 assert.equal((await run('new held-out')).state,'Succeeded');
});
test('review: event suggestions use a bounded indexed history lookup',()=>{
 const statements=[],original=db.prepare;
 db.prepare=function(sql){statements.push(sql);return original.call(this,sql);};
 try{svc.listRecommendations(workspaceId);}finally{db.prepare=original;}
 const lookup=statements.find(s=>s.includes("'user-events'"));assert.ok(lookup);
 assert.match(lookup,/LIMIT\s+(?:\?|[0-9]+)/i);
 const plan=db.prepare('EXPLAIN QUERY PLAN '+lookup).all(workspaceId,at,workspaceId).map(step=>step.detail).join(' ');
 assert.match(plan,/SEARCH resources USING INDEX recommendation_event_picker/);assert.doesNotMatch(plan,/TEMP B-TREE/);
});
test('review isolation: invalid workspace tier leaves its jobs queued and a healthy job publishes in the same unscoped pass',async()=>{
 const bad='invalid-tier-workspace',good='valid-tier-workspace',badFx=reviewFixture(bad),goodFx=reviewFixture(good);
 badFx.interaction('A',3);goodFx.interaction('C',2);
 const queue=(workspaceId,data,name,dueAt=at)=>{
  const draft=svc.createRecommendationDraft({workspaceId,data,name});
  svc.recommendationAction(draft.id,{workspaceId,action:'build',expectedUpdatedAt:draft.updatedAt},dueAt);
  return draft.id;
 };
 const first=queue(bad,badFx.data,'Already active');
 assert.equal((await svc.processRecommendationWork({workspaceId:bad,at})).results[0].state,'Succeeded');
 const blocked=queue(bad,badFx.data,'Earlier queued model',new Date(Date.parse(at)-1000).toISOString());
 const healthy=queue(good,goodFx.data,'Healthy queued model');
 const env=process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS;
 try{
  process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS=JSON.stringify({[bad]:'typo'});
  const pass=await svc.processRecommendationWork({at,limit:1});
  assert.equal(pass.processed,1);
  assert.equal(pass.results[0].state,'Succeeded');
  assert.equal(svc.getRecommendationDetail(healthy,good).status,'Active');
  assert.match(pass.error,/invalid-tier-workspace/);
  assert.deepEqual(pass.workspaceErrors.map(issue=>issue.workspaceId),[bad]);
  assert.match(pass.workspaceErrors[0].error,/free or pro/);
  assert.deepEqual({...db.prepare('SELECT state,attempts FROM recommendation_jobs WHERE model_id=?').get(blocked)},{state:'Queued',attempts:0});
  assert.equal(db.prepare('SELECT status FROM resources WHERE id=?').get(first).status,'Active');
  process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS=JSON.stringify({[bad]:'pro'});
  assert.equal((await svc.processRecommendationWork({workspaceId:bad,at})).results[0].state,'Succeeded');
 }finally{if(env===undefined)delete process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS;else process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS=env;}
});

test('manual Web pass delegates neural jobs to a live degraded ML worker with PyTorch',async t=>{
 const scope='degraded-neural-delegation',fixture=reviewFixture(scope);
 fixture.interaction('A',3);
 function queue(name,recommendationType,dueAt){
  const draft=svc.createRecommendationDraft({workspaceId:scope,name,data:{...fixture.data,recommendationType}});
  svc.recommendationAction(draft.id,{workspaceId:scope,action:'build',expectedUpdatedAt:draft.updatedAt},dueAt);
  return draft.id;
 }
 const neural=queue('Neural','personalized',new Date(Date.parse(at)-1000).toISOString());
 const popular=queue('Popular','most_popular',at);
 const {setMLHeartbeat}=await import('../lib/ml-common.ts');
 const workerId='ml-degraded-delegation',kind='ml';
 const details={recommendations:{engineHealth:{available:true,engine:'PyTorch 2.9.0 CPU'}}};
 setMLHeartbeat(db,{workerId,kind,status:'degraded',error:'Prediction pass failed',details});
 const saved=process.env.ML_PYTHON;
 process.env.ML_PYTHON=path.join(path.dirname(process.env.BRAZE_DATABASE_PATH),'missing-python');
 // Expire the local engine probe cache while keeping the SQLite heartbeat on wall time.
 const wallTime=Date.now();
 t.mock.method(Date,'now',()=>wallTime+61_000);
 try{
  const pass=await svc.processRecommendationWork({workspaceId:scope,at});
  assert.equal(pass.engineHealth.available,false,'The Web runtime lacks the neural engine');
  assert.equal(pass.results[0].state,'Succeeded',JSON.stringify(pass));
  assert.equal(svc.getRecommendationDetail(popular,scope).status,'Active');
  const readNeural=()=>({...db.prepare('SELECT state,attempts FROM recommendation_jobs WHERE model_id=?').get(neural)});
  assert.deepEqual(readNeural(),{state:'Queued',attempts:0});
  assert.equal(svc.recommendationRuntime().workerActive,false);
  assert.equal(svc.recommendationRuntime().personalizedAvailable,true);
  setMLHeartbeat(db,{workerId,kind,status:'degraded',at:new Date(wallTime-61_000).toISOString(),details});
  assert.equal(svc.recommendationRuntime().personalizedAvailable,null);
  assert.equal((await svc.processRecommendationWork({workspaceId:scope,at})).results[0].state,'Failed');
  assert.deepEqual(readNeural(),{state:'Failed',attempts:1});
 }finally{
  setMLHeartbeat(db,{workerId,kind,status:'stopped'});
  if(saved===undefined)delete process.env.ML_PYTHON;else process.env.ML_PYTHON=saved;
 }
});
