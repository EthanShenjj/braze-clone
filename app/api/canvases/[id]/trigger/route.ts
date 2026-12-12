import {webhookPermissionError} from "@/lib/webhook-access";
import { getCanvasWorkspace, getCanvas, triggerCanvasRecipients, processCanvasRuntime } from "@/lib/braze-store";

export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function POST(request:Request,context:Context){
 const {id}=await context.params,input=await request.json().catch(()=>null),queryWorkspace=new URL(request.url).searchParams.get('workspaceId');
 const object=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
 if(!object(input)||Object.hasOwn(input,'userIds')===Object.hasOwn(input,'recipients'))
  return Response.json({error:'Provide userIds or recipients.'},{status:400});
 const explicit=input.recipients!==undefined;
 const recipients=explicit?input.recipients:Array.isArray(input.userIds)?input.userIds.map(userId=>({userId})):null;
 if(!Array.isArray(recipients)||!recipients.length||recipients.length>1000||recipients.some(recipient=>
  !object(recipient)||typeof recipient.userId!=='string'||!recipient.userId.trim()||
  recipient.context!==undefined&&(!object(recipient.context)||Object.hasOwn(recipient.context,'warehouseEventRef')))||
  input.properties!==undefined&&(!object(input.properties)||Object.hasOwn(input.properties,'warehouseEventRef'))||
  input.requestId!==undefined&&(typeof input.requestId!=='string'||!input.requestId.trim()||input.requestId.length>200))
  return Response.json({error:'Provide 1–1,000 recipients with valid user IDs and optional context.'},{status:400});
 const workspaceId=queryWorkspace??input.workspaceId;
 if(typeof workspaceId!=='string'||!workspaceId||input.workspaceId!==undefined&&input.workspaceId!==workspaceId)return Response.json({error:'Provide a matching workspaceId.'},{status:400});
 const canvas=getCanvas(id);if(!canvas||(canvas.workspaceId??'local')!==workspaceId)return Response.json({error:'Canvas not found.'},{status:404});
 const denied=webhookPermissionError(request,workspaceId,"canvas",getCanvasWorkspace(id).graph);
 if(denied)return denied;
 try{const run=triggerCanvasRecipients(id,recipients,(input.properties??{}) as Record<string,unknown>,input.requestId as string|undefined,undefined,!explicit);await processCanvasRuntime();return Response.json(run,{status:202});}
 catch(error){return Response.json({error:error instanceof Error?error.message:'Canvas trigger failed.'},{status:422});}
}
