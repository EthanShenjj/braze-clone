import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
const model=await import('../lib/predictive-model.ts');
const realStore=await import('../lib/predictive-store.ts');
// Pure historical fixtures use a controlled clock; production defaults always use wall time.
const store={...realStore,claimPredictiveJob:(db,at,workspaceId)=>realStore.claimPredictiveJob(db,at,workspaceId,at),publishPredictiveGeneration:(db,job,artifact,rows,at)=>realStore.publishPredictiveGeneration(db,job,artifact,rows,at,at),failPredictiveJob:(db,job,error,at)=>realStore.failPredictiveJob(db,job,error,at,at)};
const data=await import('../lib/predictive-data.ts');
const engine=await import('../lib/predictive-engine.ts');
const definition={eventType:'custom',eventName:'upgrade',windowDays:7,audience:[],fullFilter:false,schedule:{frequency:'daily',hour:9,minute:0,weekday:1,timeZone:'UTC'}};
const makeDB=()=>{const db=new DatabaseSync(':memory:');store.initializePredictive(db);return db;};
test('whole-day windows, schedule, category boundaries and null semantics',()=>{
 for(const v of [0,61,1.5,NaN])assert.throws(()=>model.validatePredictiveDefinition({...definition,windowDays:v}),/window/i);
 assert.deepEqual([0,49.99,50,74.99,75,100].map(model.scoreCategory),['low','low','medium','medium','high','high']);
 assert.throws(()=>model.validatePredictiveDefinition({...definition,schedule:{...definition.schedule,timeZone:'Wrong/Zone'}}),/zone/i);
});
test('training features exclude future, label and foreign events and identities',()=>{
 const at='2026-10-01T00:00:00.000Z',users=[{id:'a',createdAt:'2026-01-01T00:00:00Z'},{id:'b',createdAt:'2026-01-01T00:00:00Z'}];
 const history=[{userId:'a',workspaceId:'local',name:'session_start',at:'2026-09-30T00:00:00Z',amount:0},{userId:'a',workspaceId:'local',name:'upgrade',at:'2026-10-02T00:00:00Z',amount:0}];
 const base=data.featureRows(users,history,definition,'local',at);
 const polluted=data.featureRows(users,[...history,{userId:'a',workspaceId:'other',name:'session_start',at:'2026-09-30T00:00:00Z',amount:9000},{userId:'a',workspaceId:'local',name:'upgrade',at:'2099-01-01T00:00:00Z',amount:9000}],definition,'local',at);
 assert.deepEqual(base,polluted);assert.equal(base[0].y,1);assert.equal(base[1].y,0);assert.ok(base[0].x.every(Number.isFinite));assert.ok(!data.FEATURE_NAMES.some(s=>/email|user.?id|row/i.test(s)));
});
test('quota, workspace and stale revision/lease protect generation publication',()=>{
 const db=makeDB();let first;
 for(let i=0;i<5;i++){const m=store.createPredictiveDraft(db,{workspaceId:'local',name:`M${i}`,mode:'full',definition});if(!first)first=m;store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');}
 const sixth=store.createPredictiveDraft(db,{workspaceId:'local',name:'Sixth',mode:'full',definition});assert.throws(()=>store.enqueuePredictive(db,sixth,'train',sixth.updatedAt,'2026-10-01T00:00:00.000Z'),/five|quota|limit/i);
 assert.throws(()=>store.requirePredictiveModel(db,first.id,'other'),/not found/i);
 const job=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');assert.ok(job);
 store.archivePredictive(db,job.modelId,'local',store.requirePredictiveModel(db,job.modelId,'local').updatedAt,'2026-10-01T00:01:00.000Z');
 assert.throws(()=>store.publishPredictiveGeneration(db,job,{modelText:'tree\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:.9}], '2026-10-01T00:02:00.000Z'),/stale|lease|archive/i);
 assert.equal(store.requirePredictiveModel(db,job.modelId,'local').generationId,null);
});
test('official LightGBM text artifact round trips and rejects malformed input',async()=>{
 const x=Array.from({length:100},(_,i)=>[i%10,Math.floor(i/10)]),y=x.map(v=>v[0]>4?1:0);
 const result=await engine.trainLightGBM({trainX:x,trainY:y,validX:x,validY:y,featureNames:['frequency','recency']});
 assert.match(result.modelText,/tree\nversion=/);assert.equal(result.engine,'lightgbm');
 const again=await engine.predictLightGBM(result.modelText,x);
 assert.equal(again.length,100);again.forEach((p,i)=>assert.ok(Math.abs(p-result.validationPredictions[i])<1e-12));
 await assert.rejects(()=>engine.trainLightGBM({trainX:[[1]],trainY:[1],validX:[[1]],validY:[1],featureNames:['x']}),/class|sample/i);
});

test('atomic generations retain old scores on invalid rows and reject stale scoring versions',()=>{
 const db=makeDB();const m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Atomic',mode:'full',definition},'2026-10-01T00:00:00Z');
 store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const job=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');
 const artifact={modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{validation:[]},validation:[]};
 const published=store.publishPredictiveGeneration(db,job,artifact,[{userId:'a',probability:.5},{userId:'b',probability:.75}], '2026-10-01T00:01:00.000Z');
 assert.equal(store.publishedPredictiveScores(db,published).length,2);
 store.enqueuePredictive(db,published,'score',published.updatedAt,'2026-10-02T00:00:00.000Z');const scoreJob=store.claimPredictiveJob(db,'2026-10-02T00:00:00.000Z');
 assert.throws(()=>store.publishPredictiveGeneration(db,scoreJob,null,[{userId:'a',probability:.9},{userId:'b',probability:NaN}],'2026-10-02T00:01:00.000Z'),/invalid/);
 assert.equal(store.requirePredictiveModel(db,m.id,'local').generationId,published.generationId);assert.equal(db.prepare('SELECT count(*) AS n FROM predictive_scores').get().n,2);
 const current=store.requirePredictiveModel(db,m.id,'local');store.enqueuePredictive(db,current,'train',current.updatedAt,'2026-10-02T00:01:00.000Z');const retrain=store.claimPredictiveJob(db,'2026-10-02T00:01:00.000Z');store.publishPredictiveGeneration(db,retrain,artifact,[{userId:'a',probability:.2}],'2026-10-02T00:02:00.000Z');
 assert.throws(()=>store.publishPredictiveGeneration(db,scoreJob,null,[{userId:'a',probability:.9}],'2026-10-02T00:03:00.000Z'),/Stale/);
 assert.deepEqual(store.publishedPredictiveScores(db,store.requirePredictiveModel(db,m.id,'local')).map(r=>r.userId),['a']);
});
test('all numerical comparisons preserve missing scores and target eligibility',()=>{
 const db=makeDB();db.exec("CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('a'),('b'),('c')");let m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Filters',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const job=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');m=store.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:0},{userId:'b',probability:1}],'2026-10-01T00:01:00.000Z');
 const resolve=(operator,value='0',value2=undefined,field='event_likelihood_score')=>{const values=[],sql=store.predictionRuleSQL(db,{field,operator,value,value2,params:{predictionId:m.id}},values,'local');return db.prepare(`SELECT id FROM users u WHERE ${sql} ORDER BY id`).all(...values).map(r=>r.id);};
 assert.deepEqual(resolve('not_equals','0'),['b']);assert.deepEqual(resolve('less_or_equal','0'),['a']);assert.deepEqual(resolve('not_between','40','60'),['a','b']);assert.deepEqual(resolve('not_exists'),['c']);assert.deepEqual(resolve('equals','high',undefined,'event_likelihood_category'),['b']);
 const archive=store.archivePredictive(db,m.id,'local',m.updatedAt,'2026-10-01T00:02:00.000Z');assert.throws(()=>resolve('exists'),/active/);assert.deepEqual(store.getPredictiveUserScores(db,'local','a'),[]);
 const restored=store.restorePredictive(db,m.id,'local',archive.updatedAt,'2026-10-02T00:02:00.000Z');assert.equal(restored.nextTrainAt,'2026-10-02T00:02:00.000Z');
});
test('lease recovery revokes old token and definition changes cancel pending work',()=>{
 const db=makeDB();const m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Recover',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const first=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z'),second=store.claimPredictiveJob(db,'2026-10-01T00:06:00.000Z');assert.equal(first.id,second.id);assert.notEqual(first.leaseToken,second.leaseToken);assert.throws(()=>store.assertPredictiveLease(db,first,'2026-10-01T00:06:01.000Z'),/Stale/);
 const current=store.requirePredictiveModel(db,m.id,'local');store.savePredictiveDraft(db,m.id,{workspaceId:'local',name:'Recover',definition:{...definition,windowDays:8},expectedUpdatedAt:current.updatedAt},'2026-10-01T00:06:10.000Z');assert.throws(()=>store.assertPredictiveLease(db,second,'2026-10-01T00:06:11.000Z'),/Stale/);assert.equal(store.listPredictiveJobs(db,m.id,'local')[0].state,'Canceled');
});
test('daily and weekly scheduling cross DST without repeated-hour duplicates',()=>{
 assert.equal(model.nextPredictiveScoreAt({...definition.schedule,timeZone:'America/New_York',hour:1,minute:30},'2026-11-01T05:30:00.000Z'),'2026-11-02T06:30:00.000Z');
 assert.equal(model.nextPredictiveScoreAt({...definition.schedule,timeZone:'America/New_York',hour:2,minute:30},'2026-03-08T00:00:00.000Z'),'2026-03-09T06:30:00.000Z');
 assert.equal(model.nextPredictiveScoreAt({...definition.schedule,frequency:'weekly',weekday:1},'2026-10-06T10:00:00.000Z'),'2026-10-12T09:00:00.000Z');
});
test('holdout users are disjoint and local lift/AUC handle ties exactly',()=>{
 const rows=Array.from({length:100},(_,i)=>({userId:String(i),x:[i%3],y:i%2,observedAt:'2026-10-01T00:00:00Z'})),split=data.userHoldout(rows),train=new Set(split.train.map(r=>r.userId));assert.equal(split.valid.some(r=>train.has(r.userId)),false);assert.deepEqual(split,data.userHoldout(rows));
 const tied=data.validationMetrics(rows.map(r=>({userId:r.userId,score:50,label:r.y,observedAt:r.observedAt})));assert.equal(tied.auc,.5);assert.equal(tied.quality.value,0);
 const perfect=data.validationMetrics(rows.map(r=>({userId:r.userId,score:r.y?100:0,label:r.y,observedAt:r.observedAt})));assert.equal(perfect.auc,1);assert.equal(perfect.quality.value,100);
});
test('restoring a definition edited after its published version still requires rebuild',()=>{
 const db=makeDB();let m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Edited archived',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const job=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');m=store.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:.5}],'2026-10-01T00:01:00.000Z');m=store.savePredictiveDraft(db,m.id,{workspaceId:'local',name:m.name,definition:{...definition,windowDays:14},expectedUpdatedAt:m.updatedAt},'2026-10-01T00:02:00.000Z');m=store.archivePredictive(db,m.id,'local',m.updatedAt,'2026-10-01T00:03:00.000Z');m=store.restorePredictive(db,m.id,'local',m.updatedAt,'2026-10-01T00:04:00.000Z');assert.equal(m.status,'Draft');
});
test('finite retraining retries preserve published scores and advance scheduler deadlines',()=>{
 const db=makeDB();let m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Retry',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const initial=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');m=store.publishPredictiveGeneration(db,initial,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:.5}],'2026-10-01T00:01:00.000Z');const gen=m.generationId;store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-15T00:01:00.000Z');for(const at of ['2026-10-15T00:01:00.000Z','2026-10-15T00:02:00.000Z','2026-10-15T00:04:00.000Z']){const job=store.claimPredictiveJob(db,at);assert.ok(job);store.failPredictiveJob(db,job,new Error('Fixture failure'),at);}m=store.requirePredictiveModel(db,m.id,'local');assert.equal(m.status,'Active');assert.equal(m.generationId,gen);assert.ok(m.nextTrainAt>'2026-10-15T00:04:00.000Z');assert.equal(store.listPredictiveJobs(db,m.id,'local')[0].state,'Failed');
});
test('a mid-write SQLite failure rolls back artifact and every unpublished score',()=>{
 const db=makeDB();let m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Rollback',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const job=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');db.exec("CREATE TRIGGER reject_second_score BEFORE INSERT ON predictive_scores WHEN NEW.user_id='bad' BEGIN SELECT RAISE(ABORT,'fixture disk write failure'); END");assert.throws(()=>store.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:.5},{userId:'bad',probability:.9}],'2026-10-01T00:01:00.000Z'),/fixture disk/);assert.equal(db.prepare('SELECT count(*) AS n FROM predictive_scores').get().n,0);assert.equal(db.prepare('SELECT count(*) AS n FROM predictive_versions').get().n,0);assert.equal(store.requirePredictiveModel(db,m.id,'local').generationId,null);
});
test('score refresh remains independent while a retraining snapshot collects labels',()=>{
 const db=makeDB();let m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Separate schedules',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const first=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');m=store.publishPredictiveGeneration(db,first,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:.5}],'2026-10-01T00:01:00.000Z');m=store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-15T00:01:00.000Z',{rows:[{userId:'a',x:[1],y:0}],dueAt:'2026-10-22T00:01:00.000Z'});m=store.enqueuePredictive(db,m,'score',m.updatedAt,'2026-10-16T00:01:00.000Z');assert.equal(m.collectionDueAt,'2026-10-22T00:01:00.000Z');const score=store.claimPredictiveJob(db,'2026-10-16T00:01:00.000Z');assert.equal(score.kind,'score');m=store.publishPredictiveGeneration(db,score,null,[{userId:'a',probability:.9}],'2026-10-16T00:02:00.000Z');assert.equal(m.status,'Collecting');assert.equal(m.collectionDueAt,'2026-10-22T00:01:00.000Z');assert.equal(m.lastTrainedAt,'2026-10-01T00:01:00.000Z');
});
test('metadata-only edits preserve an active generation and revision',()=>{
 const db=makeDB();let m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Metadata',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const job=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');m=store.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:.5}],'2026-10-01T00:01:00.000Z');const changed=store.savePredictiveDraft(db,m.id,{workspaceId:'local',name:'Renamed',description:'Only metadata',definition:m.definition,expectedUpdatedAt:m.updatedAt},'2026-10-01T00:02:00.000Z');assert.equal(changed.status,'Active');assert.equal(changed.generationId,m.generationId);assert.equal(changed.versionId,m.versionId);assert.equal(changed.definitionRevision,m.definitionRevision);
});
test('a pending changed definition cannot score with its preceding feature semantics',()=>{
 const db=makeDB();let m=store.createPredictiveDraft(db,{workspaceId:'local',name:'Changed semantics',mode:'full',definition},'2026-10-01T00:00:00Z');store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:00:00.000Z');const job=store.claimPredictiveJob(db,'2026-10-01T00:00:00.000Z');m=store.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:data.FEATURE_NAMES,analytics:{},validation:[]},[{userId:'a',probability:.5}],'2026-10-01T00:01:00.000Z');m=store.savePredictiveDraft(db,m.id,{workspaceId:'local',name:m.name,definition:{...definition,eventName:'another_event'},expectedUpdatedAt:m.updatedAt},'2026-10-01T00:02:00.000Z');m=store.enqueuePredictive(db,m,'train',m.updatedAt,'2026-10-01T00:03:00.000Z');assert.throws(()=>store.enqueuePredictive(db,m,'score',m.updatedAt,'2026-10-01T00:03:01.000Z'),/changed definition|Rebuild/i);
});
