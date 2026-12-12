import type { CanvasNode } from "./canvas-model.ts";

export const canvasMessageChannels = [
  ["email","Email"],["push","Push notifications"],["sms","SMS/MMS/RCS"],
  ["iam","In-App Messages"],["content","Content Cards"],["webhook","Webhook"],
  ["whatsapp","WhatsApp"],["line","LINE"],["kakao","KakaoTalk"],["banner","Banner"],
] as const;

const legacyRateChannelLabels = {
  "in-app message": "iam", "content card": "content", kakaotalk: "kakao",
} as const;

export function canvasRateChannel(value: unknown) {
  if (typeof value !== "string") return undefined;
  const key = value.trim().toLowerCase();
  return canvasMessageChannels.find(([channel, label]) => channel === key || label.toLowerCase() === key)?.[0]
    ?? (Object.hasOwn(legacyRateChannelLabels, key) ? legacyRateChannelLabels[key as keyof typeof legacyRateChannelLabels] : undefined);
}

export type CanvasMessageConfig = NonNullable<CanvasNode["config"]>;
type ChannelConfig = CanvasMessageConfig & { channel: string };

export function canvasMessageConfigs(config: CanvasNode["config"]): ChannelConfig[] {
  if (!config?.channel) return [];
  const { additionalChannels, ...primary } = config;
  const siblings = Array.isArray(additionalChannels) ? additionalChannels as ChannelConfig[] : [];
  return [primary as ChannelConfig,...siblings];
}

export function validCanvasMessageChannels(config: CanvasNode["config"]): boolean {
  if (config?.additionalChannels === undefined) return true;
  if (!config.channel || config.linkedCampaignId || !Array.isArray(config.additionalChannels) ||
      config.additionalChannels.length > canvasMessageChannels.length - 1) return false;
  const enabled = new Set<string>(canvasMessageChannels.map(([channel])=>channel));
  if (!enabled.delete(config.channel)) return false;
  return config.additionalChannels.every(item =>
    item && typeof item === "object" && !Array.isArray(item) &&
    typeof item.channel === "string" && enabled.delete(item.channel) &&
    !["additionalChannels","workspaceId","linkedCampaignId","variantId","canvasRunId","canvasNodeId","nodeId"].some(key=>Object.hasOwn(item,key)) &&
    (item.subject === undefined || typeof item.subject === "string") &&
    (item.message === undefined || typeof item.message === "string"));
}

export function canvasMessageStepConfig(configs: CanvasMessageConfig[], original: CanvasNode["config"]): CanvasMessageConfig {
  const [primary,...siblings] = configs;
  if (!primary) return { ...(original?.variantId ? {variantId:original.variantId} : {}) };
  const clean = (config:CanvasMessageConfig) => {
    const result = {...config};
    for (const key of ["additionalChannels","workspaceId","linkedCampaignId","variantId","canvasRunId","canvasNodeId","nodeId"]) delete result[key];
    return result;
  };
  return {...clean(primary),...(!siblings.length&&primary.channel===original?.channel&&original?.linkedCampaignId?{linkedCampaignId:original.linkedCampaignId}:{}),...(original?.variantId ? {variantId:original.variantId} : {}),...(siblings.length?{additionalChannels:siblings.map(clean)}:{})};
}

/** Keeps existing variant-selection keys stable for a single-channel step. */
export function canvasMessageChoices(node: CanvasNode) {
  const configs = canvasMessageConfigs(node.config);
  return (configs.length ? configs : [{...node.config,channel:"email"}]).map(config => ({
    config,
    key:configs.length>1 ? node.id+":"+config.channel : node.id,
  }));
}
