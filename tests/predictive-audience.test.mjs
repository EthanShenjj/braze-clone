import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'prediction-audience-')),'test.sqlite');
process.env.MESSAGE_DELIVERY_ENABLED='false';
const store=await import('../lib/braze-store.ts');
const predictions=await import('../lib/predictive-store.ts');
const {defaultPredictiveDefinition,defaultChurnDefinition}=await import('../lib/predictive-model.ts');
const {audienceUserDetail}=await import('../lib/audience-users-store.ts');
const {defaultCanvasWizard}=await import('../lib/canvas-wizard-model.ts');
const ws='prediction-audience',at=new Date().toISOString();
let saved;
test('published score generations drive actual audience membership and profile scores',()=>{
 store.applyProfileRows(['high','low','none'].map(id=>({external_id:'prediction_'+id,attributes:{workspaceId:ws}})));
 const db=store.predictiveDatabase(),draft=predictions.createPredictiveDraft(db,{workspaceId:ws,name:'Purchase in seven days',mode:'full',definition:defaultPredictiveDefinition()},at);
 predictions.enqueuePredictive(db,draft,'train',draft.updatedAt,at);const job=predictions.claimPredictiveJob(db,at,ws);
 // This fixture exercises publication/consumption, independently of the real-engine tests.
 saved=predictions.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:['fixture'],analytics:{},validation:[]},[{userId:'prediction_high',probability:.9},{userId:'prediction_low',probability:.3}],at);
 const rule={field:'event_likelihood_score',operator:'greater_than',value:'80',params:{predictionId:saved.id}};
 assert.equal(store.configuredAudienceRuleMatches('prediction_high',rule,ws),true);
 assert.equal(store.configuredAudienceRuleMatches('prediction_low',rule,ws),false);
 assert.equal(store.configuredAudienceRuleMatches('prediction_none',{...rule,operator:'less_than',value:'40'},ws),false);
 assert.equal(store.configuredAudienceRuleMatches('prediction_none',{...rule,operator:'not_exists'},ws),true);
 assert.deepEqual(store.configuredAudienceUsers({channel:'push',config:{workspaceId:ws,audienceGroups:[{id:'g',operator:'AND',exclude:false,rules:[rule]}]}}).map(u=>u.id),['prediction_high']);
 assert.ok(store.campaignFormCapabilities(ws).predictions.some(p=>p.id===saved.id));
 const profile=audienceUserDetail('prediction_high',ws);assert.equal(profile.predictions[0].score,90);assert.equal(profile.predictions[0].category,'high');
 assert.throws(()=>store.configuredAudienceRuleMatches('prediction_high',rule,'other-workspace'),/workspace|not found/i);
});
test('Canvas entry, saved segments and audience paths consume the same prediction scores and categories',()=>{
 const rule={id:'prediction-category',field:'event_likelihood_category',operator:'is',value:'high',params:{predictionId:saved.id}};
 const audience={...structuredClone(defaultCanvasWizard.audience),filters:[rule]};
 assert.equal(store.previewCanvasAudience(audience,ws,'prediction_high').matching,1);
 assert.equal(store.previewCanvasAudience(audience,ws,'prediction_low').lookup.matchesFilters,false);
 const segment=store.createResource({type:'segments',name:'Predicted high likelihood',status:'Active',data:{workspaceId:ws,filters:[rule]}});
 assert.equal(store.previewCanvasAudience({...audience,filters:[],segmentIds:[segment.id]},ws).matching,1);
 const node={id:'paths',kind:'audience_paths',title:'Predictive paths',x:0,y:0,config:{paths:[{id:'likely',name:'Likely to purchase',filterGroups:[{id:'g',operator:'AND',exclude:false,rules:[{...rule,operator:'equals'}]}]},{id:'everyone_else',name:'Everyone Else'}]}};
 assert.equal(store.previewCanvasStep(node,'prediction_high',ws).path,'Likely to purchase');
 assert.equal(store.previewCanvasStep(node,'prediction_low',ws).path,'Everyone Else');
 assert.equal(store.previewCanvasStep(node,'prediction_none',ws).path,'Everyone Else');
});
test('Canvas excluded score groups preserve NULL exactly like Segment and Campaign',()=>{
 const rule={id:'score',field:'event_likelihood_score',operator:'greater_than',value:'75',params:{predictionId:saved.id}},groups=[{id:'exclude',operator:'AND',exclude:true,rules:[rule]}];
 const expected=['prediction_low'];
 assert.deepEqual(store.configuredAudienceUsers({channel:'push',config:{workspaceId:ws,audienceGroups:groups}}).map(u=>u.id),expected);
 const paths={id:'excluded-path',kind:'audience_paths',title:'Excluded group',x:0,y:0,config:{paths:[{id:'eligible',name:'Eligible',filterGroups:groups},{id:'everyone_else',name:'Everyone Else'}]}};
 assert.equal(store.previewCanvasStep(paths,'prediction_none',ws).path,'Everyone Else');
 assert.equal(store.previewCanvasStep(paths,'prediction_low',ws).path,'Eligible');
 const audience={...structuredClone(defaultCanvasWizard.audience),filters:[{id:'all',field:'id',operator:'starts_with',value:'prediction_'}],exclusionFilters:[rule]};
 assert.equal(store.previewCanvasAudience(audience,ws,'prediction_none').lookup.matchesFilters,false);
 assert.equal(store.previewCanvasAudience(audience,ws).matching,1);
});
test('archiving removes published predictions from targeting and profile output',()=>{
 const db=store.predictiveDatabase();predictions.archivePredictive(db,saved.id,ws,saved.updatedAt,new Date(Date.parse(at)+1000).toISOString());
 assert.throws(()=>store.configuredAudienceRuleMatches('prediction_high',{field:'event_likelihood_score',operator:'greater_than',value:'80',params:{predictionId:saved.id}},ws),/active|archived|prediction/i);
 assert.equal(store.campaignFormCapabilities(ws).predictions.length,0);
 assert.equal(audienceUserDetail('prediction_high',ws).predictions.length,0);
 assert.throws(()=>store.createResource({type:'segments',name:'Archived model must be rejected',data:{workspaceId:ws,filters:[{field:'event_likelihood_category',operator:'is',value:'high',params:{predictionId:saved.id}}]}}),/active|archived|prediction/i);
});
test('Canvas validates prediction paths before activating an API-triggered journey',()=>{
 const rule={id:'prediction',field:'event_likelihood_score',operator:'greater_than',value:'75',params:{predictionId:saved.id}},wizard=structuredClone(defaultCanvasWizard);
 wizard.entry.type='api';wizard.audience.filters=[{id:'all',field:'id',operator:'starts_with',value:'prediction_'}];
 const node=(id,kind,config={})=>({id,kind,label:id,x:0,y:0,config});
 for(const kind of ['audience_paths','branch']){
  const config=kind==='branch'?{filterGroups:[{id:'g',operator:'AND',exclude:false,rules:[rule]}]}:{paths:[{id:'likely',name:'Likely',filterGroups:[{id:'g',operator:'AND',exclude:false,rules:[rule]}]},{id:'everyone_else',name:'Everyone Else'}]};
  const graph={nodes:[node('entry','entry'),node('paths',kind,config),node('yes','update',{updateMode:'rows',updates:[{attribute:'tier',action:'update',value:'yes'}]}),node('no','update',{updateMode:'rows',updates:[{attribute:'tier',action:'update',value:'no'}]})],edges:[['entry','paths'],['paths','yes'],['paths','no']]};
  const canvas=store.createCanvas({name:'Archived model '+kind,workspaceId:ws,wizard,graph});
  assert.throws(()=>store.launchCanvasGraph(canvas.id),/active|archived|prediction/i);
  assert.equal(store.getCanvasWorkspace(canvas.id).canvas.status,'Draft');
 }
});

test('Churn risk reaches Campaign, Canvas, Segments and user profiles without mixing Event kinds',()=>{
 const db=store.predictiveDatabase(),draft=predictions.createPredictiveDraft(db,{workspaceId:ws,name:'Risk of stopping sessions',kind:'churn',mode:'full',definition:defaultChurnDefinition()},at);
 predictions.enqueuePredictive(db,draft,'train',draft.updatedAt,at);const job=predictions.claimPredictiveJob(db,at,ws);
 const risk=predictions.publishPredictiveGeneration(db,job,{modelText:'tree\nversion=v4\n',featureNames:['fixture'],analytics:{},validation:[]},[{userId:'prediction_high',probability:.9},{userId:'prediction_low',probability:.3}],at);
 const rule={id:'risk',field:'churn_risk_score',operator:'greater_than',value:'80',params:{predictionId:risk.id}};
 assert.equal(store.configuredAudienceRuleMatches('prediction_high',rule,ws),true);
 assert.equal(store.configuredAudienceRuleMatches('prediction_none',{...rule,operator:'less_than',value:'40'},ws),false);
 assert.equal(store.configuredAudienceRuleMatches('prediction_none',{...rule,operator:'not_exists'},ws),true);
 assert.deepEqual(store.configuredAudienceUsers({channel:'push',config:{workspaceId:ws,audienceGroups:[{id:'g',operator:'AND',exclude:false,rules:[rule]}]}}).map(u=>u.id),['prediction_high']);
 assert.equal(store.previewCanvasAudience({...structuredClone(defaultCanvasWizard.audience),filters:[rule]},ws).matching,1);
 const segment=store.createResource({type:'segments',name:'Churn risk segment',status:'Active',data:{workspaceId:ws,filters:[rule]}});
 assert.equal(store.previewCanvasAudience({...structuredClone(defaultCanvasWizard.audience),segmentIds:[segment.id]},ws).matching,1);
 const capabilities=store.campaignFormCapabilities(ws).predictions;
 assert.equal(capabilities.find(p=>p.id===risk.id).kind,'churn');
 assert.equal(audienceUserDetail('prediction_high',ws).predictions.find(p=>p.predictionId===risk.id).kind,'churn');
 assert.throws(()=>store.configuredAudienceRuleMatches('prediction_high',{...rule,field:'event_likelihood_score'},ws),/kind|event|churn|not found/i);
 assert.throws(()=>store.configuredAudienceRuleMatches('prediction_high',rule,'foreign'),/workspace|not found/i);
});
