import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import '../scripts/register-runtime.mjs';
import {registerHooks} from 'node:module';
registerHooks({resolve(name,context,next){return name==='server-only'?{url:'data:text/javascript,export {}',shortCircuit:true}:next(name,context);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'optimizer-access-')),'db.sqlite');
const store=await import('../lib/braze-store.ts');
const report=await import('../app/api/reports/optimizer/route.ts');
const profile=await import('../app/api/audience/users/[id]/route.ts');
const token='view'.repeat(10),tokenHash=createHash('sha256').update(token).digest('hex');
function grant(scopes,teams){
 process.env.BRAZE_WORKSPACE_FEATURE_ACCESS=JSON.stringify([{tokenHash,workspaces:{local:scopes},...(teams?{teams:{local:teams}}:{})}]);
}
function request(body,path='reports/optimizer?workspaceId=local'){
 return new Request('https://example.test/api/'+path,{headers:{authorization:'Bearer '+token},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
}
test('Saved, cloned, revoked and mixed-team reports recheck edit, delete and export at the server',async()=>{
 const graph={nodes:[{id:'entry',label:'Start',kind:'entry',x:0,y:0},{id:'step',label:'Message',kind:'optimizer',x:100,y:50,config:{channel:'push'}}],edges:[['entry','step']]};
 const keys=['A','B'].map(team=>{
  const canvas=store.createCanvas({name:'Report team '+team,workspaceId:'local'});
  const raw=store.getResource(canvas.id);
  store.updateResource(canvas.id,{data:{...raw.data,...graph,teamIds:[team]}});
  return JSON.stringify([canvas.id,'step']);
 });
 const config={steps:keys,zone:'UTC',group:'components'};
 const post=body=>report.POST(request(body));
 grant(['reports.read']);
 assert.equal((await post({action:'save',config,name:'Mixed'})).status,403);
 grant(['reports.read','reports.edit']);
 const saved=await post({action:'save',config,name:'Mixed'});
 assert.equal(saved.status,200);
 const {id}=await saved.json();
 assert.ok(id);
 assert.equal((await post({action:'clone',id,name:'Copy'})).status,200);
 assert.equal((await post({action:'delete',id,revision:1})).status,403);
 grant(['reports.read','reports.edit'],['A']);
 assert.equal((await report.GET(request()).json()).saved.length,0);
 for(const action of ['run','clone','csv'])assert.equal((await post({action,id})).status,403);
 assert.equal((await post({action:'run',config:{...config,steps:keys.slice(0,1)}})).status,200);
 assert.equal((await post({action:'run',config:{...config,steps:keys.slice(0,1),channel:'push'}})).status,403);
 grant(['reports.read','reports.delete']);
 assert.equal((await post({action:'delete',id,revision:1})).status,200);
 grant([]);
 assert.equal(report.GET(request()).status,403);
});
test('Redacted profile history exposes send identifiers without body, destination or raw receipts',async()=>{
 store.applyProfileRows([{external_id:'restricted',email:'redact@example.test',first_name:'Private'}]);
 store.upsertCampaign({id:'cmp_restricted',name:'Fixture',channel:'email',config:{workspaceId:'local'}});
 const db=store.predictiveDatabase();
 db.prepare("INSERT INTO message_events VALUES('private','cmp_restricted','email','restricted','sent',?,?)").run(new Date().toISOString(),JSON.stringify({message:'personalized private body',destination:'redact@example.test',attributes:{providerId:'provider-secret'}}));
 grant(['data.read']);
 const read=path=>profile.GET(request(null,'audience/users/restricted?workspaceId=local'+path),{params:Promise.resolve({id:'restricted'})});
 const history=await (await read('&history=1')).json();
 assert.equal(history.messages.length,1);
 assert.doesNotMatch(JSON.stringify(history),/redact@example|personalized|provider-secret/);
 assert.equal((await (await read('')).json()).user.email,'');
 grant(['data.read','data.pii','data.custom_pii']);
 assert.match(await (await read('&history=1')).text(),/personalized private body/);
 grant([]);
 assert.equal((await read('&history=1')).status,403);
});
