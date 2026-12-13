import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

registerHooks({resolve(specifier, context, next) {
  if (specifier === 'server-only') return {url: 'data:text/javascript,export {}', shortCircuit: true};
  if (specifier.startsWith('@/')) return next(new URL('../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const candidate = new URL(specifier, context.parentURL);
    if (!/\.[a-z]+$/i.test(candidate.pathname) && existsSync(fileURLToPath(candidate) + '.ts')) return next(candidate.href + '.ts', context);
  }
  return next(specifier, context);
}});

const directory = mkdtempSync(join(tmpdir(), 'canvas-content-workflows-'));
Object.assign(process.env, {BRAZE_DATABASE_PATH: join(directory, 'fixture.sqlite'), MESSAGE_DELIVERY_ENABLED:'false', WEBHOOK_DELIVERY_ENABLED:'false'});
const store = await import('../lib/braze-store.ts');
const canvases = await import('../app/api/canvases/route.ts');
const approvals = await import('../app/api/message-approvals/route.ts');
const tests = await import('../app/api/canvases/[id]/test/route.ts');
const inclusions = await import('../app/api/content-blocks/inclusions/route.ts');
const iam = await import('../app/api/iam/priorities/route.ts');
const {renderBrazeLiquid} = await import("../lib/email-liquid.ts");
const {fixedWebhookHost, matchesWebhookCredentialHost} = await import('../lib/webhook-credential-host.ts');
const {webhookViewerData} = await import('../lib/webhook-access.ts');
const {defaultCanvasWizard} = await import('../lib/canvas-wizard-model.ts');
const {messageApprovalSections} = await import('../lib/message-approval-sections.ts');

after(() => {store.predictiveDatabase().close(); rmSync(directory, {recursive: true, force: true});});
const request = (path, input) => new Request('http://localhost' + path, input ? {
  method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(input),
} : undefined);
const node = (id, kind, config = {}) => ({id, label:id, kind, config, x:100,y:100});
const entry = node('entry', 'entry');

test('credential hostname matching preserves legacy scope and viewer payloads omit sensitive fields', () => {
  assert.equal(fixedWebhookHost('https://api.example.test/hooks/{{value}}', true), 'api.example.test');
  assert.equal(fixedWebhookHost('https://{{host}}/webhook', true), '');
  assert.equal(matchesWebhookCredentialHost('api.example.test','example.test'), false);
  assert.equal(matchesWebhookCredentialHost('api.example.test','example.test',true), true);
  assert.equal(matchesWebhookCredentialHost('notexample.test','example.test',true), false);
  const draft = {channel:'webhook', url:'https://api.example.test/hook?token=private-fixture&mode=preview', method:'POST',
    body:JSON.stringify({count:2, access_token:'private-fixture'}), headers:[{key:'Accept',value:'application/json'},{key:'Authorization',value:'private-fixture'}]};
  const projected = webhookViewerData(draft);
  assert.doesNotMatch(JSON.stringify(projected), /private-fixture/);
  assert.match(projected.url, /mode=preview/);
  assert.equal(JSON.parse(projected.body).count, 2);
  assert.equal(projected.headers[0].value, 'application/json');
});

test('workspace template applies graph and wizard atomically to a new draft', async () => {
  const workspaceId = 'template-qa';
  const wizard = structuredClone(defaultCanvasWizard);
  wizard.audience.reentryEnabled = true;
  const graph = {nodes:[entry, node('delay','delay',{durationHours:2})],edges:[['entry','delay']]};
  const template = store.createResource({type:'canvas-templates', name:'Reusable journey', status:'Active', data:{workspaceId,graph,wizard}});
  assert.equal((await canvases.POST(request('/api/canvases',{workspaceId:'foreign',name:'Wrong workspace',templateId:template.id}))).status,404);
  const response = await canvases.POST(request('/api/canvases',{workspaceId,name:'Template draft',templateId:template.id}));
  const body = await response.json();
  assert.equal(response.status,201,JSON.stringify(body));
  assert.equal(body.status,'Draft');
  assert.equal(body.wizard.audience.reentryEnabled,true);
  assert.deepEqual(store.getCanvasWorkspace(body.id).graph.edges, graph.edges);
});

test('section approval is scoped to the saved revision and resets with edits', async () => {
  const workspaceId = 'approval-qa';
  store.createResource({type:'approval-workflow',name:'Approval settings',status:'Active',data:{workspaceId,campaignApproval:false,canvasApproval:true}});
  const canvas = store.createCanvas({name:'Approval journey',workspaceId,graph:{nodes:[entry],edges:[]}});
  const query = '/api/message-approvals?' + new URLSearchParams({entity:'canvas',id:canvas.id,workspaceId});
  let status = await (await approvals.GET(request(query))).json();
  assert.equal(status.required,true);
  const initialFingerprint = status.fingerprint;
  for (const section of messageApprovalSections.canvas) {
    const response = await approvals.POST(request('/api/message-approvals',{entity:'canvas',id:canvas.id,workspaceId,section,status:'Approved',
      fingerprint:status.fingerprint,revision:status.revision,comment:''}));
    status = await response.json();
    assert.equal(response.status,200,JSON.stringify(status));
  }
  assert.equal(store.messageApprovalContext('canvas',canvas.id).current.status,'Approved');
  store.updateCanvas(canvas.id,{name:'Edited journey'},canvas.updatedAt);
  const updated = await (await approvals.GET(request(query))).json();
  assert.deepEqual(updated.sections,{});
  assert.notEqual(updated.fingerprint,initialFingerprint);
  const stale = await approvals.POST(request('/api/message-approvals',{entity:'canvas',id:canvas.id,workspaceId,section:'Build Canvas',
    status:'Approved',comment:'',fingerprint:initialFingerprint,revision:status.revision}));
  assert.equal(stale.status,409);
});

test('standalone test sends skip journey actions and deduplicate test group recipients', async () => {
  const workspaceId='test-sends-qa';
  store.applyProfileRows([{external_id:'preview-tester', email:'tester@example.test',first_name:'Sam',attributes:{tier:'free'}}],workspaceId);
  const group = store.createResource({type:'internal-groups',name:'QA group',status:'Active',data:{workspaceId,channel:'Email',emails:'tester@example.test'}});
  const canvas = store.createCanvas({name:'Test journey',workspaceId,graph:{nodes:[
    entry,node('update','update',{attribute:'tier',value:'paid'}),
    node('message','message',{channel:'email',subject:'QA',message:'Hello {{first_name}} {{custom_attribute.${tier}}}'}),
  ],edges:[['entry','update'],['update','message']]}});
  const response = await tests.POST(request('/test',{workspaceId,userId:'preview-tester', mode:'all',sendMessages:true,
    testGroupIds:[group.id], recipientIds:['preview-tester']}),{params:Promise.resolve({id:canvas.id})});
  const result = await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  assert.equal(result.deliveries.length,1);
  assert.equal(result.deliveries[0].delivered,false);
  assert.equal(result.preview.steps.at(-1).message.body,'Hello Sam free');
  assert.equal(store.getUser('preview-tester').attributes.tier,'free');
});

test('an in-app message in the second channel appears in the priority sorter', async () => {
  const workspaceId='priority-qa';
  const canvas=store.createCanvas({name:'Multi-channel journey',workspaceId,graph:{nodes:[entry,
    node('multi','message',{channel:'email',additionalChannels:[{channel:'iam',delivery:{iamOrder:2}}]}),
  ],edges:[['entry','multi']]}});
  const result=await iam.GET(request('/api/iam/priorities?workspace='+workspaceId)).json();
  assert.equal(result.data.find(row=>row.canvasId===canvas.id)?.order,2);
});

test('content inclusion counts deduplicate references within a step and exclude other workspaces', async () => {
  const workspaceId='blocks-qa';
  const block=store.createResource({type:'content-blocks',name:'legal',status:'Active',data:{workspaceId,content:'Version one',draft:{content:'Unpublished'}}});
  const graph={nodes:[entry,node('step','message',{channel:'email',message:"{% renderblock 'legal' %} {% renderblock 'legal' %}"})],edges:[['entry','step']]};
  store.createCanvas({name:'Inclusion test',workspaceId,graph});
  store.createCanvas({name:'Foreign reference',workspaceId:'foreign',graph});
  const result=await inclusions.GET(request('/api/content-blocks/inclusions?'+new URLSearchParams({workspaceId,id:block.id}))).json();
  assert.equal(result.data.length,1);
  assert.match(result.data[0].name,/Inclusion test/);
  assert.equal(store.getResource(block.id).data.content,'Version one');
});

test('published Liquid content blocks render personalized and nested references', () => {
  const result = renderBrazeLiquid("{% renderblock 'footer' %}", {first_name:'Sam'}, {content_blocks:{
    footer:"Hi {{first_name}}. {% renderblock 'legal' %}",
    legal:"Terms. {% renderblock 'footer' %}",
  }});
  assert.equal(result,'Hi Sam. Terms. ');
});

test("Canvas AI checks workspace and team permissions before any provider call", async t => {
  const {createHash}=await import("node:crypto");
  const {POST}=await import("../app/api/messages/assist/route.ts");
  const workspaceId="scoped-ai";
  const canvas=store.createCanvas({workspaceId,name:"Scoped Canvas",graph:{
    nodes:[entry,node("email","message",{channel:"email"}),node("optimizer","optimizer",{channel:"email"})],
    edges:[["entry","email"],["email","optimizer"]],
  }});
  store.updateResource(canvas.id,{data:{...store.getResource(canvas.id).data,teamIds:["content"]}});
  const saved=Object.fromEntries(["BRAZE_WORKSPACE_FEATURE_ACCESS","WORKSPACE_AI_ENDPOINT","WORKSPACE_AI_API_KEY"].map(key=>[key,process.env[key]]));
  const originalFetch=globalThis.fetch;
  t.after(()=>{
    globalThis.fetch=originalFetch;
    for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  });
  const viewer="v".repeat(36),editor="e".repeat(36);
  const grant=(token,scopes,teams)=>({tokenHash:createHash("sha256").update(token).digest("hex"),workspaces:{[workspaceId]:scopes},teams:{[workspaceId]:teams}});
  process.env.BRAZE_WORKSPACE_FEATURE_ACCESS=JSON.stringify([grant(viewer,["messaging.view"],["content"]),grant(editor,["messaging.manage"],["content"])]);
  process.env.WORKSPACE_AI_ENDPOINT="https://workspace-ai.example.test";
  process.env.WORKSPACE_AI_API_KEY="local-fixture";
  let calls=0;
  globalThis.fetch=async (_url,init)=>{
    calls++;
    const prompt=JSON.parse(init.body).messages;
    assert.equal(prompt.at(-1).content,"A simple welcome");
    return Response.json(prompt[0].content.includes("suggestions")?{suggestions:["Welcome","Begin here"]}:{subject:"Welcome",html:"<p>Welcome!</p>"});
  };
  const body={operation:"canvas-email",canvasId:canvas.id,nodeId:"email",channel:"email",workspaceId,prompt:"A simple welcome"};
  const send=(token,patch={})=>POST(new Request("https://workspace.example.test/api/messages/assist",{
    method:"POST",headers:{Authorization:"Bearer "+token},body:JSON.stringify({...body,...patch}),
  }));
  assert.equal((await send(viewer)).status,403);
  assert.equal((await send(editor,{workspaceId:"other"})).status,403);
  assert.equal((await send(editor,{nodeId:"entry"})).status,400);
  assert.equal(calls,0);
  const result=await send(editor);
  assert.equal(result.status,200);
  assert.equal((await result.json()).subject,"Welcome");
  const variants=await send(editor,{operation:"canvas-variants",nodeId:"optimizer",component:"Subject"});
  assert.deepEqual((await variants.json()).suggestions,["Welcome","Begin here"]);
  process.env.BRAZE_WORKSPACE_FEATURE_ACCESS=JSON.stringify([grant(editor,["messaging.manage"],["elsewhere"])]);
  assert.equal((await send(editor)).status,404);
  assert.equal(calls,2);
  assert.notEqual(store.getCanvasWorkspace(canvas.id).graph.nodes[1].config.subject,"Welcome");
});

test("Agent restore creates a draft and leaves published version and test history intact", async () => {
  const route=await import("../app/api/agent-console/[id]/route.ts");
  const workspaceId="agent-history";
  const initiated=store.createResource({type:"canvas-step-agents",name:"Guide",status:"Active",data:{
    workspaceId,objective:"Help",instructions:"Original",fallbackOutput:{answer:"hello"},
  }});
  const draft=store.updateResource(initiated.id,{data:{...initiated.data,instructions:"Revised"},status:"Draft"},initiated.updatedAt);
  const context={params:Promise.resolve({id:draft.id})};
  const url="/api/agent-console/"+draft.id+"?workspaceId="+workspaceId;
  const input={expectedUpdatedAt:draft.updatedAt,versionId:initiated.data.agentVersionId};
  const tested=await route.POST(request(url,{...input,action:"test",mode:"sample",sample:{email:"private@example.com"}}),context);
  assert.equal(tested.status,200);
  assert.doesNotMatch(JSON.stringify(await tested.json()),/private@example.com/);
  assert.equal((await route.POST(request(url,{...input,action:"restore"}),context)).status,200);
  const snapshot=await (await route.GET(request(url),context)).json();
  assert.equal(snapshot.agent.status,"Draft");
  assert.equal(snapshot.agent.data.instructions,"Original");
  assert.equal(snapshot.agent.data.publishedAgentVersionId,initiated.data.agentVersionId);
  assert.equal(snapshot.versions.length,3);
  assert.equal(snapshot.runs.length,1);
  assert.equal((await route.POST(request(url,{...input,action:"restore"}),context)).status,409);
});

test("Automatic reports add matching Canvases without expanding manual or previously run reports", async () => {
  const route=await import("../app/api/reports/builder/route.ts");
  const workspaceId="dynamic-reports";
  const first=store.createCanvas({workspaceId,name:"Original",tags:["onboarding"]});
  const base={from:"2026-12-01",to:"2026-12-12",timeZone:"Asia/Shanghai",action:"run"};
  const url="/api/reports/builder?workspaceId="+workspaceId;
  const run=async config=> {
    const result=await route.POST(request(url,{...base,config}));
    assert.equal(result.status,200);
    return result.json();
  };
  const before=await run({mode:"automatic",source:"canvas",tags:["onboarding"]});
  assert.deepEqual(before.owners.map(owner=>owner.id),[first.id]);
  const second=store.createCanvas({workspaceId,name:"New arrival",tags:["onboarding"]});
  store.createCanvas({workspaceId:"another-workspace",name:"Outside",tags:["onboarding"]});
  assert.deepEqual(new Set((await run({mode:"automatic",source:"canvas",tags:["onboarding"]})).owners.map(owner=>owner.id)),
    new Set([first.id,second.id]));
  assert.deepEqual((await run({mode:"manual",source:"canvas",ownerIds:[first.id]})).owners.map(owner=>owner.id),[first.id]);
  const snapshot=store.getResource(before.downloadUrl.split("/").at(-1));
  assert.deepEqual(snapshot.data.owners.map(owner=>owner.id),[first.id]);
});

test("Report filters use actual sends, and Canvas drilldowns and CSV use the selected columns", async () => {
  const route=await import("../app/api/reports/builder/route.ts");
  const download=await import("../app/api/reports/builder/download/[id]/route.ts");
  const workspaceId="report-controls";
  const graph={nodes:[entry,node("step","message",{channel:"email",additionalChannels:[{channel:"banner"}]})],
    edges:[["entry","step"]],variants:[{id:"path-control",name:"Enrollment path",weight:100}]};
  const journey=store.createCanvas({workspaceId,name:"Welcome journey",graph,tags:["onboarding"]});
  const banner=store.upsertCampaign({id:"report-controls-banner",name:"Banner only",channel:"banner",config:{workspaceId}});
  const db=store.predictiveDatabase();
  db.prepare("INSERT INTO canvas_runs VALUES (?,?,?,?,?,?,?,?)").run("report-controls-run",journey.id,"2026-12-02",1,1,1,
    JSON.stringify(graph),JSON.stringify([{userId:"report-user",variantId:"path-control",steps:[]}]));
  const event=db.prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)");
  const facts={workspaceId,canvasRunId:"report-controls-run",variantId:"email-variation",nodeId:"step"};
  event.run("control-email-sent",journey.id,"email","report-user","sent","2026-12-02T12:00:00.000Z",JSON.stringify(facts));
  event.run("control-email-clicked",journey.id,"email","report-user","clicked","2026-12-02T12:10:00.000Z",JSON.stringify(facts));
  event.run("control-banner-sent",journey.id,"banner","report-user","sent","2026-12-02T12:15:00.000Z",JSON.stringify(facts));
  event.run("control-banner-only",banner.id,"banner","report-user","sent","2026-12-02T12:15:00.000Z",JSON.stringify({workspaceId}));
  event.run("control-preview",journey.id,"email","report-user","delivered","2026-12-05T12:00:00.000Z",JSON.stringify({...facts,attributes:{mode:"simulation"}}));
  const url="/api/reports/builder?workspaceId="+workspaceId;
  const catalog=await route.GET(request(url)).json();
  assert.equal(catalog.owners.find(row=>row.id===journey.id).lastSent,"2026-12-02T12:15:00.000Z");
  const base={action:"run",from:"2026-12-01",to:"2026-12-06",timeZone:"UTC"};
  const run=async config=>{
    const result=await route.POST(request(url,{...base,config}));
    assert.equal(result.status,200);
    return result.json();
  };
  const automatic=await run({mode:"automatic",dimension:"channel",drilldown:"date",metrics:["clicked","sent"]});
  assert.deepEqual(automatic.owners.map(owner=>owner.id),[journey.id]);
  assert.deepEqual(automatic.rows.map(row=>[row.channel,row.day,row.clicked,row.sent]),[["email","2026-12-02",1,1]]);
  assert.equal((await route.POST(request(url,{...base,config:{mode:"automatic",channels:["banner"]}}))).status,400);
  const manual={mode:"manual",source:"canvas",ownerIds:[journey.id],dimension:"owner",metrics:["clicked","sent"]};
  const byVariant=await run({...manual,drilldown:"variant"});
  assert.deepEqual(byVariant.rows.map(row=>[row.detail,row.sent]),[["Enrollment path",2]]);
  const byStep=await run(manual);
  assert.deepEqual(byStep.views.message.map(row=>row.channel).sort(),["banner","email"]);
  const id=byStep.downloadUrl.split("/").at(-1);
  const csv=await download.GET(request(byStep.downloadUrl+"?view=message"),{params:Promise.resolve({id})});
  assert.equal(csv.status,200);
  const contents=await csv.text();
  assert.match(contents.split("\n")[0],/"Clicks","Sent"\r?$/);
  assert.match(contents,/Welcome journey \/ step \/ Email/);
});

test("Shareable previews stay static and remove tracking and addresses", async () => {
  const {POST}=await import("../app/api/preview-shares/route.ts");
  const {GET}=await import("../app/api/preview-shares/[id]/route.ts");
  const workspaceId="sharing";
  const block=store.createResource({type:"content-blocks",name:"Shared block",data:{workspaceId,content:"<p>Initial block</p>"}});
  store.createResource({type:"content-blocks",name:"Published reference",status:"Published",data:{workspaceId,content:"<p>Shared nested text</p>"}});
  const make=body=>POST(request("/api/preview-shares",{workspaceId,source:"content-block",sourceId:block.id,kind:"content-block",body}));
  const nested=await make("{% renderblock 'Published reference' %}");
  assert.equal(nested.status,201);
  const nestedUrl=(await nested.json()).url;
  const nestedId=nestedUrl.split("?")[0].split("/").at(-1);
  assert.match(await (await GET(request(nestedUrl),{params:Promise.resolve({id:nestedId})})).text(),/Shared nested text/);
  assert.equal((await make("{% layout 'sample' %}")).status,422);
  const first=await make('<p>Hello {{ first_name }}</p><a href="https://example.com/?token=secret">Hello</a>private@example.com');
  assert.equal(first.status,201);
  const {url}=await first.json();
  const id=url.split("?")[0].split("/").at(-1);
  const context={params:Promise.resolve({id})};
  const rebuilt=await make("<p>Revised block</p>");
  assert.equal(rebuilt.status,201);
  assert.notEqual((await rebuilt.json()).url,url);
  const markup=await (await GET(request(url),context)).text();
  assert.match(markup,/Hello Sofia/);
  assert.doesNotMatch(markup,/private@example.com|token=secret|Revised block/);
  assert.equal((await GET(request(url.replace(/token=.*/,"token=wrong")),context)).status,404);
  store.updateResource(id,{data:{...store.getResource(id).data,expiresAt:Date.now()-1}});
  assert.equal((await GET(request(url),context)).status,404);
});

test("One-time builder schedule sends one expiring download and rechecks issuer access", async t => {
  const report=await import("../app/api/reports/builder/route.ts");
  const download=await import("../app/api/reports/builder/download/[id]/route.ts");
  const {processScheduledReports}=await import("../lib/engagement-report-store.ts");
  const {createHash}=await import("node:crypto");
  const workspaceId="scheduled-report";
  const owner=store.createCanvas({workspaceId,name:"Schedule source"});
  const token="r".repeat(36);
  const env={
    BRAZE_WORKSPACE_FEATURE_ACCESS:JSON.stringify([{tokenHash:createHash("sha256").update(token).digest("hex"),
      workspaces:{[workspaceId]:["reports.read","reports.edit","reports.schedule"]}}]),
    BRAZE_REPORT_RESEND_API_KEY:"fixture",BRAZE_REPORT_FROM_EMAIL:"qa@example.test",BRAZE_PUBLIC_URL:"https://reports.example.test",
  };
  const prior=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  const originalFetch=globalThis.fetch;
  t.after(()=>{
    globalThis.fetch=originalFetch;
    for(const [key,value] of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  });
  const requests=[];
  globalThis.fetch=async (url,init)=>{
    assert.equal(url,"https://api.resend.com/emails");
    requests.push(JSON.parse(init.body));
    return Response.json({id:"mock-report-id"});
  };
  const send=input=>report.POST(new Request("https://reports.example.test/api/reports/builder?workspaceId="+workspaceId,{
    method:"POST",headers:{Authorization:"Bearer "+token},body:JSON.stringify(input),
  }));
  const config={mode:"manual",source:"canvas",ownerIds:[owner.id]};
  const result=await send({action:"save",name:"QA schedule",from:"2026-12-01",to:"2026-12-12",timeZone:"Asia/Shanghai",config});
  assert.equal(result.status,200);
  const saved=await result.json();
  const scheduled=await send({action:"schedule",reportId:saved.id,expectedUpdatedAt:saved.updatedAt,
    schedule:{frequency:"now",recipients:["reviewer@example.test"],time:"09:00",lookbackDays:7}});
  assert.equal(scheduled.status,201);
  const due=new Date(Date.now()+2000);
  assert.equal((await processScheduledReports({at:due})).accepted,1);
  assert.equal((await processScheduledReports({at:due})).processed,0);
  assert.equal(requests.length,1);
  const url=requests[0].text.match(/https:\/\/\S+/)[0];
  const context={params:Promise.resolve({id:new URL(url).pathname.split("/").at(-1)})};
  assert.equal((await download.GET(new Request(url),context)).status,200);
  process.env.BRAZE_WORKSPACE_FEATURE_ACCESS="[]";
  assert.equal((await download.GET(new Request(url),context)).status,404);
});

test("Canvas copy checks source revision and keeps node delivery settings", async () => {
  const {POST}=await import("../app/api/canvases/[id]/independent-message/route.ts");
  const workspaceId="linked-message-copy";
  const campaign=store.upsertCampaign({id:"cmp_independent_copy",name:"Original campaign",channel:"email",schedule:"One time",
    status:"Draft",subject:"First",body:"<p>Existing body</p>",config:{workspaceId,emailEditorMode:"html",controlGroup:0}});
  const existing=node("linked","message",{channel:"email",linkedCampaignId:campaign.id,messageQuietHours:false});
  const canvas=store.createCanvas({workspaceId,name:"Convert linked message",graph:{
    nodes:[entry,existing],edges:[["entry","linked"]],
  }});
  const ctx={params:Promise.resolve({id:canvas.id})};
  const send=(action,revision)=>POST(request("/api/canvas/independent-message",{workspaceId,action,nodeId:"linked",revision}),ctx);
  const preview=await send("preview");
  assert.equal(preview.status,200);
  const {revision}=await preview.json();
  store.upsertCampaign({...campaign,subject:"Updated"});
  assert.equal((await send("copy",revision)).status,409);
  const accepted=await send("copy",(await (await send("preview")).json()).revision);
  assert.equal(accepted.status,200);
  const {config}=await accepted.json();
  assert.equal(config.linkedCampaignId,undefined);
  assert.equal(config.subject,"Updated");
  assert.equal(config.messageQuietHours,false);
  assert.equal(store.getCanvasWorkspace(canvas.id).graph.nodes[1].config.linkedCampaignId,campaign.id);
});
