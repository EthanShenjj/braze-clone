import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'ml-prediction-runtime-')),'test.sqlite');
const {predictiveDatabase}=await import('../lib/braze-store.ts');const {setMLHeartbeat}=await import('../lib/ml-common.ts');const {predictiveRuntime}=await import('../lib/predictive-service.ts');
test('predictions recognize the composite ML worker and stop reporting it alive after shutdown',async()=>{
 const db=predictiveDatabase();setMLHeartbeat(db,{workerId:'ml-fixture',kind:'ml',status:'running'});
 assert.equal((await predictiveRuntime('fixture','churn')).workerActive,true);
 setMLHeartbeat(db,{workerId:'ml-fixture',kind:'ml',status:'stopped'});assert.equal((await predictiveRuntime('fixture','event')).workerActive,false);
});

test('public runtime reports generic degradation for historical unscoped workspace diagnostics',async()=>{
 const db=predictiveDatabase();
 const {listDecisioning}=await import('../lib/decisioning-service.ts');
 const {recommendationRuntime}=await import('../lib/recommendation-service.ts');
 setMLHeartbeat(db,{workerId:'ml-fixture',kind:'ml',status:'idle',
  error:'recommendations: foreign-workspace — private artifact',
  details:{recommendations:{engineHealth:{available:false,error:'foreign-workspace private path'}}}});
 const decisioning=listDecisioning('local').runtime;
 assert.equal(decisioning.mlWorkerActive,false);
 assert.equal(decisioning.error,'The ML worker reported an error. Inspect worker logs.');
 assert.doesNotMatch(JSON.stringify(recommendationRuntime()),/foreign-workspace|private path/);
 setMLHeartbeat(db,{workerId:'ml-fixture',kind:'ml',status:'stopped'});
});

test('prediction data cutoffs cannot create expired leases or reclaim live leases',async()=>{
 const db=predictiveDatabase();
 const {processPredictiveWork}=await import('../lib/predictive-service.ts');
 const store=await import('../lib/predictive-store.ts');
 const {defaultPredictiveDefinition}=await import('../lib/predictive-model.ts');
 const at='2000-01-01T00:00:00.000Z',future='2099-01-01T00:00:00.000Z',workspaceId='lease-fixture';
 const model=store.createPredictiveDraft(db,{workspaceId,name:'Lease fixture',mode:'full',definition:defaultPredictiveDefinition()},at);
 store.enqueuePredictive(db,model,'train',model.updatedAt,at);
 const live=store.claimPredictiveJob(db,at,workspaceId);
 assert.equal((await processPredictiveWork({at:future,workspaceId})).processed,0);
 assert.equal(store.listPredictiveJobs(db,model.id,workspaceId)[0].leaseToken,live.leaseToken);
 db.prepare("UPDATE predictive_jobs SET lease_until=? WHERE id=?").run(at,live.id);
 db.exec(`CREATE TABLE captured_prediction_claim(lease_until TEXT);
   CREATE TRIGGER capture_prediction_claim AFTER UPDATE OF lease_token ON predictive_jobs
   WHEN new.state='Running' BEGIN INSERT INTO captured_prediction_claim VALUES(new.lease_until); END;`);
 assert.equal((await processPredictiveWork({at,workspaceId})).processed,1);
 assert.ok(Date.parse(db.prepare('SELECT lease_until FROM captured_prediction_claim').get().lease_until)>Date.now());
});
