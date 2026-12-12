import { createHash } from "node:crypto";
import { getCampaign, getResource } from "@/lib/braze-store";
import { campaignVariants, variantDraft } from "@/lib/campaign-shared";
import { canvasMessageChannels } from "@/lib/canvas-message-channels";
import type { CanvasNode } from "@/lib/canvas-model";
import { dashboardAccess, workspaceOptimizationPaused } from "@/lib/workspace-feature-auth";
import { authorizeWebhookConfig } from "@/lib/webhook-route-access";

export const runtime = "nodejs";
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

const messageFields = new Set(["channelValues","appId","subscriptionGroupId","contentCardExpiration",
  "iamVariants","smsVariants","whatsappVariants","webhookVariants","messageVariants","variants"]);
const scopeIds = (value: unknown) => Array.isArray(value) ? value.filter((id):id is string=>typeof id==="string") : [];

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const input = await request.json().catch(() => null);
  if (typeof input?.workspaceId !== "string" || typeof input?.nodeId !== "string" || !["preview","copy"].includes(input.action))
    return json({ error: "Choose a linked message step." }, 400);
  const { workspaceId } = input;
  if (workspaceOptimizationPaused(workspaceId)) return json({error:"Independent message conversion is paused in this workspace."},503);
  const access = dashboardAccess(request, workspaceId);
  const denied = access.deny("messaging.view") ?? access.deny("messaging.manage");
  if (denied) return denied;
  const canvas = getResource((await params).id);
  if (canvas?.type !== "canvas" || (canvas.data.workspaceId ?? "local") !== workspaceId ||
      !access.visible(scopeIds(canvas.data.teamIds))) return json({ error: "Canvas not found." }, 404);
  if (canvas.status !== "Draft") return json({ error: "Open a Canvas draft to convert a linked message." }, 409);
  const node = (Array.isArray(canvas.data.nodes) ? canvas.data.nodes as CanvasNode[] : []).find(node => node.id === input.nodeId);
  const campaign = node?.kind === "message" && node.config?.linkedCampaignId ? getCampaign(node.config.linkedCampaignId) : null;
  if (!node || !campaign || (campaign.config.workspaceId ?? "local") !== workspaceId ||
      !access.visible(scopeIds(campaign.config.teamIds))) return json({ error: "Linked campaign not found." }, 404);
  if (campaign.channel !== node.config?.channel || !canvasMessageChannels.some(([id]) => id === campaign.channel) ||
      campaignVariants(campaign).length > 1)
    return json({ error: "The linked campaign has channel or variant settings that cannot be copied losslessly." }, 422);

  const draft = variantDraft(campaign);
  const revision = createHash("sha256").update(JSON.stringify(campaign)).digest("hex");
  if (input.action === "copy" && input.revision !== revision)
    return json({ error: "The campaign changed. Refresh the copy preview." }, 409);
  const existing = {...node.config};
  delete existing.linkedCampaignId;
  const config: NonNullable<CanvasNode["config"]> = {
    ...existing,
    ...Object.fromEntries(Object.entries(draft.config).filter(([key]) => messageFields.has(key) || campaign.channel === "email" && key.startsWith("email"))),
    ...(node.config?.variantId ? { variantId: node.config.variantId } : {}),
    channel: campaign.channel, subject: draft.subject ?? "", message: draft.body ?? "",
  };
  const webhook = authorizeWebhookConfig(request, workspaceId, "canvas", config);
  if (webhook) return webhook;
  return json(input.action === "preview"
    ? { revision, name: campaign.name, channel: campaign.channel, fields: ["Message content", "Channel settings", ...config.subscriptionGroupId ? ["Subscription group"] : []] }
    : { config });
}
