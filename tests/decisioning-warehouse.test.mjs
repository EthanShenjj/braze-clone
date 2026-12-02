import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

registerHooks({resolve(specifier, context, next) {
  if (specifier === 'server-only') return {url:'data:text/javascript,export {}', shortCircuit:true};
  if (specifier.startsWith('@/')) return next(new URL('../'+specifier.slice(2)+'.ts', import.meta.url).href, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier,context.parentURL);
    if (!/\.[a-z]+$/i.test(url.pathname) && existsSync(fileURLToPath(url)+'.ts')) return next(url.href+'.ts', context);
  }
  return next(specifier,context);
}});
process.env.BRAZE_DATABASE_PATH = join(mkdtempSync(join(tmpdir(),'decisioning-warehouse-')), 'test.db');
process.env.MESSAGE_DELIVERY_ENABLED = 'false';
process.env.BRAZE_DECISIONING_TEST_FEATURE_TOKEN = 'test-feature-source-key';
process.env.BRAZE_DECISIONING_TEST_OUTCOME_TOKEN = 'test-warehouse-reader';

const native = await import('../lib/braze-store.ts');
const service = await import('../lib/decisioning-service.ts');
const {defaultDecisioningConfig} = await import('../lib/decisioning-model.ts');
const {processDecisioningFeatureSync} = await import('../lib/decisioning-feature-sync.ts');
const featureRoute = await import('../app/api/decisioning/[id]/feature-sync/route.ts');
const outcomeRoute = await import('../app/api/decisioning/[id]/outcomes/route.ts');
const start = Date.parse('2026-12-01T10:00:00.000Z');
const date = (delta = 0) => new Date(start + delta).toISOString();
let serial = 0;

function fixture(t, users = 1, warehouse = true) {
  t.mock.timers.enable({apis:['Date'],now:start});
  const workspaceId = `warehouse-${++serial}`;
  const ids = Array.from({length:users}, (_,i) => `${workspaceId}-user-${i}`);
  native.applyProfileRows(ids.map(id => ({external_id:id,email:id+'@example.test',attributes:{workspaceId}})));
  const segment = native.createResource({type:'segments', name:workspaceId, status:'Active', data:{workspaceId, filters:[]}});
  const config = defaultDecisioningConfig('pro');
  config.segmentId = segment.id;
  Object.assign(config.schedule, {hours:[10],quietStart:'00:00',quietEnd:'00:00'});
  Object.assign(config.actions[0], {subject:'Order update',body:'Read your order update'});
  config.objective = {type:'click',eventName:'',property:'',currency:'USD',horizonDays:1};
  if (warehouse) config.features = [{key:'risk',source:'warehouse',path:'risk_score',predictionId:'',defaultValue:5}];
  const draft = service.createDecisioningDraft({workspaceId,name:'Warehouse',data:{config}});
  const published = service.promoteDecisioning(draft.id,{workspaceId,expectedUpdatedAt:draft.updatedAt});
  const agent = service.decisioningAction(draft.id,{workspaceId,expectedUpdatedAt:published.updatedAt,action:'launch'});
  process.env.BRAZE_DECISIONING_FEATURE_SOURCES = JSON.stringify({[workspaceId]:{
    name:'Test warehouse', url:'https://warehouse.example.test/features', tokenEnv:'BRAZE_DECISIONING_TEST_FEATURE_TOKEN', intervalMinutes:1,
  }});
  process.env.BRAZE_DECISIONING_OUTCOME_TOKENS = JSON.stringify({[workspaceId]:'BRAZE_DECISIONING_TEST_OUTCOME_TOKEN'});
  const context = {params:Promise.resolve({id:agent.id})};
  const status = (scope = workspaceId) => featureRoute.GET(new Request(`http://fixture/sync?workspaceId=${scope}`),context);
  const sync = (params = {}) => featureRoute.POST(new Request('http://fixture/sync',{method:'POST',body:JSON.stringify({workspaceId,...params})}),context);
  const fetchOutcomes = (query = '', headers = {Authorization:'Bearer test-warehouse-reader'}) => outcomeRoute.GET(new Request(`http://fixture/outcomes?workspaceId=${workspaceId}${query}`,{headers}),context);
  const risk = () => service.previewDecisioning(agent.id,{workspaceId,userId:ids[0]}).context.custom.risk;
  return {workspaceId, agent, ids, config, status, sync, fetchOutcomes, risk};
}

test('warehouse sync uses only the configured endpoint and publishes scoped, incremental observations',async t => {
  const f = fixture(t);
  assert.equal((await (await f.status()).json()).status,'pending');
  assert.equal(f.risk(),5);
  const demoId=f.workspaceId+'-demo',foreignId=f.workspaceId+'-foreign';
  native.applyProfileRows([
    {external_id:demoId,attributes:{workspaceId:f.workspaceId,mode:'demo'}},
    {external_id:foreignId,attributes:{workspaceId:'unrelated'}},
  ]);
  const calls=[];
  const observed=(userId,value,offset=-60_000)=>({userId,values:{risk_score:value},observedAt:date(offset)});
  const mock=t.mock.method(globalThis,'fetch',async (url,options) => {
    calls.push({url:new URL(url),options});
    if(calls.length===1)return Response.json({rows:[observed(f.ids[0],42),observed(demoId,99),observed(foreignId,99)],nextCursor:'checkpoint-A'});
    if(calls.length===2)return Response.json({rows:[observed(f.ids[0],-1,-120_000)],nextCursor:'checkpoint-B'});
    return Response.json({rows:[observed(f.ids[0],null,30_000)],nextCursor:'checkpoint-C'});
  });
  assert.equal((await f.sync({workspaceId:'other'})).status,404);
  assert.equal(mock.mock.callCount(),0);
  const first=await f.sync({url:'https://wrong.example.test/'});
  assert.equal(first.status,200);
  assert.deepEqual(await first.json(),{configured:true,sourceName:'Test warehouse',status:'ready',lastAttemptAt:date(),lastSuccessAt:date(),nextAttemptAt:date(60_000),error:null,rows:3,valuesWritten:1,skippedRows:2});
  assert.equal(calls[0].url.origin,'https://warehouse.example.test');
  assert.equal(calls[0].url.searchParams.get('agentId'),f.agent.id);
  assert.equal(calls[0].url.searchParams.has('cursor'),false);
  assert.equal(calls[0].options.redirect,'error');
  assert.equal(calls[0].options.headers.Authorization,'Bearer test-feature-source-key');
  assert.equal(f.risk(),42);
  t.mock.timers.setTime(start+60_000);
  const scheduled=await processDecisioningFeatureSync({workspaceId:f.workspaceId,limit:1});
  assert.equal(scheduled.results[0].valuesWritten,0);
  assert.equal(calls[1].url.searchParams.get('cursor'),'checkpoint-A');
  assert.equal(f.risk(),42,'out-of-order observations cannot overwrite a newer value');
  t.mock.timers.setTime(start+120_000);
  assert.equal((await f.sync()).status,200);
  assert.equal(calls[2].url.searchParams.get('cursor'),'checkpoint-B');
  assert.equal(f.risk(),5,'explicit null restores the configured default');
});

test('a failed page never advances the checkpoint and concurrent passes share one lease',async t => {
  const f=fixture(t);
  let available, release;
  const entered=new Promise(resolve=>{available=resolve;});
  const blocker=new Promise(resolve=>{release=resolve;});
  const cursors=[];
  t.mock.method(globalThis,'fetch',async url=>{
    cursors.push(new URL(url).searchParams.get('cursor'));
    if(cursors.length===1){available();await blocker;return Response.json({rows:[{userId:f.ids[0],values:{risk_score:10},observedAt:date(-1000)}],nextCursor:'done'});}
    if(cursors.length===2)return Response.json({rows:[{userId:f.ids[0],values:{risk_score:'malformed'},observedAt:date(1000)}],nextCursor:'must-not-commit'});
    return Response.json({rows:[{userId:f.ids[0],values:{risk_score:30},observedAt:date(1000)}],nextCursor:'after'});
  });
  const inFlight=f.sync();
  await entered;
  assert.equal((await (await f.status()).json()).status,'running');
  assert.equal((await f.sync()).status,409);
  assert.equal((await processDecisioningFeatureSync({workspaceId:f.workspaceId})).processed,0);
  release();
  assert.equal((await inFlight).status,200);
  t.mock.timers.setTime(start+60_000);
  const failed=await f.sync();
  assert.equal(failed.status,502);
  assert.match((await failed.json()).error,/invalid page/);
  assert.equal((await (await f.status()).json()).status,'failed');
  assert.equal(f.risk(),10);
  t.mock.timers.setTime(start+120_000);
  assert.equal((await f.sync()).status,200);
  assert.deepEqual(cursors,[null,'done','done']);
  assert.equal(f.risk(),30);
});

test('an in-flight warehouse read cannot publish against a replaced feature mapping',async t => {
  const f=fixture(t);
  let available, release;
  const entered=new Promise(resolve=>{available=resolve;});
  const blocker=new Promise(resolve=>{release=resolve;});
  const cursors=[];
  t.mock.method(globalThis,'fetch',async url=>{
    cursors.push(new URL(url).searchParams.get('cursor'));
    if(cursors.length===1){
      available();await blocker;
      return Response.json({rows:[{userId:f.ids[0],values:{risk_score:999},observedAt:date(-1000)}],nextCursor:'old-mapping'});
    }
    return Response.json({rows:[{userId:f.ids[0],values:{new_risk_score:80},observedAt:date(-1000)}],nextCursor:'new-mapping'});
  });
  const inFlight=f.sync();
  await entered;
  f.config.features[0].path='new_risk_score';
  const draft=service.saveDecisioningDraft(f.agent.id,{workspaceId:f.workspaceId,expectedUpdatedAt:f.agent.updatedAt,name:f.agent.name,data:{config:f.config}});
  service.promoteDecisioning(f.agent.id,{workspaceId:f.workspaceId,expectedUpdatedAt:draft.updatedAt});
  release();
  assert.equal((await inFlight).status,409);
  assert.equal(f.risk(),5);
  assert.equal((await f.sync()).status,200);
  assert.deepEqual(cursors,[null,null]);
  assert.equal(f.risk(),80);
});

test('warehouse export requires workspace auth and follows mature real exposure order',async t => {
  const f=fixture(t,2,false);
  const conn=native.predictiveDatabase();
  const inputs=[];
  await service.processDecisioningWork({workspaceId:f.workspaceId,agentId:f.agent.id,limit:10,dispatch:async input=>{
    inputs.push(input);
    conn.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(input.dispatchId+'-accepted',input.expectedCampaignId,'email',input.userId,'accepted',date(),JSON.stringify({workspaceId:f.workspaceId,runtimeDispatchId:input.dispatchId,decisioning:{agentId:f.agent.id,decisionId:input.decisionId,dispatchId:input.dispatchId}}));
    return {status:'accepted',accepted:true};
  }});
  assert.equal(inputs.length,2);
  assert.equal((await f.fetchOutcomes('',{})).status,401);
  assert.equal((await f.fetchOutcomes('',{Authorization:'Bearer incorrect-reader-key'})).status,401);
  process.env.BRAZE_DECISIONING_OUTCOME_TOKENS=JSON.stringify({...JSON.parse(process.env.BRAZE_DECISIONING_OUTCOME_TOKENS),other:'BRAZE_DECISIONING_TEST_FEATURE_TOKEN'});
  assert.equal((await f.fetchOutcomes('',{Authorization:'Bearer test-feature-source-key'})).status,401);
  const foreign=await outcomeRoute.GET(new Request('http://fixture/outcomes?workspaceId=other',{headers:{Authorization:'Bearer test-feature-source-key'}}),{params:Promise.resolve({id:f.agent.id})});
  assert.equal(foreign.status,404);
  const unearned=await (await f.fetchOutcomes()).json();
  assert.deepEqual(unearned,{rows:[],nextCursor:'0',hasMore:false});
  t.mock.timers.setTime(start+2*86_400_000);
  assert.equal(service.processDecisioningLearning({workspaceId:f.workspaceId,limit:1}).learned,1);
  const result=await f.fetchOutcomes('&limit=1');
  assert.equal(result.status,200);
  const first=await result.json();
  assert.equal(first.rows.length,1);
  assert.ok(inputs.some(input=>input.dispatchId===first.rows[0].dispatchId));
  assert.equal(first.rows[0].outcome.value,0);
  assert.equal(first.rows[0].outcome.attributedEvents,0);
  assert.doesNotMatch(JSON.stringify(first),/example.test|Read your order update/);
  assert.equal(service.processDecisioningLearning({workspaceId:f.workspaceId,limit:1}).learned,1);
  const second=await (await f.fetchOutcomes('&cursor='+first.nextCursor)).json();
  assert.equal(second.rows.length,1);
  assert.notEqual(second.rows[0].decisionId, first.rows[0].decisionId);
  assert.equal(second.rows[0].finalizedAt,first.rows[0].finalizedAt);
  assert.equal(second.hasMore,false);
  assert.deepEqual((await (await f.fetchOutcomes('&cursor='+second.nextCursor)).json()).rows,[]);
});
