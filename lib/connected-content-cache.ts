import 'server-only';

import {createHash,randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {canvasConnectedContentHeaders,fetchCanvasConnectedContent,type ConnectedContentResult} from './canvas-connected-content';
import type {ConnectedContentRequest} from './email-liquid';

import {boundedOrigin,hostLayer,redisLayer,fresh,type CacheEntry} from './connected-content-layers';
type CacheStatus='hit'|'miss'|'expired'|'bypass';
export type ConnectedContentRead=ConnectedContentResult&{cache:CacheStatus;layer?:string;reason?:string;waitMs?:number};
const maxCacheBytes=1024*1024;

export function connectedContentCacheSeconds(request:ConnectedContentRequest){
 if(request.noCache||request.userSpecific)return 0;
 return request.cacheMaxAge??(request.method==='POST'?0:300);
}

function cacheKey(workspaceId:string,request:ConnectedContentRequest){
 const headers=[...canvasConnectedContentHeaders(request)].sort(([a],[b])=>a.localeCompare(b));
 return createHash('sha256').update(JSON.stringify([workspaceId,request.method??'GET',request.url,headers,request.body??''])).digest('hex');
}

export function initializeConnectedContentCache(db:DatabaseSync){
 db.exec(`
  CREATE TABLE IF NOT EXISTS connected_content_cache (
   workspace_id TEXT NOT NULL, cache_key TEXT NOT NULL, body_json TEXT, stored_at INTEGER,
   expires_at INTEGER, lease TEXT, lease_until INTEGER, PRIMARY KEY(workspace_id,cache_key)
  );
  CREATE INDEX IF NOT EXISTS connected_content_expiry ON connected_content_cache(expires_at);
 `);
}

export function pruneConnectedContentCache(db:DatabaseSync,at:string){
 db.prepare('DELETE FROM connected_content_cache WHERE expires_at<=? AND lease IS NULL').run(Date.parse(at));
 db.prepare('DELETE FROM connected_content_cache WHERE body_json IS NULL AND lease_until<=?').run(Date.now());
}

export async function readConnectedContent(db:DatabaseSync,workspaceId:string,request:ConnectedContentRequest,at:string,idempotencyKey?:string):Promise<ConnectedContentRead>{
 const ttl=connectedContentCacheSeconds(request);
 const origin=()=>fetchCanvasConnectedContent(request,idempotencyKey);
 if(!ttl)return {...await origin(),cache:'bypass',layer:'origin',reason:request.noCache?'no_cache':request.userSpecific?'personal':'post'};
 let key:string;
 try{key=cacheKey(workspaceId,request);}catch{return {status:'Unavailable',cache:'bypass',reason:'configuration'};}
 const start=Date.now(),stamp=Date.parse(at),lease=randomUUID();
 // Respect injected runtime clocks while advancing the clock during a live batch.
 const clock=()=>Math.abs(stamp-start)<60000?Date.now():stamp;
 const host=hostLayer(db),cluster=redisLayer('CLUSTER');
 const hit=(row:CacheEntry,layer:string):ConnectedContentRead=>({status:'Completed',value:JSON.parse(row.body),cache:'hit',layer,waitMs:Date.now()-start});
 const local=await host.get(key);
 if(fresh(local,clock(),ttl))return hit(local,'host');
 let fetched:ConnectedContentResult|undefined;
 try{
  while(Date.now()-start<13000){
   const now=Date.now(),time=clock();
   const row=cluster?await cluster.get(key):db.prepare('SELECT body_json AS body,stored_at AS stored,expires_at AS expires FROM connected_content_cache WHERE workspace_id=? AND cache_key=? AND body_json IS NOT NULL').get(workspaceId,key) as CacheEntry|undefined;
   if(fresh(row,time,ttl)){
    await host.set(key,row,clock());
    return hit(row,cluster?'redis':'sqlite');
   }
   const held=cluster?await cluster.claim(key,lease,row):db.prepare(`
    INSERT INTO connected_content_cache(workspace_id,cache_key,lease,lease_until) VALUES(?,?,?,?)
    ON CONFLICT(workspace_id,cache_key) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
    WHERE (connected_content_cache.lease IS NULL OR connected_content_cache.lease_until<=?)
     AND (connected_content_cache.body_json IS NULL OR connected_content_cache.stored_at>? OR min(connected_content_cache.expires_at,connected_content_cache.stored_at+?)<=?)`)
    .run(workspaceId,key,lease,now+12000,now,time,ttl*1000,time).changes;
   if(!held){await delay(25);continue;}
   const waitMs=Date.now()-start;
   fetched=await origin();
   const stored=clock(),body=fetched.status==='Completed'?JSON.stringify(fetched.value):undefined;
   const large=body!==undefined&&fetched.status==='Completed'&&(fetched.bytes??Buffer.byteLength(body))>maxCacheBytes;
   const entry=body!==undefined&&!large?{body,stored,expires:stored+ttl*1000}:undefined;
   const applied=cluster?await cluster.finish(key,lease,entry):entry?
    db.prepare(`UPDATE connected_content_cache SET body_json=?,stored_at=?,expires_at=?,lease=NULL,lease_until=NULL
      WHERE workspace_id=? AND cache_key=? AND lease=? AND lease_until>?`).run(entry.body,stored,entry.expires,workspaceId,key,lease,Date.now()).changes:
    db.prepare('DELETE FROM connected_content_cache WHERE workspace_id=? AND cache_key=? AND lease=?').run(workspaceId,key,lease).changes;
   if(applied&&entry)await host.set(key,entry,clock());
   return {...fetched,cache:row||local?'expired':'miss',layer:'origin',waitMs,reason:large?'size':!applied?'lease_lost':undefined};
  }
  return {status:'Retryable',cache:'miss',reason:'lease_timeout'};
 }catch{
  return {...(fetched??await boundedOrigin(request.url,origin)),cache:'bypass',layer:'origin',reason:'cache_offline'};
 }
}

export type ContentRetryController={
 before:(operation:string,request:ConnectedContentRequest)=>void|ConnectedContentRead;
 after:(operation:string,request:ConnectedContentRequest,result:ConnectedContentRead)=>void;
};

/** Replays a synchronous Liquid render after fetching only the tags it actually visited. */
export async function renderWithConnectedContent<T>(
 db:DatabaseSync,workspaceId:string,at:string,dispatchId:string,
 render:(resolve:(request:ConnectedContentRequest)=>unknown)=>T,
 allowRetry=true,controller?:ContentRetryController,
){
 const responses=new Map<string,ConnectedContentResult>();
 for(let replay=0;replay<=64;replay++){
  let pending:{key:string;request:ConnectedContentRequest}|undefined;
  const occurrence=new Map<string,number>();
  try{
   return render(request=>{
    const base=JSON.stringify(request),index=(occurrence.get(base)??0)+1;
    occurrence.set(base,index);
    const key=JSON.stringify([base,request.noCache||request.method==='POST'&&!request.cacheMaxAge?index:0]);
    const response=responses.get(key);
    if(response?.status==='Completed')return response.value;
    if(response?.status==='Unavailable')return undefined;
    if(response)throw new Error('Connected Content request retries exhausted.');
    pending={key,request};
    throw new Error('Waiting for Connected Content.');
   });
  }catch(error){
   if(!pending)throw error;
   const {key,request}=pending as {key:string;request:ConnectedContentRequest};
   let identity='';
   try{identity=cacheKey(workspaceId,request);}catch{responses.set(key,{status:'Unavailable'});continue;}
   const id=createHash('sha256').update(JSON.stringify([workspaceId,dispatchId,key,identity])).digest('hex');
   const completed=controller?.before(id,request);
   if(completed){responses.set(key,completed);continue;}
   const first=await readConnectedContent(db,workspaceId,request,at,id);
   if(allowRetry&&request.retry&&first.status==='Retryable'){
    // Probe only the current failure branch. The caller rolls back render side effects.
    db.exec('SAVEPOINT connected_failure_probe');
    try{
     render(probe=>{
      if(JSON.stringify(probe)===JSON.stringify(request))return undefined;
      const existing=responses.get(JSON.stringify([JSON.stringify(probe),0]));
      if(!existing)throw Error('Unvisited tag');
      return existing.status==='Completed'?existing.value:undefined;
     });
    }catch(error){if(error instanceof Error&&error.message.includes('Message aborted:'))throw error;}
    finally{db.exec('ROLLBACK TO connected_failure_probe; RELEASE connected_failure_probe');}
   }
   controller?.after(id,request,first);
   let result:ConnectedContentResult=first;
   for(let attempt=1;!controller&&allowRetry&&request.retry&&result.status==='Retryable'&&attempt<=5;attempt++){
    await delay(1000*2**attempt);
    result=await readConnectedContent(db,workspaceId,request,new Date().toISOString(),id);
   }
   responses.set(key,!allowRetry||!request.retry?result.status==='Retryable'?{status:'Unavailable'}:result:result);
  }
 }
 throw new Error('The message contains too many Connected Content requests.');
}
