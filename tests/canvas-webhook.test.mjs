import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export {}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const candidate = new URL(specifier, context.parentURL);
    if (!/\.[a-z]+$/i.test(candidate.pathname) && existsSync(fileURLToPath(candidate) + '.ts')) return next(candidate.href + '.ts', context);
  }
  return next(specifier, context);
} });

const dir = mkdtempSync(join(tmpdir(), 'canvas-webhook-'));
Object.assign(process.env, {
  BRAZE_DATABASE_PATH: join(dir, 'test.sqlite'), MESSAGE_DELIVERY_ENABLED: 'false',
  WEBHOOK_DELIVERY_ENABLED: 'true', WEBHOOK_ALLOWED_HOSTS: '127.0.0.1', WEBHOOK_ALLOW_PRIVATE_HOSTS: 'true', WEBHOOK_MAX_ATTEMPTS: '5',
});
const store = await import('../lib/braze-store.ts');
const { defaultCanvasWizard } = await import('../lib/canvas-wizard-model.ts');
const { defaultWebhookVariant } = await import('../lib/webhook-model.ts');
const { POST: stepTest } = await import('../app/api/canvases/[id]/webhook-test/route.ts');
const { POST: canvasTest } = await import('../app/api/canvases/[id]/test/route.ts');
const { canvasDelayDue } = await import('../lib/canvas-step-model.ts');
const { canvasActionPathDecision } = await import('../lib/canvas-runtime-model.ts');
const { renderCanvasAgentFallback } = await import('../lib/canvas-connectors.ts');
after(() => { store.predictiveDatabase().close(); rmSync(dir, { recursive: true, force: true }); });

const at = '2026-12-08T03:00:00.000Z';
function fixture(workspaceId) {
  const userId = workspaceId + '-user';
  store.applyProfileRows([{ external_id: userId, first_name: 'QA', email: userId + '@example.invalid',
    country: 'US', attributes: { language: 'ja-JP' } }], workspaceId);
  const wizard = structuredClone(defaultCanvasWizard);
  wizard.entry.timing = "immediate";
  wizard.audience.filters = [{ id: 'country', field: 'country', operator: 'is', value: 'US' }];
  const body = '{% translation hi %}Hello{% endtranslation %} {{context.${order}}}';
  const variant = { ...defaultWebhookVariant(body), body, bodyType: 'text',
    url: 'http://127.0.0.1/{% translation destination %}default{% endtranslation %}',
    translations: { ja: { hi: 'Japanese', destination: 'localized' } } };
  const node = (id, kind, config) => ({ id, kind, label: id, x: 0, y: 0, config });
  const canvas = store.createCanvas({ workspaceId, name: workspaceId, wizard, graph: {
    nodes: [node('entry','entry'),node('context','context',{contextVariables:[{id:'order', name:'order', type:'String', value:'123'}]}),
      node('webhook','message',{ channel:'webhook',message:body,channelValues:{webhookVariants:[variant]} }),
      node('after','update',{ attribute:'webhook_done',value:'yes' })],
    edges: [['entry','context'],['context','webhook'],['webhook','after']],
  } });
  const request = async (route, data) => {
    const response = await route(new Request('http://localhost/api/canvases/test', {
      method:'POST',body:JSON.stringify({workspaceId,...data}),
    }), {params:Promise.resolve({id:canvas.id})});
    return { status:response.status, body:await response.json() };
  };
  return { canvas,userId,variant,request };
}

test('Canvas preview and both explicit Webhook test paths share the real personalized request', async t => {
  const { canvas,userId,variant,request } = fixture('webhook-tests');
  const fetch = t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(String(url),'http://127.0.0.1/localized');
    return new Response(String(options.body),{status:200});
  });
  const preview = await request(canvasTest,{userId,at});
  assert.equal(preview.status,200);
  assert.equal(preview.body.preview.steps.find(row=>row.nodeId==='webhook').message.body,'Japanese 123');
  assert.equal(fetch.mock.callCount(),0);
  const full = await request(canvasTest,{userId,at,sendMessages:true});
  assert.equal(full.status,200,JSON.stringify(full));
  assert.equal(full.body.deliveries[0].webhook.attempts[0].responseBody,'Japanese 123');
  const custom = await request(stepTest,{nodeId:'webhook',mode:'custom',variant,profile:{language:'ja',canvas_context:{order:'456'}}});
  assert.equal(custom.status,200,JSON.stringify(custom));
  assert.equal(custom.body.webhook.attempts[0].responseBody,'Japanese 456');
  const specific = await request(stepTest,{nodeId:'webhook',mode:'specific',variant,user:userId+'@example.invalid'});
  assert.equal(specific.body.webhook.attempts[0].statusCode,200);
  const foreign = await request(stepTest,{workspaceId:'foreign',nodeId:'webhook',mode:'specific',variant,user:userId});
  assert.equal(foreign.status,404);
  assert.equal(fetch.mock.callCount(),3);
  assert.equal(store.activityLog(1000).filter(row=>row.campaign_id===canvas.id&&row.event_type==='test_delivered').length,3);
});

test('Canvas retries a 429 once due, localizes the real request, and advances after successful delivery', async t => {
  const {canvas,userId}=fixture('webhook-retries');
  let requests=0;
  const fetch=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(String(url),'http://127.0.0.1/localized');
    assert.equal(options.body,'Japanese 123');
    return ++requests===1 ? new Response('later',{status:429,headers:{'Retry-After':'120'}}) : new Response('success',{status:200});
  });
  const run=store.launchCanvasGraph(canvas.id,{at});
  assert.equal(run.entered,1);
  const first=await store.processCanvasRuntime(at);
  assert.equal(first.delivery.results[0]?.status,'Webhook retry',JSON.stringify(first));
  assert.equal(store.getUser(userId).attributes.webhook_done,undefined);
  await store.processCanvasRuntime('2026-12-08T03:01:59.000Z');
  assert.equal(fetch.mock.callCount(),1);
  await Promise.all([store.processCanvasRuntime('2026-12-08T03:02:00.000Z'),store.processCanvasRuntime('2026-12-08T03:02:00.000Z')]);
  assert.equal(fetch.mock.callCount(),2);
  assert.equal(store.getUser(userId).attributes.webhook_done,'yes');
  const events=store.activityLog(1000).filter(row=>row.campaign_id===canvas.id);
  assert.equal(JSON.parse(events.find(row=>row.event_type==='delivered').data_json).webhook.attempts[0].attempt,2);
});

test('Canvas records non-retryable HTTP failures and advances without retrying', async t => {
  const {canvas,userId}=fixture('webhook-failed');
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response('denied',{status:401,headers:{'Retry-After':'1'}}));
  store.launchCanvasGraph(canvas.id,{at});
  const result=await store.processCanvasRuntime(at);
  assert.equal(result.delivery.results[0]?.status,'Failed');
  await store.processCanvasRuntime('2026-12-08T03:01:00.000Z');
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(store.getUser(userId).attributes.webhook_done,'yes');
  const failure=store.activityLog(1000).find(row=>row.campaign_id===canvas.id&&row.event_type==='failed');
  assert.equal(JSON.parse(failure.data_json).webhook.attempts[0].statusCode,401);
});

test('seconds and minutes are interpreted consistently by Delay and Action Paths', () => {
  assert.equal(canvasDelayDue({delayValue:10,delayUnit:'Seconds'},at),'2026-12-08T03:00:10.000Z');
  assert.equal(canvasDelayDue({delayValue:2,delayUnit:'Minutes'},at),'2026-12-08T03:02:00.000Z');
  const result=canvasActionPathDecision({evaluationValue:10,evaluationUnit:'Seconds',paths:[{id:'everyone_else'}]},at,'2026-12-08T03:00:10.000Z',[]);
  assert.equal(result.deadline,'2026-12-08T03:00:10.000Z');
});

test('managed credentials are scoped and checked against the rendered destination before a send', async t => {
  const {canvas,variant}=fixture('webhook-credential');
  const token='fixture_test_role_token_123456789abcdef';
  process.env.BRAZE_WEBHOOK_ACCESS=JSON.stringify([{tokenHash:createHash('sha256').update(token).digest('hex'),workspaces:{'webhook-credential':['edit_canvases']}}]);
  process.env.CANVAS_WEBHOOK_FIXTURE_SECRET='fixture-credential';
  try {
    const credential=(workspaceId,allowedHost)=>store.createResource({type:'webhook-credentials',name:"QA credential " + allowedHost,status:'Active',
      data:{workspaceId,allowedHost,scheme:'Bearer',credentialEnv:'CANVAS_WEBHOOK_FIXTURE_SECRET'}});
    const foreign=credential('foreign','127.0.0.1'),wrongHost=credential('webhook-credential','example.invalid');
    const allowed=credential('webhook-credential','127.0.0.1');
    const fetch=t.mock.method(globalThis,'fetch',async(_url,options)=>{
      assert.equal(options.headers.get('Authorization'),'Bearer fixture-credential');
      return new Response('echo fixture-credential',{status:200});
    });
    const send=async id=>{
      const response=await stepTest(new Request('http://localhost/api/canvases/webhook-test',{method:'POST',
        headers:{authorization:'Bearer '+token},body:JSON.stringify({workspaceId:'webhook-credential',nodeId:'webhook',mode:'custom',variant:{...variant,credentialId:id},profile:{language:'ja'}}),
      }),{params:Promise.resolve({id:canvas.id})});
      return {status:response.status,body:await response.json()};
    };
    assert.match((await send(foreign.id)).body.error,/workspace/);
    assert.match((await send(wrongHost.id)).body.webhook.attempts[0].error,/allowed host/);
    assert.equal(fetch.mock.callCount(),0);
    const result=await send(allowed.id);
    assert.equal(result.body.webhook.attempts[0].responseBody,'echo [redacted]');
    assert.equal(fetch.mock.callCount(),1);
  } finally { delete process.env.CANVAS_WEBHOOK_FIXTURE_SECRET; delete process.env.BRAZE_WEBHOOK_ACCESS; }
});

test('Agent fallback Liquid renders each user context and keeps the configured output type', () => {
  assert.equal(renderCanvasAgentFallback('{{context.${score}}}','Number',{}, {score:23}),23);
  assert.deepEqual(renderCanvasAgentFallback({greeting:'Hello {{first_name}}'},'Object',{first_name:'Jo'},{}),{greeting:'Hello Jo'});
  assert.throws(()=>renderCanvasAgentFallback('{{context.${score}}}','Number',{}, {score:'unknown'}),/Number/);
});

test('one Message previews and processes Webhook and Push, and a pending retry does not advance twice',async t=>{
  const {canvas,userId,request}=fixture('webhook-parallel');
  const workspace=store.getCanvasWorkspace(canvas.id);
  const node=workspace.graph.nodes.find(row=>row.id==='webhook');
  node.config.additionalChannels=[{channel:'push',subject:'Parallel push',message:'Hello {{first_name}}'}];
  store.saveCanvasGraph(workspace.graph,workspace.updatedAt,canvas.id);
  let attempts=0;
  const fetch=t.mock.method(globalThis,'fetch',async()=>++attempts===1
    ? new Response('later',{status:429,headers:{'Retry-After':'120'}}) : new Response('success',{status:200}));
  const preview=await request(canvasTest,{userId,at});
  assert.equal(preview.status,200,JSON.stringify(preview));
  assert.deepEqual(preview.body.preview.steps.find(step=>step.nodeId==='webhook').messages.map(message=>message.channel),['webhook','push']);
  const run=store.launchCanvasGraph(canvas.id,{at});
  await store.processCanvasRuntime(at);
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(store.getUser(userId).attributes.webhook_done,'yes');
  await Promise.all([store.processCanvasRuntime('2026-12-08T03:02:00.000Z'),store.processCanvasRuntime('2026-12-08T03:02:00.000Z')]);
  assert.equal(fetch.mock.callCount(),2);
  const execution=store.getCanvasWorkspace(canvas.id).runs.find(item=>item.id===run.id);
  assert.equal(execution.completed,1);
  assert.equal(execution.messages,2);
  assert.equal(execution.traces[0].steps.filter(step=>step.nodeId==='after').length,1);
  const events=store.activityLog(1000).filter(event=>event.campaign_id===canvas.id);
  assert.ok(events.some(event=>event.channel==='push'&&event.event_type==='prepared'));
  assert.ok(events.some(event=>event.channel==='webhook'&&event.event_type==='delivered'));
});

function enableFixtureMessageDelivery(t) {
  const settings = {
    MESSAGE_DELIVERY_ENABLED: 'true',
    MESSAGE_DELIVERY_ENDPOINT: 'https://canvas-frequency.example.invalid/send',
    MESSAGE_DELIVERY_API_KEY: 'fixture-only',
    PUSH_TEST_GATEWAY_ENABLED: 'false',
    BRAZE_NATIVE_PUSH_APPS: '',
    TWILIO_ACCOUNT_SID: '',
  };
  const original = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  return t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url) === settings.MESSAGE_DELIVERY_ENDPOINT) {
      const message = JSON.parse(options.body);
      assert.ok(['sms', 'push'].includes(message.channel));
      return Response.json({ status: 'accepted', id: message.channel + '-fixture' });
    }
    assert.equal(String(url), 'http://127.0.0.1/localized');
    return new Response('fixture', { status: 200 });
  });
}

test('one Canvas Message consumes shared quota once across Webhook, Push and SMS', async t => {
  const fetch = enableFixtureMessageDelivery(t);
  const workspaceId = 'canvas-parallel-frequency';
  const { canvas, userId } = fixture(workspaceId);
  store.applyProfileRows([{ external_id: userId, attributes: { push_token: 'fixture-device', phone: '+15551234567' } }], workspaceId);
  const group = store.createSubscriptionGroup({ name: 'Fixture SMS', channel: 'SMS' }, workspaceId);
  store.createResource({ type: 'subscription-group-metadata', name: group.name, data: { groupId: group.id, workspaceId } });
  store.setSubscriptionMember(group.id, userId, 'subscribed');
  store.saveFrequencyCapping({ enabled: true, categories: [], rules: [
    { id: 'all', type: 'any', messages: 1, seconds: 86400 },
    { id: 'push', type: 'push', messages: 1, seconds: 86400 },
    { id: 'sms', type: 'sms', messages: 1, seconds: 86400 },
    { id: 'webhook', type: 'webhook', messages: 1, seconds: 86400 },
  ] }, null, workspaceId);
  const workspace = store.getCanvasWorkspace(canvas.id);
  workspace.graph.nodes.find(row => row.id === 'webhook').config.additionalChannels = [
    { channel: 'push', subject: 'Push fixture', message: 'Hello' },
    { channel: 'sms', message: 'Hello', subscriptionGroupId: group.id },
  ];
  store.saveCanvasGraph(workspace.graph, workspace.updatedAt, canvas.id);
  store.launchCanvasGraph(canvas.id, { at });
  await store.processCanvasRuntime(at);
  await store.processCanvasRuntime(at);

  assert.equal(fetch.mock.callCount(), 3);
  const sent = store.activityLog(1000).filter(event =>
    event.campaign_id === canvas.id && ['accepted', 'delivered'].includes(event.event_type));
  assert.deepEqual(sent.map(event => event.channel).sort(), ['push', 'sms', 'webhook']);
  const dispatches = new Set(sent.map(event => JSON.parse(event.data_json).frequencyDispatchId));
  assert.equal(dispatches.size, 1);

  const next = store.upsertCampaign({ id: 'cmp_after_shared_canvas_quota', name: 'Next campaign', channel: 'push', config: { workspaceId } });
  for (const channel of ['push', 'sms', 'webhook']) {
    assert.deepEqual(store.reserveFrequencyDispatch({
      workspaceId, userId, entityType: 'campaign', entityId: next.id, channel, dispatchId: 'later',
      timestamp: at, obey: true, count: true,
    }).cappedRuleIds, ['all', channel]);
  }
});

test('a separately scheduled Canvas channel rechecks quota at its own send time', async t => {
  const fetch = enableFixtureMessageDelivery(t);
  const workspaceId = 'canvas-delayed-frequency';
  const { canvas, userId } = fixture(workspaceId);
  store.applyProfileRows([{ external_id: userId, attributes: { push_token: 'fixture-device', timezone: 'UTC' } }], workspaceId);
  store.saveFrequencyCapping({ enabled: true, categories: [], rules: [
    { id: 'daily', type: 'any', messages: 1, seconds: 86400 },
  ] }, null, workspaceId);
  const workspace = store.getCanvasWorkspace(canvas.id);
  workspace.graph.nodes.find(row => row.id === 'webhook').config.additionalChannels = [
    { channel: 'push', subject: 'Later', message: 'Later', intelligentTiming: true, timingFallback: 'custom', timingTime: '12:00' },
  ];
  store.saveCanvasGraph(workspace.graph, workspace.updatedAt, canvas.id);
  store.launchCanvasGraph(canvas.id, { at });
  await store.processCanvasRuntime(at);
  await store.processCanvasRuntime('2026-12-08T12:00:00.000Z');

  assert.equal(fetch.mock.callCount(), 1);
  const events = store.activityLog(1000).filter(event => event.campaign_id === canvas.id);
  assert.ok(events.some(event => event.channel === 'webhook' && event.event_type === 'delivered'));
  const capped = events.find(event => event.channel === 'push' && event.event_type === 'frequency_capped');
  assert.ok(capped);
  assert.deepEqual(JSON.parse(capped.data_json).cappedRuleIds, ['daily']);
});

test('rate throttling keeps both Canvas channels in the same frequency dispatch', async t => {
  const fetch = enableFixtureMessageDelivery(t);
  const workspaceId = 'canvas-throttled-frequency';
  const { canvas, userId } = fixture(workspaceId);
  store.applyProfileRows([{ external_id: userId, attributes: { push_token: 'fixture-device' } }], workspaceId);
  store.saveFrequencyCapping({ enabled: true, categories: [], rules: [
    { id: 'daily', type: 'any', messages: 1, seconds: 86400 },
  ] }, null, workspaceId);
  store.createResource({ type: 'messaging-rate-limits', name: 'Fixture workspace rate', status: 'Active',
    data: { workspaceId, enforce: true, maxPerMinute: 1 } });
  const workspace = store.getCanvasWorkspace(canvas.id);
  workspace.graph.nodes.find(row => row.id === 'webhook').config.additionalChannels = [
    { channel: 'push', subject: 'Fixture', message: 'Hello' },
  ];
  store.saveCanvasGraph(workspace.graph, workspace.updatedAt, canvas.id);
  store.launchCanvasGraph(canvas.id, { at });
  await store.processCanvasRuntime(at);
  assert.equal(fetch.mock.callCount(), 1);
  await store.processCanvasRuntime('2026-12-08T03:01:01.000Z');
  assert.equal(fetch.mock.callCount(), 2);
  const sent = store.activityLog(1000).filter(event =>
    event.campaign_id === canvas.id && ['accepted', 'delivered'].includes(event.event_type));
  assert.deepEqual(sent.map(event => event.channel).sort(), ['push', 'webhook']);
  assert.equal(new Set(sent.map(event => JSON.parse(event.data_json).frequencyDispatchId)).size, 1);
});

test('a delayed secondary channel keeps its own schedule after the journey advances',async t=>{
  const {canvas}=fixture('webhook-late-channel');
  const workspace=store.getCanvasWorkspace(canvas.id);
  workspace.graph.nodes.find(row=>row.id==='webhook').config.additionalChannels=[
    {channel:'push',subject:'Later',message:'Later',intelligentTiming:true,timingFallback:'custom',timingTime:'12:00'},
  ];
  store.saveCanvasGraph(workspace.graph,workspace.updatedAt,canvas.id);
  t.mock.method(globalThis,'fetch',async()=>new Response('success',{status:200}));
  const run=store.launchCanvasGraph(canvas.id,{at});
  await store.processCanvasRuntime(at);
  const current=()=>store.getCanvasWorkspace(canvas.id).runs.find(item=>item.id===run.id);
  assert.equal(current().completed,1);
  assert.equal(current().messages,1);
  assert.ok(current().nextDueAt>at);
  await store.processCanvasRuntime(current().nextDueAt);
  assert.equal(current().completed,1);
  assert.equal(current().messages,2);
  assert.equal(current().nextDueAt,null);
});

test('Webhook access grants distinguish Manage App Group, scoped editors and viewers',async()=>{
  const {canvas,variant,userId}=fixture('webhook-roles');
  const resources=await import('../app/api/resources/[type]/route.ts');
  const {GET:readCanvas}=await import('../app/api/canvases/[id]/route.ts');
  const {PUT:saveGraph}=await import('../app/api/canvases/[id]/graph/route.ts');
  const {POST:signIn}=await import('../app/api/webhooks/access/route.ts');
  const workspaceId='webhook-roles';
  const access={admin:['manage_app_group'],canvasEditor:['edit_canvases'],campaignEditor:['edit_campaigns'],templateEditor:['edit_webhook_templates'],viewer:[]};
  const tokens=Object.fromEntries(Object.keys(access).map((role,index)=>[role,`fixture_role_${index}_`.padEnd(48,'x')]));
  process.env.BRAZE_WEBHOOK_ACCESS=JSON.stringify(Object.entries(access).map(([role,permissions])=>({
    tokenHash:createHash('sha256').update(tokens[role]).digest('hex'),workspaces:{[workspaceId]:permissions},
  })));
  process.env.BRAZE_WEBHOOK_SECRET_FIXTURE='role-fixture-secret';
  const request=(path,method='GET',role,body)=>new Request('http://localhost'+path,{method,
    headers:{origin:'http://localhost',...(role?{authorization:'Bearer '+tokens[role]}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const resourceContext={params:Promise.resolve({type:'webhook-credentials'})};
  const canvasContext={params:Promise.resolve({id:canvas.id})};
  const route='/api/resources/webhook-credentials?workspaceId='+workspaceId;
  const canvasRoute='/api/canvases/'+canvas.id+'?workspaceId='+workspaceId;
  const draft={name:'Delivery',status:'Active',data:{credentialEnv:'BRAZE_WEBHOOK_SECRET_FIXTURE',scheme:'Bearer',allowedHost:'127.0.0.1'}};
  try {
    assert.equal((await resources.POST(request(route,'POST','canvasEditor',draft),resourceContext)).status,403);
    assert.equal((await resources.POST(request(route,'POST','admin',{...draft,data:{...draft.data,credentialEnv:'DATABASE_PASSWORD'}}),resourceContext)).status,400);
    const created=await resources.POST(request(route,'POST','admin',draft),resourceContext);
    assert.equal(created.status,201);
    const credential=await created.json();
    for(const [role,surface,expected] of [['admin','canvas',200],['canvasEditor','canvas',200],['canvasEditor','campaign',403],['campaignEditor','campaign',200],['templateEditor','template',200],['viewer','canvas',403]]){
      const response=await resources.GET(request(route+'&surface='+surface,'GET',role),resourceContext);
      assert.equal(response.status,expected);
      assert.doesNotMatch(await response.text(),/BRAZE_WEBHOOK_SECRET_FIXTURE|role-fixture-secret/);
    }
    assert.equal((await resources.GET(request(route.replace(workspaceId,'foreign'),'GET','admin'),resourceContext)).status,403);
    assert.equal((await resources.PATCH(request(route,'PATCH','canvasEditor',{id:credential.id,name:'Unauthorized'}),resourceContext)).status,403);
    assert.equal((await resources.PATCH(request(route,'PATCH','admin',{id:credential.id,name:'Renamed'}),resourceContext)).status,200);
    const data=store.getCanvasWorkspace(canvas.id),node=data.graph.nodes.find(row=>row.id==='webhook');
    const secretUrl='http://127.0.0.1/private-service?token=secret-query';
    node.config.channelValues.webhookVariants=[{...variant,url:secretUrl,credentialId:credential.id,headers:[{id:'auth',key:'Authorization',value:'secret-header'}]}];
    assert.equal((await saveGraph(request(canvasRoute,'PUT','viewer',data),canvasContext)).status,403);
    assert.equal((await saveGraph(request(canvasRoute,'PUT','canvasEditor',data),canvasContext)).status,200);
    const view=await (await readCanvas(request(canvasRoute,'GET','viewer'),canvasContext)).text();
    assert.match(view,/Hidden/);
    for(const value of [credential.id,'secret-query','private-service','secret-header','BRAZE_WEBHOOK_SECRET_FIXTURE'])assert.ok(!view.includes(value),value);
    const binding = await import('../app/api/webhooks/credential-selection/route.ts');
    const bindingUrl = '/api/webhooks/credential-selection?'+new URLSearchParams({workspaceId,surface:'canvas',ownerId:canvas.id,nodeId:'webhook',variantId:variant.id});
    const selection = {variantId:variant.id,previousCredentialId:credential.id,credentialId:null};
    assert.equal(binding.GET(request(bindingUrl,'GET','viewer')).status,403);
    assert.equal(binding.GET(request(bindingUrl.replace(workspaceId,'foreign'),'GET','admin')).status,403);
    assert.deepEqual(await binding.GET(request(bindingUrl,'GET','admin')).json(),{hostname:'',credentialId:credential.id});
    assert.equal((await binding.PATCH(request(bindingUrl,'PATCH','admin',{...selection,headers:[]}))).status,400);
    assert.equal((await binding.PATCH(request(bindingUrl,'PATCH','admin',{...selection,previousCredentialId:null}))).status,409);
    assert.equal((await saveGraph(request(canvasRoute,'PUT','admin',data),canvasContext)).status,403);
    assert.equal((await binding.PATCH(request(bindingUrl,'PATCH','admin',selection))).status,200);
    const cleared=store.getCanvasWorkspace(canvas.id);
    const savedNode=cleared.graph.nodes.find(row=>row.id==='webhook');
    const savedVariant=savedNode.config.channelValues.webhookVariants[0];
    assert.equal(savedVariant.credentialId,undefined);
    assert.equal(savedVariant.url,secretUrl);
    assert.equal(savedVariant.headers[0].value,'secret-header');
    assert.equal((await binding.PATCH(request(bindingUrl,'PATCH','admin',{...selection,previousCredentialId:null,credentialId:credential.id}))).status,400);
    savedVariant.url='https://127.0.0.1/private-service?token=secret-query';
    const parallel=store.createCanvas({workspaceId,name:'Parallel credential test',graph:{
      ...cleared.graph,nodes:cleared.graph.nodes.map(row=>row.id!=='webhook'?row:{
        ...row,config:{channel:'push',message:'Unrelated push',additionalChannels:[savedNode.config]},
      }),
    }});
    const parallelUrl=bindingUrl.replace(canvas.id,parallel.id);
    const matching={...selection,previousCredentialId:null,credentialId:credential.id};
    assert.equal((await binding.PATCH(request(parallelUrl,'PATCH','admin',matching))).status,200);
    const parallelNode=store.getCanvasWorkspace(parallel.id).graph.nodes.find(row=>row.id==='webhook');
    assert.equal(parallelNode.config.message,'Unrelated push');
    assert.equal(parallelNode.config.additionalChannels[0].channelValues.webhookVariants[0].credentialId,credential.id);
    const campaign=store.upsertCampaign({id:'credential-role-campaign',name:'Webhook campaign',channel:'webhook',config:{
      workspaceId,channelValues:{webhookVariants:[savedVariant]},
    }});
    const template=store.createResource({type:'webhook-templates',name:'Webhook credential template',data:{workspaceId,variant:savedVariant}});
    for(const [surface,ownerId,read] of [
      ['campaign',campaign.id,()=>store.getCampaign(campaign.id).config.channelValues.webhookVariants[0]],
      ['template',template.id,()=>store.getResource(template.id).data.variant],
    ]){
      const url='/api/webhooks/credential-selection?'+new URLSearchParams({workspaceId,surface,ownerId,variantId:variant.id});
      const changed=await binding.PATCH(request(url,'PATCH','admin',matching));
      assert.equal(changed.status,200);
      assert.deepEqual(read(),{...savedVariant,credentialId:credential.id});
      const response=await changed.text();
      for(const secret of ['secret-header','secret-query','role-fixture-secret'])assert.ok(!response.includes(secret),secret);
    }
    const adminTest=await canvasTest(request(canvasRoute,'POST','admin',{workspaceId,userId,at,sendMessages:true}),canvasContext);
    assert.equal(adminTest.status,403);
    const authorized=await signIn(request('/api/webhooks/access','POST',undefined,{token:tokens.canvasEditor}));
    assert.match(authorized.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
    const cookie=authorized.headers.get('set-cookie').split(';')[0];
    const signedIn=await resources.GET(new Request('http://localhost'+route+'&surface=canvas',{headers:{cookie}}),resourceContext);
    assert.equal(signedIn.status,200);
    assert.equal((await resources.DELETE(request(route+'&id='+credential.id,'DELETE','viewer'),resourceContext)).status,403);
    assert.equal((await resources.DELETE(request(route+'&id='+credential.id,'DELETE','admin'),resourceContext)).status,200);
  } finally {
    delete process.env.BRAZE_WEBHOOK_ACCESS;
    delete process.env.BRAZE_WEBHOOK_SECRET_FIXTURE;
  }
});
