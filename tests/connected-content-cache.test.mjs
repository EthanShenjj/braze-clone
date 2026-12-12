import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import '../scripts/register-runtime.mjs';
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier,context,next){return specifier==='server-only'?{url:'data:text/javascript,export {}',shortCircuit:true}:next(specifier,context);}});

const {initializeConnectedContentCache,readConnectedContent,renderWithConnectedContent}=await import('../lib/connected-content-cache.ts');
const {renderBrazeLiquid}=await import('../lib/email-liquid.ts');
const at='2026-12-12T09:00:00.000Z',url='https://1.1.1.1/cache';
const request={url,retry:false};

test('A workspace cache respects request identity, age, authentication, method and size',async t=>{
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 const db=new DatabaseSync(':memory:');
 initializeConnectedContentCache(db);
 let calls=0;
 t.mock.method(globalThis,'fetch',async destination=>{
  calls++;
  return String(destination).endsWith('/large')?new Response('x'.repeat(1024*1024+1)):Response.json({calls});
 });
 try{
  const result=await Promise.all([readConnectedContent(db,'a',request,at),readConnectedContent(db,'a',request,at)]);
  assert.deepEqual(result.map(row=>row.cache).sort(),['hit','miss']);
  assert.equal(calls,1);
  assert.equal((await readConnectedContent(db,'b',request,at)).cache,'miss');
  assert.equal((await readConnectedContent(db,'a',{...request,headers:{Authorization:'Bearer fixture'}},at)).cache,'miss');
  assert.equal((await readConnectedContent(db,'a',request,'2026-12-12T09:04:59.000Z')).cache,'hit');
  assert.equal((await readConnectedContent(db,'a',request,'2026-12-12T09:05:00.000Z')).cache,'expired');
  assert.equal((await readConnectedContent(db,'a',{...request,method:'POST'},at)).cache,'bypass');
  assert.equal((await readConnectedContent(db,'a',{...request,method:'POST',cacheMaxAge:300},at)).cache,'miss');
  assert.equal((await readConnectedContent(db,'a',{...request,method:'POST',cacheMaxAge:300},at)).cache,'hit');
  assert.equal((await readConnectedContent(db,'a',{...request,noCache:true,cacheMaxAge:300},at)).cache,'bypass');
  const large=await readConnectedContent(db,'a',{...request,url:'https://1.1.1.1/large'},at);
  assert.equal(large.status,'Completed');
  assert.equal(large.bytes,1024*1024+1);
  assert.equal((await readConnectedContent(db,'a',{...request,url:'https://1.1.1.1/large'},at)).cache,'miss');
 }finally{delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;db.close();}
});

test('Explicit bypass and uncacheable POST repeat; user-specific caching is scoped to one render',async t=>{
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 const db=new DatabaseSync(':memory:');
 initializeConnectedContentCache(db);
 let calls=0;
 t.mock.method(globalThis,'fetch',async()=>Response.json({calls:++calls}));
 const render=(source,id)=>renderWithConnectedContent(db,'a',at,id,resolver=>renderBrazeLiquid(source,{user_id:'one',__resolveConnectedContent:resolver}));
 try{
  const noCache=`{% connected_content ${url} :no_cache :save item %}{{ item.calls }}`;
  assert.equal(await render(noCache+noCache,'no-cache'),'12');
  const noPostCache=`{% connected_content ${url} :method post :save item %}{{ item.calls }}`;
  assert.equal(await render(noPostCache+noPostCache,'post'),'34');
  const personal='{% connected_content https://1.1.1.1/cache?u={{${user_id}}} :save item %}{{ item.calls }}';
  assert.equal(await render(personal+personal,'private1'),'55');
  assert.equal(await render(personal+personal,'private2'),'66');
  assert.equal(db.prepare('SELECT count(*) AS size FROM connected_content_cache').get().size,0);
 }finally{delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;db.close();}
});
test('Direct identifiers stay private, plain field names and assigned aliases follow resolved cache keys',()=>{
 const requests=[];
 const render=src=>renderBrazeLiquid(src,{email:'example',__resolveConnectedContent:r=>requests.push(r)});
 for(const name of ['user_id','braze_id','email','email_address','phone_number','date_of_birth']){
  render('{% connected_content '+url+'?v={{${'+name+'}}} :save output %}');
  assert.equal(requests.at(-1).userSpecific,true,name);
 }
 render('{% connected_content '+url+'/email?email=static :save output %}');
 assert.ok(!requests.at(-1).userSpecific);
 render('{% assign alias = ${email} %}{% connected_content '+url+'?v={{alias}} :save output %}');
 assert.ok(!requests.at(-1).userSpecific);
 for(const age of [299,14401])assert.throws(()=>render('{% connected_content '+url+' :cache_max_age '+age+' %}'),/between/);
 for(const age of [300,14400])render('{% connected_content '+url+' :cache_max_age '+age+' %}');
});

test('Host eviction preserves remaining shared TTL and a shorter reader cannot extend it',async t=>{
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 process.env.BRAZE_CC_LRU_SIZE='1';
 const db=new DatabaseSync(':memory:');initializeConnectedContentCache(db);
 let calls=0;t.mock.method(globalThis,'fetch',async()=>Response.json({calls:++calls}));
 try{
  const long={...request,cacheMaxAge:14400};
  const read=(r,offset=0)=>readConnectedContent(db,'a',r,new Date(Date.parse(at)+offset*1000).toISOString());
  await read(long);
  assert.equal((await read(long,1)).layer,'host');
  await read({...request,url:url+'/evict'});
  assert.equal((await read(long,299)).layer,'sqlite');
  assert.equal((await read(request,300)).cache,'expired');
  assert.equal(calls,3);
  process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='';
  assert.equal((await read(long,301)).status,'Unavailable');
 }finally{delete process.env.BRAZE_CC_LRU_SIZE;delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;db.close();}
});

test('Shared Redis REST leases, one origin fetch, host fallback and cache outage',async t=>{
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 process.env.BRAZE_CC_CLUSTER_URL='https://cluster.invalid';
 process.env.BRAZE_CC_HOST_URL='https://host.invalid';
 const db=new DatabaseSync(':memory:');initializeConnectedContentCache(db);
 const rows=new Map();let calls=0,offline=false;
 t.mock.method(globalThis,'fetch',async(target,options)=>{
  const host=new URL(target).hostname;
  if(host==='1.1.1.1'){calls++;return Response.json({calls});}
  if(host==='host.invalid'||offline)throw Error('unavailable');
  const [cmd,script,,key,lock,arg,value]=JSON.parse(options.body);
  if(cmd==='GET')return Response.json({result:rows.get(script)??null});
  assert.equal(cmd,'EVAL');
  if(script.includes("'NX'")){
   if(rows.has(lock)||(rows.get(key)??'')!==arg)return Response.json({result:0});
   rows.set(lock,value);
  }else{
   if(rows.get(lock)!==arg)return Response.json({result:0});
   if(value)rows.set(key,value);
   rows.delete(lock);
  }
  return Response.json({result:1});
 });
 try{
  const reads=await Promise.all([1,2].map(()=>readConnectedContent(db,'a',request,at)));
  assert.equal(calls,1);assert.ok(reads.some(r=>r.layer==='redis'));
  offline=true;
  assert.equal((await readConnectedContent(db,'a',request,at)).reason,'cache_offline');
  assert.equal(calls,2);
 }finally{delete process.env.BRAZE_CC_CLUSTER_URL;delete process.env.BRAZE_CC_HOST_URL;delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;db.close();}
});

test('302 and 404 do not retry, failed save leaves previous variable, explicit abort wins',async t=>{
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 const db=new DatabaseSync(':memory:');initializeConnectedContentCache(db);
 let calls=0,status=302;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return new Response('',{status});});
 const render=source=>renderWithConnectedContent(db,'a',at,'dispatch',resolve=>renderBrazeLiquid(source,{__resolveConnectedContent:resolve}));
 try{
  const tag='{% connected_content '+url+' :retry :save item %}';
  assert.equal(await render(tag+'{{item}}'),'');
  status=404;assert.equal(await render(tag+'{{item}}'),'');
  status=500;assert.equal(await render('{% assign item = "previous" %}'+tag.replace(':retry','')+'{{item}}'),'previous');
  await assert.rejects(render(tag+'{% if item == nil %}{% abort_message("stop") %}{% endif %}'),/Message aborted/);
  assert.equal(calls,4);
 }finally{delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;db.close();}
});
test('Only bodies through 1 MiB enter a shared cache and the local reader rejects over 2 MiB',async t=>{
 const db=new DatabaseSync(':memory:');
 initializeConnectedContentCache(db);
 process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
 t.mock.method(globalThis,'fetch',async endpoint=>new Response('x'.repeat(Number(new URL(endpoint).searchParams.get('size')))));
 const bySize=bytes=>readConnectedContent(db,'fixture',{...request,url:url+'?size='+bytes},at);
 try{
  assert.equal((await bySize(1048576)).status,'Completed');
  assert.equal((await bySize(1048576)).cache,'hit');
  assert.equal((await bySize(1048577)).reason,'size');
  assert.equal((await bySize(2097152)).status,'Completed');
  assert.equal((await bySize(2097153)).status,'Unavailable');
  assert.equal(db.prepare('SELECT count(*) n FROM connected_content_cache').get().n,1);
 }finally{db.close();delete process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS;}
});
