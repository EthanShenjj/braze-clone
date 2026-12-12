import {webhookSurfaceView} from "@/lib/webhook-access";
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { getCanvasWorkspace, listCanvasVersions, restoreCanvasVersion } from "@/lib/braze-store";
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){try{const{id}=await params;const scope=new URL(request.url).searchParams.get('workspaceId')??'local';return Response.json({data:webhookSurfaceView(request,scope,'canvas',listCanvasVersions(id,scope))},{headers:{'Cache-Control':'no-store'}});}catch(error){return Response.json({error:error instanceof Error?error.message:'Could not load Canvas versions.'},{status:404});}}
export async function POST(request:Request,{params}:Context){try{const{id}=await params,input=await request.json();if(typeof input.versionId!=='string'||typeof input.updatedAt!=='string')throw new Error('Choose a version and reload the current Canvas before restoring.');const scope=typeof input.workspaceId==='string'?input.workspaceId:'local',version=listCanvasVersions(id,scope).find(row=>row.id===input.versionId);
 const denied=authorizeWebhookConfig(request,scope,'canvas',version?.graph,getCanvasWorkspace(id).graph);if(denied)return denied;
 return Response.json(restoreCanvasVersion(id,input.versionId,typeof input.workspaceId==='string'?input.workspaceId:'local',input.updatedAt));}catch(error){return Response.json({error:error instanceof Error?error.message:'Could not restore Canvas version.'},{status:409});}}
