import { getCampaign, getResource, saveCanvasGraph, updateResource, upsertCampaign, workspaceTransaction } from "@/lib/braze-store";
import { isCanvasGraph, type CanvasGraph } from "@/lib/canvas-model";
import { webhookAccess, isWebhookDashboardRequest } from "@/lib/webhook-access";
import { fixedWebhookHost, matchesWebhookCredentialHost } from "@/lib/webhook-credential-host";
import { normalizeWebhookVariants } from "@/lib/webhook-model";
import { dashboardAccess } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function credentialTarget(request: Request, params: URLSearchParams) {
  const { workspaceId = "local", surface, ownerId, nodeId } = Object.fromEntries(params);
  if (!ownerId || (surface !== "campaign" && surface !== "canvas" && surface !== "template"))
    return json({ error: "Choose a saved Webhook." }, 400);
  const access = dashboardAccess(request, workspaceId);
  const denied = access.deny("messaging.view");
  if (denied) return denied;
  if (!webhookAccess(request, workspaceId).select(surface))
    return json({ error: "You do not have permission to select Webhook credentials." }, 403);
  const visible = (data: Record<string, unknown>) =>
    String(data.workspaceId ?? "local") === workspaceId &&
    access.visible(Array.isArray(data.teamIds) ? data.teamIds.map(String) : data.teamId ? [String(data.teamId)] : []);
  const missing = () => json({ error: "This saved Webhook is unavailable." }, 404);

  if (surface === "campaign") {
    const campaign = getCampaign(ownerId);
    if (!campaign || !visible(campaign.config) || campaign.status === "Archived") return missing();
    if (campaign.channel === "webhook")
      return { workspaceId, ...campaign, save: (config: Record<string, unknown>) => upsertCampaign({ ...campaign, config }) };
    const messages = object(campaign.config.multichannelMessages), child = object(messages.webhook);
    const channels = object(campaign.config.channelValues).channels;
    if (campaign.channel !== "multichannel" || !Array.isArray(channels) || !channels.includes("Webhook")) return missing();
    return {
      workspaceId, body: typeof child.body === "string" ? child.body : "", config: object(child.config),
      save: (config: Record<string, unknown>) => upsertCampaign({
        ...campaign, config: { ...campaign.config, multichannelMessages: { ...messages, webhook: { ...child, config } } },
      }),
    };
  }

  const record = getResource(ownerId);
  if (!record || !visible(record.data) || record.status === "Archived") return missing();
  if (surface === "canvas" && record.type === "canvas" && isCanvasGraph(record.data)) {
    const { nodes, edges, variants } = record.data;
    const graph: CanvasGraph = { nodes, edges, ...(variants ? { variants } : {}) };
    const node = nodes.find(row => row.id === nodeId);
    if (node?.kind !== "message" || !node.config || node.config.linkedCampaignId) return missing();
    const nodeConfig = node.config;
    const channels = Array.isArray(nodeConfig.additionalChannels) ? nodeConfig.additionalChannels : [];
    const index = nodeConfig.channel === "webhook" ? -1 : channels.findIndex(row => row.channel === "webhook");
    const config = index === -1 && nodeConfig.channel === "webhook" ? nodeConfig : channels[index];
    if (!config) return missing();
    return {
      workspaceId, body: config.message ?? "", config,
      save: (next: Record<string, unknown>) => saveCanvasGraph({
        ...graph, nodes: nodes.map(row => row.id !== node.id ? row : {
          ...row, config: index < 0 ? next : { ...nodeConfig, additionalChannels: channels.map((item, i) => i === index ? next : item) },
        }),
      }, record.updatedAt, ownerId),
    };
  }

  if (surface === "template" && record.type === "webhook-templates") {
    const config = { ...record.data, ...object(record.data.config) };
    const values = object(config.channelValues);
    if ((!Array.isArray(values.webhookVariants) || !values.webhookVariants.length) && record.data.variant)
      config.channelValues = { ...values, webhookVariants: [record.data.variant] };
    return {
      workspaceId, config, body: String(record.data.body ?? ""),
      save: (next: Record<string, unknown>) => {
        const stored = object(next.channelValues).webhookVariants as unknown[];
        return updateResource(ownerId, { data: {
          ...record.data, variant: stored[0], channelValues: next.channelValues,
          ...(record.data.config ? { config: { ...object(record.data.config), channelValues: next.channelValues } } : {}),
        } }, record.updatedAt);
      },
    };
  }
  return missing();
}

function selection(request: Request, variantId: string | null, change?: { credentialId: string | null; previousCredentialId: string | null }) {
  const target = credentialTarget(request, new URL(request.url).searchParams);
  if (target instanceof Response) return target;
  const variants = normalizeWebhookVariants(target);
  const index = variants.findIndex(row => row.id === variantId);
  if (index < 0) return json({ error: "Save this Webhook variant first." }, 404);
  const variant = variants[index];
  const hostname = fixedWebhookHost(variant.url, true);
  const credentialId = variant.credentialId ?? null;
  if (!change) return json({ hostname, credentialId });
  if (change.previousCredentialId !== credentialId)
    return json({ error: "The selection changed. Reopen the editor and try again." }, 409);
  if (change.credentialId === credentialId) return json({ hostname, credentialId });
  if (change.credentialId) {
    const credential = getResource(change.credentialId);
    if (!hostname || credential?.type !== "webhook-credentials" || credential.status !== "Active" ||
        String(credential.data.workspaceId ?? "local") !== target.workspaceId ||
        !matchesWebhookCredentialHost(hostname, String(credential.data.allowedHost ?? ""), credential.data.includeSubdomains === true))
      return json({ error: "Choose an active credential for this Webhook hostname." }, 400);
  }
  const values = object(target.config?.channelValues);
  const stored = Array.isArray(values.webhookVariants) && values.webhookVariants.length ? values.webhookVariants : variants;
  const next = stored.map((row, i) => i === index ? { ...object(row), credentialId: change.credentialId ?? undefined } : row);
  target.save({ ...target.config, channelValues: { ...values, webhookVariants: next } });
  return json({ hostname, credentialId: change.credentialId });
}

export function GET(request: Request) {
  return selection(request, new URL(request.url).searchParams.get("variantId"));
}

export async function PATCH(request: Request) {
  if (!request.headers.has("authorization") && !isWebhookDashboardRequest(request))
    return json({ error: "Save credentials from this dashboard." }, 403);
  const input = await request.json().catch(() => null);
  const validId = (id: unknown) => id === null || typeof id === "string" && id.length > 0 && id.length <= 200;
  if (!input || typeof input.variantId !== "string" || !validId(input.credentialId) || !validId(input.previousCredentialId) ||
      Object.keys(input).some(key => !["variantId", "credentialId", "previousCredentialId"].includes(key)))
    return json({ error: "Choose a valid credential selection." }, 400);
  try {
    return workspaceTransaction(() => selection(request, input.variantId, input));
  } catch {
    return json({ error: "The Webhook changed. Reload before saving." }, 409);
  }
}
