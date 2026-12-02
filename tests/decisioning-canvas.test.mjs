import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'decision-canvas-')),'test.sqlite');process.env.MESSAGE_DELIVERY_ENABLED='false';
const store=await import('../lib/braze-store.ts'),service=await import('../lib/decisioning-service.ts');
const {defaultDecisioningConfig}=await import('../lib/decisioning-model.ts');
const {enrollDecisioningMember}=await import('../lib/decisioning-store.ts');
const {workspaceAction}=await import('../lib/workspace-service.ts');
const {defaultCanvasWizard}=await import('../lib/canvas-wizard-model.ts');
const ws='decision-canvas',userId='decision_canvas_user';let live;
const wizard=()=>{const value=structuredClone(defaultCanvasWizard);value.entry.type='scheduled';value.entry.timing='immediate';value.entry.frequency='Once';value.audience.filters=[{id:'target',field:'id',operator:'equals',value:userId}];return value;};
const graph=id=>({nodes:[{id:'entry',kind:'entry',label:'Audience',x:0,y:0},{id:'destination',kind:'destination',label:'Decisioning',x:0,y:100,config:{destinationType:'agent',destinationId:id}},{id:'after',kind:'update',label:'Continue',x:0,y:200,config:{updateMode:'rows',updates:[{attribute:'decisioning_journey_continued',action:'update',value:'yes'}]}}],edges:[['entry','destination'],['destination','after']]});
test('Canvas destination enrolls a local published agent and continues without an external connector',async()=>{
 store.applyProfileRows([{external_id:userId,email:'qa@example.test',attributes:{workspaceId:ws}}]);
 const segment=store.createResource({type:'segments',name:'Decisioning audience',status:'Active',data:{workspaceId:ws,filters:[]}}),config=defaultDecisioningConfig();config.segmentId=segment.id;config.actions[0].name='Authored';config.actions[0].subject='Hello';config.actions[0].body='<p>Welcome</p>';
 let agent=service.createDecisioningDraft({workspaceId:ws,name:'Canvas destination',data:{config}});
 agent=service.promoteDecisioning(agent.id,{workspaceId:ws,expectedUpdatedAt:agent.updatedAt});
 live=await service.decisioningAction(agent.id,{workspaceId:ws,action:'launch',expectedUpdatedAt:agent.updatedAt});
 const canvas=store.createCanvas({name:'Local Decisioning destination',workspaceId:ws,wizard:wizard(),graph:graph(agent.id)}),run=store.launchCanvasGraph(canvas.id);
 assert.equal(run.entered,1);assert.equal(run.completed,1);assert.equal(store.getUser(userId).attributes.decisioning_journey_continued,'yes');
 const rule={field:'cohort:decisioning_studio_agent',operator:'equals',value:'true',params:{cohortId:agent.id}};
 assert.equal(store.configuredAudienceRuleMatches(userId,rule,ws),true);
 const db=store.predictiveDatabase(),before=db.prepare('SELECT count(*) n FROM decisioning_members WHERE agent_id=?').get(agent.id).n;
 enrollDecisioningMember(db,ws,agent.id,userId,'same-source',new Date().toISOString());enrollDecisioningMember(db,ws,agent.id,userId,'same-source',new Date().toISOString());
 assert.equal(db.prepare('SELECT count(*) n FROM decisioning_members WHERE agent_id=?').get(agent.id).n,before+1);
});
test('Canvas validates foreign and Draft local destinations before activation even with zero users',()=>{
 const config=defaultDecisioningConfig();const draft=service.createDecisioningDraft({workspaceId:ws,name:'Unpublished',data:{config}});
 for(const [name,id,workspaceId] of [['Draft',draft.id,ws],['Foreign',live.id,'empty-workspace']]){
  const canvas=store.createCanvas({name:'Invalid '+name,workspaceId,wizard:wizard(),graph:graph(id)});
  assert.throws(()=>store.launchCanvasGraph(canvas.id),/active|publish|workspace|not found/i);assert.equal(store.getCanvasWorkspace(canvas.id).canvas.status,'Draft');
 }
});
test('legacy run action routes the local agent to the numeric engine without an LLM endpoint',async()=>{
 delete process.env.WORKSPACE_AI_ENDPOINT;delete process.env.WORKSPACE_AI_API_KEY;
 const result=await workspaceAction('agents',{action:'run',id:live.id,workspaceId:ws});assert.ok(result);assert.equal(typeof result.processed,'number');
});
