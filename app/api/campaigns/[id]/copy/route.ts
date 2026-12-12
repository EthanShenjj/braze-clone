import {webhookPermissionError} from "@/lib/webhook-access";
import { getCampaign, copyCampaignToWorkspace } from "@/lib/braze-store";
export const runtime='nodejs';
export async function POST(request:Request,context:RouteContext<'/api/campaigns/[id]/copy'>){
  try{const body=await request.json();if(typeof body.workspaceId!=='string')throw new Error('Select a destination workspace.');const {id}=await context.params,current=getCampaign(id);
  if(current){const denied=webhookPermissionError(request,String(current.config.workspaceId??"local"),"campaign",current)??webhookPermissionError(request,body.workspaceId,"campaign",current);if(denied)return denied;}
  return Response.json(copyCampaignToWorkspace(id,body.workspaceId),{status:201});}
  catch(error){return Response.json({error:error instanceof Error?error.message:'Could not copy this campaign.'},{status:400});}
}
