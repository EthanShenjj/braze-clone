"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Download } from "lucide-react";
import {
  channelStatistics, defaultPerformanceRange, isChannelStatistic, performanceBreakdowns, readPerformanceQuery, usageStatistics,
  type PerformanceBreakdown, type PerformanceOverview as Overview, type PerformanceRange, type PerformanceSeries, type PerformanceStatistic,
} from "@/lib/performance-overview-model";
import { Card, Empty, FormField, Notice, WorkspacePage, downloadCsv, requestJson } from "./workspace-kit";
import styles from "./performance-overview.module.css";

const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const formatDate = (date: string) => fullDate.format(new Date(date));
const metricValue = (value: number, statistic: PerformanceStatistic) => `${numbers.format(value)}${statistic === "stickiness" ? "%" : ""}`;
const toggle = (values: string[], value: string) => values.includes(value) ? values.filter(item => item !== value) : [...values, value];
const breakdownLabels = { all: "All", version: "By App Version", segment: "By Segment" };

const sections = [
  { title: "User activity", metrics: [
    { key: "mau", label: "Monthly active users", detail: "On" },
    { key: "dau", label: "Daily active users", detail: "Daily average" },
    { key: "newUsers", label: "New users", detail: "Period total" },
  ] },
  { title: "Session activity", metrics: [
    { key: "stickiness", label: "Stickiness", detail: "Daily average" },
    { key: "sessions", label: "Daily sessions", detail: "Daily average" },
    { key: "sessionsPerMau", label: "Daily sessions per MAU", detail: "Daily average" },
  ] },
] as const;

function Breakdown({ label, children }: { label: string; children: ReactNode }) {
  return <details className={styles.breakdown}>
    <summary>{label}<ChevronDown aria-hidden size={15}/></summary>
    <div className={styles.table}>{children}</div>
  </details>;
}

function UsageSummary({ data }: { data: Overview }) {
  return <section className={styles.lifetime} aria-label="Workspace totals">
      <dl>
        <div><dt>Users</dt><dd>{numbers.format(data.totals.users)}</dd></div>
        <div><dt>Lifetime sessions</dt><dd>{numbers.format(data.totals.sessions)}</dd></div>
      </dl>
      {data.totals.byApp.length > 0 && <Breakdown label="Lifetime breakdown by app">
        <table>
          <thead><tr><th scope="col">App</th><th scope="col">Users with sessions</th><th scope="col">Lifetime sessions</th></tr></thead>
          <tbody>{data.totals.byApp.map(app => <tr key={app.id}>
            <th scope="row">{app.name}{app.platform && <span className={styles.platform}>{app.platform}</span>}</th>
            <td>{numbers.format(app.users)}</td><td>{numbers.format(app.sessions)}</td>
          </tr>)}</tbody>
        </table>
      </Breakdown>}
  </section>;
}

function PeriodSummary({ data }: { data: Overview }) {
  const comparison = `${formatDate(data.previousRange.from)} – ${formatDate(data.previousRange.to)}`;
  return <div className={styles.summaryGrid}>
    {sections.map(section => <Card key={section.title} title={section.title}>
      <dl className={styles.metrics}>{section.metrics.map(metric => {
        const { value, change } = data.summary[metric.key];
        const Arrow = change !== null && change < 0 ? ArrowDownRight : ArrowUpRight;
        const detail = metric.key === "mau" ? `On ${formatDate(data.range.to)}` : metric.detail;
        return <div key={metric.key}>
          <dt>{metric.label}</dt>
          <dd><strong>{metricValue(value, metric.key)}</strong><span className={styles.metricDetail}>{detail}</span>
            <span className={styles.change} title={metric.key === "mau" ? `Compared with ${formatDate(data.previousRange.to)}` : `Compared with ${comparison}`}>
              {change === null ? "—" : <>
                {change !== 0 && <Arrow size={14} aria-hidden/>}
                {change > 0 ? "+" : ""}{numbers.format(change)}%
              </>}
            </span>
          </dd>
        </div>;
      })}</dl>
      <Breakdown label={`Daily ${section.title.toLowerCase()} breakdown`}>
        <table>
          <thead><tr><th scope="col">Date (UTC)</th>{section.metrics.map(metric => <th scope="col" key={metric.key}>{metric.label}</th>)}</tr></thead>
          <tbody>{data.daily.map(row => <tr key={row.date}><th scope="row">{formatDate(row.date)}</th>
            {section.metrics.map(metric => <td key={metric.key}>{metricValue(row[metric.key], metric.key)}</td>)}
          </tr>)}</tbody>
        </table>
      </Breakdown>
    </Card>)}
  </div>;
}

const lineColors = ["#694398", "#087680", "#a24d20", "#315cab", "#aa406b", "#547221", "#73563b", "#72728e"];
const colorAt = (index: number) => lineColors[index % lineColors.length];
const plotWidth = 900, plotHeight = 246, gutterLeft = 61, gutterRight = 20, gutterTop = 15, gutterBottom = 38;
const plotRight = plotWidth - gutterRight, plotBottom = plotHeight - gutterBottom;
type ColoredSeries = PerformanceSeries & { color: string };

function TrendChart({ data, statistic, breakdown }: { data: Overview["trend"]; statistic: PerformanceStatistic; breakdown: PerformanceBreakdown }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [point, setPoint] = useState<number | null>(null);
  const all: ColoredSeries[] = data.series.map((series, index) => ({ ...series, color: colorAt(index) }));
  const series = all.filter(line => !hidden.includes(line.id));
  const allSelected = series.length === all.length;
  const hourly = statistic === "sessionsPerHour";
  const dateLabel = (value: string) => hourly ? value : formatDate(value);
  const pointLabel = (value: string) => hourly ? value : shortDate.format(new Date(value));
  const last = data.labels.length - 1;
  const maximum = series.reduce((peak, line) => line.values.reduce((top, value) => Math.max(top, value), peak), 0);
  const magnitude = 10 ** Math.floor(Math.log10((maximum || 4) / 4));
  const unit = Math.ceil((maximum || 4) / 4 / magnitude) * magnitude;
  const step = statistic === "stickiness" || statistic === "sessionsPerMau" ? unit : Math.max(1, unit);
  const x = (index: number) => last ? gutterLeft + index * (plotRight - gutterLeft) / last : (gutterLeft + plotRight) / 2;
  const y = (value: number) => plotBottom - (value / (step * 4)) * (plotBottom - gutterTop);
  const activePoint = point !== null && point <= last ? point : null;
  const ticks = [...new Set(Array.from({ length: 6 }, (_, index) => Math.round(index * last / 5)))];
  const csv = () => downloadCsv(`performance-${statistic}`, data.labels.flatMap((label, i) => series.map(line => ({
    [hourly ? "Hour (UTC)" : "Date (UTC)"]: label,
    Series: /^[\s=+@-]/.test(line.label) ? `'${line.label}` : line.label,
    Value: line.values[i],
  }))));

  if (!all.length) return <Empty>{breakdown === "segment" ? "Choose at least one segment to display a series." : "No app versions recorded sessions in this range."}</Empty>;

  return <>
    <div className={styles.seriesHeader}>
      <label className={styles.check}><input type="checkbox" checked={allSelected} aria-checked={series.length && !allSelected ? "mixed" : allSelected}
        ref={node => { if (node) node.indeterminate = series.length > 0 && !allSelected; }}
        onChange={() => setHidden(allSelected ? all.map(line => line.id) : [])}/>Select all</label>
      <button type="button" className="secondary small" disabled={!series.length} onClick={csv}><Download size={15}/> Export CSV</button>
    </div>
    <div className={styles.legend} role="group" aria-label="Visible series">
      {all.map(line => <label key={line.id} className={styles.check}><input type="checkbox" checked={!hidden.includes(line.id)}
        onChange={() => setHidden(values => toggle(values, line.id))}/><span className={styles.swatch} style={{ backgroundColor: line.color }}/>{line.label}</label>)}
    </div>
    {series.length ? <>
      <div className={styles.chart}>
        <svg viewBox={`0 0 ${plotWidth} ${plotHeight}`} role="img" aria-label="Performance over time chart"
          onPointerMove={event => {
            if (event.pointerType === "touch") return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const mouseX = (event.clientX - bounds.left) * plotWidth / bounds.width;
            setPoint(Math.max(0, Math.min(last, Math.round((mouseX - gutterLeft) * last / (plotRight - gutterLeft)))));
          }} onPointerLeave={() => setPoint(null)}>
          {Array.from({ length: 5 }, (_, i) => <g key={i}>
            <line className={styles.gridLine} x1={gutterLeft} x2={plotRight} y1={y(step * i)} y2={y(step * i)}/>
            <text x={gutterLeft - 10} y={y(step * i) + 4} textAnchor="end">{statistic === "stickiness" ? metricValue(step * i, statistic) : compact.format(step * i)}</text>
          </g>)}
          {ticks.map(i => <text key={i} x={x(i)} y={plotBottom + 24} textAnchor="middle">{pointLabel(data.labels[i])}</text>)}
          {series.map(line => <g key={line.id}>
            <polyline points={line.values.map((value, i) => `${x(i)},${y(value)}`).join(" ")}
              fill="none" stroke={line.color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
            {last === 0 && <circle cx={x(0)} cy={y(line.values[0])} r="4" fill={line.color}/>}
          </g>)}
          {activePoint !== null && <g>
            <line className={styles.guide} x1={x(activePoint)} x2={x(activePoint)} y1={gutterTop} y2={plotBottom}/>
            {series.map(line => <circle key={line.id} cx={x(activePoint)} cy={y(line.values[activePoint])} r="4" fill={line.color}/>)}
          </g>}
        </svg>
        {activePoint !== null && <div className={styles.tooltip} aria-hidden="true">
          <strong>{dateLabel(data.labels[activePoint])}</strong>
          {series.map(line => <span key={line.id}>{line.label} <b>{metricValue(line.values[activePoint], statistic)}</b></span>)}
        </div>}
      </div>
      {maximum === 0 && <p className={styles.hint}>The selected series have no recorded activity for this range.</p>}
      <Breakdown label="View as data table">
        <table>
          <thead><tr><th scope="col">{hourly ? "Hour (UTC)" : "Date (UTC)"}</th>{series.map(line => <th key={line.id} scope="col">{line.label}</th>)}</tr></thead>
          <tbody>{data.labels.map((label, i) => <tr key={label}><th scope="row">{dateLabel(label)}</th>{series.map(line => <td key={line.id}>{metricValue(line.values[i], statistic)}</td>)}</tr>)}</tbody>
        </table>
      </Breakdown>
    </> : <Empty>Turn on a series to view its data.</Empty>}
  </>;
}

export default function PerformanceOverview({ workspaceId }: { workspaceId: string }) {
  const [range, setRange] = useState(defaultPerformanceRange);
  const [dateError, setDateError] = useState("");
  const [appId, setAppId] = useState("");
  const [statistic, setStatistic] = useState<PerformanceStatistic>("sessions");
  const [breakdown, setBreakdown] = useState<PerformanceBreakdown>("all");
  const [segmentIds, setSegmentIds] = useState<string[]>([]);
  const [request, setRequest] = useState<{ key: string; data?: Overview; error?: string }>({ key: "" });
  const [retry, setRetry] = useState(0);
  const query = new URLSearchParams({ workspaceId, ...range, appId, statistic, breakdown });
  if (breakdown === "segment") for (const id of segmentIds) query.append("segmentId", id);
  const queryKey = query.toString();
  const loading = request.key !== queryKey;
  const data = request.data;
  const error = !loading ? request.error : undefined;

  useEffect(() => {
    const controller = new AbortController();
    void requestJson<Overview>(`/api/workspace/performance?${queryKey}`, { signal: controller.signal, cache: "no-store" })
      .then(data => { if (!controller.signal.aborted) setRequest({ key: queryKey, data }); })
      .catch(error => {
        if (!controller.signal.aborted) setRequest(previous => ({ ...previous, key: queryKey, error: error.message }));
      });
    return () => controller.abort();
  }, [queryKey, retry]);

  const changeRange = (next: PerformanceRange) => {
    setDateError("");
    try {
      readPerformanceQuery(new URLSearchParams(next), Date.now());
      setRange(next);
    } catch (error) { setDateError(error instanceof Error ? error.message : "Choose a valid date range."); }
  };
  const applyDates = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    changeRange({ from: String(form.get("from") ?? ""), to: String(form.get("to") ?? "") });
  };
  const today = defaultPerformanceRange().to;
  const preset = [7, 30, 90].find(days => {
    const dates = defaultPerformanceRange(Date.now(), days);
    return dates.from === range.from && dates.to === range.to;
  });
  const breakdowns = performanceBreakdowns(statistic);
  const selectStatistic = (value: PerformanceStatistic) => {
    setStatistic(value);
    if (!performanceBreakdowns(value).includes(breakdown)) setBreakdown("all");
  };

  return <WorkspacePage title="Performance overview" description="Track how people use your apps and engage with messages.">
    {data && <UsageSummary data={data}/>}
    <form className={styles.filters} onSubmit={applyDates}>
      <FormField label="Date range (UTC)"><select value={preset ?? ""} onChange={event => {
        if (event.target.value) changeRange(defaultPerformanceRange(Date.now(), Number(event.target.value)));
      }}>
        <option value="" disabled>Custom range</option>
        {[7, 30, 90].map(days => <option key={days} value={days}>Last {days} days</option>)}
      </select></FormField>
      <FormField label="Start date"><input key={`from-${range.from}-${range.to}`} name="from" type="date" required max={today} defaultValue={range.from} /></FormField>
      <FormField label="End date"><input key={`to-${range.from}-${range.to}`} name="to" type="date" required max={today} defaultValue={range.to} /></FormField>
      <button className="secondary" type="submit">Apply dates</button>
      <FormField label="App"><select value={appId} onChange={event => setAppId(event.target.value)}>
        <option value="">All apps</option>
        {data?.apps.map(app => <option key={app.id} value={app.id}>{app.name}{app.platform ? ` (${app.platform})` : ""}</option>)}
      </select></FormField>
    </form>
    {dateError && <Notice error>{dateError}</Notice>}
    {error && <Notice error>{error} <button type="button" className="link-button" onClick={() => {
      setRequest(previous => ({ ...previous, key: "" }));
      setRetry(value => value + 1);
    }}>Retry</button></Notice>}
    <div aria-busy={loading}>
      {data && <PeriodSummary data={data}/>}
      {!data && loading && <Empty>Loading performance data…</Empty>}
    </div>
    <Card title="Performance over time">
      <div className={styles.trendFilters}>
        <FormField label="Statistics for"><select value={statistic} onChange={event => selectStatistic(event.target.value as PerformanceStatistic)}>
          <optgroup label="App usage">{Object.entries(usageStatistics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
          <optgroup label="Messaging channels">{Object.entries(channelStatistics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</optgroup>
        </select></FormField>
        {breakdowns.length > 1 && <FormField label="Breakdown"><select value={breakdown} onChange={event => setBreakdown(event.target.value as PerformanceBreakdown)}>
          {breakdowns.map(value => <option key={value} value={value}>{breakdownLabels[value]}</option>)}
        </select></FormField>}
        {breakdown === "segment" && <details className={styles.segmentPicker}>
          <summary>Segments{segmentIds.length ? ` (${segmentIds.length})` : ""}<ChevronDown size={15} aria-hidden/></summary>
          <div className={styles.segmentOptions}>
            {data?.segments.length ? data.segments.map(segment => <label className={styles.check} key={segment.id}>
              <input type="checkbox" checked={segmentIds.includes(segment.id)} onChange={() => setSegmentIds(ids => toggle(ids, segment.id))}/>{segment.name}
            </label>) : <span>No saved segments in this workspace.</span>}
          </div>
        </details>}
      </div>
      {breakdown === "segment" && <p className={styles.hint}>Segment breakdowns use current membership.</p>}
      {appId && isChannelStatistic(statistic) && <p className={styles.hint}>Only message events attributed to this app are included.</p>}
      {statistic === "users" && !appId && <p className={styles.hint}>The trend includes profiles with a recorded creation date.</p>}
      {statistic === "users" && appId && <p className={styles.hint}>The trend counts users from their first recorded session in this app.</p>}
      {loading ? <Empty>Loading trend…</Empty> : !error && data && <TrendChart
        key={JSON.stringify([statistic, breakdown, data.trend.series.map(line => line.id)])} data={data.trend} statistic={statistic} breakdown={breakdown}/>}
    </Card>
  </WorkspacePage>;
}
