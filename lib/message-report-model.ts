import { engagementChannels, engagementFilter, engagementMetricNames, type EngagementRow, type engagementPeriod } from "./engagement-report-model";
import { reportCsv } from "./reporting-model";

export const reportChannelNames: Record<string, string> = {
  email:"Email",push:"Push notifications",sms:"SMS/MMS/RCS",whatsapp:"WhatsApp",iam:"In-app messages",
  content:"Content Cards",banner:"Banner",webhook:"Webhook",line:"LINE",kakao:"KakaoTalk",feature:"Feature Flag Experiment",
};

export const automaticReportChannels = engagementChannels.filter(channel => !["all","banner","line","kakao"].includes(channel));
export const manualReportChannels = [...automaticReportChannels, "banner", "feature"];
export const messageReportDimensions = ["message","owner","channel","tag","segment"] as const;
export const messageReportDrilldowns = ["none","date","channel","variant","segment"] as const;
export const messageCanvasViews = ["canvas","variant","step","message"] as const;
export type MessageCanvasView = (typeof messageCanvasViews)[number];

export const messageMetricCategories = {
  Delivery: ["sent","accepted","delivered","impressions","failed","bounced"],
  Engagement: ["opened","uniqueOpens","clicked","uniqueClicks","unsubscribed","complaints"],
  Conversion: ["conversions"],
} satisfies Record<string, (keyof typeof engagementMetricNames)[]>;
export type MessageMetric = keyof typeof engagementMetricNames;
export const defaultMessageMetrics: MessageMetric[] = ["sent","delivered","opened","clicked","conversions","failed"];

export function messageReportSelection(input: Record<string, unknown>, allowedSavedChannels: string[] = []) {
  const filter = engagementFilter(input);
  const ids = (value: unknown, label: string, limit = 100) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > limit || value.some(item => typeof item !== "string" || !item.trim() || item.length > 200))
      throw new Error("Choose valid " + label + ".");
    return [...new Set(value as string[])];
  };
  const mode = input.mode === "manual" || input.mode === "automatic" ? input.mode : null;
  if (!mode) throw new Error("Choose manual or automatic selection.");
  const tags = ids(input.tags, "tags");
  const channels = ids(input.channels, "channels");
  const supportedChannels = mode === "automatic" ? automaticReportChannels : manualReportChannels;
  const requestedChannels=filter.channel==="all"?channels:[...channels,filter.channel];
  if (requestedChannels.some(channel => !supportedChannels.some(value => value === channel) &&
      !(allowedSavedChannels.includes(channel) && engagementChannels.some(value => value === channel && value !== "all"))))
    throw new Error("Choose channels supported by this report selection mode.");
  if (mode === "manual" && !filter.ownerIds.length) throw new Error("Choose at least one campaign or Canvas.");
  const sentWithin = Number(input.sentWithin ?? 0);
  if (!Number.isInteger(sentWithin) || sentWithin < 0 || sentWithin > 90) throw new Error("Choose up to 90 days since the last send.");
  const dimension = messageReportDimensions.find(value => value === (input.dimension ?? "message"));
  const drilldown = messageReportDrilldowns.find(value => value === (input.drilldown ?? (filter.grouping === "day" ? "date" : "none")));
  if (!dimension || !drilldown || (dimension === "channel" && drilldown === "channel") || (dimension === "segment" && drilldown === "segment"))
    throw new Error("Choose distinct report rows and a supported drilldown.");
  const segmentIds = ids(input.segmentIds, "segments", 25);
  if ((dimension === "segment" || drilldown === "segment") && !segmentIds.length)
    throw new Error("Choose at least one segment for these rows.");
  const selectedMetrics = input.metrics === undefined ? defaultMessageMetrics : ids(input.metrics, "metrics", Object.keys(engagementMetricNames).length);
  if (!selectedMetrics.length || selectedMetrics.some(metric => !Object.hasOwn(engagementMetricNames, metric)))
    throw new Error("Choose at least one available metric.");
  return { ...filter, mode, tags, channels, sentWithin, dimension, drilldown, segmentIds, metrics:selectedMetrics as MessageMetric[] };
}

export type MessageReportSelection = ReturnType<typeof messageReportSelection>;
export type BuilderReportRow = EngagementRow & { id: string; detail?: string };

export function messageBuilderCsv(period: ReturnType<typeof engagementPeriod>, rows: BuilderReportRow[], metrics: MessageMetric[]) {
  return reportCsv(
    ["From","To","Time zone","Row","Drilldown","Date","Source","Channel",...metrics.map(metric=>engagementMetricNames[metric])],
    rows.map(row=>[period.from,period.to,period.timeZone,row.name,row.detail??"",row.day,row.source,reportChannelNames[row.channel]??row.channel,
      ...metrics.map(metric=>String(row[metric]))]),
  );
}
