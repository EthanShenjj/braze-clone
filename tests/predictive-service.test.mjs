import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {mkdtempSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'predictive-service-')),'fixture.sqlite');
process.env.MESSAGE_DELIVERY_ENABLED='false';
const braze=await import('../lib/braze-store.ts');const service=await import('../lib/predictive-service.ts');const model=await import('../lib/predictive-model.ts');const pure=await import('../lib/predictive-store.ts');
const db=braze.predictiveDatabase();pure.initializePredictive(db);
const definition={...model.defaultPredictiveDefinition(),eventType:'custom',eventName:'upgrade',windowDays:7};
const at='2026-11-01T00:00:00.000Z',workspaceId='predictive_fixture';
function seed(){db.exec('BEGIN');const user=db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json) VALUES(?,?,?,?,?,?,?,?)'),event=db.prepare('INSERT INTO resources VALUES(?,?,?,?,?,?,?)');for(let i=0;i<8000;i++){const id=`fixture_user_${i}`;user.run(id,`${i}@example.invalid`,'Fixture','QA','New',1,1,JSON.stringify({workspaceId,created_at:'2026-01-01T00:00:00.000Z'}));for(const day of i<4000?[1,17,24,31]:[1])event.run(`f_s_${i}_${day}`,'user-events','session_start','Active','Fixture',at,JSON.stringify({userId:id,workspaceId,createdAt:`2026-10-${String(day).padStart(2,'0')}T00:00:00.000Z`}));if(i<4000)for(const day of [19,26])event.run(`f_t_${i}_${day}`,'user-events','upgrade','Active','Fixture',at,JSON.stringify({userId:id,workspaceId,createdAt:`2026-10-${day}T00:00:00.000Z`}));}db.exec('COMMIT');}
seed();
test('actual historical LightGBM training publishes reloadable scores and exact selection; GET is read only',async()=>{
 const check=service.checkPredictiveData({workspaceId,definition},at);assert.equal(check.positive,4000);assert.equal(check.canBuild,true);assert.equal(check.validationMode,'out_of_time');
 let {model:m}=service.createPredictiveEvent({workspaceId,name:'Real LightGBM fixture',definition,mode:'full'});let built=await service.predictiveAction(m.id,{workspaceId,action:'build',expectedUpdatedAt:m.updatedAt},at);assert.equal(built.model.status,'Training');
 const pass=await service.processPredictiveWork({workspaceId,at});assert.equal(pass.results[0].state,'Succeeded',JSON.stringify(pass));
 const detail=service.getPredictiveEvent(m.id,workspaceId,33.333,66.667);m=detail.model;assert.equal(m.status,'Active');assert.equal(m.scoreCount,8000);assert.equal(detail.analytics.validationCount,8000);assert.match(detail.analytics.engine,/LightGBM 4\.6\.0/);assert.equal(detail.analytics.buckets.reduce((s,b)=>s+b.count,0),8000);
 const scores=pure.publishedPredictiveScores(db,m);assert.equal(detail.analytics.selection.count,scores.filter(s=>s.score>=33.333&&s.score<=66.667).length);
 assert.match(String(pure.predictiveVersion(db,m).model_text),/tree\nversion=/);assert.equal(pure.getPredictiveUserScores(db,'other',scores[0].userId).length,0);assert.throws(()=>service.getPredictiveEvent(m.id,'other'),/not found/);
 const before=db.prepare('SELECT count(*) AS n FROM predictive_jobs').get().n;service.getPredictiveEvent(m.id,workspaceId);await service.listPredictiveEvents(workspaceId);assert.equal(db.prepare('SELECT count(*) AS n FROM predictive_jobs').get().n,before);
 const saved=m.generationId;await service.predictiveAction(m.id,{workspaceId,action:'refresh',expectedUpdatedAt:m.updatedAt},'2026-11-02T00:00:00.000Z');const scored=await service.processPredictiveWork({workspaceId,at:'2026-11-02T00:00:00.000Z'});assert.equal(scored.results[0].state,'Succeeded',JSON.stringify(scored));m=service.getPredictiveEvent(m.id,workspaceId).model;assert.notEqual(m.generationId,saved);assert.equal(m.lastTrainedAt,at);assert.equal(m.nextTrainAt,'2026-11-15T00:00:00.000Z');
 await service.predictiveAction(m.id,{workspaceId,action:'archive',expectedUpdatedAt:m.updatedAt},'2026-11-02T00:01:00.000Z');
});
test('Full Filter waits the actual window and validates by user holdout before publication',async()=>{
 const d={...definition,fullFilter:true,audience:[{id:'g',operator:'AND',exclude:false,rules:[{id:'r',field:'id',operator:'starts_with',value:'fixture_user_'}]}]};
 let {model:m}=service.createPredictiveEvent({workspaceId,name:'Full Filter fixture',definition:d,mode:'full'});m=(await service.predictiveAction(m.id,{workspaceId,action:'build',expectedUpdatedAt:m.updatedAt},at)).model;assert.equal(m.status,'Collecting');assert.equal(m.collectionDueAt,'2026-11-08T00:00:00.000Z');
 const snapshot=db.prepare('SELECT * FROM predictive_snapshots WHERE model_id=?').get(m.id);assert.equal(JSON.parse(snapshot.rows_json).length,8000);assert.equal((await service.processPredictiveWork({workspaceId,at:'2026-11-07T23:59:59.000Z'})).processed,0);
 db.exec('BEGIN');const event=db.prepare('INSERT INTO resources VALUES(?,?,?,?,?,?,?)');for(let i=0;i<4000;i++)event.run(`f_mature_${i}`,'user-events','upgrade','Active','Fixture',at,JSON.stringify({userId:`fixture_user_${i}`,workspaceId,createdAt:'2026-11-02T00:00:00.000Z'}));db.exec('COMMIT');
 const pass=await service.processPredictiveWork({workspaceId,at:'2026-11-08T00:00:00.000Z'});assert.equal(pass.results[0].state,'Succeeded',JSON.stringify(pass));const detail=service.getPredictiveEvent(m.id,workspaceId);assert.equal(detail.model.status,'Active');assert.equal(detail.analytics.validationMode,'user_holdout');assert.equal(detail.analytics.validationCount,1600);assert.equal(detail.analytics.trainCount,6400);
});
test('demo never writes real user targeting scores and preview disallows refresh; Vercel refuses execution',async()=>{
 const demo=service.createPredictiveEvent({workspaceId:'demo_workspace',name:'Demo',mode:'demo',definition});const built=await service.predictiveAction(demo.model.id,{workspaceId:'demo_workspace',action:'build',expectedUpdatedAt:demo.model.updatedAt},at);const pass=await service.processPredictiveWork({workspaceId:'demo_workspace',at});assert.equal(pass.results[0].state,'Succeeded',JSON.stringify(pass));const detail=service.getPredictiveEvent(demo.model.id,'demo_workspace');assert.equal(detail.model.scoreCount,400);assert.equal(pure.getPredictiveUserScores(db,'demo_workspace','demo_user_0000').length,0);assert.throws(()=>pure.predictionRuleSQL(db,{field:'event_likelihood_score',value:'0',params:{predictionId:demo.model.id}},[],'demo_workspace'),/full prediction/);
 await assert.rejects(()=>service.predictiveAction(demo.model.id,{workspaceId:'demo_workspace',action:'create-segment',expectedUpdatedAt:detail.model.updatedAt}),/Only successfully built full/);
 const preview=pure.createPredictiveDraft(db,{workspaceId:'preview',name:'Preview',mode:'preview',definition});assert.throws(()=>pure.enqueuePredictive(db,preview,'score',preview.updatedAt,at),/Preview/);
 process.env.VERCEL='1';try{assert.equal((await service.predictiveRuntime()).available,false);await assert.rejects(()=>service.processPredictiveWork({at}),/Vercel/);}finally{delete process.env.VERCEL;}
});
test('API returns useful 400/403/404/409 boundaries and explicit actions create scoped drafts',async()=>{
 const routes=await import('../app/api/predictive-events/route.ts'),detailRoute=await import('../app/api/predictive-events/[id]/route.ts');
 const post=body=>new Request('http://localhost/api/predictive-events',{method:'POST',headers:{'content-type':'application/json'},body:typeof body==='string'?body:JSON.stringify(body)});
 assert.equal((await routes.POST(post({workspaceId,name:'Invalid window',mode:'full',definition:{...definition,windowDays:1.5}}))).status,400);
 assert.equal((await routes.POST(post('{bad json'))).status,400);
 const created=await routes.POST(post({workspaceId,name:'API draft',mode:'full',definition}));assert.equal(created.status,200);const draft=(await created.json()).model;
 assert.equal((await detailRoute.GET(new Request(`http://localhost/api/predictive-events/${draft.id}?workspaceId=other`),{params:Promise.resolve({id:draft.id})})).status,404);
 assert.equal((await detailRoute.PATCH(new Request('http://localhost',{method:'PATCH',body:JSON.stringify({workspaceId,name:'Stale draft',definition,expectedUpdatedAt:'wrong'})}),{params:Promise.resolve({id:draft.id})})).status,409);
 process.env.BRAZE_PREDICTIVE_READ_ONLY='1';try{assert.equal((await routes.POST(post({workspaceId,name:'Read only',mode:'full',definition}))).status,403);}finally{delete process.env.BRAZE_PREDICTIVE_READ_ONLY;}
 const active=pure.listPredictiveModels(db,workspaceId).find(m=>m.status==='Active');assert.ok(active);
 const segment=await service.predictiveAction(active.id,{workspaceId,action:'create-segment',expectedUpdatedAt:active.updatedAt,minScore:50,maxScore:100});assert.match(segment.url,/engagement\/segmenter\/edit\//);assert.equal(segment.resource.data.filters[0].params.predictionId,active.id);
 const campaign=await service.predictiveAction(active.id,{workspaceId,action:'create-campaign',expectedUpdatedAt:active.updatedAt,minScore:50,maxScore:100});assert.equal(campaign.resource.status,'Draft');assert.equal(campaign.resource.config.workspaceId,workspaceId);assert.equal(campaign.resource.config.audienceGroups[0].rules[0].params.predictionId,active.id);assert.match(campaign.url,/engagement\/campaigns\//);
 assert.throws(()=>service.updatePredictiveEvent(active.id,{workspaceId,name:active.name,expectedUpdatedAt:active.updatedAt,definition:{...active.definition,audience:[{id:'recursive',operator:'AND',exclude:false,rules:[{id:'r',field:'membership:segment',operator:'equals',value:'true',params:{segmentId:segment.resource.id}}]}]}}),/recursiv|own scores/i);
 const refs=service.predictiveReferences(active.id,workspaceId);assert.ok(refs.segments.some(r=>r.id===segment.resource.id));assert.ok(refs.campaigns.some(r=>r.id===campaign.resource.id));
 const csv=service.exportPredictiveScores(active.id,workspaceId);assert.equal(csv.split('\r\n').length,active.scoreCount+1);assert.throws(()=>service.exportPredictiveScores(active.id,'other'),/not found/);
});
