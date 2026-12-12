import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {webhookPermissionError} from "@/lib/webhook-access";
import { getCampaign, launchCampaign } from "@/lib/braze-store";

export const runtime = "nodejs";

export async function POST(request: Request, context: RouteContext<"/api/campaigns/[id]/launch">) {
  const { id } = await context.params;
  const current=getCampaign(id);
  const guard=dashboardAccess(request,String(current?.config.workspaceId??"local")).deny('messaging.send');if(guard)return guard;
  if(current){const denied=webhookPermissionError(request,String(current.config.workspaceId??"local"),"campaign",current);if(denied)return denied;}

  try { return Response.json(await launchCampaign(id)); } catch (error) { const message = error instanceof Error ? error.message : "Unable to launch campaign"; return Response.json({ error: message }, { status: message === "Campaign not found" ? 404 : 400 }); }
}
