import {webhookAccess,webhookViewerData,webhookCredentialIds} from "@/lib/webhook-access";
import { getCampaign, listWebhookAttempts } from "@/lib/braze-store";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const campaign=getCampaign(id);
  if (!campaign) return Response.json({ error: "Campaign not found" }, { status: 404 });
  const limit = Number(new URL(request.url).searchParams.get("limit") ?? 100);
  const rows=listWebhookAttempts(id,limit),access=webhookAccess(request,String(campaign.config.workspaceId??"local"));
  const data=access.select("campaign")||!access.configured&&!webhookCredentialIds(campaign).length?rows:webhookViewerData(rows,true);
  return Response.json({data},{headers:{"Cache-Control":"no-store"}});
}
