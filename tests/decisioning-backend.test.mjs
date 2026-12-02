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
const policy=await import('../lib/decisioning-engine.ts');
const {decisioningCampaignId}=await import('../lib/decisioning-dispatch.ts');
// Age persisted fixture facts to cross an attribution window without advancing the production clock.
function ageDispatch(dispatchId,days){
 const mod='-'+days+' days';
 db.prepare("UPDATE decisioning_decisions SET created_at=strftime('%Y-%m-%dT%H:%M:%fZ',created_at,?),due_at=strftime('%Y-%m-%dT%H:%M:%fZ',due_at,?),exposed_at=strftime('%Y-%m-%dT%H:%M:%fZ',exposed_at,?),mature_at=strftime('%Y-%m-%dT%H:%M:%fZ',mature_at,?) WHERE dispatch_id=?").run(mod,mod,mod,mod,dispatchId);
 db.prepare("UPDATE message_events SET created_at=strftime('%Y-%m-%dT%H:%M:%fZ',created_at,?) WHERE COALESCE(json_extract(data_json,'$.runtimeDispatchId'),json_extract(data_json,'$.attributes.runtimeDispatchId'))=?").run(mod,dispatchId);
 db.prepare("UPDATE decisioning_rewards SET occurred_at=strftime('%Y-%m-%dT%H:%M:%fZ',occurred_at,?) WHERE decision_id=(SELECT id FROM decisioning_decisions WHERE dispatch_id=?)").run(mod,dispatchId);
 db.prepare("UPDATE resources SET data_json=json_set(data_json,'$.createdAt',strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(data_json,'$.createdAt'),?)) WHERE type='user-events' AND json_extract(data_json,'$.properties.runtimeDispatchId')=?").run(mod,dispatchId);
}
test('LinUCB learns opposite contextual preferences and preserves exact probability including ties',()=>{
 let state=policy.newArm(2),other=policy.newArm(2);
 assert.deepEqual(policy.probabilities([1,1,1],'AI'),[1/3,1/3,1/3]);
 const probabilities=policy.probabilities([2,2,1],'AI');assert.ok(Math.abs(probabilities[0]-(.45+.1/3))<1e-12);assert.equal(probabilities[2],.1/3);
 for(let i=0;i<100;i++)for(const x of [-1,1]){state=policy.updateArm(state,[1,x],Number(x===1));other=policy.updateArm(other,[1,x],Number(x===-1));}
 state=policy.readArm(JSON.stringify(state),2);
 assert.ok(policy.scoreArm(state,[1,1])>policy.scoreArm(other,[1,1]));assert.ok(policy.scoreArm(state,[1,-1])<policy.scoreArm(other,[1,-1]));
 assert.throws(()=>policy.readArm('{"n":1,"inverse":[[-1,0],[0,1]],"b":[1,2]}',2));
});
const svc=await import('../lib/decisioning-service.ts'),store=await import('../lib/decisioning-store.ts'),model=await import('../lib/decisioning-model.ts');
const {predictiveDatabase}=await import('../lib/braze-store.ts');
const db=predictiveDatabase(),ws='policy-test',now=new Date().toISOString(),hour=new Date().getUTCHours();
store.initializeDecisioning(db);
function resource(id,type,data,workspaceId=ws,name=id){db.prepare('INSERT INTO resources VALUES(?,?,?,?,?,?,?)').run(id,type,name,'Active','',now,JSON.stringify({workspaceId,...data}));}
resource('seg','segments',{audienceGroups:[]});
for(const [id,attrs] of [['person',{}],['unsub',{}],['fake',{test:true}],['other',{workspaceId:'elsewhere'}]])db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json,email_subscription_status) VALUES(?,?,?,?,?,?,?,?,?)').run(id,id+'@example.test','','','',1,1,JSON.stringify({workspaceId:ws,...attrs}),id==='unsub'?'unsubscribed':'subscribed');
const config=model.defaultDecisioningConfig();config.segmentId='seg';config.schedule.hours=[hour];config.schedule.quietStart=config.schedule.quietEnd='00:00';Object.assign(config.actions[0],{subject:'Authored',body:'Content',sendHour:hour});
function create(configOverride=config){return svc.createDecisioningDraft({workspaceId:ws,name:'Agent',data:{config:configOverride}});}
function live(cfg=config){const draft=create(cfg),published=svc.promoteDecisioning(draft.id,{workspaceId:ws,expectedUpdatedAt:draft.updatedAt});return svc.decisioningAction(draft.id,{workspaceId:ws,expectedUpdatedAt:published.updatedAt,action:'launch'});}
test('publication, optimistic revision, migration, scoped enrollments and stable epochs',()=>{
 resource('legacy','ai-decisioning',{foo:123});store.initializeDecisioning(db);
 const old=svc.getDecisioningDetail('legacy',ws);assert.equal(old.status,'Draft');assert.equal(old.data.legacyConfiguration.foo,123);
 const agent=live();assert.throws(()=>svc.promoteDecisioning(agent.id,{workspaceId:ws,expectedUpdatedAt:'stale'}),/changed/i);
 assert.throws(()=>svc.getDecisioningDetail(agent.id,'elsewhere'),/not found/i);
 assert.equal(store.enrollDecisioningMember(db,ws,agent.id,'person','canvas-entry',now).enrolled,true);
 assert.equal(store.enrollDecisioningMember(db,ws,agent.id,'person','canvas-entry',now).enrolled,false);
 assert.throws(()=>store.enrollDecisioningMember(db,ws,agent.id,'other','canvas-entry',now),/user/i);
 const next=svc.saveDecisioningDraft(agent.id,{workspaceId:ws,name:'Edited',data:{config:{...config,randomPercent:25}},expectedUpdatedAt:agent.updatedAt});
 assert.equal(next.comparisonEpoch,agent.comparisonEpoch);assert.equal(svc.getDecisioningDetail(agent.id,ws).liveConfig.randomPercent,20);
 const pub=svc.promoteDecisioning(agent.id,{workspaceId:ws,expectedUpdatedAt:next.updatedAt});assert.notEqual(pub.comparisonEpoch,agent.comparisonEpoch);
});
test('daily denominator includes unreachable audience, feedback needs native facts and maturity, idempotent learning',async()=>{
 const agent=live();let sent;
 const dispatch=async d=>{sent=d;db.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(d.dispatchId+'ok',d.expectedCampaignId,'email',d.userId,'accepted',d.at,JSON.stringify({workspaceId:ws,runtimeDispatchId:d.dispatchId,decisioning:{agentId:d.agentId,decisionId:d.decisionId}}));return{status:'accepted',accepted:true,messageEventId:d.dispatchId+'ok'};};
 await svc.processDecisioningWork({workspaceId:ws,agentId:agent.id,limit:8,dispatch});assert.equal(sent.userId,'person');
 const facts={workspaceId:ws,attributes:{runtimeDispatchId:sent.dispatchId,decisioning:{decisionId:sent.decisionId,agentId:agent.id}}};
 for(const [id,attrs] of [['bot',{isBot:true}],['unsub-click',{alias:'unsubscribe'}],['test',{test:true}],['real',{}]])db.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(id,sent.expectedCampaignId,'email','person','clicked',new Date().toISOString(),JSON.stringify({...facts,attributes:{...facts.attributes,...attrs}}));
 assert.throws(()=>svc.decisioningFeedback(agent.id,{workspaceId:ws,eventId:'made-up',dispatchId:sent.dispatchId}),/event/i);
 await svc.processDecisioningLearning({workspaceId:ws});let detail=svc.getDecisioningDetail(agent.id,ws);assert.equal(detail.decisionLog[0].reward,null);
 await svc.processDecisioningLearning({workspaceId:ws,at:new Date(Date.now()+86401000).toISOString()});assert.equal(svc.getDecisioningDetail(agent.id,ws).decisionLog[0].reward,null);
 ageDispatch(sent.dispatchId,2);await svc.processDecisioningLearning({workspaceId:ws});await svc.processDecisioningLearning({workspaceId:ws});
 detail=svc.getDecisioningDetail(agent.id,ws);assert.equal(detail.decisionLog.find(x=>x.id===sent.decisionId).reward,1);
 assert.equal(detail.report.cohorts.AI.audience+detail.report.cohorts.Random.audience,2);const {AI,Random}=detail.report.cohorts;assert.equal(detail.report.uplift,Random.rate>0&&AI.rate!==null?(AI.rate-Random.rate)/Random.rate:null);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM decisioning_rewards WHERE decision_id=?').get(sent.decisionId).n,1);
});
test('Pro features use scoped numeric sources and batch imports are atomic; objective accepts only aligned currency and dispatch facts',async()=>{
 const c=structuredClone(config);c.tier='pro';c.objective={type:'revenue',eventName:'purchase',property:'amount',currency:'USD',horizonDays:7};
 c.features=[{key:'lifetime',source:'attribute',path:'lifetime',predictionId:'',defaultValue:4},{key:'affinity',source:'batch',path:'affinity',predictionId:'',defaultValue:0}];
 const agent=live(c);assert.deepEqual(svc.decisioningFeatures(agent.id,{workspaceId:ws,csv:'userId,affinity\nperson,2.4'}),{rows:1,values:1});
 assert.throws(()=>svc.decisioningFeatures(agent.id,{workspaceId:ws,rows:[{userId:'person',values:{affinity:9}},{userId:'other',values:{affinity:10}}]}),/user/i);
 assert.deepEqual(svc.previewDecisioning(agent.id,{workspaceId:ws,userId:'person'}).context.custom,{lifetime:4,affinity:2.4});
 let sent;
 await svc.processDecisioningWork({workspaceId:ws,agentId:agent.id,limit:8,dispatch:async d=>{sent=d;db.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(d.dispatchId+'ok',d.expectedCampaignId,'email',d.userId,'accepted',d.at,JSON.stringify({workspaceId:ws,runtimeDispatchId:d.dispatchId,decisioning:{agentId:agent.id,decisionId:d.decisionId}}));return {status:'accepted',accepted:true};}});
 for(const [id,p] of [['usd',{amount:12,currency:'USD'}],['eur',{amount:100,currency:'EUR'}],['junk',{amount:'100',currency:'USD'}],['machine',{amount:100,currency:'USD',is_machine_open:true}],['wrong',{amount:100,currency:'USD',runtimeDispatchId:'elsewhere'}]])resource('money-'+id,'user-events',{userId:'person',createdAt:new Date().toISOString(),properties:{runtimeDispatchId:sent.dispatchId,...p}},ws,'purchase');
 ageDispatch(sent.dispatchId,8);await svc.processDecisioningLearning({workspaceId:ws});
 const detail=svc.getDecisioningDetail(agent.id,ws);assert.equal(detail.decisionLog[0].reward,12);assert.equal(detail.report.cohorts.AI.reward+detail.report.cohorts.Random.reward,12);
});
test('Go capability rejection, empty-audience recursion, native scope and API conflict responses',async()=>{
 assert.throws(()=>create({...config,dailyBudget:5}),/Pro/);assert.throws(()=>create({...config,actions:[{...config.actions[0],channel:'none'}]}),/Go/);
 const a=create();resource('cycle','segments',{audienceGroups:[{id:'g',operator:'AND',rules:[{field:'cohort:decisioning_studio_agent',params:{cohortId:a.id},operator:'is',value:'true'}]}]});
 const saved=svc.saveDecisioningDraft(a.id,{workspaceId:ws,name:'Cycle',data:{config:{...config,segmentId:'cycle'}},expectedUpdatedAt:a.updatedAt});
 assert.throws(()=>svc.promoteDecisioning(saved.id,{workspaceId:ws,expectedUpdatedAt:saved.updatedAt}),/circular/i);
 const api=await import('../app/api/decisioning/[id]/route.ts'),params={params:Promise.resolve({id:a.id})};
 const conflict=await api.PATCH(new Request('http://localhost/a',{method:'PATCH',body:JSON.stringify({workspaceId:ws,expectedUpdatedAt:a.updatedAt})}),params);assert.equal(conflict.status,409);
 assert.equal((await api.GET(new Request('http://localhost/a?workspaceId=foreign'),params)).status,404);
});
test('crash after side effect is never retried and archived scheduled work is fenced',async()=>{
 const agent=live();let calls=0;
 const dispatch=async()=>{calls++;throw new Error('connection closed after provider write');};
 await svc.processDecisioningWork({workspaceId:ws,agentId:agent.id,limit:8,dispatch});await svc.processDecisioningWork({workspaceId:ws,agentId:agent.id,limit:8,dispatch});assert.equal(calls,1);
 const detail=svc.getDecisioningDetail(agent.id,ws);assert.equal(detail.decisionLog[0].status,'unknown');assert.equal(detail.decisionLog[0].reward,null);
 db.prepare("UPDATE decisioning_decisions SET state='sending',lease='abandoned',lease_until='2000-01-01T00:00:00.000Z' WHERE agent_id=?").run(agent.id);
 await svc.processDecisioningWork({workspaceId:ws,agentId:agent.id,limit:8,dispatch});assert.equal(calls,1);assert.equal(svc.getDecisioningDetail(agent.id,ws).decisionLog[0].status,'unknown');
 db.prepare("UPDATE decisioning_decisions SET state='scheduled' WHERE agent_id=?").run(agent.id);
 svc.decisioningAction(agent.id,{workspaceId:ws,action:'archive',expectedUpdatedAt:agent.updatedAt});await svc.processDecisioningWork({workspaceId:ws,agentId:agent.id,limit:8,dispatch});assert.equal(calls,1);assert.equal(svc.getDecisioningDetail(agent.id,ws).decisionLog[0].status,'canceled');
});
test('explicit demo runs only isolated synthetic profiles and never writes real policy rows, enrollments or dispatches',async()=>{
 const a=create({...config,mode:'demo',segmentId:''}),published=svc.promoteDecisioning(a.id,{workspaceId:ws,expectedUpdatedAt:a.updatedAt});
 assert.throws(()=>svc.decisioningAction(a.id,{workspaceId:ws,expectedUpdatedAt:published.updatedAt,action:'launch'}),/Simulate/);
 svc.decisioningAction(a.id,{workspaceId:ws,expectedUpdatedAt:published.updatedAt,action:'simulate'});
 assert.equal(svc.getDecisioningDetail(a.id,ws).report.decisions,128);assert.equal(svc.getDecisioningDetail(a.id,ws).decisionLog.length,0);
 assert.throws(()=>store.enrollDecisioningMember(db,ws,a.id,'person','demo',now),/active real/i);
 assert.throws(()=>svc.previewDecisioning(a.id,{workspaceId:ws,userId:'person'}),/simulator/i);
 for(const table of ['decisioning_policies','decisioning_daily','decisioning_members','decisioning_rewards'])assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table+' WHERE agent_id=?').get(a.id).n,0);
});
test('quiet hours, per-action availability and daily budget constrain both cohorts',async()=>{
 const c=structuredClone(config);c.tier='pro';c.dailyBudget=0;c.actions[0].cost=2;
 c.actions.push({...c.actions[0],id:'hold',name:'No send',channel:'none',cost:0});
 const a=live(c),p=svc.previewDecisioning(a.id,{workspaceId:ws,userId:'person'});assert.match(p.candidates[0].reasons.join(' '),/budget/);assert.equal(p.candidates[1].probability,1);
 await svc.processDecisioningWork({workspaceId:ws,agentId:a.id,limit:8,dispatch:async()=>{throw Error('A no-send action must not dispatch.');}});
 const detail=svc.getDecisioningDetail(a.id,ws);assert.ok(detail.decisionLog.every(d=>d.status==='no_send'&&d.reward===null));
 const quietConfig=structuredClone(c);quietConfig.schedule.quietStart='00:00';quietConfig.schedule.quietEnd='23:59';
 const quietAgent=create(quietConfig);const t='2026-05-03T11:00:00.000Z';assert.equal((await import('../lib/decisioning-data.ts')).timeSlot(t,'UTC',{...quietConfig.schedule,hours:[11]},11),null);
 assert.ok(quietAgent.id);
});
test('native IAM availability waits for a genuine SDK receipt before harvesting clicks and learning',async()=>{
 const c=structuredClone(config);c.tier='pro';c.actions[0].channel='iam';
 const agent=live(c);
 const native=await import('../lib/braze-store.ts');await svc.processDecisioningWork({workspaceId:ws,agentId:agent.id,limit:12});
 const before=svc.getDecisioningDetail(agent.id,ws).decisionLog.find(d=>d.userId==='person');assert.equal(before.status,'available');assert.equal(before.exposedAt,null);
 const sdk=native.listResources('sdk-messages').find(r=>r.data.runtimeDispatchId===before.dispatchId);assert.ok(sdk);
 native.sdkMessageReceipt('person',sdk.id,'impression');native.sdkMessageReceipt('person',sdk.id,'clicked');
 await svc.processDecisioningLearning({workspaceId:ws,limit:200});let d=svc.getDecisioningDetail(agent.id,ws).decisionLog.find(d=>d.userId==='person');
 assert.equal(d.status,'accepted');assert.ok(d.exposedAt);assert.equal(d.reward,null);
 ageDispatch(before.dispatchId,2);await svc.processDecisioningLearning({workspaceId:ws,limit:200});
 d=svc.getDecisioningDetail(agent.id,ws).decisionLog.find(d=>d.userId==='person');assert.equal(d.reward,1);
});
test('published prediction and uniquely scoped eligible catalog item references constrain Pro candidates',()=>{
 const c=structuredClone(config);c.tier='pro';c.features=[{key:'risk',source:'prediction',predictionId:'lm-risk',path:'',defaultValue:-1}];
 const t=new Date(Date.now()-10000).toISOString();db.prepare("INSERT INTO predictive_models(id,workspace_id,name,description,mode,status,definition_json,created_at,updated_at,generation_id,version_id) VALUES(?,?,?,?,?,'Active','{}',?,?,?,?)").run('lm-risk',ws,'Risk','','full',t,t,'gen','ver');
 db.prepare('INSERT INTO predictive_scores VALUES(?,?,?,?,?,?,?,?,?)').run('lm-risk',ws,'gen','person',.99,99,'high','ver',t);
 for(const id of ['cat1','cat2']){resource(id,'catalogs',{});db.prepare('INSERT INTO catalog_items VALUES(?,?,?,?,?)').run('itemA',id,'Product','{}',now);}
 Object.assign(c.actions[0],{itemId:'itemA',offerId:'welcome-sale',eligibility:{featureKey:'risk',operator:'gte',value:80}});
 const draft=create(c);assert.match(svc.checkDecisioning(draft.id,ws).issues.join(' '),/item/i);
 c.actions[0].itemId='cat1:itemA';const a=live(c),p=svc.previewDecisioning(a.id,{workspaceId:ws,userId:'person'});
 assert.equal(p.context.custom.risk,99);assert.equal(p.candidates[0].probability,1);
 const other=svc.previewDecisioning(a.id,{workspaceId:ws,userId:'unsub'});assert.equal(other.context.custom.risk,null);assert.match(other.candidates[0].reasons.join(' '),/eligibility/);
 db.prepare("UPDATE catalog_items SET fields_json=? WHERE catalog_id='cat1'").run('{"available":false}');
 assert.match(svc.previewDecisioning(a.id,{workspaceId:ws,userId:'person'}).candidates[0].reasons.join(' '),/item unavailable/i);
});
test('balanced historical native rewards train opposite persisted arm choices across two real workspace contexts',async()=>{
 const c=structuredClone(config);c.tier='pro';c.features=[{key:'preference',source:'attribute',path:'preference',predictionId:'',defaultValue:0}];c.repeatDays=0;
 c.actions.push({...c.actions[0],id:'B'});const a=live(c),{actionVector}=await import('../lib/decisioning-data.ts');
 for(const [id,x] of [['high',100],['low',-100]])db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json) VALUES(?,?,?,?,?,?,?,?)').run(id,id+'@example.test','','','',1,1,JSON.stringify({workspaceId:ws,preference:x}));
 for(let i=0;i<24;i++)for(const [user,value] of [['high',100],['low',-100]]){
  const time=new Date(Date.now()-(90+i)*86400000).toISOString(),action=c.actions[i%2],id='historic-'+i+user,did='dispatch-'+id;
  const ctx={mail:{opened:0,clicked:0,delivered:0},custom:{preference:value}},x=actionVector(action,ctx,{},c.features);
  db.prepare("INSERT INTO decisioning_decisions(id,workspace_id,agent_id,version_id,epoch,day,user_id,cohort,created_at,due_at,dispatch_id,action_id,action_json,candidate_json,context_json,probability,policy_version,state,cost) VALUES(?,?,?,?,?,?,?,'Random',?,?,?,?,?,'[]',?,0.5,0,'unknown',0)").run(id,ws,a.id,a.versionId,a.comparisonEpoch,time.slice(0,10),user,time,time,did,action.id,JSON.stringify(action),JSON.stringify({...ctx,x}));
  const data=JSON.stringify({workspaceId:ws,runtimeDispatchId:did,decisioning:{agentId:a.id,decisionId:id}});
  db.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(id+'-accepted',decisioningCampaignId(a.id,action),'email',user,'accepted',time,data);
  if((user==='high')===(i%2===0))db.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(id+'-click',decisioningCampaignId(a.id,action),'email',user,'clicked',time,data);
 }
 svc.processDecisioningLearning({workspaceId:ws,limit:250});
 for(const [user,expectedId] of [['high',c.actions[0].id],['low','B']]){
  const candidates=svc.previewDecisioning(a.id,{workspaceId:ws,userId:user}).candidates;
  assert.equal(candidates.toSorted((a,b)=>b.score-a.score)[0].actionId,expectedId);
 }
 assert.equal(svc.getDecisioningDetail(a.id,ws).report.policyUpdates,48);
 // Draft feature edits preview a cold candidate policy until promotion.
 const edited={...c,features:[...c.features,{key:'added',source:'attribute',path:'added',predictionId:'',defaultValue:0}]};
 svc.saveDecisioningDraft(a.id,{workspaceId:ws,name:'Edited schema',expectedUpdatedAt:a.updatedAt,data:{config:edited}});
 assert.equal(svc.previewDecisioning(a.id,{workspaceId:ws,userId:'high'}).context.custom.added,0);
});
test('quiet hours ending inside a slot defer to its first allowed minute, honoring both quiet windows and IANA DST',async()=>{
 const {timeSlot}=await import('../lib/decisioning-data.ts');const schedule={...config.schedule,days:[0],hours:[1,2,3,9],quietStart:'21:00',quietEnd:'09:45'};
 assert.equal(timeSlot('2026-05-03T09:15:04.500Z','UTC',schedule,9),'2026-05-03T09:45:00.000Z');
 assert.equal(timeSlot('2026-05-03T08:30:00.000Z','UTC',schedule,9,{configured:true,start:'09:35',end:'09:53'}),'2026-05-03T09:53:00.000Z');
 const ny={...schedule,quietStart:'00:00',quietEnd:'00:00'};
 assert.equal(timeSlot('2026-03-08T06:30:00.000Z','America/New_York',ny,2),null);
 assert.equal(timeSlot('2026-03-08T06:30:00.000Z','America/New_York',ny,3),'2026-03-08T07:00:00.000Z');
});
