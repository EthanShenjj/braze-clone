import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {webhookSurfaceView} from "@/lib/webhook-access";
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { getCampaign, getEmailPreferences, listCampaigns, upsertCampaign } from "@/lib/braze-store";
import { emailPreferenceCampaignDefaults } from "@/lib/email-preferences";

export const runtime = "nodejs";

export function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const scope=searchParams.get("workspace")??"local";
  const guard=dashboardAccess(request,scope).deny("messaging.view");if(guard)return guard;
  return Response.json(webhookSurfaceView(request,scope,"campaign",listCampaigns({
    q: searchParams.get("q") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    limit: Number(searchParams.get("limit") ?? 12),
    offset: Number(searchParams.get("offset") ?? 0),
    sort: searchParams.get("sort") ?? undefined,
    includeArchived: searchParams.get("includeArchived") === "true",
    workspaceId: searchParams.get("workspace") ?? "local",
  })),{headers:{"Cache-Control":"no-store"}});
}

export async function POST(request: Request) {
  const input = await request.json();
  if (!input.id || !input.name || !input.channel) return Response.json({ error: "id, name, and channel are required" }, { status: 400 });
  const current=getCampaign(input.id),scope=String(input.config?.workspaceId??current?.config.workspaceId??"local");
  if(current&&String(current.config.workspaceId??"local")!==scope)return Response.json({error:"Campaign not found."},{status:404});
  const guard=dashboardAccess(request,scope).deny("messaging.manage");if(guard)return guard;
  if(input.status==='Active'&&current?.status!=='Active'){
   const launchGuard=dashboardAccess(request,scope).deny('messaging.send');if(launchGuard)return launchGuard;
  }
  const denied=authorizeWebhookConfig(request,scope,"campaign",input,current);if(denied)return denied;
  if (input.channel === "email" && !getCampaign(input.id)) {
    const defaults = emailPreferenceCampaignDefaults(getEmailPreferences().data);
    input.config = { ...defaults, ...input.config };
  }
  try { return Response.json(upsertCampaign(input), { status: 201 }); } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Campaign could not be saved." }, { status: 400 }); }
}
