import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,test} from 'node:test';

import '../scripts/register-runtime.mjs';
registerHooks({resolve(specifier,context,next){
 if(specifier==='server-only')return {url:'data:text/javascript,',shortCircuit:true};
 return next(specifier,context);
}});
const directory=mkdtempSync(join(tmpdir(),'decisioning-creative-sources-'));
process.env.BRAZE_DATABASE_PATH=join(directory,'store.sqlite');
after(()=>rmSync(directory,{force:true,recursive:true}));

test('Go imports scoped authored snapshots without pulling campaign sending settings or mutating sources',async()=>{
 const db=await import('../lib/braze-store.ts');
 const route=await import('../app/api/decisioning/creative-sources/route.ts');
 const ws='creative-workspace';
 const template=db.createResource({type:'email-templates',name:'Spring template',status:'Active',data:{workspaceId:ws,subject:'Template subject',body:'Template body',emailEditorMode:'plain',config:{emailSending:{bcc:'private@example.test'}}}});
 const campaign=db.upsertCampaign({id:'cmp_creative_source',name:'Spring campaign',channel:'email',status:'Draft',subject:'Campaign subject',body:'<p>Base campaign</p>',config:{workspaceId:ws,variants:[{id:'primary',name:'Primary',subject:'Campaign subject',body:'<p>Base campaign</p>'},{id:'second',name:'B',subject:'Campaign subject B',body:'<p>Alternative content</p>'}],emailSending:{bcc:'private@example.test'}}});
 const foreign=db.createResource({type:'email-templates',name:'Foreign email',status:'Active',data:{workspaceId:'foreign',subject:'Other',body:'<p>Secret content</p>'}});
 const canvas=db.createCanvas({workspaceId:ws,name:'Journey source',graph:{nodes:[{id:'entry',kind:'entry',label:'Entry',x:0,y:0},{id:'email-a',kind:'message',label:'Reminder',x:0,y:100,config:{channel:'email',subject:'Canvas subject',message:'<p>Canvas creative</p>'}}],edges:[['entry','email-a']]}});
 async function get(params={}){
  return route.GET(new Request('http://localhost/api/decisioning/creative-sources?'+new URLSearchParams({workspaceId:ws,...params})));
 }
 const list=await get();assert.equal(list.status,200);
 const {sources}=await list.json();
 assert.ok(sources.every(source=>!('body' in source)&&!('config' in source)));
 assert.ok(sources.some(s=>s.type==='template'&&s.id===template.id));
 assert.ok(sources.some(s=>s.type==='campaign'&&s.id===campaign.id&&s.variantIndex===1));
 assert.ok(sources.some(s=>s.type==='canvas'&&s.id===canvas.id&&s.stepId==='email-a'));
 assert.ok(!sources.some(s=>s.id===foreign.id));
 assert.equal((await get({type:'template',id:foreign.id})).status,404);

 for(const [params,subject,body] of [
  [{type:'template',id:template.id},'Template subject','<pre>Template body</pre>'],
  [{type:'campaign',id:campaign.id,variantIndex:'1'},'Campaign subject B','<p>Alternative content</p>'],
  [{type:'canvas',id:canvas.id,stepId:'email-a'},'Canvas subject','<p>Canvas creative</p>'],
 ]){
  const response=await get(params);assert.equal(response.status,200);
  const {creative}=await response.json();assert.equal(creative.subject,subject);assert.equal(creative.body,body);
  assert.equal(creative.source.id,params.id);assert.ok(creative.source.revision);
  assert.ok(!JSON.stringify(creative).includes('private@example.test'));
 }
 assert.equal(db.getResource(template.id).updatedAt,template.updatedAt);
 assert.equal(db.getCampaign(campaign.id).edited,campaign.edited);
 assert.equal(db.getCanvas(canvas.id).updatedAt,canvas.updatedAt);
 const source=sources.find(s=>s.id===template.id);
 db.updateResource(template.id,{data:{...template.data,body:'Revised template body'}});
 assert.equal((await get({type:'template',id:template.id,revision:source.revision})).status,409);
});
