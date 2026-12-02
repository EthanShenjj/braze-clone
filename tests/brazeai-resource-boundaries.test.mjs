import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
registerHooks({resolve(s,c,n){if(s==='server-only')return{url:'data:text/javascript,export {}',shortCircuit:true};if(s.startsWith('@/'))return n(new URL('../'+s.slice(2)+'.ts',import.meta.url).href,c);if(s.startsWith('.')&&c.parentURL?.startsWith('file:')){const p=new URL(s,c.parentURL);if(!/\.[a-z]+$/i.test(p.pathname)&&existsSync(fileURLToPath(p)+'.ts'))return n(p.href+'.ts',c);}return n(s,c);}});
process.env.BRAZE_DATABASE_PATH=join(mkdtempSync(join(tmpdir(),'ai-resource-boundary-')),'test.sqlite');
const route=await import('../app/api/resources/[type]/route.ts');
test('generic resources cannot bypass Recommendation or Decisioning publication and revisions',async()=>{
 for(const type of ['recommendations','ai-decisioning'])for(const method of ['POST','PATCH','DELETE']){
  const request=new Request(`http://localhost/api/resources/${type}?id=missing`,{method,...(method==='DELETE'?{}:{body:JSON.stringify({id:'missing',name:'Bypass',status:'Active',data:{workspaceId:'local'}})})});
  const response=await route[method](request,{params:Promise.resolve({type})});assert.equal(response.status,400,method+' '+type);assert.match((await response.json()).error,/dedicated|cannot be deleted/);
 }
});
test('ordinary content resources continue using their existing editor endpoint',async()=>{
 const response=await route.POST(new Request('http://localhost/api/resources/content-blocks',{method:'POST',body:JSON.stringify({name:'Example block',data:{content:'Hello'}})}),{params:Promise.resolve({type:'content-blocks'})});assert.equal(response.status,201);
});
