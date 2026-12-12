export type ReportEvent = { id: string; campaign_id: string; campaign_name?: string; user_id: string; channel: string; event_type: string; created_at: string; data_json?: string };
export type ProfileEvent = { id: string; name: string; data: { userId?: string; createdAt?: string; productId?: string; price?: number; quantity?: number; currency?: string; properties?: Record<string, unknown> } };
export type ReportFilters = { from: string; to: string; channel: string; campaign: string };
export function filteredEvents(events: ReportEvent[], filters: ReportFilters) {
  return events.filter(e => e.created_at.slice(0, 10) >= filters.from && e.created_at.slice(0, 10) <= filters.to && (filters.channel === "All" || e.channel === filters.channel) && (!filters.campaign || e.campaign_id === filters.campaign));
}
export function messageSummary(events: ReportEvent[]) {
  const count = (type: string) => events.filter(e => e.event_type === type).length;
  const users = (type: string) => new Set(events.filter(e => e.event_type === type).map(e => e.user_id)).size;
  const delivered = count("delivered"), clicked = count("clicked"), opened = count("opened"), conversions = count("conversion");
  return { sent: count("sent") || delivered + count("failed"), delivered, opened, clicked, conversions, failed: count("failed"), suppressed: count("suppressed"), deferred: count("deferred"), uniqueOpens: users("opened"), uniqueClicks: users("clicked"), uniqueConversions: users("conversion"), deliveryRate: delivered + count("failed") ? delivered / (delivered + count("failed")) * 100 : 0, openRate: delivered ? opened / delivered * 100 : 0, clickRate: delivered ? clicked / delivered * 100 : 0, conversionRate: users("delivered") ? users("conversion") / users("delivered") * 100 : 0 };
}
export function groupMessages(events: ReportEvent[], dimension: "channel" | "campaign" | "day") {
  const groups = new Map<string, ReportEvent[]>();
  for (const e of events) { const key = dimension === "day" ? e.created_at.slice(0, 10) : dimension === "campaign" ? e.campaign_id : e.channel; groups.set(key, [...(groups.get(key) ?? []), e]); }
  return [...groups].map(([key, rows]) => ({ key, name: dimension === "campaign" ? rows[0].campaign_name || key : key, ...messageSummary(rows) })).sort((a, b) => dimension === "day" ? a.key.localeCompare(b.key) : b.delivered - a.delivered);
}
export function customEventSummary(events: ProfileEvent[], from: string, to: string, name = "") {
  const filtered = events.filter(e => !e.data.productId && (!name || e.name === name) && String(e.data.createdAt).slice(0, 10) >= from && String(e.data.createdAt).slice(0, 10) <= to);
  const groups = new Map<string, ProfileEvent[]>();
  for (const e of filtered) groups.set(e.name, [...(groups.get(e.name) ?? []), e]);
  return [...groups].map(([name, rows]) => ({ name, count: rows.length, uniqueUsers: new Set(rows.map(r => r.data.userId)).size, lastSeen: rows.map(r => String(r.data.createdAt)).sort().at(-1) ?? "" })).sort((a, b) => b.count - a.count);
}
export function revenueSummary(events: ProfileEvent[], from: string, to: string, currency: string) {
  const purchases = events.filter(e => e.data.productId && e.data.currency === currency && String(e.data.createdAt).slice(0, 10) >= from && String(e.data.createdAt).slice(0, 10) <= to);
  const amount = (e: ProfileEvent) => Number(e.data.price ?? 0) * Number(e.data.quantity ?? 1);
  const revenue = purchases.reduce((n, e) => n + amount(e), 0); const purchasers = new Set(purchases.map(e => e.data.userId)).size;
  const products = [...new Set(purchases.map(e => e.data.productId))].map(id => { const rows = purchases.filter(e => e.data.productId === id); return { product: String(id), purchases: rows.length, units: rows.reduce((n, r) => n + Number(r.data.quantity ?? 1), 0), revenue: rows.reduce((n, r) => n + amount(r), 0) }; }).sort((a, b) => b.revenue - a.revenue);
  return { revenue, purchases: purchases.length, purchasers, averagePurchase: purchases.length ? revenue / purchases.length : 0, products };
}

const nonProductionFlags = ["test", "simulated", "seed", "preview", "previewOnly", "filtered", "bot"];
function nonProductionFlag(value: unknown) {
  return [true, 1, "1", "true"].includes(typeof value === "string" ? value.toLowerCase() : value as boolean | number);
}

export function isProductionReportFact(type: string, data: Record<string, unknown>) {
  const scopes = [data, data.attributes, data.properties, data.delivery];
  return !type.startsWith("test_") && type !== "bot_clicked" && scopes.every(scope => {
    if (!scope || typeof scope !== "object") return true;
    const attributes = scope as Record<string, unknown>;
    return !nonProductionFlags.some(flag => nonProductionFlag(attributes[flag])) &&
      !["preview", "test_gateway", "simulation", "simulated", "test", "seed"].includes(String(attributes.mode ?? "").toLowerCase());
  });
}

export function productionReportEvents(events: ReportEvent[]) {
  return events.filter(event => {
    try { return isProductionReportFact(event.event_type, JSON.parse(event.data_json ?? "{}")); }
    catch { return false; }
  });
}

export const reportDayMs = 86_400_000;

export function reportDate(value: string) {
  const time = Date.parse(value + "T00:00:00.000Z");
  if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value) return time;
  throw new Error("Choose a valid reporting date.");
}

export function reportDateRange(from: string, to: string) {
  const start = reportDate(from);
  const end = reportDate(to) + reportDayMs;
  if (end <= start || end - start > 366 * reportDayMs) throw new Error("Choose an ordered date range of up to 366 days.");
  return { start, end };
}

export function reportCsv(headers: string[], rows: unknown[][]) {
  const cell = (value: unknown) => {
    let text = String(value ?? "");
    if (typeof value === "string" && (/^[\u0000-\u0020]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return [headers, ...rows].map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

export type CampaignReportExposure = { userId: string; cohort: string; timestamp: number };
export type CampaignReportActivity = { userId: string; name: string; timestamp: number };
export type CampaignReportOptions = {
  kind: "funnel" | "retention";
  from: string;
  to: string;
  grouping: "variant" | "variant-day";
  steps: string[];
  observationDays: number;
  retention: "rolling" | "range";
};

export function campaignReportOptions(query: URLSearchParams, now = Date.now()): CampaignReportOptions {
  const to = query.get("to") ?? new Date(now).toISOString().slice(0, 10);
  const from = query.get("from") ?? new Date(reportDate(to) - 29 * reportDayMs).toISOString().slice(0, 10);
  reportDateRange(from, to);
  const kind = query.get("kind") ?? "funnel";
  const grouping = query.get("grouping") ?? "variant";
  const retention = query.get("retention") ?? "rolling";
  const observationDays = Number(query.get("observationDays") ?? 7);
  const steps = (kind === "funnel" ? query.getAll("step") : query.getAll("event")).map(step => step.trim());
  if (!steps.length) steps.push(...(kind === "funnel" ? ["session_start", "purchase"] : ["session_start"]));
  if ((kind !== "funnel" && kind !== "retention") || (grouping !== "variant" && grouping !== "variant-day") ||
      (retention !== "range" && retention !== "rolling")) throw new Error("Choose a supported report type and grouping.");
  if (!Number.isSafeInteger(observationDays) || observationDays < 1 || observationDays > 30) throw new Error("Choose an observation window of 1 to 30 days.");
  if (steps.length > (kind === "retention" ? 1 : 8) || steps.some(step => !step || step.length > 120 || /[\r\n]/.test(step))) {
    throw new Error("Enter a retention event or up to eight funnel events.");
  }
  return { kind, from, to, grouping, retention, observationDays, steps };
}

const retentionDays = [0, 1, 3, 7, 14, 30];
function campaignReportCells(options: CampaignReportOptions) {
  if (options.kind === "funnel") return options.steps.map((event, index) => ({ label: `${index + 1}. ${event}`, from: 0, end: options.observationDays }));
  return retentionDays.map((day, index) => {
    if (options.retention === "rolling") return { label: `Day ${day}+`, from: day, end: day + 1 };
    const end = retentionDays[index + 1] ?? 31;
    return { label: end === day + 1 ? `Day ${day}` : `Days ${day}–${end - 1}`, from: day, end };
  });
}

export function campaignJourneyReport(
  exposures: CampaignReportExposure[], activity: CampaignReportActivity[], options: CampaignReportOptions, asOf: number,
) {
  const { start, end } = reportDateRange(options.from, options.to);
  const columns = campaignReportCells(options);
  const events = new Map<string, CampaignReportActivity[]>();
  for (const event of activity) {
    if (!Number.isFinite(event.timestamp) || event.timestamp > asOf || !options.steps.includes(event.name)) continue;
    const userEvents = events.get(event.userId);
    if (userEvents) userEvents.push(event);
    else events.set(event.userId, [event]);
  }
  for (const rows of events.values()) rows.sort((a, b) => a.timestamp - b.timestamp);

  const groups = new Map<string, { cohort: string; date: string; users: Map<string, number> }>();
  for (const exposure of exposures) {
    if (!exposure.userId || !Number.isFinite(exposure.timestamp) || exposure.timestamp < start || exposure.timestamp >= end || exposure.timestamp > asOf) continue;
    const date = options.grouping === "variant-day" ? new Date(exposure.timestamp).toISOString().slice(0, 10) : "";
    const key = JSON.stringify([exposure.cohort, date]);
    const group = groups.get(key) ?? { cohort: exposure.cohort, date, users: new Map<string, number>() };
    groups.set(key, group);
    const first = group.users.get(exposure.userId);
    if (first === undefined || first > exposure.timestamp) group.users.set(exposure.userId, exposure.timestamp);
  }

  const rows = [...groups.values()].map(group => {
    const cells = columns.map(() => ({ eligible: 0, completed: 0, rate: null as number | null }));
    for (const [userId, anchor] of group.users) {
      const observations = events.get(userId) ?? [];
      if (options.kind === "funnel") {
        const deadline = anchor + options.observationDays * reportDayMs;
        if (deadline > asOf) continue;
        for (const cell of cells) cell.eligible++;
        let step = 0;
        let previous = anchor;
        for (const { name, timestamp } of observations) {
          if (timestamp >= deadline || step === cells.length) break;
          if (timestamp <= previous || name !== options.steps[step]) continue;
          cells[step++].completed++;
          previous = timestamp;
        }
      } else {
        for (const [index, column] of columns.entries()) {
          const before = anchor + column.end * reportDayMs;
          if (before > asOf) continue;
          const after = anchor + column.from * reportDayMs;
          cells[index].eligible++;
          if (observations.some(({ timestamp }) => timestamp > anchor && timestamp >= after && (options.retention === "rolling" || timestamp < before))) {
            cells[index].completed++;
          }
        }
      }
    }
    return {
      cohort: group.cohort,
      date: group.date,
      entered: group.users.size,
      cells: cells.map(cell => ({ ...cell, rate: cell.eligible ? cell.completed / cell.eligible * 100 : null })),
    };
  }).sort((a, b) => a.date.localeCompare(b.date) || a.cohort.localeCompare(b.cohort));
  return { options, asOf: new Date(asOf).toISOString(), columns: columns.map(column => column.label), rows };
}

export type CampaignJourneyReport = ReturnType<typeof campaignJourneyReport>;
