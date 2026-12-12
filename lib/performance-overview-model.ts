const DAY = 86_400_000;
const ROLLING_DAYS = 30;
export const MAX_PERFORMANCE_DAYS = 366;

export const usageStatistics = {
  sessions: "Sessions",
  dau: "Daily Active Users",
  mau: "Monthly Active Users",
  newUsers: "New Users",
  stickiness: "Stickiness",
  sessionsPerMau: "Sessions per MAU",
  sessionsPerHour: "Sessions per Hour",
  users: "Users",
  uninstalls: "Uninstalls",
} as const;

export const channelStatistics = {
  banner: "Banners", content: "Content Cards", email: "Email", iam: "IAM",
  line: "LINE", push: "Push", sms: "SMS/MMS", webhook: "Webhooks", whatsapp: "WhatsApp",
} as const;

type UsageStatistic = keyof typeof usageStatistics;
export type ChannelStatistic = keyof typeof channelStatistics;
export type PerformanceStatistic = UsageStatistic | ChannelStatistic;
export type PerformanceBreakdown = "all" | "version" | "segment";
export type PerformanceRange = { from: string; to: string };
export type PerformanceQuery = PerformanceRange & {
  appId: string;
  statistic: PerformanceStatistic;
  breakdown: PerformanceBreakdown;
  segmentIds: string[];
};
export type PerformanceOption = { id: string; name: string };
export type PerformanceApp = PerformanceOption & { platform: string };
export type PerformanceActivity = {
  userId: string;
  at: string;
  appId: string | null;
  version: string | null;
  kind: "session" | "uninstall";
  currentProfile: boolean;
};
export type PerformanceMessageCount = { day: string; outcome: string; count: number };
type ProfileCreation = { day: string; count: number };
type SegmentMembership = PerformanceOption & { members: ReadonlySet<string> };
type SummaryKey = "mau" | "dau" | "newUsers" | "stickiness" | "sessions" | "sessionsPerMau";
type DailyUsage = Record<SummaryKey, number> & { date: string };
export type PerformanceSeries = { id: string; label: string; values: number[] };
export type PerformanceOverview = {
  range: PerformanceRange;
  previousRange: PerformanceRange;
  apps: PerformanceApp[];
  segments: PerformanceOption[];
  totals: { users: number; sessions: number; byApp: Array<PerformanceApp & { users: number; sessions: number }> };
  summary: Record<SummaryKey, { value: number; change: number | null }>;
  daily: DailyUsage[];
  trend: { labels: string[]; series: PerformanceSeries[] };
};

export function performanceDate(time: number) {
  return new Date(time).toISOString().split("T", 1)[0];
}

export function defaultPerformanceRange(now = Date.now(), days = 30): PerformanceRange {
  const to = performanceDate(now);
  return { from: performanceDate(Date.parse(to) - (days - 1) * DAY), to };
}

export function isChannelStatistic(value: PerformanceStatistic): value is ChannelStatistic {
  return Object.hasOwn(channelStatistics, value);
}

export function performanceBreakdowns(statistic: PerformanceStatistic): PerformanceBreakdown[] {
  if (statistic === "sessions") return ["all", "version", "segment"];
  if (statistic === "dau" || statistic === "uninstalls" || statistic === "push") return ["all", "segment"];
  return ["all"];
}

export function readPerformanceQuery(params: URLSearchParams, now: number): PerformanceQuery {
  const defaults = defaultPerformanceRange(now);
  const from = params.get("from") ?? defaults.from;
  const to = params.get("to") ?? defaults.to;
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
    && value >= "0001-01-01" && Number.isFinite(Date.parse(value)) && performanceDate(Date.parse(value)) === value;
  if (!validDate(from) || !validDate(to) || from > to || to > defaults.to) {
    throw new Error("Choose a valid date range ending today or earlier (UTC).");
  }
  if ((Date.parse(to) - Date.parse(from)) / DAY >= MAX_PERFORMANCE_DAYS) {
    throw new Error(`Choose a date range of up to ${MAX_PERFORMANCE_DAYS} days.`);
  }
  const statistic = (params.get("statistic") ?? "sessions") as PerformanceStatistic;
  if (!Object.hasOwn(usageStatistics, statistic) && !isChannelStatistic(statistic)) throw new Error("Choose an available statistic.");
  const breakdown = (params.get("breakdown") ?? "all") as PerformanceBreakdown;
  if (!performanceBreakdowns(statistic).includes(breakdown)) throw new Error("Choose a breakdown supported by this statistic.");
  return { from, to, appId: params.get("appId") ?? "", statistic, breakdown, segmentIds: [...new Set(params.getAll("segmentId").filter(Boolean))] };
}

type Bucket = { users: Set<string>; sessions: number; newUsers: number };
type DatedActivity = PerformanceActivity & { timestamp: number; day: number };
const increment = <T,>(map: Map<T, number>, key: T, count = 1) => map.set(key, (map.get(key) ?? 0) + count);

function dailyUsage(events: DatedActivity[], start: number, end: number): DailyUsage[] {
  const buckets = new Map<number, Bucket>();
  const firstSessions = new Map<string, number>();
  const bucketFor = (day: number) => {
    const bucket = buckets.get(day) ?? { users: new Set<string>(), sessions: 0, newUsers: 0 };
    buckets.set(day, bucket);
    return bucket;
  };
  for (const { userId, appId, day, kind, currentProfile } of events) {
    if (kind !== "session" || day > end) continue;
    if (day >= start - (ROLLING_DAYS - 1) * DAY) {
      const bucket = bucketFor(day);
      bucket.sessions += 1;
      if (currentProfile) bucket.users.add(userId);
    }
    if (!currentProfile) continue;
    const key = JSON.stringify([userId, appId]);
    if (day < (firstSessions.get(key) ?? Infinity)) firstSessions.set(key, day);
  }
  for (const day of firstSessions.values()) {
    if (day >= start) bucketFor(day).newUsers += 1;
  }
  const active = new Map<string, number>();
  const rows: DailyUsage[] = [];
  for (let day = start - (ROLLING_DAYS - 1) * DAY; day <= end; day += DAY) {
    for (const user of buckets.get(day - ROLLING_DAYS * DAY)?.users ?? []) {
      if (active.get(user) === 1) active.delete(user);
      else increment(active, user, -1);
    }
    const bucket = buckets.get(day);
    for (const user of bucket?.users ?? []) increment(active, user);
    if (day < start) continue;
    const dau = bucket?.users.size ?? 0;
    const sessions = bucket?.sessions ?? 0;
    const mau = active.size;
    rows.push({
      date: performanceDate(day), dau, mau, sessions, newUsers: bucket?.newUsers ?? 0,
      stickiness: mau ? dau * 100 / mau : 0,
      sessionsPerMau: mau ? sessions / mau : 0,
    });
  }
  return rows;
}

function periodSummary(rows: DailyUsage[]): Record<SummaryKey, number> {
  const total = (key: SummaryKey) => rows.reduce((sum, row) => sum + row[key], 0);
  return {
    mau: rows.at(-1)!.mau,
    dau: total("dau") / rows.length,
    newUsers: total("newUsers"),
    stickiness: total("stickiness") / rows.length,
    sessions: total("sessions") / rows.length,
    sessionsPerMau: total("sessionsPerMau") / rows.length,
  };
}

const messageOutcomes: Record<string, string> = {
  sent: "Sends", delivered: "Deliveries", impression: "Impressions", opened: "Opens",
  clicked: "Clicks", failed: "Failures", bounced: "Bounces", unsubscribed: "Unsubscribes",
};
const deliveryOutcomes = ["sent", "delivered", "failed"];
const channelOutcomes: Record<ChannelStatistic, string[]> = {
  banner: ["impression", "clicked"], content: ["impression", "clicked"], iam: ["impression", "clicked"],
  email: [...deliveryOutcomes, "opened", "clicked", "bounced", "unsubscribed"],
  push: [...deliveryOutcomes, "opened", "clicked"], line: [...deliveryOutcomes, "clicked"],
  sms: [...deliveryOutcomes, "clicked", "unsubscribed"], webhook: deliveryOutcomes,
  whatsapp: [...deliveryOutcomes, "opened", "clicked"],
};

type OverviewData = {
  apps: PerformanceApp[];
  segments: PerformanceOption[];
  groups: SegmentMembership[];
  totalUsers: number;
  activity: PerformanceActivity[];
  profileCreations: ProfileCreation[];
  getMessages: (channel: ChannelStatistic, segmentId?: string) => PerformanceMessageCount[];
};

export function buildPerformanceOverview(query: PerformanceQuery, input: OverviewData, now: number): PerformanceOverview {
  const { from, to, appId, statistic, breakdown } = query;
  const start = Date.parse(from), end = Date.parse(to);
  const days = (end - start) / DAY + 1;
  const previousStart = start - days * DAY;
  const totalsByApp = new Map<string, { users: Set<string>; sessions: number }>();
  let sessions = 0;
  const activity: DatedActivity[] = [];
  for (const event of input.activity) {
    const timestamp = Date.parse(event.at);
    if (!Number.isFinite(timestamp) || timestamp > now) continue;
    if (event.kind === "session") {
      sessions += 1;
      if (event.appId) {
        const total = totalsByApp.get(event.appId) ?? { users: new Set<string>(), sessions: 0 };
        total.sessions += 1;
        if (event.currentProfile) total.users.add(event.userId);
        totalsByApp.set(event.appId, total);
      }
    }
    if (!appId || event.appId === appId) activity.push({ ...event, timestamp, day: Math.floor(timestamp / DAY) * DAY });
  }
  const dailyWithComparison = dailyUsage(activity, previousStart, end);
  const daily = dailyWithComparison.slice(days);
  const current = periodSummary(daily);
  const previous = periodSummary(dailyWithComparison.slice(0, days));
  const summary = Object.fromEntries((Object.keys(current) as SummaryKey[]).map(key => [key, {
    value: current[key],
    change: previous[key] ? (current[key] - previous[key]) * 100 / previous[key] : null,
  }])) as PerformanceOverview["summary"];
  const labels = daily.map(row => row.date);
  const windowActivity = activity.filter(event => event.day >= start && event.day <= end);
  const namedSeries = (id: string, label: string, counts: ReadonlyMap<string, number>): PerformanceSeries =>
    ({ id, label, values: labels.map(date => counts.get(date) ?? 0) });
  let series: PerformanceSeries[];

  if (isChannelStatistic(statistic)) {
    const messageSeries = (group?: SegmentMembership) => {
      const counts = new Map(input.getMessages(statistic, group?.id).map(row => [`${row.day}/${row.outcome}`, row.count]));
      return channelOutcomes[statistic].map(outcome => ({
        id: group ? `${group.id}/${outcome}` : outcome,
        label: group ? `${group.name} · ${messageOutcomes[outcome]}` : messageOutcomes[outcome],
        values: labels.map(date => counts.get(`${date}/${outcome}`) ?? 0),
      }));
    };
    series = breakdown === "segment" ? input.groups.flatMap(messageSeries) : messageSeries();
  } else if (breakdown === "segment") {
    series = input.groups.map(group => {
      const counts = new Map<string, number>();
      const distinct = new Map<string, Set<string>>();
      const kind = statistic === "uninstalls" ? "uninstall" : "session";
      for (const event of windowActivity) {
        if (event.kind !== kind || !group.members.has(event.userId)) continue;
        const date = performanceDate(event.day);
        if (statistic === "dau") {
          const users = distinct.get(date) ?? new Set<string>();
          users.add(event.userId);
          distinct.set(date, users);
        } else increment(counts, date);
      }
      for (const [date, users] of distinct) counts.set(date, users.size);
      return namedSeries(group.id, group.name, counts);
    });
  } else if (breakdown === "version") {
    const versions = new Map<string | null, Map<string, number>>();
    for (const event of windowActivity) {
      if (event.kind !== "session") continue;
      const counts = versions.get(event.version) ?? new Map<string, number>();
      increment(counts, performanceDate(event.day));
      versions.set(event.version, counts);
    }
    series = [...versions].sort(([a], [b]) => (a ?? "").localeCompare(b ?? "", undefined, { numeric: true }))
      .map(([version, counts]) => namedSeries(JSON.stringify(version), version ?? "Unknown version", counts));
  } else if (statistic === "sessionsPerHour") {
    const counts = Array<number>(24).fill(0);
    for (const event of windowActivity) if (event.kind === "session") counts[new Date(event.timestamp).getUTCHours()] += 1;
    labels.splice(0, labels.length, ...counts.map((_, hour) => `${String(hour).padStart(2, "0")}:00`));
    series = [{ id: statistic, label: usageStatistics[statistic], values: counts }];
  } else if (statistic === "users") {
    const firstAppSessions = new Map<string, number>();
    if (appId) {
      for (const event of activity) {
        if (event.kind !== "session" || !event.currentProfile) continue;
        if (event.day < (firstAppSessions.get(event.userId) ?? Infinity)) firstAppSessions.set(event.userId, event.day);
      }
    }
    const counts = new Map<string, number>();
    for (const day of firstAppSessions.values()) increment(counts, performanceDate(day));
    for (const row of input.profileCreations) increment(counts, row.day, row.count);
    let total = [...counts].reduce((sum, [day, count]) => sum + (day < from ? count : 0), 0);
    series = [{ id: statistic, label: usageStatistics[statistic], values: labels.map(date => total += counts.get(date) ?? 0) }];
  } else if (statistic === "uninstalls") {
    const counts = new Map<string, number>();
    for (const event of windowActivity) if (event.kind === "uninstall") increment(counts, performanceDate(event.day));
    series = [namedSeries(statistic, usageStatistics[statistic], counts)];
  } else {
    series = [{ id: statistic, label: usageStatistics[statistic], values: daily.map(row => row[statistic]) }];
  }

  return {
    range: { from, to }, previousRange: { from: performanceDate(previousStart), to: performanceDate(start - DAY) },
    apps: input.apps, segments: input.segments,
    totals: {
      users: input.totalUsers, sessions,
      byApp: input.apps.map(app => ({ ...app, users: totalsByApp.get(app.id)?.users.size ?? 0, sessions: totalsByApp.get(app.id)?.sessions ?? 0 })),
    },
    summary, daily, trend: { labels, series },
  };
}
