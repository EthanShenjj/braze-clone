import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'decision-dispatch-')),'test.sqlite');process.env.MESSAGE_DELIVERY_ENABLED='false';
const store=await import('../lib/braze-store.ts');const {dispatchDecision}=await import('../lib/decisioning-dispatch.ts');
const ws='dispatch-fixture',userId='decision_dispatch_user';
store.applyProfileRows([{external_id:userId,email:'qa@example.test',attributes:{workspaceId:ws}}]);
const agent=store.createResource({type:'ai-decisioning',name:'Local agent',status:'Active',data:{workspaceId:ws,config:{mode:'real'}}});
const input={workspaceId:ws,agentId:agent.id,decisionId:'decision1',dispatchId:'dispatch1',userId,action:{id:'action1',name:'Message',channel:'email',subject:'Hello',body:'<p>Authored</p>',ctaText:'Read more',ctaUrl:'https://example.test/read'}};
test('delivery disabled prepares actual email without claiming an accepted exposure; retries reuse facts',async()=>{
 const first=await dispatchDecision(input);assert.equal(first.status,'prepared',JSON.stringify(first));assert.equal(first.accepted,false);assert.ok(first.messageEventId);
 const creative=store.listCampaigns({status:'All',limit:1000,workspaceId:ws}).data.find(row=>row.config.decisioning?.agentId===agent.id);
 await assert.rejects(store.launchCampaign(creative.id),/Decisioning creatives/);
 const retry=await dispatchDecision(input);assert.equal(retry.messageEventId,first.messageEventId);
 const rows=store.predictiveDatabase().prepare("SELECT * FROM message_events WHERE json_extract(data_json,'$.runtimeDispatchId')=?").all(input.dispatchId);assert.equal(rows.length,1);
});
test('native executor guard outcomes and workspace/demo isolation remain authoritative',async()=>{
 const foreign=await dispatchDecision({...input,workspaceId:'other',dispatchId:'foreign'});assert.equal(foreign.accepted,false);assert.match(foreign.reason,/workspace/i);
 store.applyProfileRows([{external_id:userId,email_subscription_status:'unsubscribed',attributes:{workspaceId:ws}}]);
 const blocked=await dispatchDecision({...input,dispatchId:'unsubscribed'});assert.equal(blocked.accepted,false);assert.equal(blocked.status,'suppressed',JSON.stringify(blocked));
 const time=await dispatchDecision({...input,dispatchId:'future',at:'2040-01-01T00:00:00.000Z'});assert.equal(time.accepted,false);assert.match(time.reason,/clock/i);
});
test('provider fixture acceptance is correlated and global frequency caps prevent a second dispatch',async()=>{
 store.applyProfileRows([{external_id:userId,email_subscription_status:'subscribed',attributes:{workspaceId:ws}}]);
 const catalog=store.createCatalog({name:'Dispatch_items',data:{workspaceId:ws}});
 store.upsertCatalogItem(catalog.id,{id:'item-fixture',name:'Item fixture',fields:{}});
 const snapshot=store.getFrequencyCappingSnapshot(ws);store.saveFrequencyCapping({enabled:true,rules:[{id:'one-email',type:'email',messages:1,seconds:86400}],categories:[]},snapshot.updatedAt,ws);
 const original=globalThis.fetch;let calls=0;process.env.MESSAGE_DELIVERY_ENABLED='true';process.env.MESSAGE_DELIVERY_ENDPOINT='https://provider-fixture.test/messages';process.env.MESSAGE_DELIVERY_API_KEY='test-provider-fixture';
 globalThis.fetch=async(url,options)=>{assert.equal(String(url),'https://provider-fixture.test/messages');assert.equal(options.headers['Idempotency-Key'],'accepted-dispatch');const payload=JSON.parse(options.body);assert.match(payload.message.html,/offer-fixture\/item-fixture/);assert.equal(payload.message.decisioning.itemId,catalog.id+':item-fixture');calls++;return Response.json({id:'fixture-accepted-id',status:'accepted'});};
 try{
  const accepted=await dispatchDecision({...input,dispatchId:'accepted-dispatch',action:{...input.action,offerId:'offer-fixture',itemId:catalog.id+':item-fixture',body:'<p>{{event_properties.${offer_id}}}/{{event_properties.${item_id}}}</p>'}});assert.equal(accepted.status,'accepted',JSON.stringify(accepted));assert.equal(accepted.accepted,true);assert.equal(accepted.providerId,'fixture-accepted-id');
  const capped=await dispatchDecision({...input,dispatchId:'capped-dispatch'});assert.equal(capped.status,'frequency_capped',JSON.stringify(capped));assert.equal(capped.accepted,false);assert.equal(calls,1);
 }finally{globalThis.fetch=original;process.env.MESSAGE_DELIVERY_ENABLED='false';delete process.env.MESSAGE_DELIVERY_ENDPOINT;delete process.env.MESSAGE_DELIVERY_API_KEY;}
});
