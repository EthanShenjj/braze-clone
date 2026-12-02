import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'decision-policy-')),'test.db');
process.env.MESSAGE_DELIVERY_ENABLED='false';
import {createHash} from 'node:crypto';
const svc=await import('../lib/decisioning-service.ts'),native=await import('../lib/braze-store.ts'),models=await import('../lib/decisioning-model.ts'),policy=await import('../lib/decisioning-engine.ts');
const db=native.predictiveDatabase(),base='2026-05-03T10:00:00.000Z';
let serial=0;
const iso=()=>new Date().toISOString(),hashOwner=d=>'cmp_ai_'+createHash('sha256').update(JSON.stringify([d.agentId,d.action])).digest('hex').slice(0,24);
function fixture(t,configure=()=>{},count=1){
 t.mock.timers.enable({apis:['Date'],now:Date.parse(base)});
 const ws='review-'+(++serial),segment=native.createResource({type:'segments',name:'Audience',status:'Active',data:{workspaceId:ws,filters:[]}}),ids=[];
 for(let i=0;i<count;i++){const id=ws+'-user-'+i;ids.push(id);native.applyProfileRows([{external_id:id,email:id+'@example.test',attributes:{workspaceId:ws}}]);}
 const c=models.defaultDecisioningConfig('pro');Object.assign(c,{segmentId:segment.id,repeatDays:0,randomPercent:5});Object.assign(c.schedule,{hours:[10],quietStart:'00:00',quietEnd:'00:00'});Object.assign(c.objective,{type:'click',horizonDays:1});
 Object.assign(c.actions[0],{subject:'Hello',body:'Read the content',sendHour:10});configure(c);
 const draft=svc.createDecisioningDraft({workspaceId:ws,name:'Review test',data:{config:c}});
 const v=svc.promoteDecisioning(draft.id,{workspaceId:ws,expectedUpdatedAt:draft.updatedAt});const a=svc.decisioningAction(draft.id,{workspaceId:ws,expectedUpdatedAt:v.updatedAt,action:'launch'});
 return {ws,ids,a,c,run:(dispatch,limit=250)=>svc.processDecisioningWork({workspaceId:ws,agentId:a.id,dispatch,limit}),advance:date=>t.mock.timers.setTime(Date.parse(date))};
}
function fact(d,id,type,extra={},owner=hashOwner(d)){
 db.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(d.dispatchId+id,owner,d.action.channel,d.userId,type,iso(),JSON.stringify({workspaceId:d.workspaceId,runtimeDispatchId:d.dispatchId,decisioning:{agentId:d.agentId,decisionId:d.decisionId,dispatchId:d.dispatchId},...extra}));
}
function token(d,alias,url){return native.createResource({type:'email-tracking-token',name:alias,data:{workspaceId:d.workspaceId,userId:d.userId,campaignId:hashOwner(d),runtimeDispatchId:d.dispatchId,decisioning:{agentId:d.agentId,decisionId:d.decisionId,dispatchId:d.dispatchId},url,alias,expiresAt:Date.now()+86400000}}).id;}
const ok=async d=>{fact(d,'accepted','accepted');return{accepted:true,status:'accepted'};};
test('no-send retains a fixed zero baseline after repeated positive low-rate send observations',t=>{
 const f=fixture(t,c=>c.actions.push({...c.actions[0],channel:'none',id:'hold'}),10);
 const user=f.ids.find(u=>policy.cohortFor(f.a.comparisonEpoch,u,5)==='AI');
 let p=svc.previewDecisioning(f.a.id,{workspaceId:f.ws,userId:user}),arm=policy.newArm(p.candidates[0].x.length);
 for(let i=1;i<=160;i++){
  arm=policy.updateArm(arm,p.candidates[0].x,Number(i%20===0));
  db.prepare('INSERT INTO decisioning_policies VALUES(?,?,?,?,?,?,?)').run(f.a.versionId,f.ws,f.a.id,f.c.actions[0].id,i,JSON.stringify(arm),iso());
  if(i%20===0){p=svc.previewDecisioning(f.a.id,{workspaceId:f.ws,userId:user});assert.equal(p.candidates[1].score,0);assert.ok(p.candidates[0].probability>.94);
   const weights=p.candidates.map(candidate=>candidate.probability);
   assert.equal(Array.from({length:100},(_,j)=>policy.choose(weights,(j+.5)/100)).filter(choice=>choice===0).length,95);}
 }
});
test('foreign campaign acceptance cannot authorize manual rewards or automatic learning',async t=>{
 const f=fixture(t);let input;
 await f.run(async d=>{input=d;fact(d,'bad','accepted',{},'other-owner');fact(d,'bad-click','clicked',{},'other-owner');return {accepted:true,status:'accepted'};});
 const feedback=()=>svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:input.dispatchId,eventId:input.dispatchId+'bad-click'});
 const {dispatchDecision}=await import('../lib/decisioning-dispatch.ts');
 const rejected=await dispatchDecision({...input,dispatchId:'bad-owner-adapter',expectedCampaignId:'other-owner'});assert.equal(rejected.accepted,false);assert.match(rejected.reason,/owner/);
 assert.equal(db.prepare('SELECT expected_campaign_id FROM decisioning_decisions WHERE id=?').get(input.decisionId).expected_campaign_id,hashOwner(input));
 assert.throws(feedback,/event|dispatch/i);assert.equal(svc.getDecisioningDetail(f.a.id,f.ws).decisionLog[0].exposedAt,null);
 f.advance('2026-05-05T10:00:00Z');svc.processDecisioningLearning({workspaceId:f.ws});assert.equal(svc.getDecisioningDetail(f.a.id,f.ws).report.policyUpdates,0);
});
test('external email clicks need their tracking token',async t=>{
 const f=fixture(t);let input;await f.run(async d=>{input=d;return ok(d);});
 fact(input,'naked','clicked',{external:true,attributes:{alias:'buy'}});
 assert.throws(()=>svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:input.dispatchId,eventId:input.dispatchId+'naked'}),/event/);
});
test('authored unsubscribe links do not erase delivery or a verified CTA and unsubscribe clicks do not train',async t=>{
 const f=fixture(t);let input;await f.run(async d=>{input=d;fact(d,'ok','accepted',{message:{cta:{url:'https://example.test/cart'},footer:{url:'https://example.test/unsubscribe'}}});return {accepted:true,status:'accepted'};});
 for(const [id,url] of [['CTA','https://example.test/cart'],['prefs','https://example.test/unsubscribe']])fact(input,id,'clicked',{external:true,attributes:{alias:id,trackingTokenId:token(input,id,url)}});
 const submit=id=>svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:input.dispatchId,eventId:input.dispatchId+id});
 assert.equal(submit('CTA').recorded,true);assert.throws(()=>submit('prefs'),/event/);
 assert.throws(()=>svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:input.dispatchId,eventId:input.dispatchId+'CTA',reward:500}),/verified events/);
});
test('successive daily sends honor the exact partial-hour repeat, frequency and action activation boundaries',async t=>{
 const f=fixture(t,c=>{c.repeatDays=1;c.actions[0].activeFrom='2026-05-03T10:40:00.000Z';});
 const sends=[];const dispatch=async d=>{sends.push(iso());return ok(d);};
 for(const at of ['2026-05-03T10:00:00Z','2026-05-03T10:39:59Z','2026-05-03T10:40:00Z','2026-05-04T10:00:00Z','2026-05-04T10:39:59Z','2026-05-04T10:40:00Z']){f.advance(at);await f.run(dispatch,1);}
 assert.deepEqual(sends,['2026-05-03T10:40:00.000Z','2026-05-04T10:40:00.000Z']);
});
test('fair planning cursor advances past an ineligible prefix across hour changes at limit one',async t=>{
 const f=fixture(t,c=>{c.schedule.hours=[18];c.actions[0].sendHour=18;},5);
 for(const id of f.ids.slice(0,-1))native.setUserEmailSubscriptionStatus(id,'unsubscribed');
 for(let hour=10;hour<=14;hour++){f.advance('2026-05-03T'+hour+':00:00Z');await f.run(ok,1);}
 const d=svc.getDecisioningDetail(f.a.id,f.ws).decisionLog;assert.equal(d.length,1);assert.equal(d[0].userId,f.ids.at(-1));
});
test('IAM click evidence must identify the same SDK message, channel, user, decision and dispatch',async t=>{
 const f=fixture(t,c=>{c.actions[0].channel='iam';});await f.run(undefined);
 const d=svc.getDecisioningDetail(f.a.id,f.ws).decisionLog[0],message=native.listResources('sdk-messages').find(r=>r.data.runtimeDispatchId===d.dispatchId);
 native.sdkMessageReceipt(d.userId,message.id,'impression');
 const input={workspaceId:f.ws,agentId:f.a.id,userId:d.userId,dispatchId:d.dispatchId,decisionId:d.id,action:f.c.actions[0]};
 fact(input,'naked','clicked',{sdkEvent:'clicked'});fact(input,'wrong','clicked',{sdkEvent:'clicked',sdkMessageId:'other-message'});
 for(const id of ['naked','wrong'])assert.throws(()=>svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:d.dispatchId,eventId:d.dispatchId+id}),/event/);
});
for(const [guard,days] of [['repeat',2],['action frequency',3]]){
 test(guard+' defers until its own boundary measured from actual exposure',async t=>{
  const f=fixture(t,c=>{if(guard==='repeat')c.repeatDays=days;else c.actions[0].frequencyDays=days;});
  const sends=[];const dispatch=async d=>{sends.push(iso());return ok(d);};
  f.advance('2026-05-03T10:46:00Z');await f.run(dispatch,1);
  for(let day=4;day<=3+days;day++){
   for(const min of ['00','45','46']){f.advance('2026-05-0'+day+'T10:'+min+':00Z');await f.run(dispatch,1);}
  }
  assert.deepEqual(sends,['2026-05-03T10:46:00.000Z','2026-05-0'+(3+days)+'T10:46:00.000Z']);
 });
}
test('reserved action survives a new workspace quiet window with its original identity and propensity',async t=>{
 const f=fixture(t,c=>c.actions.push({...c.actions[0],id:'second',name:'Second'}));f.advance('2026-05-03T09:55:00Z');
 const sends=[];const dispatch=async d=>{sends.push(d);return ok(d);};
 await f.run(dispatch);const before=svc.getDecisioningDetail(f.a.id,f.ws).decisionLog[0];assert.equal(before.dueAt,base);assert.equal(sends.length,0);
 native.saveCanvasWorkspaceQuietHours(f.ws,{start:'09:55',end:'10:20',updatedAt:null});
 f.advance(base);await f.run(dispatch);const pending=svc.getDecisioningDetail(f.a.id,f.ws).decisionLog[0];assert.equal(pending.status,'scheduled');assert.equal(pending.dueAt,'2026-05-03T10:20:00.000Z');
 for(const key of ['id','dispatchId','actionId','probability','policyVersion','configVersion'])assert.equal(pending[key],before[key]);
 assert.equal(sends.length,0);f.advance('2026-05-03T10:19:59Z');await f.run(dispatch);assert.equal(sends.length,0);
 f.advance('2026-05-03T10:20:00Z');await f.run(dispatch);await f.run(dispatch);
 assert.equal(sends.length,1);assert.equal(sends[0].decisionId,before.id);
});
test('nested machine and seed provenance never trains a Pro business reward including fields named message',async t=>{
 const f=fixture(t,c=>{c.objective={type:'numeric',eventName:'order',property:'value',currency:'USD',horizonDays:1};});let d;
 await f.run(async input=>{d=input;return ok(input);});
 for(const [k,metadata] of [['machine',{is_machine_click:true}],['seed',{audit:[{message:{isSeed:true}}]}],['valid',{message:{firstParty:true}}]]){
  const r=native.createResource({type:'user-events',name:'order',data:{workspaceId:f.ws,userId:d.userId,createdAt:iso(),properties:{runtimeDispatchId:d.dispatchId,value:k==='valid'?2:100,metadata}}});
  const submit=()=>svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:d.dispatchId,eventId:r.id});
  if(k==='valid')assert.equal(submit().recorded,true);else assert.throws(submit,/event/);
 }
 f.advance('2026-05-05T10:00:00Z');svc.processDecisioningLearning({workspaceId:f.ws});assert.equal(svc.getDecisioningDetail(f.a.id,f.ws).decisionLog[0].reward,2);
});
test('native tracking recognizes local subscription routes and unsubscribe actions even with neutral aliases',async t=>{
 const f=fixture(t);let d;
 await f.run(async input=>{d=input;native.upsertCampaign({id:hashOwner(d),name:'Scoped fixture',status:'Draft',channel:'email',config:{workspaceId:f.ws}});return ok(input);});
 const sub=native.createResource({type:'email-subscription-token',name:'Preference',data:{workspaceId:f.ws,userId:d.userId,campaignId:hashOwner(d),runtimeDispatchId:d.dispatchId,decisioning:{agentId:d.agentId,decisionId:d.decisionId},expiresAt:Date.now()+86400000,action:'unsubscribe'}});
 const localUrl=native.messagePublicOrigin()+'/email/subscription/'+sub.id,confirmation=await import('../app/email/subscription/[token]/route.ts'),tracking=await import('../app/api/email-tracking/[token]/route.ts');
 const page=await confirmation.GET(new Request(localUrl),{params:Promise.resolve({token:sub.id})});assert.match(await page.text(),/Confirm unsubscribe/);
 for(const [key,url,action] of [['cta','https://example.test/offer',null],['local',localUrl,null],['semantic','https://example.test/manage','unsubscribe']]){
  const id=token(d,key,url);if(action){const resource=native.getResource(id);native.updateResource(id,{data:{...resource.data,action}});}
  const response=await tracking.GET(new Request('http://localhost/api/email-tracking/'+id,{headers:{'User-Agent':'Mozilla/5.0'}}),{params:Promise.resolve({token:id})});assert.equal(response.headers.get('Location'),url);
  const row=db.prepare("SELECT id FROM message_events WHERE json_extract(data_json,'$.attributes.trackingTokenId')=?").get(id);assert.ok(row);
  const submit=()=>svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:d.dispatchId,eventId:row.id});
  if(key==='cta')assert.equal(submit().recorded,true);else assert.throws(submit,/event/);
 }
});
for(const destination of ['native opt-in','external newsletter signup']){
 test(destination+' at a subscription path remains a genuine tracked CTA',async t=>{
  const f=fixture(t);let d;await f.run(async input=>{d=input;return ok(input);});
  const campaign=native.upsertCampaign({id:hashOwner(d),name:'Subscription attribution',status:'Draft',channel:'email',subject:'News',body:'News',config:{workspaceId:f.ws,runtimeDispatchId:d.dispatchId,decisioning:{agentId:d.agentId,decisionId:d.decisionId,dispatchId:d.dispatchId}}});
  native.prepareEmailMessage(campaign,d.userId,'campaign',{dispatch_id:d.dispatchId});
  const optIn=native.listResources('email-subscription-token').find(r=>r.data.userId===d.userId&&r.data.action==='optIn');
  const optOut=native.listResources('email-subscription-token').find(r=>r.data.userId===d.userId&&r.data.action==='unsubscribe');assert.ok(optIn&&optOut);
  const urls=destination==='native opt-in'?[native.messagePublicOrigin()+'/email/subscription/'+optIn.id]:['https://newsletter.example.test/email/subscription/join','https://newsletter.example.test/email/subscription/'+optOut.id];
  for(const [index,url] of urls.entries()){
   const id=token(d,'news-'+index,url),tracking=await import('../app/api/email-tracking/[token]/route.ts');
   const click=await tracking.GET(new Request('http://localhost/api/email-tracking/'+id,{headers:{'User-Agent':'Mozilla/5.0'}}),{params:Promise.resolve({token:id})});assert.equal(click.headers.get('Location'),url);
   const row=db.prepare("SELECT id FROM message_events WHERE json_extract(data_json,'$.attributes.trackingTokenId')=?").get(id);
   assert.ok(svc.decisioningFeedback(f.a.id,{workspaceId:f.ws,dispatchId:d.dispatchId,eventId:row.id}).recorded);
  }
 });
}
test('unscored prediction values stay null while a scored zero satisfies numeric eligibility',t=>{
 const f=fixture(t,c=>{
  db.prepare("INSERT INTO predictive_models(id,workspace_id,name,description,mode,status,definition_json,created_at,updated_at,generation_id) VALUES (?,?,?,'','full','Active','{}',?,?,?)").run('prediction-zero', 'review-'+serial,'Predictive fixture',iso(),iso(),'generation-zero');
  c.features=[{key:'risk',source:'prediction',path:'',predictionId:'prediction-zero',defaultValue:0}];
  c.actions[0].eligibility={featureKey:'risk',operator:'lte',value:0};
 },2);
 db.prepare('INSERT INTO predictive_scores VALUES (?,?,?,?,?,?,?,?,?)').run('prediction-zero',f.ws,'generation-zero',f.ids[1],0,0,'low','version-zero',iso());
 const absent=svc.previewDecisioning(f.a.id,{workspaceId:f.ws,userId:f.ids[0]});
 const scored=svc.previewDecisioning(f.a.id,{workspaceId:f.ws,userId:f.ids[1]});
 assert.equal(absent.context.custom.risk,null);
 assert.equal(scored.context.custom.risk,0);
 assert.match(absent.candidates[0].reasons.join(' '),/eligibility rule/);
 assert.deepEqual(scored.candidates[0].reasons,[]);
 assert.equal(absent.candidates[0].x.at(-1),scored.candidates[0].x.at(-1));
});

test('Pro rejects catalog and item provenance at promotion and rechecks configured inventory at dispatch',async t=>{
 let catalogId;
 const f=fixture(t,c=>{
  const ws='review-'+serial;
  const catalog=native.createCatalog({name:'Stock_fixtures',data:{workspaceId:ws,fields:['units','demo'],fieldTypes:{units:'number',demo:'boolean'},settings:{inventoryField:'units'}}});
  catalogId=catalog.id;
  native.upsertCatalogItem(catalogId,{id:'stock-item',name:'Inventory item',fields:{units:2}});
  c.schedule.hours=[11];Object.assign(c.actions[0],{sendHour:11,itemId:catalogId+':stock-item'});
 });
 const updateItems=fields=>native.upsertCatalogItem(catalogId,{id:'stock-item',name:'Inventory item',fields});
 const setDemo=value=>db.prepare("UPDATE resources SET data_json=json_set(data_json,'$.demo',?) WHERE id=?").run(value,catalogId);
 const promote=()=>{
  const draft=svc.createDecisioningDraft({workspaceId:f.ws,name:'Catalog promotion fixture',data:{config:f.c}});
  return svc.promoteDecisioning(draft.id,{workspaceId:f.ws,expectedUpdatedAt:draft.updatedAt});
 };
 for(const fields of [{units:0},{units:2,demo:true}]){
  updateItems(fields);assert.throws(promote,/available item/);
 }
 updateItems({units:2});setDemo(1);assert.throws(promote,/available item/);setDemo(0);
 assert.equal((await f.run(ok)).planned,1);
 updateItems({units:0});f.advance('2026-05-03T11:00:00Z');
 let calls=0;const result=await f.run(async d=>{calls++;return ok(d);});
 assert.equal(calls,0);assert.equal(result.results[0].state,'skipped');
 assert.match(svc.getDecisioningDetail(f.a.id,f.ws).decisionLog[0].reason,/catalog item unavailable/i);
});

test('backlogged agents alternate dispatch turns under the global cap with a fixed clock',async t=>{
 const f=fixture(t,c=>{c.schedule.hours=[11];c.actions[0].sendHour=11;},8);
 const draft=svc.createDecisioningDraft({workspaceId:f.ws,name:'Second backlogged agent',data:{config:f.c}});
 const promoted=svc.promoteDecisioning(draft.id,{workspaceId:f.ws,expectedUpdatedAt:draft.updatedAt});
 const second=svc.decisioningAction(draft.id,{workspaceId:f.ws,expectedUpdatedAt:promoted.updatedAt,action:'launch'});
 const sent=[];
 const dispatch=async d=>{sent.push(d.agentId);return ok(d);};
 const run=(limit,agentId)=>svc.processDecisioningWork({workspaceId:f.ws,limit,dispatch,agentId});
 assert.equal((await run(8,f.a.id)).planned,8);
 assert.equal((await run(8,second.id)).planned,8);
 f.advance('2026-05-03T11:00:00Z');
 assert.equal((await run(2)).processed,2);
 assert.deepEqual(new Set(sent),new Set([f.a.id,second.id]));
 for(let i=0;i<4;i++)assert.equal((await run(1)).processed,1);
 assert.deepEqual(sent,[...sent.slice(0,2),...sent.slice(0,2),...sent.slice(0,2)]);
 assert.equal((await run(1,second.id)).processed,1);
 assert.equal(sent.at(-1),second.id);
});
