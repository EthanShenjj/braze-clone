import { engagementChannels, engagementFilter } from "./engagement-report-model";

export function messageReportSelection(input: Record<string, unknown>) {
  const filter = engagementFilter(input);
  const ids = (value: unknown, label: string) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 100 || value.some(item => typeof item !== "string" || !item.trim() || item.length > 200))
      throw new Error("Choose valid " + label + ".");
    return [...new Set(value as string[])];
  };
  const mode = input.mode === "manual" || input.mode === "automatic" ? input.mode : null;
  if (!mode) throw new Error("Choose manual or automatic selection.");
  const tags = ids(input.tags, "tags");
  const channels = ids(input.channels, "channels");
  if (channels.some(channel => channel === "all" || !engagementChannels.some(item => item === channel)))
    throw new Error("Choose supported message channels.");
  if (mode === "manual" && !filter.ownerIds.length) throw new Error("Choose at least one campaign or Canvas.");
  const sentWithin = Number(input.sentWithin ?? 0);
  if (!Number.isInteger(sentWithin) || sentWithin < 0 || sentWithin > 90) throw new Error("Choose up to 90 days since the last send.");
  return { ...filter, mode, tags, channels, sentWithin };
}

export type MessageReportSelection = ReturnType<typeof messageReportSelection>;
