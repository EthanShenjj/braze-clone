import '../scripts/register-runtime.mjs';
import {registerHooks} from 'node:module';
import {appendFileSync,readFileSync,existsSync} from 'node:fs';
registerHooks({resolve(name,context,next){return name==='server-only'?{url:'data:text/javascript,export {}',shortCircuit:true}:next(name,context);}});
process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS='1.1.1.1';
process.env.MESSAGE_DELIVERY_ENABLED='true';
process.env.MESSAGE_DELIVERY_ENDPOINT='https://braze-provider-fixture.invalid/';
process.env.MESSAGE_DELIVERY_API_KEY='fixture';
const log=process.env.BRAZE_DATABASE_PATH+'.calls';
const store=await import('../lib/braze-store.ts');
globalThis.fetch=async (target,options)=>{
 const name=String(target);
 if(name.includes('braze-provider-fixture.invalid')){
  appendFileSync(log,'dispatch\n');
  return Response.json({id:'receipt',status:'accepted',providerId:'receipt'});
 }
 const user=new URL(name).searchParams.get('user');
 const count=existsSync(log)?readFileSync(log,'utf8').split('\n').filter(x=>x===user).length:0;
 appendFileSync(log,user+'\n');
 if(user==='worker_a'&&count<2)return new Response('',{status:503});
 return Response.json({value:'ok'});
};
const id='cmp_restart_fixture';
if(process.argv[2]==='launch'){
 store.applyProfileRows(['worker_a','worker_b'].map(external_id=>({external_id,email:external_id+'@example.test',country:'FR'})));
 store.upsertCampaign({id,name:'Recovery',channel:'push',subject:'Test',
  body:'{% connected_content https://1.1.1.1/recovery?user={{${user_id}}} :retry :save item %}Hello {{item.value}}',
  config:{controlGroup:0,audienceGroups:[{id:'group',operator:'AND',exclude:false,rules:[{id:'ids',field:'id',operator:'contains',value:'worker_'}]}]}});
 const result=await store.launchCampaign(id);
 console.log(JSON.stringify(result.run));
}else{
 await store.processContentTasks(process.argv[3],100);
 if(process.argv[2]==='crash')process.kill(process.pid,'SIGKILL');
 console.log(JSON.stringify(store.campaignContentProgress(id,'local')));
}
