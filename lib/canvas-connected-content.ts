import 'server-only';

import { assertWebhookPublicAddress } from './webhook-delivery';
import { canvasContextByteLimit } from './canvas-context-model';
import type { ConnectedContentRequest } from './email-liquid';

export type ConnectedContentResult =
 | { status: 'Completed'; value: unknown; bytes?:number; httpStatus?:number }
 | { status: 'Unavailable' | 'Retryable'; httpStatus?:number };

export function canvasConnectedContentDestination(value:string) {
 let url:URL;
 try{url=new URL(value);}catch{throw new Error('Invalid Connected Content URL.');}
 const allowed=(process.env.CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS??'').split(',').map(host=>host.trim().toLowerCase());
 if(url.protocol!=='https:'||url.username||url.password||url.port||!allowed.includes(url.hostname))
  throw new Error('The Connected Content host is not enabled.');
 return url;
}

export function canvasConnectedContentHeaders(input:ConnectedContentRequest,idempotencyKey?:string){
 const url=canvasConnectedContentDestination(input.url);
  const configured=process.env.CANVAS_CONNECTED_CONTENT_AUTHORIZATION;
  const credentials=configured?JSON.parse(configured) as Record<string,unknown>:{};
  const authorization=Object.hasOwn(credentials,url.hostname)?credentials[url.hostname]:undefined;
  const headers=new Headers();
  for(const [name,value] of Object.entries(input.headers??{})){
   if(/^(?:connection|content-length|host|proxy-.*|transfer-encoding|upgrade)$/i.test(name))continue;
   headers.set(name,value);
  }
  if(typeof authorization==='string')headers.set('Authorization',authorization);
  if(input.contentType)headers.set('Content-Type',input.contentType);
  if(idempotencyKey&&input.method==='POST')headers.set('Idempotency-Key',idempotencyKey);
 return headers;
}

export async function fetchCanvasConnectedContent(input:ConnectedContentRequest,idempotencyKey?:string):Promise<ConnectedContentResult> {
 try {
  const url=canvasConnectedContentDestination(input.url);
  await assertWebhookPublicAddress(url);
  const headers=canvasConnectedContentHeaders(input,idempotencyKey);
  if(input.body&&new TextEncoder().encode(input.body).length>canvasContextByteLimit)return {status:'Unavailable'};
  const response=await fetch(url,{method:input.method??'GET',headers,body:input.body,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10_000)});
  if(!response.ok){
   await response.body?.cancel();
   return {status:response.status>=400&&response.status!==404?'Retryable':'Unavailable',httpStatus:response.status};
  }
  const reader=response.body?.getReader();
  if(!reader)return {status:'Unavailable'};
  const decoder=new TextDecoder();
  let bytes=0,raw='';
  while (true) {
   const {value,done}=await reader.read();
   if(done)break;
   bytes+=value.length;
   if(bytes>2*1024*1024){await reader.cancel();return {status:'Unavailable'};}
   raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
  if(!raw.trim())return {status:'Unavailable'};
  try{return {status:'Completed',value:JSON.parse(raw),bytes,httpStatus:response.status};}
  catch{return {status:'Completed',value:raw,bytes,httpStatus:response.status};}
 }catch(error){
  return {status:error instanceof TypeError||error instanceof DOMException?'Retryable':'Unavailable'};
 }
}
