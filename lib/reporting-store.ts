import "server-only";

import { getCampaign, predictiveDatabase } from "./braze-store";
import { campaignVariants } from "./campaign-shared";
import {
  campaignJourneyReport, isProductionReportFact, productionReportEvents, reportDateRange,
  type CampaignReportActivity, type CampaignReportExposure, type CampaignReportOptions, type ReportEvent,
} from "./reporting-model";

export class ReportingError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const exposureTypes = "'sent','accepted','delivered','impression','impressed','control','global_control'";
const messageWorkspace = "COALESCE(json_extract(e.data_json, '$.workspaceId'), ?) = ?";

type ActivityRow = { name: string; createdAt: string; data_json: string; userId: string; productId: string | null };

export function loadCampaignJourney(id: string, workspaceId: string, options: CampaignReportOptions, asOf = Date.now()) {
  const campaign = getCampaign(id);
  if (!campaign || (campaign.config?.workspaceId ?? "local") !== workspaceId) throw new ReportingError("Campaign not found.", 404);

  const db = predictiveDatabase();
  const { start, end } = reportDateRange(options.from, options.to);
  const startAt = new Date(start).toISOString();
  const endAt = new Date(end).toISOString();
  const rows = db.prepare(`
    SELECT e.* FROM message_events e
    WHERE campaign_id = ? AND e.event_type IN (${exposureTypes}) AND e.created_at >= ? AND e.created_at < ?
      AND ${messageWorkspace}
    ORDER BY e.created_at, e.id
  `).all(id, startAt, endAt, workspaceId, workspaceId) as ReportEvent[];
  const variants = new Map(campaignVariants(campaign).map(variant => [variant.id, variant.name]));
  const cohortNames: Record<string, string> = { control: "Campaign holdout", global_control: "Global holdout", unattributed: "Unattributed" };
  const exposures: CampaignReportExposure[] = productionReportEvents(rows).map(event => {
    const data = JSON.parse(event.data_json ?? "{}");
    const variant = String(data.variantId ?? data.variationId ?? data.attributes?.variantId ?? "");
    const cohort = ["control", "global_control"].includes(event.event_type) ? event.event_type : variant ? "variant:" + variant : "unattributed";
    if (variant && cohort === "variant:" + variant) cohortNames[cohort] = variants.get(variant) ?? variant;
    return { userId: event.user_id, cohort, timestamp: Date.parse(event.created_at) };
  });

  const users = [...new Set(exposures.map(exposure => exposure.userId).filter(Boolean))];
  const requested = [...new Set(options.steps)];
  const latest = options.kind === "funnel" ? Math.min(asOf, end + options.observationDays * 86_400_000) : asOf;
  const activity: CampaignReportActivity[] = [];
  if (users.length) {
    const activityRows = db.prepare(`
      SELECT a.name, a.data_json, json_extract(a.data_json, '$.userId') AS userId,
        json_extract(a.data_json, '$.productId') AS productId,
        COALESCE(json_extract(a.data_json,'$.createdAt'),a.updated_at) AS createdAt
      FROM resources a
      WHERE a.type = 'user-events' AND COALESCE(json_extract(a.data_json, '$.workspaceId'), 'local') = ?
      AND COALESCE(json_extract(a.data_json,'$.createdAt'),a.updated_at) >= ?
      AND COALESCE(json_extract(a.data_json,'$.createdAt'),a.updated_at) <= ?
      AND json_extract(a.data_json, '$.userId') IN (SELECT value FROM json_each(?))
      AND (a.name IN (SELECT value FROM json_each(?))
        OR (? = 1 AND (a.name IN ('Start Session','Starts Session') OR json_extract(a.data_json, '$.source') = 'session'))
        OR (? = 1 AND json_extract(a.data_json, '$.productId') IS NOT NULL))
    `).all(workspaceId, startAt, new Date(latest).toISOString(), JSON.stringify(users), JSON.stringify(requested),
      Number(requested.includes("session_start")), Number(requested.includes("purchase"))) as ActivityRow[];
    for (const { name, userId, createdAt, data_json, productId } of activityRows) {
      const data = JSON.parse(data_json);
      if (!isProductionReportFact(name, data)) continue;
      const eventName = productId ? "purchase" : ["Start Session", "Starts Session"].includes(name) || data.source === "session" ? "session_start" : name;
      const timestamp = Date.parse(createdAt);
      activity.push({ userId, name: eventName, timestamp });
      if (eventName !== name && requested.includes(name)) activity.push({ userId, name, timestamp });
    }
  }
  return { ...campaignJourneyReport(exposures, activity, options, asOf), cohortNames };
}

export type CampaignJourneyResult = ReturnType<typeof loadCampaignJourney>;

export type EngagementSelection = { source: "all" | "campaign" | "canvas"; ownerIds: string[] };
export type EngagementOwner = { id: string; name: string; source: "campaign" | "canvas" };
const engagementFrom = `FROM message_events e
  LEFT JOIN campaigns c ON c.id = e.campaign_id
  LEFT JOIN resources r ON r.type = 'canvas' AND r.id = e.campaign_id`;
const ownerScope = "COALESCE(json_extract(c.config_json, '$.workspaceId'), json_extract(r.data_json, '$.workspaceId'), 'local')";

export function engagementOwners(workspaceId: string) {
  return predictiveDatabase().prepare(`
    SELECT id, name, 'campaign' AS source FROM campaigns
      WHERE COALESCE(json_extract(config_json, '$.workspaceId'), 'local') = ?
    UNION ALL
    SELECT id, name, 'canvas' AS source FROM resources
      WHERE type = 'canvas' AND COALESCE(json_extract(data_json, '$.workspaceId'), 'local') = ?
    ORDER BY source, name, id
  `).all(workspaceId, workspaceId) as EngagementOwner[];
}

export function engagementEvents(workspaceId: string, from: string, before: string, selection: EngagementSelection) {
  const clauses = [`${ownerScope} = ?`, messageWorkspace, "e.created_at >= ?", "e.created_at < ?"];
  const args = [workspaceId, workspaceId, workspaceId, from, before];
  clauses.push(selection.source === "campaign" ? "c.id IS NOT NULL" : selection.source === "canvas" ? "r.id IS NOT NULL" : "(c.id IS NOT NULL OR r.id IS NOT NULL)");
  if (selection.ownerIds.length) {
    clauses.push("e.campaign_id IN (SELECT value FROM json_each(?))");
    args.push(JSON.stringify(selection.ownerIds));
  }
  const rows = predictiveDatabase().prepare(`
    SELECT e.*, COALESCE(c.name,r.name) AS campaign_name, CASE WHEN c.id IS NOT NULL THEN 'Campaign' ELSE 'Canvas' END AS source
    ${engagementFrom} WHERE ${clauses.join(" AND ")}
  `).all(...args) as (ReportEvent & { source: string })[];
  const productionIds = new Set(productionReportEvents(rows).map(row => row.id));
  return rows.filter(row => productionIds.has(row.id));
}
