import "server-only";
import { canvasMessageChoices } from "./canvas-message-channels";
import { canvasRateChannel } from "./canvas-message-channels";
import type { CanvasNode } from "./canvas-model";
import { multichannelDeliveryChannels, isMultichannelCampaign } from "./campaign-shared";
import { predictiveDatabase } from "./braze-store";
import { engagementRows, type engagementPeriod } from "./engagement-report-model";
import { ReportingError, engagementEvents } from "./reporting-store";
import type { MessageReportSelection } from "./message-report-model";

export type ReportAccess = { limited?: boolean; visible: (teams: string[]) => boolean };
type Owner = { id: string; name: string; source: "campaign" | "canvas"; tags: string[]; channels: string[]; teams: string[] };
const strings = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function messageReportOwners(workspace: string, access: ReportAccess) {
  const rows = predictiveDatabase().prepare(`
    SELECT id, name, 'campaign' AS source, channel, config_json AS config FROM campaigns
      WHERE COALESCE(json_extract(config_json,'$.workspaceId'),'local')=?
    UNION ALL
    SELECT id, name, 'canvas', '', data_json FROM resources
      WHERE type='canvas' AND COALESCE(json_extract(data_json,'$.workspaceId'),'local')=?
    ORDER BY name,id
  `).all(workspace, workspace) as { id: string; name: string; source: Owner["source"]; channel: string; config: string }[];
  return rows.flatMap(({ id, name, source, channel, config }): Owner[] => {
    const data = JSON.parse(config);
    const teams = strings(data.teamIds ?? (data.teamId ? [data.teamId] : []));
    if (!access.visible(teams)) return [];
    const channels = source === "campaign"
      ? isMultichannelCampaign(channel) ? multichannelDeliveryChannels({channel,config:data}) : [channel]
      : (Array.isArray(data.nodes) ? data.nodes as CanvasNode[] : [])
        .filter(node => node.kind === "message" || node.kind === "optimizer")
        .flatMap(node => canvasMessageChoices(node).map(choice => choice.config.channel));
    return [{ id, name, source, tags: strings(data.tags), teams,
      channels: [...new Set(channels.map(canvasRateChannel).filter((value): value is NonNullable<typeof value> => Boolean(value)))] }];
  });
}

export function selectReportOwners(workspace: string, config: MessageReportSelection, access: ReportAccess, before: string) {
  const owners = messageReportOwners(workspace, access).filter(owner => config.source === "all" || config.source === owner.source);
  if (config.mode === "manual") {
    const matched = owners.filter(owner => config.ownerIds.includes(owner.id));
    if (matched.length !== config.ownerIds.length) throw new ReportingError("One or more report sources are unavailable for this account.", 403);
    return matched;
  }
  if (access.limited) throw new ReportingError("Automatic selection requires workspace-wide reporting access.", 403);
  const start = config.sentWithin ? new Date(Date.parse(before) - config.sentWithin * 86400000).toISOString() : "";
  const sent = start ? new Set(engagementEvents(workspace, start, before, {source: config.source, ownerIds: []})
    .filter(event => ["sent", "accepted", "delivered", "impression", "impressed"].includes(event.event_type))
    .map(event => event.campaign_id)) : null;
  return owners.filter(owner => (!config.tags.length || config.tags.some(tag => owner.tags.includes(tag))) &&
    (!config.channels.length || config.channels.some(channel => owner.channels.includes(channel))) &&
    (!sent || sent.has(owner.id)));
}

export function buildMessageReport(workspace: string, config: MessageReportSelection, period: ReturnType<typeof engagementPeriod>, access: ReportAccess) {
  const owners = selectReportOwners(workspace, config, access, period.before);
  const events = owners.length ? engagementEvents(workspace, period.startAt, period.before,
    { source: config.source, ownerIds: owners.map(owner => owner.id) }) : [];
  const rows = engagementRows(events.filter(event => !config.channels.length ||
    config.channels.includes(canvasRateChannel(event.channel) ?? event.channel)), config, period.timeZone);
  return { owners: owners.map(({ id, name, source }) => ({ id, name, source })), period, rows };
}
