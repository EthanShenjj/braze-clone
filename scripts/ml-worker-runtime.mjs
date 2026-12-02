import {mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import path from 'node:path';

export function parseWorkerOptions(argv,name){
 const environmentKey=name==='ml'?'ML_WORKER_HEALTH_FILE':'DECISIONING_WORKER_HEALTH_FILE';
 const directory=path.dirname(process.env.BRAZE_DATABASE_PATH??path.join(process.cwd(),'.data/braze-local.sqlite'));
 const daemonFile=process.env[environmentKey]??path.join(directory,name+'-worker-health.json');
 const config={once:false,at:undefined,workspaceId:undefined,limit:1,intervalMs:10000,healthCheck:false,livenessCheck:false,help:false,healthFile:undefined};
 const integer=(value,label,max)=>{
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<1||n>max)throw new Error(`${label} must be between 1 and ${max}.`);
  return n;
 };
 for(let i=0;i<argv.length;i++){
  const arg=argv[i];
  if(arg==='--once')config.once=true;
  else if(arg==='--health-check')config.healthCheck=true;
  else if(arg==='--liveness-check')config.livenessCheck=true;
  else if(arg==='--help')config.help=true;
  else if(['--at','--limit','--interval-ms','--health-file','--workspace-id'].includes(arg)){
   const value=argv[++i];if(!value)throw new Error(`Provide ${arg}.`);
   if(arg==='--at'){
    if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))throw new Error('Provide --at as an ISO timestamp with a timezone.');
    config.at=new Date(value).toISOString();
   }else if(arg==='--limit')config.limit=integer(value,'limit',5);
   else if(arg==='--interval-ms')config.intervalMs=integer(value,'interval',2147483647);
   else if(arg==='--workspace-id'){
    if(value.length>150||!value.trim())throw new Error('Provide a workspace ID.');
    config.workspaceId=value;
   }else config.healthFile=path.resolve(value);
  }else throw new Error(`Unknown worker option: ${arg}`);
 }
 if(config.at&&!config.once)throw new Error('--at requires --once.');
 if(Number(config.once)+Number(config.healthCheck)+Number(config.livenessCheck)>1)throw new Error('Choose one of --once, --health-check or --liveness-check.');
 config.healthFile??=config.once?`${daemonFile}.once-${process.pid}`:daemonFile;
 return config;
}
function checkWorkerHealth(file,now,ready){
 try{
  const value=JSON.parse(readFileSync(file,'utf8')),age=now-Date.parse(value.heartbeatAt);
  if(!['starting','running','idle','degraded'].includes(value.status)||!Number.isFinite(age)||age<0||age>60000||
     !Number.isSafeInteger(value.pid)||value.pid<1)return false;
  if(ready&&(!['running','idle'].includes(value.status)||value.error))return false;
  process.kill(value.pid,0);
  return true;
 }catch{return false;}
}
export function workerHealthIsLive(file,now=Date.now()){return checkWorkerHealth(file,now,false);}
export function workerHealthIsReady(file,now=Date.now()){return checkWorkerHealth(file,now,true);}

/** Each bounded domain gets a turn even when a preceding domain rejects. */
export async function runMLPass(handlers,options){
 const result={};
 for(const handler of handlers){
  try{result[handler.name]=await handler.run(options);}
  catch(error){result[handler.name]={error:error instanceof Error?error.message:String(error)};}
 }
 return result;
}
export async function runServiceWorker(name,loadHandlers,argv=process.argv.slice(2)){
 const config=parseWorkerOptions(argv,name);
 if(config.help){
  console.log(`${name} worker: --once [--at ISO] [--limit 1–5] [--workspace-id ID] | --interval-ms 10000 | --health-check | --liveness-check. Set --health-file PATH to override the default.`);
  return;
 }
 if(config.healthCheck||config.livenessCheck){
  const check=config.healthCheck?workerHealthIsReady:workerHealthIsLive;
  process.exitCode=check(config.healthFile)?0:1;
  return;
 }
 const [{predictiveDatabase},{setMLHeartbeat,mlWorkerError}]=await Promise.all([import('../lib/braze-store.ts'),import('../lib/ml-common.ts')]);
 const database=config.once?null:predictiveDatabase();
 const workerId=`${name}-${process.pid}`,kind=name==='ml'?'ml':'decisioning';
 const health={pid:process.pid,status:'starting',heartbeatAt:new Date().toISOString(),error:null,domains:{}};
 const writeHealth=()=>{
  health.heartbeatAt=new Date().toISOString();
  if(database)setMLHeartbeat(database,{workerId,kind,status:health.status,at:health.heartbeatAt,error:health.error,details:health.domains});
  mkdirSync(path.dirname(config.healthFile),{recursive:true});
  const temp=`${config.healthFile}.${process.pid}.tmp`;
  writeFileSync(temp,JSON.stringify(health),{mode:0o600});
  renameSync(temp,config.healthFile);
 };
 let stopping=false,wake=()=>{};
 const stop=()=>{stopping=true;wake();};
 process.on('SIGINT',stop);
 process.on('SIGTERM',stop);
 const heartbeat=setInterval(()=>{
  try{writeHealth();}catch(error){console.error(JSON.stringify({event:name+'_heartbeat_error',error:error.message}));}
 },5000);
 try{
  writeHealth();
  const handlers=await loadHandlers();
  while(!stopping){
   health.status=health.error?'degraded':'running';
   writeHealth();
   const domains=await runMLPass(handlers,{at:config.at,limit:config.limit,workspaceId:config.workspaceId,workerId});
   const failed=Object.values(domains).some(value=>value?.error||value?.results?.some(row=>['Failed','failed'].includes(row.state??row.status)));
   const engine=domains.recommendations?.engineHealth;
   health.domains=typeof engine?.available==='boolean'?{recommendations:{engineHealth:{
    available:engine.available,
    ...(engine.available&&typeof engine.engine==='string'?{engine:engine.engine}:{}),
   }}}:{};
   health.error=failed?mlWorkerError(kind):null;
   console.log(JSON.stringify({event:name+'_worker_pass',...domains}));
   if(config.once&&failed)process.exitCode=1;
   health.status=failed?'degraded':'idle';
   writeHealth();
   if(config.once||stopping)break;
   await new Promise(resolve=>{
    const timer=setTimeout(resolve,config.intervalMs);
    wake=()=>{clearTimeout(timer);resolve();};
   });
  }
 }finally{
  clearInterval(heartbeat);
  process.off('SIGINT',stop);
  process.off('SIGTERM',stop);
  health.status='stopped';
  writeHealth();
 }
}
