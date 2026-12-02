"use client";
import { useEffect, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Plus, RefreshCw } from "lucide-react";
import { calendarDate, calendarItemPath, occursOn, type CalendarItem } from "@/lib/content-calendar-model";
import { routeForPage } from "@/lib/navigation";
import { workspaceModules } from "@/lib/workspace-modules";
import ModuleManager from "./module-manager";
import { ContentBlocksPage, CustomEventsPage, UserImport } from "./data-workspaces";
import ApiIdentifiers from "./api-identifiers";
import { Badge, Card, Empty, FormField, Modal, Notice, ResourceTable, Tabs, WorkspacePage, downloadCsv, downloadJson, postAction, requestJson, styles, useRows, type WorkspaceRow } from "./workspace-kit";

const groups: Record<string, { title: string; description: string; pages: string[] }> = {
  messaging: { title: "Messaging", description: "Create messages, coordinate customer journeys and manage reusable experiences.", pages: ["canvas", "campaigns", "feature-flags", "landing-pages", "surveys", "banners", "content-calendar", "messaging-diagnostics"] },
  audience: { title: "Audience", description: "Build audiences and manage user profiles, subscriptions and eligibility.", pages: ["segments", "segment-extensions", "global-control-group", "suppression-lists", "subscription-group-management", "email-preference-centers", "search-users", "manage-audience", "import-users", "locations"] },
  content: { title: "Content", description: "Create reusable templates, content blocks and catalog data for personalized messages.", pages: ["media-library", "banner-templates", "canvas-templates", "content-blocks", "email-link-templates", "email-templates", "in-app-message-templates", "webhook-templates", "promotion-codes", "catalogs", "item-recommendations", "brand-guidelines"] },
  analytics: { title: "Analytics", description: "Measure engagement, custom events, revenue and conversion outcomes.", pages: ["predictive-churn", "predictive-events", "report-builder", "custom-events-report", "global-control-group-report", "query-builder", "engagement-reports", "revenue-report", "segment-insights", "dashboard-builder", "email-performance", "push-performance", "sms-mms-rcs-performance", "conversions"] },
  partners: { title: "Partner Integrations", description: "Connect technology partners, export events with Currents and configure data sharing.", pages: ["technology-partners", "currents", "data-sharing", "solutions-partners"] },
  data: { title: "Data Settings", description: "Manage data collection, import sources and user profile transformations.", pages: ["custom-attributes", "custom-events", "catalogs", "import-users", "promotion-codes", "products", "cloud-data-ingestion", "data-transformation"] },
  settings: { title: "Settings", description: "Manage applications, channels, governance and workspace access.", pages: ["app-settings", "apis-and-identifiers", "message-activity-log", "event-user-log", "internal-groups", "exports-log", "tag-management", "email-preferences", "frequency-capping-rules", "push-settings", "approval-workflow", "localization-settings", "banner-placements", "brand-guidelines", "messaging-rate-limits", "billing", "user-management"] },
  agents: { title: "Agent Console", description: "Configure Canvas, data and catalog agents, and review their execution results.", pages: ["canvas-step-agents", "data-agents", "catalog-agents", "ai-decisioning"] },
};
export const workspaceTitle = (page: string) => workspaceModules[page]?.title ?? ({ canvas: "Canvas", campaigns: "Campaigns", "sms-mms-rcs-performance": "SMS/MMS/RCS Performance", "apis-and-identifiers": "APIs and Identifiers", "messaging-diagnostics": "Messaging Observability" } as Record<string, string>)[page] ?? page.split("-").map(v => v[0]?.toUpperCase() + v.slice(1)).join(" ");
export function WorkspaceHub({ page, openPage }: { page: string; openPage: (page: string) => void }) { const group = groups[page]; return <WorkspacePage title={group.title} description={group.description}><div className={styles.grid3}>{group.pages.map(p => <button className={styles.linkCard} key={p} onClick={() => openPage(p)}><strong>{workspaceTitle(p)}</strong><p>{workspaceModules[p]?.description ?? `Open ${workspaceTitle(p).toLowerCase()} to view and manage your workspace.`}</p><span className={styles.link}>Open workspace →</span></button>)}</div></WorkspacePage>; }

export function SupplementaryWorkspace({ page, workspaceId, notify, openPage }: { page: string; workspaceId: string; notify: (s: string) => void; openPage: (p: string) => void }) {
  if (groups[page]) return <WorkspaceHub page={page} openPage={openPage}/>;
  if (page === "content-calendar") return <ContentCalendar workspaceId={workspaceId}/>;
  if (page === "apis-and-identifiers") return <ApiIdentifiers notify={notify}/>;
  if (page === "custom-events") return <CustomEventsPage/>;
  if (page === "content-blocks") return <ContentBlocksPage notify={notify}/>;
  if (page === "import-users") return <UserImport notify={notify}/>;
  if (page === "performance") return <PerformanceOverview/>;
  if (page === "getting-started") return <GettingStartedPage openPage={openPage}/>;
  if (page === "messaging-diagnostics") return <MessagingDiagnostics workspaceId={workspaceId}/>;
  if (page === "message-activity-log") return <MessagingDiagnostics title="Message Activity Log" workspaceId={workspaceId}/>;
  if (page === "event-user-log") return <EventUserLog/>;
  if (page === "exports-log") return <ExportsLog notify={notify}/>;
  if (page === "manage-audience") return <ManageAudience notify={notify}/>;
  if (page === "approval-workflow") return <ApprovalWorkspace notify={notify}/>;
  if (page === "billing") return <BillingWorkspace/>;
  if (page === "solutions-partners") return <SolutionsPartners/>;
  if (workspaceModules[page]) return <ModuleManager key={page} page={page} workspaceId={workspaceId} notify={notify}/>;
  return <WorkspacePage title="Page not found" description="This page is not available."><button className="secondary" onClick={() => openPage("campaigns")}><ArrowLeft size={15}/> Back to Campaigns</button></WorkspacePage>;
}

const calendarChannels: Record<string, string> = {
  email: "Email", iam: "In-App Message", sms: "SMS/MMS/RCS", webhook: "Webhook", whatsapp: "WhatsApp",
  push: "Push", banner: "Banner", content: "Content Card", line: "LINE", multichannel: "Multichannel", canvas: "Canvas",
};

function ContentCalendar({ workspaceId }: { workspaceId: string }) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [channel, setChannel] = useState("All");
  const [view, setView] = useState("Month");
  const [status, setStatus] = useState("All");
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [selected, setSelected] = useState<{ item: CalendarItem; date: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<{ entries: CalendarItem[] }>(`/api/workspace/calendar?${new URLSearchParams({ workspaceId })}`, { signal: controller.signal })
      .then(result => setItems(result.entries))
      .catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId]);

  const filtered = items.filter(item => (channel === "All" || channel === item.channel) && (status === "All" || status === item.status));
  const cells = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay() + index);
    const date = calendarDate(day);
    return { day, date, items: filtered.filter(item => occursOn(item, date)).sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name)) };
  });
  const list = cells.filter(cell => cell.day.getMonth() === month.getMonth()).flatMap(cell => cell.items.map(item => ({ date: cell.date, item })));
  const move = (offset: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + offset, 1));
  const label = (item: CalendarItem) => calendarChannels[item.channel] ?? item.channel;

  return <WorkspacePage title="Content Calendar" description="View scheduled sends and Canvas entry dates. Open an item to see its delivery activity.">
    <Card>
      <div className={styles.toolbar}>
        <button className="secondary" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft size={16}/></button>
        <h2 className={styles.monthLabel}>{month.toLocaleDateString("en", { year: "numeric", month: "long" })}</h2>
        <button className="secondary" aria-label="Next month" onClick={() => move(1)}><ChevronRight size={16}/></button>
        <button className="secondary" onClick={() => { const today = new Date(); setMonth(new Date(today.getFullYear(), today.getMonth(), 1)); }}>Today</button>
        <select aria-label="Channel" value={channel} onChange={event => setChannel(event.target.value)}><option value="All">All channels</option>{Object.entries(calendarChannels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
        <select aria-label="Status" value={status} onChange={event => setStatus(event.target.value)}><option value="All">All statuses</option>{[...new Set(items.map(item => item.status))].sort().map(value => <option key={value}>{value}</option>)}</select>
        <Tabs values={["Month", "List"]} value={view} onChange={setView}/>
        <button className="secondary" disabled={!list.length} onClick={() => downloadCsv("content-calendar", list.map(({ date, item }) => ({ date, name: item.name, time: item.time, channel: label(item), status: item.status, ...item.metrics })))}><Download size={15}/> Export</button>
      </div>
      {error && <Notice error>{error}</Notice>}
      {loading ? <Empty>Loading schedule…</Empty> : view === "Month" ? <>
        <div className={styles.calendarScroll}><div className={styles.calendar}>
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(day => <div className={styles.calendarHeader} key={day}>{day}</div>)}
          {cells.map(({ day, date, items }) => <div key={date} className={date === calendarDate(new Date()) ? styles.today : ""} style={{ opacity: day.getMonth() === month.getMonth() ? 1 : .5 }}>
            <time dateTime={date}>{day.getDate()}</time>
            {items.map(item => <button key={item.id} type="button" title={`${label(item)} · ${item.name}`} onClick={() => setSelected({ item, date })}>{item.time && <small>{item.time} </small>}{item.name}</button>)}
          </div>)}
        </div></div>
        {!list.length && !error && <p className={styles.subtle}>No scheduled sends or Canvas entries match this month.</p>}
      </> : <div className={styles.tableWrap}>
        <table><thead><tr><th>Date</th><th>Scheduled item</th><th>Channel</th><th>Status</th></tr></thead><tbody>
          {list.map(({ item, date }) => <tr key={`${item.id}:${date}`}><td>{date} {item.time}</td><td><button className="link-button" onClick={() => setSelected({ item, date })}>{item.name}</button></td><td>{label(item)}</td><td><Badge>{item.status}</Badge></td></tr>)}
        </tbody></table>
        {!list.length && !error && <Empty>No scheduled sends or Canvas entries match this month.</Empty>}
      </div>}
    </Card>
    {selected && <Modal title={selected.item.name} onClose={() => setSelected(null)}>
      <p>{selected.date} {selected.item.time} {selected.item.timezone} · {selected.item.frequency}</p>
      <p><Badge>{label(selected.item)}</Badge> <Badge>{selected.item.status}</Badge></p>
      <h3>Recorded delivery activity</h3>
      <div className={styles.grid3}>{Object.entries(selected.item.metrics).map(([name, value]) => <div key={name} className={styles.metric}><span>{name}</span><b>{value.toLocaleString()}</b></div>)}</div>
      <p><a href={calendarItemPath(selected.item, workspaceId)}>Open {selected.item.channel === "canvas" ? "Canvas" : "campaign"}</a></p>
    </Modal>}
  </WorkspacePage>;
}
type LogEvent = { id: string; user_id: string; campaign_id: string; campaign_name?: string; source?: "campaign" | "canvas" | "banner"; channel: string; event_type: string; created_at: string; data_json: string };
type EventPage = { data: LogEvent[]; nextOffset: number | null; snapshot: number | null; counts: Record<string, number>; types: string[]; channels: string[] };
const emptyEventPage: EventPage = { data: [], nextOffset: null, snapshot: null, counts: {}, types: [], channels: [] };
const diagnosticPageSize = 50;
const diagnosticOutcomes = ["delivered", "failed", "deferred", "suppressed", "unreachable", "frequency_capped"];
const diagnosticFilterDefaults = { q: "", type: "All", source: "All", channel: "All", environment: "All activity", startDate: "", endDate: "" };

function eventDateBoundary(value: string, end = false) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (end) date.setDate(date.getDate() + 1);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function MessagingDiagnostics({ title = "Messaging Observability", workspaceId }: { title?: string; workspaceId: string }) {
  const [page, setPage] = useState(emptyEventPage);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<LogEvent | null>(null);
  const [filters, setFilters] = useState(diagnosticFilterDefaults);
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const { q, type, source, channel, environment, startDate, endDate } = filters;
  const change = (key: keyof typeof filters, value: string) => {
    setFilters(current => ({ ...current, [key]: value }));
    setOffset(0);
  };
  const invalidRange = Boolean(startDate && endDate && startDate > endDate);
  const filterParams = new URLSearchParams({
    workspaceId, q, type, source, channel, environment,
    from: eventDateBoundary(startDate), before: eventDateBoundary(endDate, true),
  }).toString();
  const endpoint = "/api/workspace/diagnostics";
  useEffect(() => {
    if (invalidRange) { setPage(emptyEventPage); setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      void requestJson<EventPage>(`${endpoint}?${filterParams}&offset=${offset}&limit=${diagnosticPageSize}`, { signal: controller.signal })
        .then(result => { if (!controller.signal.aborted) setPage(result); })
        .catch(error => { if (!controller.signal.aborted) { setPage(emptyEventPage); setError(error.message); } })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [filterParams, offset, refresh, invalidRange]);
  const exportEvents = async () => {
    setExporting(true);
    setError("");
    try {
      const rows: LogEvent[] = [];
      const params = new URLSearchParams(filterParams);
      params.set("view", "rows");
      params.set("limit", "500");
      let next: number | null = 0;
      while (next !== null) {
        params.set("offset", String(next));
        const batch: EventPage = await requestJson<EventPage>(`${endpoint}?${params}`);
        rows.push(...batch.data);
        next = batch.nextOffset;
        if (batch.snapshot !== null) params.set("snapshot", String(batch.snapshot));
      }
      if (rows.length) downloadCsv("messaging-observability", rows);
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to export events."); }
    finally { setExporting(false); }
  };
  const types = [...new Set([...diagnosticOutcomes, ...page.types])].sort();
  const details = selected ? parse(selected.data_json) : null;
  const runId = typeof details?.canvasRunId === "string" ? details.canvasRunId : "";
  return <WorkspacePage title={title} description="Trace delivery events across Campaigns, Canvases and Banners." actions={<button className="secondary" disabled={loading} onClick={() => { setOffset(0); setRefresh(value => value + 1); }}><RefreshCw size={15}/> Refresh</button>}>
    {error && <Notice error>{error}</Notice>}
    <div className={styles.grid3}>{diagnosticOutcomes.map(outcome => <button className={styles.metric} key={outcome} aria-pressed={type === outcome} onClick={() => change("type", type === outcome ? "All" : outcome)}><span>{outcome.replaceAll("_", " ")}</span><b>{page.counts[outcome] ?? 0}</b></button>)}</div>
    <Card>
      <div className={styles.toolbar}>
        <input className={styles.input} style={{ maxWidth: 360 }} aria-label="Search message events" placeholder="Search by campaign, user, step or event ID" value={q} onChange={event => change("q", event.target.value)}/>
        <select aria-label="Source" value={source} onChange={event => change("source", event.target.value)}><option value="All">All sources</option><option value="campaign">Campaign</option><option value="canvas">Canvas</option><option value="banner">Banner</option></select>
        <select aria-label="Channel" value={channel} onChange={event => change("channel", event.target.value)}><option value="All">All channels</option>{page.channels.map(value => <option key={value} value={value}>{calendarChannels[value] ?? value}</option>)}</select>
        <select aria-label="Event type" value={type} onChange={event => change("type", event.target.value)}><option value="All">All event types</option>{types.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select>
        <select aria-label="Live or test" value={environment} onChange={event => change("environment", event.target.value)}><option>All activity</option><option>Live</option><option>Test</option><option>Simulated</option></select>
        <FormField label="From date"><input type="date" value={startDate} max={endDate || undefined} onChange={event => change("startDate", event.target.value)}/></FormField>
        <FormField label="Through date"><input type="date" value={endDate} min={startDate || undefined} onChange={event => change("endDate", event.target.value)}/></FormField>
        <button className="secondary" disabled={invalidRange || loading || exporting || !page.data.length} onClick={() => void exportEvents()}><Download size={15}/> {exporting ? "Exporting…" : "Export"}</button>
      </div>
      {invalidRange ? <Notice error>Choose an end date on or after the start date.</Notice> : <>
        {loading ? <Empty>Loading message events…</Empty> : <EventTable events={page.data} onSelect={setSelected}/>}
        {(offset > 0 || page.nextOffset !== null) && <div className={styles.toolbar}>
          <button type="button" className="secondary" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - diagnosticPageSize))}>Previous page</button>
          <span>Page {Math.floor(offset / diagnosticPageSize) + 1}</span>
          <button type="button" className="secondary" disabled={loading || page.nextOffset === null} onClick={() => setOffset(page.nextOffset ?? offset)}>Next page</button>
        </div>}
      </>}
    </Card>
    {selected && <Modal title="Event details" onClose={() => setSelected(null)}>
      <dl className={styles.eventDetails}><dt>Outcome</dt><dd><Badge>{selected.event_type.replaceAll("_", " ")}</Badge></dd><dt>Recipient</dt><dd>{selected.user_id}</dd><dt>Time</dt><dd>{new Date(selected.created_at).toLocaleString()}</dd>
        {typeof details?.nodeId === "string" && <><dt>Canvas step</dt><dd>{details.nodeId}</dd></>}
        {runId && <><dt>Canvas run</dt><dd>{runId}</dd></>}
        <dt>Source</dt><dd>{selected.source && selected.source !== "banner" ? <a href={calendarItemPath({ id: selected.campaign_id, channel: selected.source }, workspaceId)}>{selected.campaign_name ?? selected.campaign_id}</a> : selected.campaign_name ?? selected.campaign_id}</dd>
      </dl>
      {typeof details?.error === "string" && <Notice error>{details.error}</Notice>}
      <RecipientTimeline key={JSON.stringify([workspaceId, selected.campaign_id, selected.user_id, runId])} workspaceId={workspaceId} event={selected} runId={runId} onSelect={setSelected}/>
      <details><summary>Event payload</summary><pre className={styles.code}>{JSON.stringify({ ...selected, data_json: undefined, data: details }, null, 2)}</pre></details>
    </Modal>}
  </WorkspacePage>;
}

function RecipientTimeline({ workspaceId, event, runId, onSelect }: { workspaceId: string; event: LogEvent; runId: string; onSelect: (event: LogEvent) => void }) {
  const [items, setItems] = useState<LogEvent[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [snapshot, setSnapshot] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const load = async () => {
    if (loading || nextOffset === null) return;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ workspaceId, ownerId: event.campaign_id, userId: event.user_id, runId, view: "rows", limit: "20", offset: String(nextOffset) });
    if (snapshot !== null) params.set("snapshot", String(snapshot));
    try {
      const page = await requestJson<EventPage>(`/api/workspace/diagnostics?${params}`);
      setItems(current => [...current, ...page.data]);
      setNextOffset(page.nextOffset);
      setSnapshot(page.snapshot);
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to load recipient timeline."); }
    finally { setLoading(false); }
  };
  return <details onToggle={toggle => { if (toggle.currentTarget.open && nextOffset === 0 && !error) void load(); }}>
    <summary>Recipient timeline</summary>
    {error && <Notice error>{error}</Notice>}
    {loading && <p role="status">Loading timeline…</p>}
    <ul>{items.map(item => <li key={item.id}><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>{" "}
      {item.id === event.id ? <strong>{item.event_type.replaceAll("_", " ")}</strong> : <button type="button" className="link-button" onClick={() => onSelect(item)}>{item.event_type.replaceAll("_", " ")}</button>}
    </li>)}</ul>
    {nextOffset !== null && !loading && <button type="button" className="secondary small" onClick={() => void load()}>{error ? "Retry" : "Load more events"}</button>}
  </details>;
}

function parse(value: string) { try { return JSON.parse(value); } catch { return value; } }
function EventTable({ events, onSelect }: { events: LogEvent[]; onSelect: (event: LogEvent) => void }) {
  return <div className={styles.tableWrap}>
    <table><thead><tr><th>Event time</th><th>Event type</th><th>User ID</th><th>Campaign / Canvas / Banner</th><th>Channel</th><th/></tr></thead>
      <tbody>{events.map(event => <tr key={event.id}><td>{new Date(event.created_at).toLocaleString()}</td><td><Badge>{event.event_type}</Badge></td>
        <td>{event.user_id}</td><td>{event.campaign_name ?? event.campaign_id}</td><td>{event.channel}</td>
        <td><button className="link-button" onClick={() => onSelect(event)}>Details</button></td></tr>)}</tbody>
    </table>
    {!events.length && <Empty>No events match these filters.</Empty>}
  </div>;
}
function EventUserLog() {
  const [user, setUser] = useState(""); const [query, setQuery] = useState(""); const [tab, setTab] = useState("Message Events"); const [error, setError] = useState(""); const [events, setEvents] = useState<LogEvent[]>([]); const [custom, setCustom] = useState<WorkspaceRow[]>([]); const [selected, setSelected] = useState<unknown>();
  useEffect(() => { void requestJson<{ data: LogEvent[]; userEvents: WorkspaceRow[] }>(`/api/workspace/events?user=${encodeURIComponent(query)}`).then(r => { setEvents(r.data); setCustom(r.userEvents.filter(v => !query || String(v.data.userId).includes(query))); }).catch(e => setError(e.message)); }, [query]);
  return <WorkspacePage title="Event User Log" description="Inspect the events associated with an external user ID."><Card><form className={styles.toolbar} onSubmit={e => { e.preventDefault(); setQuery(user.trim()); }}><input className={styles.input} style={{ maxWidth: 440 }} aria-label="External user ID" value={user} placeholder="Enter external user ID" onChange={e => setUser(e.target.value)}/><button className="primary">Search</button></form><Tabs values={["Message Events", "Custom Events & Purchases"]} value={tab} onChange={setTab}/>{error && <Notice error>{error}</Notice>}{tab === "Message Events" ? <EventTable events={events} onSelect={setSelected}/> : <div className={styles.tableWrap}><table><thead><tr><th>Event</th><th>User ID</th><th>Recorded at</th><th/></tr></thead><tbody>{custom.map(r => <tr key={r.id}><td>{r.name}</td><td>{String(r.data.userId)}</td><td>{String(r.data.createdAt)}</td><td><button className="link-button" onClick={() => setSelected(r.data)}>Details</button></td></tr>)}</tbody></table>{!custom.length && <Empty>No user events recorded.</Empty>}</div>}</Card>{selected !== undefined && <Modal title="Event payload" onClose={() => setSelected(undefined)}><pre className={styles.code}>{JSON.stringify(selected, null, 2)}</pre></Modal>}</WorkspacePage>;
}
function ExportsLog({ notify }: { notify: (s: string) => void }) {
  const store = useRows("exports-log"); const [dataset, setDataset] = useState("message_events"); const [error, setError] = useState(""); const [working, setWorking] = useState(false); const [selected, setSelected] = useState<WorkspaceRow | null>(null);
  return <WorkspacePage title="Exports Log" description="Review completed workspace exports and download their recorded snapshots."><Card><div className={styles.toolbar}><select aria-label="Export dataset" value={dataset} onChange={e => setDataset(e.target.value)}><option>message_events</option><option>campaigns</option><option>user_events</option></select><button className="primary" disabled={working} onClick={() => { setWorking(true); setError(""); void postAction("exports", { action: "create", dataset }).then(async () => { await store.reload(); notify("Export completed."); }).catch(e => setError(e.message)).finally(() => setWorking(false)); }}><Plus size={15}/> Create export</button></div>{error && <Notice error>{error}</Notice>}</Card><ResourceTable name="exports" rows={store.rows} columns={[{ key: "rowCount", label: "Rows" }, { key: "dataset", label: "Dataset" }, { key: "exportedAt", label: "Exported at" }]} loading={store.loading} error={store.error} onOpen={setSelected} actions={row => <button className="secondary small" onClick={() => downloadJson(row.name, row.data.payload)}><Download size={13}/> Download</button>}/>{selected && <Modal title={selected.name} onClose={() => setSelected(null)}><pre className={styles.code}>{JSON.stringify(selected.data, null, 2)}</pre></Modal>}</WorkspacePage>;
}
function BillingWorkspace() {
  const [usage, setUsage] = useState<Record<string, number>>({}); const [error, setError] = useState(""); const [tab, setTab] = useState("Usage");
  useEffect(() => { void requestJson<{ usage: Record<string, number> }>("/api/workspace/usage").then(r => setUsage(r.usage)).catch(e => setError(e.message)); }, []);
  return <WorkspacePage title="Subscriptions and Billing" description="Review the usage recorded in this workspace."><Tabs values={["Usage", "Subscriptions", "Invoices"]} value={tab} onChange={setTab}/>{error && <Notice error>{error}</Notice>}{tab === "Usage" ? <div className={styles.grid3}>{Object.entries(usage).map(([key, value]) => <div className={styles.metric} key={key}><span>{key.replace(/([A-Z])/g, " $1")}</span><b>{value.toLocaleString()}</b></div>)}</div> : <Card title={tab}><Empty>{tab === "Invoices" ? "No invoices are associated with this local workspace." : "No paid subscription is connected. Contact your account administrator to configure billing."}</Empty></Card>}</WorkspacePage>;
}
function ManageAudience({ notify }: { notify: (s: string) => void }) {
  const [users, setUsers] = useState<Array<{ id: string; email: string; firstName: string; country: string; lifecycle: string; attributes: Record<string, unknown> }>>([]); const [q, setQ] = useState(""); const [selected, setSelected] = useState<(typeof users)[number] | null>(null); const [source, setSource] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const reload = () => requestJson<{ data: typeof users }>(`/api/users?q=${encodeURIComponent(q)}&limit=1000`).then(r => setUsers(r.data)).catch(e => setError(e.message));
  useEffect(() => { void reload(); }, [q]);
  const rows: WorkspaceRow[] = users.map(u => ({ id: u.id, name: u.email, status: u.lifecycle, description: u.id, updatedAt: "", data: u }));
  return <WorkspacePage title="Manage Audience" description="Inspect user profiles, update attributes and export the current audience."><Card><FormField label="Search users"><input value={q} onChange={e => setQ(e.target.value)} placeholder="Email or external user ID"/></FormField></Card>{error && <Notice error>{error}</Notice>}<ResourceTable name="users" rows={rows} columns={[{ key: "firstName", label: "First name" }, { key: "country", label: "Country" }]} onOpen={row => { const u = users.find(u => u.id === row.id)!; setSelected(u); setSource(JSON.stringify({ external_id: u.id, email: u.email, first_name: u.firstName, country: u.country, lifecycle: u.lifecycle, attributes: u.attributes }, null, 2)); }}/>{selected && <Modal title={`Edit profile · ${selected.id}`} onClose={() => setSelected(null)}><div className={styles.form}><FormField label="Profile JSON"><textarea rows={14} className={styles.code} value={source} onChange={e => setSource(e.target.value)}/></FormField>{error && <Notice error>{error}</Notice>}<button className="primary" disabled={busy} onClick={() => { setBusy(true); setError(""); void Promise.resolve().then(() => { const profile = JSON.parse(source); if (profile.external_id !== selected.id) throw new Error("External user ID cannot be changed."); return postAction("profiles", { action: "apply", rows: [profile] }); }).then(async () => { setSelected(null); await reload(); notify("User profile updated."); }).catch(e => setError(e.message)).finally(() => setBusy(false)); }}>Save changes</button></div></Modal>}</WorkspacePage>;
}
type ApprovalResponse = { requests: WorkspaceRow[]; campaigns: Array<{ id: string; name: string }>; canvases: Array<{ id: string; name: string }> };
function ApprovalWorkspace({ notify }: { notify: (s: string) => void }) {
  const [tab, setTab] = useState("Always-On Approvals"); const [data, setData] = useState<ApprovalResponse>({ requests: [], campaigns: [], canvases: [] }); const [entity, setEntity] = useState("campaign"); const [id, setId] = useState(""); const [comment, setComment] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [selected, setSelected] = useState<WorkspaceRow | null>(null);
  const reload = () => requestJson<ApprovalResponse>("/api/workspace/approvals").then(setData).catch(e => setError(e.message));
  useEffect(() => { void reload(); }, []);
  const act = (input: Record<string, unknown>) => { setError(""); setBusy(true); void postAction("approvals", { ...input, comment }).then(async () => { await reload(); setSelected(null); notify("Approval request updated."); }).catch(e => setError(e.message)).finally(() => setBusy(false)); };
  return <><ModuleManager page="approval-workflow" notify={notify}/><div className={`page-content ${styles.page}`}><Tabs values={["Always-On Approvals", "Review Requests"]} value={tab} onChange={setTab}/>{error && <Notice error>{error}</Notice>}<Card title="Request review"><div className={styles.grid3}><FormField label="Message type"><select value={entity} onChange={e => { setEntity(e.target.value); setId(""); }}><option value="campaign">Campaign</option><option value="canvas">Canvas</option></select></FormField><FormField label="Message"><select value={id} onChange={e => setId(e.target.value)}><option value="">Select a message</option>{(entity === "canvas" ? data.canvases : data.campaigns).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></FormField><FormField label="Comment"><input value={comment} onChange={e => setComment(e.target.value)}/></FormField></div><button className="primary" style={{ marginTop: 16 }} disabled={!id || busy} onClick={() => act({ action: "request", entity, entityId: id })}>Request approval</button></Card><ResourceTable rows={data.requests} name="approval requests" columns={[{ key: "entity", label: "Type" }, { key: "requestedAt", label: "Requested" }, { key: "reviewedAt", label: "Reviewed" }]} onOpen={setSelected} actions={row => <button className="secondary small" onClick={() => setSelected(row)}>Review</button>}/>{selected && <Modal title={`Review · ${selected.name}`} onClose={() => setSelected(null)}><div className={styles.form}><Badge>{selected.status}</Badge><p>Snapshot: <code>{String(selected.data.fingerprint).slice(0, 16)}…</code></p><p>{String(selected.data.comment ?? "")}</p><a href={selected.data.entity === "canvas" ? `/engagement/canvas/${selected.data.entityId}` : `/engagement/campaigns/${selected.data.entityId}`} target="_blank" rel="noreferrer">Open message snapshot</a><FormField label="Review comment"><textarea value={comment} onChange={e => setComment(e.target.value)}/></FormField>{selected.status === "Pending" && <div className={styles.buttonRow}><button className="primary" disabled={busy} onClick={() => act({ action: "approve", id: selected.id, expectedUpdatedAt: selected.updatedAt })}>Approve</button><button className="secondary" disabled={busy} onClick={() => act({ action: "reject", id: selected.id, expectedUpdatedAt: selected.updatedAt })}>Reject</button></div>}</div></Modal>}</div></>;
}
function SolutionsPartners() { return <WorkspacePage title="Solutions Partners" description="Find implementation and strategy partners in the Braze partner ecosystem."><Card title="Braze partner directory"><p>Explore certified agencies and service partners by region and specialty.</p><a className="primary" href="https://www.braze.com/partners" target="_blank" rel="noreferrer">Browse official partners</a></Card></WorkspacePage>; }

function PerformanceOverview() {
  type Result = { usage: Record<string, number>; userEvents: WorkspaceRow[]; audit: Array<{ entity_type: string; action: string; created_at: string; entity_id: string }>; apps: WorkspaceRow[] };
  const [data, setData] = useState<Result>(); const [error, setError] = useState(""); const [days, setDays] = useState("30"); const [app, setApp] = useState("All"); const [statistic, setStatistic] = useState("Sessions");
  useEffect(() => { void requestJson<Result>("/api/workspace/performance").then(setData).catch(e => setError(e.message)); }, []);
  const since = new Date(Date.now() - Number(days) * 86400000).toISOString().slice(0, 10);
  const sessions = data?.userEvents.filter(r => ["session_start", "Start Session", "Starts Session"].includes(r.name) && (app === "All" || (r.data.properties as Record<string, unknown>)?.appId === app)) ?? [];
  const current = sessions.filter(r => String(r.data.createdAt).slice(0, 10) >= since); const mau = new Set(current.map(r => r.data.userId)).size;
  const daily = Array.from({ length: Number(days) }, (_, i) => { const date = new Date(Date.now() - (Number(days) - 1 - i) * 86400000).toISOString().slice(0, 10); const daySessions = current.filter(r => String(r.data.createdAt).startsWith(date)); return { date, sessions: daySessions.length, users: new Set(daySessions.map(r => r.data.userId)).size }; });
  const dau = daily.reduce((n, r) => n + r.users, 0) / Number(days); const dailySessions = current.length / Number(days);
  const newUsers = data?.audit.filter(a => a.entity_type === "user" && ["created", "imported"].includes(a.action) && a.created_at.slice(0, 10) >= since).length ?? 0;
  const metrics = [["Monthly Active Users", mau.toLocaleString()], ["Daily Active Users (AVERAGE)", dau.toFixed(2)], ["New Users (TOTAL)", newUsers.toLocaleString()], ["Stickiness (AVERAGE)", `${mau ? (dau / mau * 100).toFixed(2) : "0.00"}%`], ["Daily Sessions (AVERAGE)", dailySessions.toFixed(2)], ["Daily Sessions Per MAU (AVERAGE)", mau ? (dailySessions / mau).toFixed(2) : "0.00"]];
  const value = (d: typeof daily[number]) => statistic === "Sessions" ? d.sessions : d.users;
  return <WorkspacePage title="Performance overview" description="User and session metrics calculated from recorded profile activity.">{error && <Notice error>{error}</Notice>}<div className={styles.toolbar}><Badge>Users {data?.usage.users.toLocaleString() ?? "…"}</Badge><Badge>Lifetime sessions {sessions.length.toLocaleString()}</Badge><FormField label="Date range"><select value={days} onChange={e => setDays(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></FormField><FormField label="App"><select value={app} onChange={e => setApp(e.target.value)}><option value="All">All apps</option>{data?.apps.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></FormField></div><div className={styles.grid3}>{metrics.map(([name, value]) => <div className={styles.metric} key={name}><span>{name}</span><b>{value}</b></div>)}</div><Card title="Performance Over Time" actions={<select aria-label="Statistics for" value={statistic} onChange={e => setStatistic(e.target.value)}><option>Sessions</option><option>Active users</option></select>}>{current.length ? <div className={styles.chart}>{daily.map(d => <div key={d.date} title={`${d.date}: ${value(d)}`} style={{ height: `${value(d) / Math.max(1, ...daily.map(value)) * 100}%` }}/>)}</div> : <Empty>No session activity has been recorded for this range.</Empty>}</Card></WorkspacePage>;
}
function GettingStartedPage({ openPage }: { openPage: (p: string) => void }) {
  const store = useRows("getting-started"); const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const completed = (store.rows[0]?.data.completed ?? []) as string[];
  const tasks = [{ id: "app", title: "Connect your app or website", detail: "Register an application and configure the SDK.", page: "app-settings" }, { id: "audience", title: "Bring your audience to Braze", detail: "Import user profiles and inspect their attributes.", page: "import-users" }, { id: "segment", title: "Build a targeted segment", detail: "Define your first audience using profile filters.", page: "segments" }, { id: "message", title: "Create your first campaign", detail: "Compose a message and preview it before launch.", page: "campaigns" }, { id: "journey", title: "Build a customer journey", detail: "Connect message and decision steps in Canvas.", page: "canvas" }, { id: "report", title: "Measure your results", detail: "Review delivery and engagement data.", page: "engagement-reports" }];
  const toggle = async (id: string) => { setBusy(true); try { await store.save({ name: "Getting started checklist", status: "Active", data: { completed: completed.includes(id) ? completed.filter(v => v !== id) : [...completed, id] } }, store.rows[0]); } catch (e) { setError(e instanceof Error ? e.message : "Unable to save checklist."); } finally { setBusy(false); } };
  return <WorkspacePage title="Your getting started checklist" description="Set up your workspace and explore the tools used to engage your audience.">{error && <Notice error>{error}</Notice>}<Card title={`${completed.length} of ${tasks.length} milestones completed`}><progress max={tasks.length} value={completed.length} style={{ width: "100%", accentColor: "#785393" }}/>{tasks.map(t => <div key={t.id} className={styles.checkRow}><input type="checkbox" aria-label={`Complete ${t.title}`} disabled={busy || store.loading} checked={completed.includes(t.id)} onChange={() => void toggle(t.id)}/><div style={{ flex: 1 }}><strong>{t.title}</strong><p className={styles.subtle}>{t.detail}</p></div><button className="secondary" onClick={() => openPage(t.page)}>Begin</button></div>)}</Card></WorkspacePage>;
}
