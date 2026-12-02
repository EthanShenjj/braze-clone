import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';
import {mkdtempSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'predictive-review-')),'review.sqlite');
process.env.MESSAGE_DELIVERY_ENABLED='false';
const braze=await import('../lib/braze-store.ts'),service=await import('../lib/predictive-service.ts'),model=await import('../lib/predictive-model.ts'),store=await import('../lib/predictive-store.ts'),data=await import('../lib/predictive-data.ts');
const db=braze.predictiveDatabase();store.initializePredictive(db);
const now=new Date().toISOString(),earlier=days=>new Date(Date.parse(now)-days*model.DAY).toISOString(),definition={...model.defaultPredictiveDefinition(),eventType:'custom',eventName:'upgrade',windowDays:7};
const user=(id,ws,createdAt=earlier(90))=>db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json) VALUES(?,?,?,?,?,?,?,?)').run(id,`${id}@example.invalid`,'Review','QA','New',1,1,JSON.stringify({workspaceId:ws,created_at:createdAt}));
const event=(id,userId,ws,name,at,extra={})=>db.prepare('INSERT INTO resources VALUES(?,?,?,?,?,?,?)').run(id,'user-events',name,'Active','Review fixture',at,JSON.stringify({userId,workspaceId:ws,createdAt:at,...extra}));
function publish(ws,name,d,scores,at=now){const m=store.createPredictiveDraft(db,{workspaceId:ws,name,mode:'full',definition:d},at);store.enqueuePredictive(db,m,'train',m.updatedAt,at);const job=store.claimPredictiveJob(db,at,ws,at);return store.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{definition:d,validation:scores.map((s,i)=>({userId:s.userId,score:s.probability*100,label:i%2?0:1,observedAt:at}))},validation:scores.map((s,i)=>({userId:s.userId,score:s.probability*100,label:i%2?0:1,observedAt:at}))},scores,at,at);}
function refresh(m,scores,at){store.enqueuePredictive(db,m,'score',m.updatedAt,at);return store.publishPredictiveGeneration(db,store.claimPredictiveJob(db,at,m.workspaceId,at),null,scores,at,at);}

test('weekly DST skips the missing March8 Sunday and finds March15',()=>{
 assert.equal(model.nextPredictiveScoreAt({...definition.schedule,frequency:'weekly',weekday:0,hour:2,minute:30,timeZone:'America/New_York'},'2026-03-01T07:30:00.000Z'),'2026-03-15T06:30:00.000Z');
});
test('backtests choose the newest mature historical generation and its original definition',()=>{
 const ws='review-backtest';user('backtest_a',ws);user('backtest_b',ws);
 let m=publish(ws,'Historical backtest',definition,[{userId:'backtest_a',probability:.49},{userId:'backtest_b',probability:.50}],earlier(10));
 m=refresh(m,[{userId:'backtest_a',probability:.49},{userId:'backtest_b',probability:.50}],earlier(9));const mature={generationId:m.generationId,versionId:m.versionId,scoredAt:m.lastScoredAt};
 event('backtest_upgrade','backtest_a',ws,'upgrade',earlier(8));event('backtest_other','backtest_b',ws,'another_target',earlier(8));
 m=store.savePredictiveDraft(db,m.id,{workspaceId:ws,name:m.name,definition:{...definition,eventName:'another_target',windowDays:60},expectedUpdatedAt:m.updatedAt},earlier(2));store.enqueuePredictive(db,m,'train',m.updatedAt,earlier(1));m=store.publishPredictiveGeneration(db,store.claimPredictiveJob(db,earlier(1),ws,earlier(1)),{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{definition:m.definition},validation:[]},[{userId:'backtest_a',probability:.9},{userId:'backtest_b',probability:.8}],earlier(1),earlier(1));
 const jobs=db.prepare('SELECT count(*) AS n FROM predictive_jobs').get().n,detail=service.getPredictiveEvent(m.id,ws,45,50,true),b=detail.analytics.backtest;
 assert.equal(b.generationId,mature.generationId);assert.equal(b.versionId,mature.versionId);assert.equal(b.scoredAt,mature.scoredAt);assert.equal(b.windowEnd,new Date(Date.parse(mature.scoredAt)+7*model.DAY).toISOString());assert.equal(b.mature,2);assert.equal(b.positive,1);assert.equal(b.pending,0);assert.equal(b.selection.count,1);assert.equal(b.selection.actualPositive,1);assert.equal(b.selection.actualNegative,0);assert.equal(b.selection.expectedPositive,1);assert.equal(db.prepare('SELECT count(*) AS n FROM predictive_jobs').get().n,jobs);
});
test('exclusive histogram ranges and created audiences agree exactly at score50',async()=>{
 const ws='review-histogram';for(const id of ['hist45','hist4999','hist50','hist5499','hist55'])user(id,ws);
 const scores=[['hist45',.45],['hist4999',.4999],['hist50',.5],['hist5499',.5499],['hist55',.55]].map(([userId,probability])=>({userId,probability}));
 const m=publish(ws,'Histogram edges',definition,scores);const pending=service.getPredictiveEvent(m.id,ws).analytics.backtest;assert.equal(pending.mature,0);assert.equal(pending.pending,5);assert.equal(pending.selection.actualPositive,null);
 assert.equal(store.getPredictiveAnalytics(db,m,45,50,true).selection.count,2);assert.equal(store.getPredictiveAnalytics(db,m,50,55,true).selection.count,2);assert.equal(store.getPredictiveAnalytics(db,m,45,50).selection.count,3);
 const route=await import('../app/api/predictive-events/[id]/route.ts'),response=await route.GET(new Request(`http://localhost/api/predictive-events/${m.id}?workspaceId=${ws}&minScore=45&maxScore=50&maxExclusive=true`),{params:Promise.resolve({id:m.id})});assert.equal((await response.json()).analytics.selection.count,2);
 const segment=await service.predictiveAction(m.id,{workspaceId:ws,action:'create-segment',expectedUpdatedAt:m.updatedAt,minScore:45,maxScore:50,maxExclusive:true});
 assert.deepEqual(segment.resource.data.filters.map(r=>r.operator),['greater_or_equal','less_than']);assert.deepEqual(braze.configuredAudienceUsers({channel:'push',audience:segment.resource.name,config:{workspaceId:ws}}).map(u=>u.id).sort(),['hist45','hist4999']);
 const campaign=await service.predictiveAction(m.id,{workspaceId:ws,action:'create-campaign',expectedUpdatedAt:m.updatedAt,minScore:50,maxScore:55,maxExclusive:true});assert.deepEqual(braze.configuredAudienceUsers(campaign.resource).map(u=>u.id).sort(),['hist50','hist5499']);
});
test('scheduler quarantines broken collection intake and still executes another workspace job',async()=>{
 const ws='review-broken-schedule',at=earlier(20),dep=publish(ws,'Dependency',definition,[],at),d={...definition,fullFilter:true,audience:[{id:'g',operator:'AND',exclude:false,rules:[{id:'r',field:'event_likelihood_score',operator:'greater_than',value:'0',params:{predictionId:dep.id}}]}]},broken=publish(ws,'Broken collection dependency',d,[],at);
 store.archivePredictive(db,dep.id,ws,dep.updatedAt,earlier(1));
 const healthy=store.createPredictiveDraft(db,{workspaceId:'review-independent',name:'Independent demo job',mode:'demo',definition},now);store.enqueuePredictive(db,healthy,'train',healthy.updatedAt,new Date(Date.parse(now)-60000).toISOString());
 const pass=await service.processPredictiveWork({at:now,limit:1});assert.equal(pass.results[0].state,'Succeeded',JSON.stringify(pass));assert.equal(store.requirePredictiveModel(db,healthy.id,healthy.workspaceId).status,'Active');
 const quarantined=store.requirePredictiveModel(db,broken.id,ws);assert.match(quarantined.error,/schedule|collection|dependency|prediction/i);assert.ok(quarantined.nextTrainAt>now);assert.ok(quarantined.nextScoreAt>now);const updated=quarantined.updatedAt;await service.processPredictiveWork({workspaceId:ws,at:now});assert.equal(store.requirePredictiveModel(db,broken.id,ws).updatedAt,updated);
});
test('Full Filter admits a new cohort without old positives then enforces mature labels',async()=>{
 const ws='review-new-cohort',d={...model.defaultPredictiveDefinition(),fullFilter:true,windowDays:7};
 db.exec('BEGIN');for(let i=0;i<8000;i++)user(`new_cohort_${i}`,ws,now);db.exec('COMMIT');
 const check=service.checkPredictiveData({workspaceId:ws,definition:d},now);assert.equal(check.positive,0);assert.equal(check.canBuild,true);assert.equal(check.needsCollection,true);assert.ok(check.warnings.some(w=>/matur|collect/i.test(w)));
 let m=service.createPredictiveEvent({workspaceId:ws,name:'New cohort collection',mode:'full',definition:d}).model;m=(await service.predictiveAction(m.id,{workspaceId:ws,action:'build',expectedUpdatedAt:m.updatedAt},now)).model;assert.equal(m.status,'Collecting');assert.equal((await service.processPredictiveWork({workspaceId:ws,at:now})).processed,0);
 const outcomeAt=new Date(Date.parse(now)+model.DAY).toISOString(),matureAt=new Date(Date.parse(now)+7*model.DAY).toISOString();db.exec('BEGIN');for(let i=0;i<4000;i++)event(`new_purchase_${i}`,`new_cohort_${i}`,ws,'product',outcomeAt,{productId:'actual_purchase',price:9,quantity:1});db.exec('COMMIT');const pass=await service.processPredictiveWork({workspaceId:ws,at:matureAt});assert.equal(pass.results[0].state,'Succeeded',JSON.stringify(pass));assert.equal(store.requirePredictiveModel(db,m.id,ws).status,'Active');
 // A second collected window with real two-class labels below the 3,500 threshold
 // must remain unpublished even though intake was permitted.
 let tooFew=service.createPredictiveEvent({workspaceId:ws,name:'Insufficient mature outcomes',mode:'full',definition:d}).model;
 tooFew=(await service.predictiveAction(tooFew.id,{workspaceId:ws,action:'build',expectedUpdatedAt:tooFew.updatedAt},matureAt)).model;
 const secondOutcome=new Date(Date.parse(now)+8*model.DAY).toISOString(),secondMaturity=new Date(Date.parse(now)+14*model.DAY).toISOString();
 db.exec('BEGIN');for(let i=0;i<3499;i++)event(`second_purchase_${i}`,`new_cohort_${i}`,ws,'product',secondOutcome,{productId:'actual_purchase',price:9,quantity:1});db.exec('COMMIT');
 const insufficient=await service.processPredictiveWork({workspaceId:ws,at:secondMaturity});assert.equal(insufficient.results[0].state,'Failed');assert.match(insufficient.results[0].error,/3500/);assert.equal(store.requirePredictiveModel(db,tooFew.id,ws).generationId,null);
});
test('real lease expiry cannot be bypassed using a stale scoring timestamp or heartbeat',()=>{
 const isolated=new DatabaseSync(':memory:');store.initializePredictive(isolated);let m=store.createPredictiveDraft(isolated,{workspaceId:'lease',name:'Real lease',mode:'full',definition},earlier(1));store.enqueuePredictive(isolated,m,'train',m.updatedAt,earlier(1));const job=store.claimPredictiveJob(isolated,earlier(1),'lease');const expired=new Date(Date.now()-1).toISOString();isolated.prepare('UPDATE predictive_jobs SET lease_until=? WHERE id=?').run(expired,job.id);
 assert.throws(()=>store.publishPredictiveGeneration(isolated,job,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[],earlier(1)),/lease|stale/i);
 store.heartbeatPredictiveJob(isolated,job,new Date().toISOString());assert.equal(isolated.prepare('SELECT lease_until FROM predictive_jobs WHERE id=?').get(job.id).lease_until,expired);
});
test('target sources and nonproduction flags cannot cross-contaminate labels or custom catalogs',()=>{
 const purchase={...definition,eventType:'purchase',eventName:'purchase'},customPurchase={...definition,eventType:'custom',eventName:'purchase'};
 assert.equal(data.targetEvent({name:'purchase',purchase:false},purchase),false);assert.equal(data.targetEvent({name:'purchase',purchase:true},customPurchase),false);assert.equal(data.targetEvent({name:'upgrade',message:true},definition),false);
 for(const flag of ['machine','machine_open','filtered'])assert.equal(data.isRealPredictiveRecord({properties:{[flag]:true}}),false,flag);
 const ws='review-sources';user('source_user',ws);event('source_product','source_user',ws,'product_name',now,{productId:'product'});event('source_actual_custom','source_user',ws,'real_custom',now);event('source_machine','source_user',ws,'machine_custom',now,{machine_open:true});
 assert.deepEqual(service.eventCatalog(ws),['real_custom']);assert.equal(service.loadPredictiveHistory(ws,now).events.some(e=>e.name==='machine_custom'),false);
});
