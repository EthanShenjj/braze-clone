import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {webhookPermissionError,webhookSurfaceView} from "@/lib/webhook-access";
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { archiveCampaign, getCampaign, stopCampaign, upsertCampaign } from "@/lib/braze-store";

export const runtime = "nodejs";

export async function GET(request: Request, context: RouteContext<"/api/campaigns/[id]">) {
  const { id } = await context.params; const campaign = getCampaign(id);
  if(campaign){const guard=dashboardAccess(request,String(campaign.config.workspaceId??'local')).deny('messaging.view');if(guard)return guard;}
  return campaign ? Response.json(webhookSurfaceView(request,String(campaign.config.workspaceId??"local"),"campaign",campaign),{headers:{"Cache-Control":"no-store"}}) : Response.json({ error: "Campaign not found" }, { status: 404 });
}

export async function PATCH(request: Request, context: RouteContext<"/api/campaigns/[id]">) {
  const { id } = await context.params; const current = getCampaign(id);
  if (!current) return Response.json({ error: "Campaign not found" }, { status: 404 });
  const input = await request.json();
  const scope=String(current.config.workspaceId??"local");
  if(input.config?.workspaceId!==undefined&&input.config.workspaceId!==scope)return Response.json({error:"Campaign not found."},{status:404});
  const guard=dashboardAccess(request,scope).deny(input.status&&input.status!==current.status?'messaging.send':'messaging.manage');if(guard)return guard;
  if(Object.keys(input).some(key=>key!=='status')){
   const editGuard=dashboardAccess(request,scope).deny('messaging.manage');if(editGuard)return editGuard;
  }
  const denied=authorizeWebhookConfig(request,scope,"campaign",input,current);if(denied)return denied;
  if (input.status === "Stopped") return Response.json(stopCampaign(id));
  try { return Response.json(upsertCampaign({ ...current, ...input, id })); } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Campaign could not be saved." }, { status: 400 }); }
}

export async function DELETE(request: Request, context: RouteContext<"/api/campaigns/[id]">) {
  const { id } = await context.params; const current=getCampaign(id);
  if(current){const guard=dashboardAccess(request,String(current.config.workspaceId??'local')).deny('messaging.manage');if(guard)return guard;const denied=webhookPermissionError(request,String(current.config.workspaceId??"local"),"campaign",current);if(denied)return denied;}
  archiveCampaign(id); return new Response(null, { status: 204 });
}
