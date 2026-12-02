import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {tmpdir} from 'node:os';
import type {DatabaseSync} from 'node:sqlite';

export class MLRuntimeError extends Error {
 constructor(message:string,public status=400){super(message);this.name='MLRuntimeError';}
}
export const ML_MAX_USERS=25_000,ML_MAX_EVENTS=500_000,ML_MAX_ACTIONS=256;
export function mlWorkspace(value:unknown){
 if(typeof value!=='string'||!value.trim()||value.length>150)throw new MLRuntimeError('Provide a valid workspace ID.');
 return value;
}
export function mlRevision(previous:string,at=new Date().toISOString()){
 const before=Date.parse(previous),next=Date.parse(at);
 if(!Number.isFinite(before)||!Number.isFinite(next))throw new MLRuntimeError('Provide a valid revision timestamp.');
 return new Date(Math.max(before+1,next)).toISOString();
}
export async function mlBody(request:Request,maxBytes=200_000):Promise<Record<string,unknown>>{
 if(Number(request.headers.get('content-length'))>maxBytes)throw new MLRuntimeError('The request body is too large.',413);
 const reader=request.body?.getReader();if(!reader)throw new MLRuntimeError('Provide a JSON object.');
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const{done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw new MLRuntimeError('The request body is too large.',413);}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 let value:unknown;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new MLRuntimeError('Provide valid JSON.');}
 if(!value||typeof value!=='object'||Array.isArray(value))throw new MLRuntimeError('Provide a JSON object.');
 return value as Record<string,unknown>;
}
export async function mlResponse(operation:()=>unknown|Promise<unknown>){
 try{return Response.json(await operation(),{headers:{'Cache-Control':'no-store'}});}
 catch(error){const status=Number((error as {status?:number})?.status);return Response.json({error:error instanceof Error?error.message:'The operation failed.'},{status:Number.isInteger(status)&&status>=400&&status<=599?status:500,headers:{'Cache-Control':'no-store'}});}
}
export function initializeMLCommon(db:DatabaseSync){
 db.exec(`CREATE TABLE IF NOT EXISTS ml_write_lock(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL);
 INSERT OR IGNORE INTO ml_write_lock VALUES(1,0);
 CREATE TABLE IF NOT EXISTS ml_heartbeats(worker_id TEXT PRIMARY KEY,kind TEXT NOT NULL,heartbeat_at TEXT NOT NULL,status TEXT NOT NULL,error TEXT,details_json TEXT NOT NULL);`);
}
/** A nested savepoint acquires a writer before any domain read can become stale. */
export function mlAtomic<T>(db:DatabaseSync,operation:()=>T):T{
 initializeMLCommon(db);const name='ml_'+randomUUID().replaceAll('-','');db.exec('SAVEPOINT '+name);
 try{db.exec('UPDATE ml_write_lock SET version=version WHERE id=1');const result=operation();if(result&&typeof(result as {then?:unknown}).then==='function')throw new Error('ML transactions must be synchronous.');db.exec('RELEASE '+name);return result;}
 catch(error){db.exec('ROLLBACK TO '+name);db.exec('RELEASE '+name);throw error;}
}
type Heartbeat={workerId:string;kind:'ml'|'decisioning';status:'starting'|'running'|'idle'|'degraded'|'stopped';at?:string;error?:string|null;details?:Record<string,unknown>};
export function mlWorkerError(kind:Heartbeat['kind']){
 return `The ${kind==='ml'?'ML':'Decisioning'} worker reported an error. Inspect worker logs.`;
}
export function setMLHeartbeat(db:DatabaseSync,value:Heartbeat){
 initializeMLCommon(db);db.prepare('INSERT INTO ml_heartbeats VALUES(?,?,?,?,?,?) ON CONFLICT(worker_id) DO UPDATE SET kind=excluded.kind,heartbeat_at=excluded.heartbeat_at,status=excluded.status,error=excluded.error,details_json=excluded.details_json').run(value.workerId,value.kind,value.at??new Date().toISOString(),value.status,value.error??null,JSON.stringify(value.details??{}));
}
export function mlWorkerStatus(db:DatabaseSync,kind:Heartbeat['kind'],at=new Date().toISOString()){
 const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ml_heartbeats'").get();
 const rows=(exists?db.prepare('SELECT heartbeat_at,status,error,details_json FROM ml_heartbeats WHERE kind=? ORDER BY heartbeat_at DESC').all(kind):[]) as Array<{heartbeat_at:string;status:string;error:string|null;details_json:string}>;
 const live=rows.filter(row=>{
  const age=Date.parse(at)-Date.parse(row.heartbeat_at);
  return ['starting','running','idle','degraded'].includes(row.status)&&age>=0&&age<=60_000;
 });
 const ready=live.find(row=>['running','idle'].includes(row.status)&&!row.error);
 const latest=ready??live[0]??rows[0];
 return {
  active:Boolean(ready),
  live:live.length>0,
  heartbeatAt:latest?.heartbeat_at??null,
  status:latest?.status??'unavailable',
  error:latest&&(latest.error||latest.status==='degraded')?mlWorkerError(kind):null,
  details:latest?JSON.parse(latest.details_json) as Record<string,unknown>:{},
 };
}
export function mlPython(){return process.env.ML_PYTHON??process.env.PREDICTIVE_PYTHON??'python3';}
/** External Python and weights are provisioned by the host, never bundled into Next. */
export async function runMLPython<T=Record<string,unknown>>(script:string,payload:unknown,options:{timeoutMs?:number;maxInputBytes?:number;maxOutputBytes?:number}={}):Promise<T>{
 const encoded=JSON.stringify(payload),timeout=options.timeoutMs??120_000;
 if(Buffer.byteLength(encoded)>(options.maxInputBytes??32*1024*1024))throw new MLRuntimeError('The model input exceeds its 32 MiB limit.');
 const scriptPath=path.resolve(process.cwd(),script),scripts=path.join(process.cwd(),'scripts')+path.sep;
 if(!scriptPath.startsWith(scripts)||!scriptPath.endsWith('.py'))throw new MLRuntimeError('Choose a configured Python model script.');
 return new Promise((resolve,reject)=>{
  const child=spawn(/*turbopackIgnore: true*/ mlPython(),[scriptPath],{stdio:['pipe','pipe','pipe'],env:{...process.env,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',MKL_NUM_THREADS:'1',MPLCONFIGDIR:process.env.MPLCONFIGDIR??path.join(tmpdir(),'braze-ml-matplotlib')}});
  let out='',err='',finished=false;
  const finish=(error?:Error,result?:T)=>{if(finished)return;finished=true;clearTimeout(timer);if(error)reject(error);else resolve(result!);};
  const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new MLRuntimeError('The model exceeded its execution time limit. Inspect the worker or reduce the dataset.',503));},timeout);
  child.stdout.on('data',chunk=>{out+=chunk;if(Buffer.byteLength(out)>(options.maxOutputBytes??16*1024*1024)){child.kill('SIGKILL');finish(new MLRuntimeError('The model output exceeded its memory limit.',503));}});
  child.stderr.on('data',chunk=>{err=(err+chunk).slice(-4000);});child.stdin.on('error',()=>{});
  child.on('error',error=>finish(new MLRuntimeError(`Cannot start the model runtime: ${error.message}. Set ML_PYTHON or PREDICTIVE_PYTHON to the installed Python environment.`,503)));
  child.on('close',code=>{
   if(code!==0){let message=err.trim();try{const parsed=JSON.parse(message.split('\n').at(-1)!);message=String(parsed.error??message);}catch{}finish(new MLRuntimeError('The model failed: '+(message||'process exited without output'),503));return;}
   try{finish(undefined,JSON.parse(out) as T);}catch{finish(new MLRuntimeError('The model returned invalid JSON.',503));}
  });child.stdin.end(encoded);
 });
}
