import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'decision-tracking-')),'test.sqlite');process.env.MESSAGE_DELIVERY_ENABLED='false';
const store=await import('../lib/braze-store.ts');
const {defaultGlobal,defaultPage}=await import('../lib/in-app-model.ts');
const ws='tracking-fixture',userId='decision_tracking_user';
store.applyProfileRows([{external_id:userId,email:'qa@example.test',attributes:{workspaceId:ws}}]);
test('successive IAM decisions retain separate dispatch identities and actual SDK receipts',async()=>{
 const base=store.upsertCampaign({id:'tracking_iam',name:'Agent creative',channel:'iam',subject:'Hello',body:'Authored body',status:'Draft',schedule:'One time',config:{workspaceId:ws,controlGroup:0,iamVariants:[{id:'v1',name:'Authored',accessibilityLanguage:'en',global:{...defaultGlobal},pages:[{...defaultPage(),title:'Hello',body:'Body'}],keyValuePairs:[]}],delivery:{timing:'now'},decisioning:{agentId:'agent-fixture'}}});
 for(const dispatchId of ['dispatch-one','dispatch-two']){
  const message={...base,status:'Draft',config:{...base.config,runtimeDispatchId:dispatchId}};
  const result=await store.launchCampaign(base.id,undefined,message,userId,dispatchId);assert.equal(result.run.available,1,JSON.stringify(store.predictiveDatabase().prepare("SELECT * FROM message_events WHERE campaign_id=?").all(base.id)));
 }
 const messages=store.listResources('sdk-messages').filter(row=>row.data.campaignId===base.id);assert.equal(messages.length,2);
 assert.deepEqual(messages.map(row=>row.data.runtimeDispatchId).sort(),['dispatch-one','dispatch-two']);
 const message=messages.find(row=>row.data.runtimeDispatchId==='dispatch-two');store.sdkMessageReceipt(userId,message.id,'impression');store.sdkMessageReceipt(userId,message.id,'clicked');
 const receipt=store.predictiveDatabase().prepare("SELECT data_json FROM message_events WHERE campaign_id=? AND event_type='clicked'").get(base.id);
 assert.equal(JSON.parse(receipt.data_json).runtimeDispatchId,'dispatch-two');assert.equal(JSON.parse(receipt.data_json).workspaceId,ws);
});
test('email tracking token and genuine click preserve the exact decision dispatch correlation',async()=>{
 const campaign=store.upsertCampaign({id:'tracking_email',name:'Email creative',channel:'email',subject:'Hello',body:'<a data-link-alias="offer" href="https://example.test/offer">Offer</a>',config:{workspaceId:ws,runtimeDispatchId:'email-dispatch',decisioning:{agentId:'agent-fixture',decisionId:'d1'}}});
 store.prepareEmailMessage(campaign,userId,'campaign',{dispatch_id:'email-dispatch'});
 const token=store.listResources('email-tracking-token').find(row=>row.data.campaignId===campaign.id);assert.equal(token.data.runtimeDispatchId,'email-dispatch');
 const route=await import('../app/api/email-tracking/[token]/route.ts');
 const response=await route.GET(new Request('http://localhost/api/email-tracking/'+token.id,{headers:{'User-Agent':'Mozilla/5.0'}}),{params:Promise.resolve({token:token.id})});assert.equal(response.status,302);
 const event=store.predictiveDatabase().prepare("SELECT data_json FROM message_events WHERE campaign_id=? AND event_type='clicked'").get(campaign.id);
 const facts=JSON.parse(event.data_json);assert.equal(facts.attributes.runtimeDispatchId,'email-dispatch');assert.equal(facts.attributes.decisioning.decisionId,'d1');
});
