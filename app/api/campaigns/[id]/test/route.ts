import {dashboardAccess} from '@/lib/workspace-feature-auth';
import { webhookPermissionError } from "@/lib/webhook-access";
import { authorizeWebhookConfig } from "@/lib/webhook-route-access";
import { getCampaign, sendTestCampaign } from "@/lib/braze-store";

export const runtime = "nodejs";

export async function POST(request: Request, context: RouteContext<"/api/campaigns/[id]/test">) {
  const { id } = await context.params;
  const current=getCampaign(id),input=await request.json().catch(()=>null);
  if(!current)return Response.json({error:"Campaign not found"},{status:404});
  const workspaceId=String(current.config.workspaceId??"local");
  const guard=dashboardAccess(request,workspaceId).deny('messaging.send');if(guard)return guard;
  const denied=webhookPermissionError(request,workspaceId,"campaign",[current,input?.snapshot],"test")??
    authorizeWebhookConfig(request,workspaceId,"campaign",input?.snapshot);
  if(denied)return denied;
  try { return Response.json(await sendTestCampaign(id, input)); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to send test" }, { status: 400 }); }
}
