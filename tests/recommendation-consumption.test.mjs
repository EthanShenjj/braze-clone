import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'recommend-consumption-')),'test.sqlite');process.env.MESSAGE_DELIVERY_ENABLED='false';
const store=await import('../lib/braze-store.ts');const svc=await import('../lib/recommendation-service.ts');
const {resolveLiquidPreview}=await import('../lib/email-editor-model.ts');const {compileSms,compilePush}=await import('../lib/channel-message-model.ts');
const {defaultCanvasWizard}=await import('../lib/canvas-wizard-model.ts');
const {defaultGlobal,defaultPage}=await import('../lib/in-app-model.ts');
const ws='recommend-consumption',at=new Date().toISOString(),userId='reco_sender',cold='reco_cold';let model;
const snippet='{% assign items = {{product_recommendation.${Top Picks}}} %}{{ items[0].name }}';
test('real ingested purchase objects publish recommendations consumed by Email, SMS and Push',async()=>{
 store.applyProfileRows([userId,cold].map(id=>({external_id:id,email:id+'@example.test',attributes:{workspaceId:ws}})));
 const catalog=store.createCatalog({name:'Message_products',data:{workspaceId:ws,fields:['name','stock'],fieldTypes:{name:'string',stock:'number'}}});
 for(const [id,name] of [['a','Book A'],['b','Book B']])store.upsertCatalogItem(catalog.id,{id,name,fields:{name,stock:10}});
 for(const productId of ['a','a','b'])store.trackProfileEvent({userId,name:'purchase',source:'purchase',createdAt:new Date(Date.parse(at)-86400000).toISOString(),productId,price:5,quantity:1,currency:'USD'});
 model=svc.createRecommendationDraft({workspaceId:ws,name:'Top Picks',data:{catalogId:catalog.id,recommendationType:'most_popular',trackingType:'purchase_object',propertyName:'product_id',plan:'pro'}});
 await svc.recommendationAction(model.id,{workspaceId:ws,action:'build',expectedUpdatedAt:model.updatedAt},at);
 const work=await svc.processRecommendationWork({workspaceId:ws,at,limit:1});assert.equal(work.results[0].state,'Succeeded',JSON.stringify(work));model=svc.getRecommendationDetail(model.id,ws);
 const profile={user_id:cold,dispatch_id:'reco-dispatch'};
 assert.equal(resolveLiquidPreview(snippet,profile,'en',store.emailWorkspaceLiquid(ws),true),'Book A');
 const variables=store.smsWorkspaceVariables(ws,profile);
 assert.equal(compileSms({channel:'sms',body:snippet,config:{channelValues:{appendStop:false,linkShortening:false}}},profile,undefined,variables).message,'Book A');
 assert.equal(compilePush({channel:'push',subject:'Discover',body:snippet,config:{}},profile,variables).platforms[0].body,'Book A');
 assert.throws(()=>resolveLiquidPreview(snippet,profile,'en',store.emailWorkspaceLiquid('elsewhere'),true),/workspace|not found|unavailable/i);
});
test('previously saved SMS recommendations render through the scoped legacy tag',()=>{
 const saved='{% catalog_selection_items "Top Picks" %}{{ items[0].name }}';
 const profile={user_id:cold};
 const draft={channel:'sms',body:saved,config:{channelValues:{appendStop:false,linkShortening:false}}};
 assert.equal(compileSms(draft,profile,undefined,store.smsWorkspaceVariables(ws,profile)).message,'Book A');
 assert.throws(()=>compileSms(draft,profile,undefined,store.smsWorkspaceVariables('elsewhere',profile)),/workspace/);
 const selection=store.upsertCatalogSelection(model.data.catalogId,{name:'Reverse',description:'',filters:[],randomSort:false,sortField:'name',sortDirection:'descending',resultLimit:1});
 const selectionTag=`{% catalog_selection_items "Message_products" "${selection.name}" %}{{ items[0].name }}`;
 assert.equal(compileSms({...draft,body:selectionTag},profile,undefined,store.smsWorkspaceVariables(ws,profile)).message,'Book B');
});
function launchRecommendationCanvas(channel,config={},name='Recommendations '+channel){
 const wizard=structuredClone(defaultCanvasWizard);
 wizard.entry.type='scheduled';wizard.entry.timing='immediate';wizard.entry.frequency='Once';
 wizard.audience.filters=[{id:'only',field:'id',operator:'equals',value:cold}];
 const graph={nodes:[{id:'entry',kind:'entry',label:'Entry',x:0,y:0},{id:'creative',kind:'message',label:'Creative',x:0,y:100,config:{channel,subject:snippet,message:snippet,...config}}],edges:[['entry','creative']]};
 const canvas=store.createCanvas({name,workspaceId:ws,wizard,graph});
 store.launchCanvasGraph(canvas.id,{at});
 return canvas.id;
}
function messageFact(canvasId,event){
 const row=store.activityLog(500).find(row=>row.campaign_id===canvasId&&row.event_type===event);
 assert.ok(row,JSON.stringify(store.activityLog(500).filter(row=>row.campaign_id===canvasId)));
 return JSON.parse(row.data_json);
}
test('actual Canvas enrollment renders published ranks in Push and IAM',()=>{
 const push=launchRecommendationCanvas('push');
 assert.equal(messageFact(push,'prepared').message.platforms[0].body,'Book A');
 const iam=launchRecommendationCanvas('iam',{iamVariants:[{id:'v1',name:'Authored',accessibilityLanguage:'en',global:{...defaultGlobal},pages:[{...defaultPage(),title:'Hello',body:snippet}],keyValuePairs:[]}]});
 assert.equal(messageFact(iam,'available').message.pages[0].body,'Book A');
});
test('queued Canvas Email retries keep sampled order across generations and configuration revisions',async t=>{
 let sampled=svc.createRecommendationDraft({workspaceId:ws,name:'Sampled Picks',data:{...model.data,recommendationType:'most_recent',sampling:true}});
 await svc.recommendationAction(sampled.id,{workspaceId:ws,action:'build',expectedUpdatedAt:sampled.updatedAt},at);
 const work=await svc.processRecommendationWork({workspaceId:ws,at,limit:1});assert.equal(work.results[0].state,'Succeeded');
 sampled=svc.getRecommendationDetail(sampled.id,ws);
 let providerCalls=0;
 t.mock.method(globalThis,'fetch',async()=>{providerCalls++;return Response.json({id:'sampled-email',status:'accepted'});});
 process.env.MESSAGE_DELIVERY_ENABLED='true';process.env.MESSAGE_DELIVERY_ENDPOINT='https://sampled-email.example.test/send';process.env.MESSAGE_DELIVERY_API_KEY='fixture';
 try{
  const sample='{% assign items = product_recommendation["Sampled Picks"] %}{{ items[0].name }} / {{ items[1].name }}';
  const canvasId=launchRecommendationCanvas('email',{subject:sample,message:sample});
  const queued=messageFact(canvasId,'queued');
  const db=store.predictiveDatabase();
  const dispatch=queued.frequencyDispatchId;
  const readSample=()=>db.prepare('SELECT generation_id FROM recommendation_samples WHERE model_id=? AND dispatch_id=?').get(sampled.id,dispatch);
  assert.equal(readSample()?.generation_id,sampled.generationId);
  process.env.MESSAGE_DELIVERY_ENABLED='false';
  assert.equal((await store.processCanvasRuntime(at)).delivery.results[0].status,'Configuration required');
  await svc.recommendationAction(sampled.id,{workspaceId:ws,action:'refresh',expectedUpdatedAt:sampled.updatedAt},at);
  assert.equal((await svc.processRecommendationWork({workspaceId:ws,at,limit:1})).results[0].state,'Succeeded');
  const refreshed=svc.getRecommendationDetail(sampled.id,ws);
  assert.equal(refreshed.versionId,sampled.versionId);
  assert.notEqual(refreshed.generationId,sampled.generationId);
  const revised=svc.updateRecommendationDraft(sampled.id,{workspaceId:ws,expectedUpdatedAt:refreshed.updatedAt,data:{recommendationType:'trending',sampling:false}});
  await svc.recommendationAction(sampled.id,{workspaceId:ws,action:'build',expectedUpdatedAt:revised.updatedAt},at);
  assert.equal((await svc.processRecommendationWork({workspaceId:ws,at,limit:1})).results[0].state,'Succeeded');
  const rebuilt=svc.getRecommendationDetail(sampled.id,ws);
  assert.notEqual(rebuilt.versionId,sampled.versionId);
  const {resolveRecommendationItems}=await import('../lib/recommendation-store.ts');
  const resolution=(options={})=>resolveRecommendationItems(db,ws,sampled.id,cold,{dispatchId:dispatch,...options});
  const saved=db.prepare('SELECT items_json FROM recommendation_sample_items WHERE model_id=? AND dispatch_id=?').get(sampled.id,dispatch);
  const selectedIds=JSON.parse(saved.items_json);
  assert.equal(selectedIds.length,2);
  assert.deepEqual(resolution({limit:1}).items.map(item=>item.id),selectedIds.slice(0,1));
  assert.deepEqual(resolution().items.map(item=>item.id),selectedIds);
  assert.equal(resolution().metadata.versionId,sampled.versionId);
  assert.deepEqual(resolution({mode:'preview'}).items,[]);
  process.env.MESSAGE_DELIVERY_ENABLED='true';
  assert.equal((await store.processCanvasRuntime(at)).delivery.results[0].status,'accepted');
  assert.equal(messageFact(canvasId,'accepted').message.subject,queued.message.subject);
  assert.equal(readSample()?.generation_id,sampled.generationId);
  assert.equal(db.prepare('SELECT count(*) n FROM recommendation_samples WHERE model_id=?').get(sampled.id).n,1);
  assert.equal(providerCalls,1);
  const resampled=svc.updateRecommendationDraft(sampled.id,{workspaceId:ws,expectedUpdatedAt:rebuilt.updatedAt,data:{recommendationType:'most_recent',sampling:true}});
  await svc.recommendationAction(sampled.id,{workspaceId:ws,action:'build',expectedUpdatedAt:resampled.updatedAt},at);
  assert.equal((await svc.processRecommendationWork({workspaceId:ws,at,limit:1})).results[0].state,'Succeeded');
  const blockedCanvas=launchRecommendationCanvas('email',{subject:sample,message:sample},'Unavailable original recommendation');
  const blockedDispatch=messageFact(blockedCanvas,'queued').frequencyDispatchId;
  const ids=JSON.parse(db.prepare('SELECT items_json FROM recommendation_sample_items WHERE model_id=? AND dispatch_id=?').get(sampled.id,blockedDispatch).items_json);
  store.removeCatalogItem(model.data.catalogId,ids[0]);
  try{
   const blocked=(await store.processCanvasRuntime(at)).delivery.results[0];
   assert.equal(blocked.status,'Failed');
   assert.match(blocked.error,/originally selected recommendation item is no longer eligible/i);
   assert.equal(providerCalls,1);
  }finally{
   const name=ids[0]==='a'?'Book A':'Book B';
   store.upsertCatalogItem(model.data.catalogId,{id:ids[0],name,fields:{name,stock:10}});
  }
  db.prepare('INSERT INTO recommendation_samples VALUES(?,?,?,?,?,?,?)').run(ws,sampled.id,cold,'legacy-seed-only','seed',sampled.generationId,sampled.versionId);
  assert.throws(()=>resolution({dispatchId:'legacy-seed-only'}),/original recommendation selection could not be verified/);
  resolution({dispatchId:'preview-only',mode:'preview'});
  assert.equal(db.prepare('SELECT 1 FROM recommendation_samples WHERE dispatch_id=?').get('preview-only'),undefined);
  const replacement=store.createCatalog({name:'Replacement_products',data:{workspaceId:ws,fields:['name','stock'],fieldTypes:{name:'string',stock:'number'}}});
  for(const [id,name] of [['a','Other A'],['b','Other B']])store.upsertCatalogItem(replacement.id,{id,name,fields:{name,stock:10}});
  const republished=svc.getRecommendationDetail(sampled.id,ws);
  const moved=svc.updateRecommendationDraft(sampled.id,{workspaceId:ws,expectedUpdatedAt:republished.updatedAt,data:{catalogId:replacement.id}});
  await svc.recommendationAction(sampled.id,{workspaceId:ws,action:'build',expectedUpdatedAt:moved.updatedAt},at);
  assert.equal((await svc.processRecommendationWork({workspaceId:ws,at,limit:1})).results[0].state,'Succeeded');
  assert.throws(()=>resolution(),/originally selected recommendation item is no longer eligible/i);
 }finally{process.env.MESSAGE_DELIVERY_ENABLED='false';delete process.env.MESSAGE_DELIVERY_ENDPOINT;delete process.env.MESSAGE_DELIVERY_API_KEY;}
});
test('archived referenced recommendations stop a message; unreferenced models leave ordinary messages usable',async()=>{
 await svc.recommendationAction(model.id,{workspaceId:ws,action:'archive',expectedUpdatedAt:model.updatedAt});
 assert.equal(resolveLiquidPreview('Ordinary message',{user_id:userId},'en',store.emailWorkspaceLiquid(ws),true),'Ordinary message');
 assert.throws(()=>resolveLiquidPreview(snippet,{user_id:userId},'en',store.emailWorkspaceLiquid(ws),true),/active|archived|unavailable/i);
});
