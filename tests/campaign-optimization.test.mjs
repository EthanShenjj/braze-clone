import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';

await import('../scripts/register-runtime.mjs');
registerHooks({resolve(specifier,context,next){
 if(specifier==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};
 return next(specifier,context);
}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'campaign-opt-')),'test.sqlite');
const store=await import('../lib/braze-store.ts');
const {campaignOptimizationMode,campaignOptimizationIssues,reviewCampaignOptimization}=await import('../lib/campaign-optimization.ts');
const id='cmp_multi_send_optimization';
const workspace='campaign-adaptive-test';
const draft={
 id,name:'Recurring conversions',channel:'push',schedule:'API-triggered',subject:'Offer',body:'Choose your offer',
 config:{
  workspaceId:workspace,optimizationMode:campaignOptimizationMode,controlGroup:20,variantSplits:[40,40,0],
  messageVariants:[{id:'a',name:'A',subject:'Offer A'},{id:'b',name:'B',subject:'Offer B'},{id:'inactive',name:'Inactive'}],
  delivery:{reeligible:true,reentryDays:1},
  conversionEvents:[{type:'Performs Custom Event',eventName:'checkout_completed',deadline:1,unit:'Hours'}],
 },
};
const hour=3600000;
const start=Date.parse('2026-12-10T01:00:00.000Z');
const iso=time=>new Date(time).toISOString();
const campaignHash=(user,salt)=>createHash('sha256').update(salt? `${id}:${user}:${salt}`:`${id}:${user}`).digest();
function cohort(prefix,count,min,max,holdout=false){
 const users=[];
 for(let i=0;users.length<count;i++){
  const user=`${prefix}_${i}`;
  const control=campaignHash(user)[0]/256<.20,bucket=campaignHash(user,'variant').readUInt32BE(0)/0x100000000;
  if(control===holdout&&bucket>=min&&bucket<max)users.push(user);
 }
 return users;
}

test('only recurring or triggered Campaigns with a primary conversion and a 24-hour re-entry interval can optimize',()=>{
 assert.deepEqual(campaignOptimizationIssues(draft),[]);
 assert.deepEqual(campaignOptimizationIssues({...draft,schedule:'Action-based'}),[]);
 assert.deepEqual(campaignOptimizationIssues({...draft,schedule:'One time',config:{...draft.config,delivery:{...draft.config.delivery,frequency:'Daily'}}}),[]);
 assert.match(campaignOptimizationIssues({...draft,schedule:'One time'}).join(' '),/recurring/);
 assert.match(campaignOptimizationIssues({...draft,config:{...draft.config,variantSplits:[80,0,0]}}).join(' '),/two message variants/);
 assert.match(campaignOptimizationIssues({...draft,config:{...draft.config,conversionEvents:[]}}).join(' '),/primary conversion/);
 assert.match(campaignOptimizationIssues({...draft,config:{...draft.config,delivery:{reeligible:true,reentryValue:23,reentryUnit:'Hours'}}}).join(' '),/24 hours/);
});

test('review uses mature independent dispatches, excludes inactive variants and keeps every active variant available',()=>{
 const trials=[];
 for(const [variantId,converted] of [['a',16],['b',2],['inactive',20]]){
  for(let index=0;index<20;index++)trials.push({
   variantId,userId:`user_${index%2}`,dispatchId:`${variantId}_${index}`,at:iso(start),
   convertedAt:index<converted?iso(start+hour/4):undefined,
  });
 }
 trials.push({...trials[0],at:iso(start+hour/4)}, {...trials[0],dispatchId:'new',at:iso(start+hour/2)});
 const report=reviewCampaignOptimization(draft,trials,iso(start+hour));
 assert.equal(report.state,'optimizing');
 assert.deepEqual(report.variants.map(row=>[row.id,row.sent,row.converted]),[['a',20,16],['b',20,2],['inactive',0,0]]);
 assert.ok(report.variants[0].weight>report.variants[1].weight);
 assert.ok(report.variants[1].weight>0);
 assert.ok(Math.abs(report.variants.reduce((sum,row)=>sum+row.weight,report.control)-100)<1e-8);
 assert.equal(reviewCampaignOptimization(draft,trials,iso(start+hour-1)).state,'learning');
});

test('real scheduled job sends learn from primary conversion receipts and reallocate later traffic at successive reviews',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date(start)});
 const tick=ms=>t.mock.timers.setTime(start+ms);
 process.env.MESSAGE_DELIVERY_ENABLED='true';
 process.env.MESSAGE_DELIVERY_ENDPOINT='https://adaptive.example.test/send';
 process.env.MESSAGE_DELIVERY_API_KEY='test-only';
 t.after(()=>{delete process.env.MESSAGE_DELIVERY_ENABLED;delete process.env.MESSAGE_DELIVERY_ENDPOINT;delete process.env.MESSAGE_DELIVERY_API_KEY;});
 const gateway=t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(String(url),'https://adaptive.example.test/send');
  const dispatch=options.headers['Idempotency-Key'];
  assert.ok(dispatch);
  return Response.json({status:'accepted',id:`provider-${dispatch}`});
 });
 const a=cohort('training_a',22,0,.45),b=cohort('training_b',22,.8,1);
 const holdout=cohort('control',1,0,1,true);
 const early=cohort('early',1,.6,.65);
 const shifted=cohort('shifted',2,.59,.66);
 const recovering=cohort('recovering_b',45,.91,1);
 const next=cohort('later',1,.52,.54);
 const users=[...a,...b,...holdout,...early,...shifted,...recovering,...next];
 store.applyProfileRows(users.map(user=>({external_id:user,email:user+'@example.test',attributes:{push_token:user}})),workspace);
 store.upsertCampaign(draft);
 await store.launchCampaign(id);
 const events=(user)=>store.activityLog(1000).filter(row=>row.campaign_id===id&&row.user_id===user);
 const data=row=>JSON.parse(row.data_json);
 const delivered=(user,mode='delivered',replay=false)=>{
  const original=events(user).find(row=>row.event_type==='accepted');
  assert.ok(original);
  const identity=data(original);
  store.recordExternalEvent(id,{userId:user,event:mode,attributes:{providerId:identity.delivery.providerId}});
  if(replay)store.recordExternalEvent(id,{userId:user,event:'delivered',attributes:{dispatchId:identity.runtimeDispatchId}});
  return data(original).variantId;
 };
 const run=async userIds=>{
  const queued=store.triggerCampaign(id,userIds);
  assert.equal(queued.queued,userIds.length);
  assert.equal(store.triggerCampaign(id,userIds).queued,0,'pending jobs are deduplicated');
  await store.processCanvasRuntime();
 };
 const convert=user=>store.trackProfileEvent({userId:user,name:'checkout_completed'});

 await run([...a,...b,...holdout]);
 assert.equal(gateway.mock.callCount(),44);
 assert.ok(events(holdout[0]).some(row=>row.event_type==='control'));
 assert.equal(store.triggerCampaign(id,[a[0]]).queued,0,'completed sends hold the re-entry window');
 a.forEach(user=>assert.equal(delivered(user,'sent',true),'a'));
 b.filter((_,index)=>index!==4).forEach(user=>assert.equal(delivered(user),'b'));
 tick(10*60000);
 a.slice(0,16).forEach(convert);
 convert(b[4]);
 b.slice(0,2).forEach(convert);
 convert(a[0]);
 assert.equal(events(a[0]).filter(row=>row.event_type==='conversion').length,1);

 tick(30*60000);
 await run(early);
 assert.equal(delivered(early[0]),'b');
 assert.equal(store.getCampaignAnalytics(id).optimization.state,'learning');

 tick(hour+60000);
 await run([...shifted,...recovering]);
 const first=store.getCampaignAnalytics(id).optimization;
 assert.equal(first.state,'optimizing');
 assert.deepEqual(first.variants.map(row=>[row.sent,row.converted]),[[22,16],[21,2],[0,0]]);
 assert.equal(first.control,20);
 shifted.forEach(user=>assert.equal(delivered(user),'a'));
 recovering.forEach(user=>assert.equal(delivered(user),'b'));
 tick(hour+2*60000);
 recovering.forEach(convert);

 tick(13*hour+2*60000);
 await run(next);
 const second=store.getCampaignAnalytics(id).optimization;
 assert.ok(second.variants[1].weight>second.variants[0].weight);
 assert.ok(second.lastReviewAt>first.lastReviewAt);
 assert.equal(delivered(next[0]),'b');
 assert.equal(store.getCampaign(id).config.variantSplits[0],40,'manual starting weights stay intact');
 tick(25*hour);
 assert.equal(store.triggerCampaign(id,[a[0]]).queued,1,'the user can re-enter after 24 hours');
 store.stopCampaign(id);
});

test('a daily optimized campaign skips an ineligible occurrence and still schedules the next send',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date(start)});
 const recurringId='cmp_adaptive_recurring';
 const user='recurring_target';
 store.applyProfileRows([{external_id:user,email:'recurring@example.test',attributes:{push_token:user}}],workspace);
 process.env.MESSAGE_DELIVERY_ENABLED='true';
 process.env.MESSAGE_DELIVERY_ENDPOINT='https://recurring.example.test/send';
 process.env.MESSAGE_DELIVERY_API_KEY='test-only';
 t.after(()=>{delete process.env.MESSAGE_DELIVERY_ENABLED;delete process.env.MESSAGE_DELIVERY_ENDPOINT;delete process.env.MESSAGE_DELIVERY_API_KEY;});
 const gateway=t.mock.method(globalThis,'fetch',async()=>Response.json({status:'delivered'}));
 store.upsertCampaign({...draft,id:recurringId,schedule:'One time',config:{
  ...draft.config,controlGroup:0,variantSplits:[50,50,0],
  audienceGroups:[{id:'g',operator:'AND',exclude:false,rules:[{id:'r',field:'id',operator:'equals',value:user}]}],
  delivery:{timing:'designated',frequency:'Daily',startDate:'2026-12-10',sendTime:'02:00',timezone:'UTC',reeligible:true,reentryDays:2},
 }});
 assert.equal((await store.launchCampaign(recurringId)).run.queued,1);
 for(const [day,expected] of [[10,1],[11,1],[12,2]]){
  t.mock.timers.setTime(Date.parse(`2026-12-${day}T02:00:00.000Z`));
  await store.processCampaignJobs();
  assert.equal(gateway.mock.callCount(),expected);
 }
 const skipped=store.listResources('campaign-jobs').find(row=>row.data.campaignId===recurringId&&row.status==='Re-eligibility skipped');
 assert.ok(skipped);
});
