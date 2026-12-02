import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { url: 'data:text/javascript,export {}', shortCircuit: true };
    if (specifier.startsWith('@/')) return next(new URL('../'+specifier.slice(2)+'.ts',import.meta.url).href,context);
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const path = new URL(specifier, context.parentURL);
      if (!/\.[a-z]+$/i.test(path.pathname) && existsSync(fileURLToPath(path) + '.ts')) return next(path.href + '.ts', context);
    }
    return next(specifier, context);
  },
});
process.env.BRAZE_DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'decisioning-pro-')), 'test.sqlite');
process.env.MESSAGE_DELIVERY_ENABLED = 'false';
const store = await import('../lib/braze-store.ts');
const studio = await import('../lib/decisioning-service.ts');
const { defaultDecisioningConfig } = await import('../lib/decisioning-model.ts');
const { defaultCanvasWizard } = await import('../lib/canvas-wizard-model.ts');
const transport = await import('../lib/decisioning-dispatch.ts');
const ws = 'pro-destinations';
function user(id) {
  store.applyProfileRows([{ external_id: id, email: id + '@example.test', country: id, attributes: { workspaceId: ws, time_zone: 'UTC' } }]);
  return id;
}
function draft(name, userId, destination, objective='conversion') {
  const segment = store.createResource({type:'segments',name:name+' segment',status:'Active',data:{workspaceId:ws,filters:[{field:'country',operator:'is',value:userId}]}});
  const config = defaultDecisioningConfig('pro');
  const hour = new Date().getUTCHours();
  config.segmentId = segment.id;
  config.schedule = {...config.schedule,hours:[hour],quietStart:'00:00',quietEnd:'00:00'};
  config.objective.type=objective;
  config.objective.eventName='purchased';
  config.actions[0] = {...config.actions[0],subject:'',body:'',sendHour:hour,offerId:'offer',destination};
  return studio.createDecisioningDraft({workspaceId:ws,name,data:{config}});
}
async function launch(agent) {
  const published=studio.promoteDecisioning(agent.id,{workspaceId:ws,expectedUpdatedAt:agent.updatedAt});
  return studio.decisioningAction(agent.id,{workspaceId:ws,action:'launch',expectedUpdatedAt:published.updatedAt});
}
function currentDecision(agentId) {
  return store.predictiveDatabase().prepare('SELECT * FROM decisioning_decisions WHERE agent_id=?').get(agentId);
}
function emailCanvas(body, name='Existing API Canvas') {
  const wizard=structuredClone(defaultCanvasWizard);
  wizard.entry.type='api';
  wizard.audience.filters=[{id:'audience-filter',field:'email',operator:'contains',value:'@example.test'}];
  const canvas=store.createCanvas({name,workspaceId:ws,wizard,graph:{
    nodes:[{id:'entry',kind:'entry',label:'Entry',x:0,y:0,config:{}},{id:'email',kind:'message',label:'Email',x:0,y:100,config:{channel:'email',subject:'Saved Canvas creative',message:body}}],
    edges:[['entry','email']],
  }});
  store.launchCanvasGraph(canvas.id);
  return canvas;
}
test('an existing active API Campaign delivers its saved creative to only the decided recipient', async () => {
  const userId = user('campaign-recipient');
  user('not-decided');
  const campaign = store.upsertCampaign({id:'cmp_bound_pro',channel:'email',name:'Existing API campaign',subject:'Saved creative',body:'Offer {{api_trigger_properties.${offer_id}}}',schedule:'API-triggered',status:'Active',config:{workspaceId:ws,controlGroup:0}});
  const before=store.getCampaign(campaign.id);
  const agent=await launch(draft('Campaign agent',userId,{kind:'campaign',id:campaign.id}));
  const result=await studio.processDecisioningWork({workspaceId:ws,agentId:agent.id});
  assert.deepEqual(result.results.map(row=>row.state),['prepared']);
  const decision=currentDecision(agent.id);
  const events=store.predictiveDatabase().prepare('SELECT user_id,data_json FROM message_events WHERE campaign_id=?').all(campaign.id);
  assert.equal(events.length,1);
  assert.equal(events[0].user_id,userId);
  const fact=JSON.parse(events[0].data_json);
  assert.equal(decision.expected_campaign_id,campaign.id);
  assert.equal(fact.runtimeDispatchId,decision.dispatch_id);
  assert.equal(fact.message.subject,'Saved creative');
  assert.match(fact.message.html,/Offer offer/);
  assert.deepEqual(store.getCampaign(campaign.id),before);
  assert.ok(transport.decisioningDestinations(ws).campaigns.some(target=>target.id===campaign.id));
  assert.deepEqual(transport.decisioningDestinations('another-workspace').campaigns,[]);
  await assert.rejects(()=>launch(draft('Wrong channel target',userId,{kind:'canvas',id:campaign.id})),/Canvas|destination/i);
});

test('a Canvas decision waits for native acceptance and binds feedback to its own run', async t => {
  const userId=user('canvas-recipient'),ordinaryUserId=user('ordinary-api-recipient');
  const canvas=emailCanvas('<p>Offer {{canvas_entry_properties.${offer_id}}}</p>');
  assert.ok(transport.decisioningDestinations(ws).canvases.some(target=>target.id===canvas.id&&target.channels.includes('email')));
  assert.deepEqual(transport.decisioningDestinations('another-workspace').canvases,[]);
  const agent=await launch(draft('Canvas agent',userId,{kind:'canvas',id:canvas.id}));
  process.env.MESSAGE_DELIVERY_ENABLED='true';
  process.env.MESSAGE_DELIVERY_ENDPOINT='https://provider-fixture.test/messages';
  process.env.MESSAGE_DELIVERY_API_KEY='test-provider-fixture';
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(String(url),'https://provider-fixture.test/messages');
    requests.push({key:new Headers(options.headers).get('Idempotency-Key'),payload:JSON.parse(options.body)});
    return Response.json({id:'canvas-fixture-accepted',status:'accepted'});
  });
  const connection=store.predictiveDatabase();
  try{
    const result=await studio.processDecisioningWork({workspaceId:ws,agentId:agent.id});
    assert.deepEqual(result.results.map(row=>row.state),['available'],JSON.stringify(result));
    const decision=currentDecision(agent.id);
    assert.equal(decision.exposed_at,null);
    assert.equal(requests.length,0);
    const linked=store.decisioningCanvasRun(decision.dispatch_id,ws,agent.id,decision.id,canvas.id,userId);
    assert.equal(linked.entered,1);
    assert.equal(linked.completed,0);
    const action=JSON.parse(decision.action_json);
    const replayInput={workspaceId:ws,agentId:agent.id,decisionId:decision.id,dispatchId:decision.dispatch_id,userId,action,expectedCampaignId:canvas.id};
    assert.deepEqual((await transport.dispatchDecision(replayInput)).canvasRunId,linked.id);
    const forged={runtimeDispatchId:decision.dispatch_id,decisioning:{agentId:agent.id,decisionId:decision.id}};
    store.recordExternalEvent(canvas.id,{userId,event:'delivered',attributes:{nodeId:'email',...forged}});
    studio.processDecisioningLearning({workspaceId:ws});
    assert.equal(currentDecision(agent.id).exposed_at,null);
    const ordinary=store.triggerCanvas(canvas.id,[ordinaryUserId],forged,'forged-decisioning-properties');
    assert.equal(ordinary.entered,1);
    await Promise.all([store.processCanvasRuntime(),store.processCanvasRuntime()]);
    assert.equal(requests.length,2);
    assert.notEqual(requests[0].key,requests[1].key);
    const genuine=requests.find(request=>request.payload.recipient===`${userId}@example.test`);
    assert.equal(genuine.payload.message.subject,'Saved Canvas creative');
    assert.match(genuine.payload.message.html,/Offer offer/);
    assert.equal(genuine.payload.message.decisioning.dispatchId,decision.dispatch_id);
    assert.equal(requests.find(request=>request.payload.recipient===`${ordinaryUserId}@example.test`).payload.message.decisioning,undefined);
    assert.equal((await transport.dispatchDecision(replayInput)).status,'accepted');
    assert.equal(requests.length,2);
    studio.processDecisioningLearning({workspaceId:ws});
    assert.equal(currentDecision(agent.id).state,'accepted');
    assert.ok(currentDecision(agent.id).exposed_at);
    const outcome=store.trackProfileEvent({userId,name:'purchased',properties:{runtimeDispatchId:decision.dispatch_id}});
    assert.equal(studio.decisioningFeedback(agent.id,{workspaceId:ws,dispatchId:decision.dispatch_id,eventId:outcome.id}).recorded,true);
    assert.equal(connection.prepare('SELECT count(*) AS n FROM decisioning_canvas_runs WHERE decision_id=?').get(decision.id).n,1);
  }finally{
    process.env.MESSAGE_DELIVERY_ENABLED='false';
    delete process.env.MESSAGE_DELIVERY_ENDPOINT;
    delete process.env.MESSAGE_DELIVERY_API_KEY;
  }
});

test('Canvas email click feedback accepts the sent link and excludes the queued preview link', async t => {
  const userId=user('tracked-link-recipient'),canvas=emailCanvas('<a data-link-alias="offer" href="https://offer.example.test/welcome">Offer</a>','Click tracking Canvas');
  const agent=await launch(draft('Canvas click agent',userId,{kind:'canvas',id:canvas.id},'click'));
  process.env.MESSAGE_DELIVERY_ENABLED='true';
  process.env.MESSAGE_DELIVERY_ENDPOINT='https://provider-fixture.test/messages';
  process.env.MESSAGE_DELIVERY_API_KEY='test-provider-fixture';
  let sentHtml='';
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(String(url),'https://provider-fixture.test/messages');
    sentHtml=JSON.parse(options.body).message.html;
    return Response.json({id:'canvas-fixture-accepted',status:'accepted'});
  });
  const {GET:follow}=await import('../app/api/email-tracking/[token]/route.ts');
  const click=async token=>{
    const response=await follow(new Request('http://localhost/api/email-tracking/'+token,{headers:{'User-Agent':'Mozilla/5.0'}}),{params:Promise.resolve({token})});
    assert.equal(response.status,302);
    return store.predictiveDatabase().prepare("SELECT id FROM message_events WHERE event_type='clicked' AND json_extract(data_json,'$.attributes.trackingTokenId')=?").get(token).id;
  };
  try{
    await studio.processDecisioningWork({workspaceId:ws,agentId:agent.id});
    const decision=currentDecision(agent.id);
    const preview=store.listResources('email-tracking-token').find(link=>link.data.runtimeDispatchId===decision.dispatch_id);
    assert.ok(preview);
    await store.processCanvasRuntime();
    const sent=sentHtml.match(/\/api\/email-tracking\/(res_[a-f0-9]+)\?event=clicked/)[1];
    assert.notEqual(sent,preview.id);
    const previewClick=await click(preview.id);
    const sentClick=await click(sent);
    const feedback=eventId=>studio.decisioningFeedback(agent.id,{workspaceId:ws,dispatchId:decision.dispatch_id,eventId});
    assert.throws(()=>feedback(previewClick),/genuine outcome/i);
    assert.deepEqual(feedback(sentClick),{recorded:true,duplicate:false});
  }finally{
    process.env.MESSAGE_DELIVERY_ENABLED='false';
    delete process.env.MESSAGE_DELIVERY_ENDPOINT;
    delete process.env.MESSAGE_DELIVERY_API_KEY;
  }
});
