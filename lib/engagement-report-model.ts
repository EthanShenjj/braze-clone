import { monthlyOccurrenceDate } from "./content-calendar-model";
import { reportDate, reportDateRange, reportDayMs, reportCsv, type ReportEvent } from "./reporting-model";

export const engagementChannels = ["all", "email", "push", "sms", "whatsapp", "iam", "content", "banner", "webhook", "line", "kakao"] as const;
export type EngagementFilter = {
  source: "all" | "campaign" | "canvas";
  ownerIds: string[];
  channel: (typeof engagementChannels)[number];
  grouping: "message" | "day";
};
export type EngagementScheduleInput = EngagementFilter & {
  name: string;
  recipients: string[];
  timeZone: string;
  frequency: "daily" | "weekly" | "monthly";
  time: string;
  weekdays: number[];
  monthDay: number;
  lookbackDays: number;
};

export function engagementFilter(input: Record<string, unknown>): EngagementFilter {
  const { source = "all", channel = "all", grouping = "message", ownerIds = [] } = input;
  if ((source !== "all" && source !== "campaign" && source !== "canvas") ||
      !engagementChannels.some(value => value === channel) || (grouping !== "message" && grouping !== "day") ||
      !Array.isArray(ownerIds) || ownerIds.length > 100 || ownerIds.some(id => typeof id !== "string" || !id || id.length > 150)) {
    throw new Error("Choose a valid report source, channel and up to 100 messages.");
  }
  return { source, channel: channel as EngagementFilter["channel"], grouping, ownerIds: [...new Set(ownerIds)] };
}

function timeZoneFormatter(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
}

export function engagementTimeZone(value: unknown) {
  if (typeof value === "string" && /^[A-Za-z][A-Za-z_0-9+/-]{0,63}$/.test(value)) {
    try { return timeZoneFormatter(value).resolvedOptions().timeZone; } catch {}
  }
  throw new Error("Enter an IANA time zone, such as America/New_York or UTC.");
}

export function engagementScheduleInput(input: Record<string, unknown>): EngagementScheduleInput {
  const filter = engagementFilter(input);
  const { name, time, frequency, lookbackDays = 7, monthDay = 1, weekdays = [] } = input;
  const timeZone = engagementTimeZone(input.timeZone);
  if (typeof name !== "string" || !name.trim() || name.trim().length > 120 || /[\r\n]/.test(name)) throw new Error("Enter a report name of up to 120 characters.");
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Choose a valid local send time.");
  if (frequency !== "daily" && frequency !== "weekly" && frequency !== "monthly") throw new Error("Choose a daily, weekly or monthly frequency.");
  if (!Number.isInteger(lookbackDays) || Number(lookbackDays) < 1 || Number(lookbackDays) > 90) throw new Error("Choose a report window of 1 to 90 completed days.");
  if (frequency === "monthly" && (!Number.isInteger(monthDay) || Number(monthDay) < 1 || Number(monthDay) > 31)) throw new Error("Choose a day of the month between 1 and 31.");
  if (frequency === "weekly" && (!Array.isArray(weekdays) || !weekdays.length || weekdays.length > 7 ||
     weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6))) throw new Error("Choose at least one day of the week.");
  const emails = input.recipients;
  if (!Array.isArray(emails) || emails.length < 1 || emails.length > 20 || emails.some(email => typeof email !== "string" ||
      email.length > 254 || !/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?)+$/i.test(email.trim()))) {
    throw new Error("Enter between 1 and 20 email recipients.");
  }
  const recipients = emails.map(email => {
    const [address, domain] = email.trim().split("@");
    return address + "@" + domain.toLowerCase();
  });
  return {
    ...filter, name: name.trim(), timeZone, time, frequency, lookbackDays: Number(lookbackDays),
    recipients: [...new Set(recipients)],
    weekdays: frequency === "weekly" ? [...new Set(weekdays as number[])] : [],
    monthDay: frequency === "monthly" ? Number(monthDay) : 1,
  };
}

const utcDate = (value: number) => new Date(value).toISOString().slice(0, 10);

function wallTime(instant: number, formatter: Intl.DateTimeFormat) {
  const { year, month, day, hour, minute } = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
  return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:00.000Z`);
}

export function localReportDate(at: Date | number, timeZone: string) {
  return utcDate(wallTime(Number(at), timeZoneFormatter(timeZone)));
}

function reportLocalInstant(day: string, time: string, formatter: Intl.DateTimeFormat) {
  const target = Date.parse(`${day}T${time}:00.000Z`);
  const offsets = new Set([-2, 0, 2].map(distance => {
    const probe = target + distance * reportDayMs;
    return wallTime(probe, formatter) - probe;
  }));
  const candidates = [...offsets].map(offset => target - offset).map(instant => ({ instant, local: wallTime(instant, formatter) }));
  const exact = candidates.filter(candidate => candidate.local === target).sort((a, b) => a.instant - b.instant);
  if (exact.length) return exact[0].instant;
  return candidates.filter(candidate => candidate.local > target).sort((a, b) => a.local - b.local)[0].instant;
}

export function engagementLocalInstant(value: string, timeZone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw new Error("Choose a valid local date and time.");
  const [day,time] = value.split("T");
  reportDate(day);
  return new Date(reportLocalInstant(day,time,timeZoneFormatter(timeZone)));
}

export function nextEngagementRun(config: EngagementScheduleInput, after: Date) {
  const formatter = timeZoneFormatter(config.timeZone);
  const currentDay = reportDate(utcDate(wallTime(after.getTime(), formatter)));
  for (let offset = 0; offset <= 62; offset++) {
    const candidate = new Date(currentDay + offset * reportDayMs);
    if (config.frequency === "weekly" && !config.weekdays.includes(candidate.getUTCDay())) continue;
    if (config.frequency === "monthly" && candidate.getTime() !== monthlyOccurrenceDate(candidate.getUTCFullYear(), candidate.getUTCMonth(), config.monthDay)) continue;
    const instant = reportLocalInstant(utcDate(candidate.getTime()), config.time, formatter);
    if (instant > after.getTime()) return new Date(instant);
  }
  throw new Error("Unable to determine the next report occurrence.");
}

export function engagementPeriod(from: string, to: string, timeZone: string) {
  const { end } = reportDateRange(from, to);
  const formatter = timeZoneFormatter(timeZone);
  return {
    from, to, timeZone,
    startAt: new Date(reportLocalInstant(from, "00:00", formatter)).toISOString(),
    before: new Date(reportLocalInstant(utcDate(end), "00:00", formatter)).toISOString(),
  };
}

export function scheduledEngagementPeriod(scheduledAt: Date, config: EngagementScheduleInput) {
  const localDay = reportDate(localReportDate(scheduledAt, config.timeZone));
  return engagementPeriod(utcDate(localDay - config.lookbackDays * reportDayMs), utcDate(localDay - reportDayMs), config.timeZone);
}

export type EngagementEvent = ReportEvent & { source: string };
export type EngagementGroup = { id: string; name: string; ownerId: string; source: string; channel: string; day: string; detail?: string };

export function engagementRows(events: EngagementEvent[], filter: EngagementFilter, timeZone: string,
  groupBy?: (event: EngagementEvent, channel: string, day: string) => EngagementGroup[]) {
  const formatter = timeZoneFormatter(timeZone);
  const groups = new Map<string, EngagementGroup & { counts: Map<string, number>; opens: Set<string>; clicks: Set<string> }>();
  const countedTypes = new Set(["sent", "accepted", "delivered", "impression", "impressed", "opened", "clicked", "conversion", "failed", "bounced", "hard_bounce", "soft_bounce", "unsubscribed", "complained"]);
  for (const row of events) {
    const channel = row.channel === "kakaotalk" ? "kakao" : row.channel;
    if (!countedTypes.has(row.event_type) || (filter.channel !== "all" && channel !== filter.channel)) continue;
    const timestamp = Date.parse(row.created_at);
    if (!Number.isFinite(timestamp)) continue;
    const day = filter.grouping === "day" ? utcDate(wallTime(timestamp, formatter)) : "";
    const keys = groupBy ? groupBy(row, channel, day) : [{
      id: JSON.stringify([row.source, row.campaign_id, channel, day]), name: row.campaign_name || row.campaign_id,
      ownerId: row.campaign_id, source: row.source, day, channel,
    }];
    for (const key of keys) {
      const group = groups.get(key.id) ?? { ...key, counts: new Map(), opens: new Set(), clicks: new Set() };
      groups.set(key.id, group);
      group.counts.set(row.event_type, (group.counts.get(row.event_type) ?? 0) + 1);
      if (row.user_id && row.event_type === "opened") group.opens.add(row.user_id);
      if (row.user_id && row.event_type === "clicked") group.clicks.add(row.user_id);
    }
  }
  return [...groups.values()].map(({ counts, opens, clicks, ...row }) => {
    const count = (type: string) => counts.get(type) ?? 0;
    return {
      ...row, sent: count("sent"), accepted: count("accepted"), delivered: count("delivered"),
      impressions: count("impression") + count("impressed"), opened: count("opened"), clicked: count("clicked"),
      uniqueOpens: opens.size, uniqueClicks: clicks.size, conversions: count("conversion"),
      failed: count("failed"), bounced: count("bounced") + count("hard_bounce") + count("soft_bounce"),
      unsubscribed: count("unsubscribed"), complaints: count("complained"),
    };
  }).sort((a,b)=>a.day.localeCompare(b.day)||a.source.localeCompare(b.source)||a.name.localeCompare(b.name)||
    a.ownerId.localeCompare(b.ownerId)||a.channel.localeCompare(b.channel)||(a.detail??"").localeCompare(b.detail??""));
}

export type EngagementRow = ReturnType<typeof engagementRows>[number];
export const engagementMetricNames = {
  sent: "Sent", accepted: "Provider accepted", delivered: "Delivered", impressions: "Impressions", opened: "Opens", clicked: "Clicks",
  uniqueOpens: "Unique opens", uniqueClicks: "Unique clicks", conversions: "Conversions", failed: "Failures", bounced: "Bounces",
  unsubscribed: "Unsubscribes", complaints: "Complaints",
};

export function engagementCsv(period: ReturnType<typeof engagementPeriod>, rows: EngagementRow[]) {
  const metrics = Object.keys(engagementMetricNames) as (keyof typeof engagementMetricNames)[];
  return reportCsv(
    ["From", "To", "Time zone", "Date", "Source", "Message ID", "Message", "Channel", ...Object.values(engagementMetricNames)],
    rows.map(row => [period.from, period.to, period.timeZone, row.day, row.source, row.ownerId, row.name, row.channel, ...metrics.map(metric => row[metric])]),
  );
}
