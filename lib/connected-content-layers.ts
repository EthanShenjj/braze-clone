import 'server-only';
import type {DatabaseSync} from 'node:sqlite';

export type CacheEntry={stored:number;expires:number;body:string};
export function fresh(entry:CacheEntry|undefined,at:number,seconds:number):entry is CacheEntry{
 return !!entry&&entry.stored<=at&&at<Math.min(entry.expires,entry.stored+seconds*1000);
}
const memory=new WeakMap<DatabaseSync,Map<string,CacheEntry>>();

// Redis REST endpoints accept JSON command arrays. No redirects with credentials.
export function redisLayer(layer:'HOST'|'CLUSTER'){
 const base=process.env['BRAZE_CC_'+layer+'_URL'];
 if(!base)return null;
 async function command(...args:(string|number)[]){
  const url=new URL(base!);
  if(url.protocol!=='https:'&&!(['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.protocol==='http:'))throw Error('Invalid cache endpoint');
  const token=process.env['BRAZE_CC_'+layer+'_TOKEN'];
  const response=await fetch(url,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(750),
   headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(args)});
  if(!response.ok)throw Error('Cache offline');
  const json=await response.json();
  if(json.error||!Object.hasOwn(json,'result'))throw Error('Invalid cache response');
  return json.result;
 }
 function keys(key:string){return ['cc:{'+key+'}:data','cc:{'+key+'}:lease'];}
 return {
  async get(key:string):Promise<CacheEntry|undefined>{
   const raw=await command('GET',keys(key)[0]);
   if(!raw)return;
   const data=JSON.parse(raw);
   if(typeof data.body!=='string'||!Number.isSafeInteger(data.stored)||!Number.isSafeInteger(data.expires))throw Error('Invalid entry');
   JSON.parse(data.body);
   return data;
  },
  async set(key:string,item:CacheEntry,ms:number){
   if(ms>0)await command('SET',keys(key)[0],JSON.stringify(item),'PX',ms);
  },
  async claim(key:string,owner:string,observed?:CacheEntry){
   return await command('EVAL',`if (redis.call('GET',KEYS[1]) or '') ~= ARGV[1] then return 0 end
    if redis.call('SET',KEYS[2],ARGV[2],'NX','PX',12000) then return 1 end return 0`,
    2,...keys(key),observed?JSON.stringify(observed):'',owner)===1;
  },
  async finish(key:string,owner:string,item?:CacheEntry){
   return await command('EVAL',`if redis.call('GET',KEYS[2]) ~= ARGV[1] then return 0 end
    if ARGV[2] ~= '' then redis.call('SET',KEYS[1],ARGV[2],'PX',ARGV[3]) end
    redis.call('DEL',KEYS[2]) return 1`,2,...keys(key),owner,item?JSON.stringify(item):'',item?item.expires-item.stored:0)===1;
  }
 };
}
export function hostLayer(db:DatabaseSync){
 const remote=redisLayer('HOST');
 const rows=memory.get(db)??new Map<string,CacheEntry>();
 memory.set(db,rows);
 const limit=Math.max(0,Math.min(1024,Number(process.env.BRAZE_CC_LRU_SIZE??64)||0));
 return {
  async get(key:string){
   if(remote)return remote.get(key).catch(()=>undefined);
   const hit=rows.get(key);
   if(hit){rows.delete(key);rows.set(key,hit);}
   return hit;
  },
  async set(key:string,item:CacheEntry,now:number){
   if(remote)return remote.set(key,item,item.expires-now).catch(()=>undefined);
   rows.delete(key);
   rows.set(key,item);
   while(rows.size>limit)rows.delete(rows.keys().next().value!);
  }
 };
}
const origins=new Map<string,number>();
export async function boundedOrigin<T>(url:string,read:()=>Promise<T>){
 const origin=new URL(url).origin,count=origins.get(origin)??0;
 if(count>=4)return {status:'Retryable' as const};
 origins.set(origin,count+1);
 try{return await read();}
 finally{
  const left=origins.get(origin)!-1;
  if(left)origins.set(origin,left);else origins.delete(origin);
 }
}
