import { getCampaign, recordExternalEvent } from "@/lib/braze-store";
import { winningVariantEnabled } from "@/lib/campaign-experiment";
import { campaignOptimizationStopPolicy } from "@/lib/campaign-optimization";
import { authorizeWorkspaceFeature, WorkspaceFeatureError } from "@/lib/workspace-feature-auth";
import { nativePushConfigured } from "@/lib/native-push";
import { nativeWhatsAppConfigured } from "@/lib/native-whatsapp";
import { multichannelDeliveryChannels } from "@/lib/campaign-shared";

export const runtime = "nodejs";

export async function POST(request: Request, context: RouteContext<"/api/campaigns/[id]/events">) {
  const { id } = await context.params; const input = await request.json().catch(() => ({}));
  try {
    const campaign = getCampaign(id);
    if (["device","meta"].includes(input?.attributes?.receiptSource)) throw new WorkspaceFeatureError("Use the verified provider or SDK receipt endpoint.");
    if (campaign) {
      const workspaceId=String(campaign.config.workspaceId??"local");
      const channels=[campaign.channel,...multichannelDeliveryChannels(campaign)];
      const native=channels.includes("push")&&nativePushConfigured(workspaceId)||channels.includes("whatsapp")&&nativeWhatsAppConfigured(workspaceId);
      if(native||winningVariantEnabled(campaign)||campaignOptimizationStopPolicy(campaign)==="confidence"){
        authorizeWorkspaceFeature(request,workspaceId,"messaging.manage");
      }
    }
    return Response.json(recordExternalEvent(id, input));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to record event" }, { status: error instanceof WorkspaceFeatureError ? error.status : 400 });
  }
}
