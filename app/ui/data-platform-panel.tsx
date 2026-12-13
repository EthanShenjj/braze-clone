"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Download, Plus, RefreshCw } from "lucide-react";
import type { DataPlatformConfig, DataPlatformKind } from "@/lib/data-platform/model";
import type { QueryResults } from "@/lib/data-platform/service";
import { Badge, Card, Empty, FormField, Modal, Notice, requestJson, styles } from "./workspace-kit";
import { WorkspaceFeatureSignIn } from "./workspace-feature-sign-in";

type Job = {
  id: string; name: string; config: DataPlatformConfig; active: boolean; intervalMinutes: number; version: number;
  status: string; error: string | null; lastSuccessAt: string | null; scheduledAt: string | null;
  memberCount: number | null; shareState: string; shareName?: string; updatedAt: string;
};
type Run = { id: string; configId: string | null; name: string; status: string; action: string; startedAt: string;
  rowCount: number; error: string | null; hasResult: boolean };
type Batch = { id: string; objectKey: string; createdAt: string; rowCount: number; deliveredAt: string | null };
type Option = { id: string; name: string };
type Snapshot = { data: Job[]; history: Run[]; configured: boolean; piiConfigured: boolean; canWrite: boolean;
  canUsePii: boolean; catalogs: Option[]; canvases: Option[]; batches: Record<string, Batch[]> };

type Form = {
  name: string; active: boolean; intervalMinutes: number; table: string; cursorColumn: string; idColumn: string;
  dataType: string; fields: string; catalogId: string; mode: string; canvasId: string;
  events: string; since: string; account: string; datasets: string[]; sql: string; pii: boolean;
};

const information: Record<DataPlatformKind, {title: string; issue: string; description: string; action: string}> = {
  ingestion: {
    title: "Snowflake integrations", issue: "A Snowflake source connection is required.",
    description: "Sync profile, event, purchase, catalog, and deactivation records from your warehouse.",
    action: "Sync now",
  },
  connected: {
    title: "Connected Sources", issue: "A Snowflake source connection is required.",
    description: "Use warehouse membership IDs in audience filters or send event references to an active API-triggered Canvas.",
    action: "Refresh source",
  },
  currents: {
    title: "S3 Currents", issue: "An S3 destination is required.",
    description: "Publish workspace events in Avro microbatches and replay individual deliveries.",
    action: "Export now",
  },
  sharing: {
    title: "Snowflake Secure Data Sharing", issue: "A Snowflake share connection is required.",
    description: "Publish event views to an approved Snowflake account in the same region.",
    action: "Synchronize",
  },
  query: {
    title: "Snowflake SQL Query Builder", issue: "A Snowflake query connection is required.",
    description: "Save read-only SQL, preview rows, and download query results.",
    action: "Run query",
  },
  extension: {
    title: "SQL Segment Extensions", issue: "A Snowflake query connection is required.",
    description: "Refresh a warehouse membership and use it in a Segment Extension audience filter.",
    action: "Refresh members",
  },
};

function emptyForm(kind: DataPlatformKind): Form {
  return {
    name: "", active: false, intervalMinutes: 0,
    table: "", cursorColumn: "UPDATED_AT", idColumn: "SOURCE_ID", dataType: "profiles", fields: "{}",
    catalogId: "", mode: kind === "connected" ? "membership" : "full", canvasId: "",
    events: "", since: "", account: "", datasets: ["message_events"], sql: "", pii: false,
  };
}

function formFor(kind: DataPlatformKind, job: Job): Form {
  const config = job.config;
  const form = { ...emptyForm(kind), name: job.name, active: job.active, intervalMinutes: job.intervalMinutes };
  if (config.kind === "ingestion") return { ...form, ...config, fields: JSON.stringify(config.fields, null, 2), catalogId: config.catalogId ?? "" };
  if (config.kind === "connected") return { ...form, ...config, canvasId: config.canvasId ?? "" };
  if (config.kind === "currents") return { ...form, events: config.events.join(", "), since: config.since ?? "" };
  return { ...form, ...config };
}

function payload(kind: DataPlatformKind, form: Form) {
  if (kind === "ingestion") return {
    table: form.table, dataType: form.dataType, cursorColumn: form.cursorColumn,
    idColumn: form.idColumn, catalogId: form.catalogId, fields: JSON.parse(form.fields || "{}"),
  };
  if (kind === "connected") return {
    table: form.table, mode: form.mode, cursorColumn: form.cursorColumn, idColumn: form.idColumn, canvasId: form.canvasId,
  };
  if (kind === "currents") return { events: form.events.split(",").map(item => item.trim()).filter(Boolean), since: form.since.trim() || null };
  if (kind === "sharing") return { account: form.account, datasets: form.datasets };
  if (kind === "query") return { sql: form.sql, pii: form.pii };
  return { sql: form.sql, mode: form.mode };
}

function timestamp(value?: string | null) { return value ? new Date(value).toLocaleString() : "—"; }

export function DataPlatformPanel({ workspaceId, kind, create }: {workspaceId: string; kind: DataPlatformKind; create?: { mode: "full" | "incremental"; id: number }}) {
  return <WorkspaceFeatureSignIn workspaceId={workspaceId} requiredScope="data.read">
    <DataWorkspace key={`${workspaceId}:${kind}`} workspaceId={workspaceId} kind={kind} create={create}/>
  </WorkspaceFeatureSignIn>;
}

function DataWorkspace({ workspaceId, kind, create }: {workspaceId: string; kind: DataPlatformKind; create?: { mode: "full" | "incremental"; id: number }}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState(() => emptyForm(kind));
  const [result, setResult] = useState<{ data: QueryResults; runId?: string } | null>(null);
  const formRevision=useRef(0);
  const [membership,setMembership]=useState<{current:number;added:number;removed:number|null;projected:number|null;rows:number;more:boolean}>();
  const [resultPage, setResultPage] = useState(0);
  const endpoint = `/api/data-platform/${kind}`;
  const href = (extra: Record<string, string> = {}) => `${endpoint}?${new URLSearchParams({workspaceId, ...extra})}`;
  const reload = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await requestJson<Snapshot>(`${endpoint}?${new URLSearchParams({workspaceId})}`, { signal });
      if (!signal?.aborted) setSnapshot(response);
    } catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "Data workspace is unavailable."); }
  }, [workspaceId, endpoint]);
  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);
  const watching = Boolean(snapshot?.data.some(row => ["Queued", "Running"].includes(row.status) || row.shareState === "Provisioning" || row.shareState === "Revoking"));
  useEffect(() => {
    if (!watching) return;
    const interval = window.setInterval(() => { void reload(); }, 3000);
    return () => window.clearInterval(interval);
  }, [reload, watching]);

  const info = information[kind];
  const job = snapshot?.data.find(row => row.id === editing);
  const mayWrite = Boolean(snapshot?.canWrite && (!["currents", "sharing"].includes(kind) || snapshot.canUsePii));
  const change = <K extends keyof Form,>(key: K, value: Form[K]) => { formRevision.current++; setMembership(undefined); setForm(prev => ({ ...prev, [key]: value })); };
  const open = (next?: Job) => {
    formRevision.current++;
    setEditing(next?.id ?? "new");
    setForm(next ? formFor(kind, next) : emptyForm(kind));
    setError(""); setMessage(""); setResult(null); setMembership(undefined);
  };

  useEffect(() => {
    if (!create || !mayWrite) return;
    formRevision.current++;
    setEditing("new");
    setForm({ ...emptyForm(kind), mode: create.mode });
    setMembership(undefined);
    setMessage("");
    setError("");
    document.getElementById("sql-extension-configurations")?.scrollIntoView({ block: "nearest" });
  }, [create, mayWrite, kind]);

  async function send(action: string, row?: Job, extra: Record<string, unknown> = {}) {
    setError(""); setMessage(""); setPending(true);
    if (action === "preview") setMembership(undefined);
    const revision=formRevision.current;
    try {
      const reply = await requestJson<{ id?: string; result?: QueryResults; run?: Run; verified?: boolean; membership?: typeof membership }>(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, action, ...(row ? { id: row.id, version: row.version } : {}), ...extra }),
      });
      if (reply.membership && formRevision.current===revision) setMembership(reply.membership);
      if (reply.result) { setResultPage(0); setResult({ data: reply.result, runId: reply.run?.id }); }
      if (action === "save" && reply.id) { setEditing(reply.id); setMessage("Configuration saved."); }
      else if (action === "test") setMessage(reply.verified ? "Snowflake verified the connection and configuration." : "S3 destination is configured. The first upload verifies access.");
      else if (action === "replay") setMessage("The batch is available at its original object key.");
      else if (!["preview", "execute"].includes(action)) setMessage("Queued for the worker.");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed.");
    } finally {
      setPending(false);
    }
  }

  function sendForm(action: string, event?: FormEvent) {
    event?.preventDefault();
    try {
      const config = payload(kind, form);
      const fromSaved = action !== "save" && job && kind === "query" &&
        job.config.kind === "query" && job.config.sql === form.sql && job.config.pii === form.pii;
      const context = action === "save" || fromSaved || kind === "extension" && action === "preview" ? job : undefined;
      void send(action, context, { name: form.name, config, active: form.active, intervalMinutes: form.intervalMinutes });
    } catch {
      setError("Column mapping must be valid JSON.");
    }
  }

  async function openResult(runId: string) {
    setError("");
    try {
      const response = await requestJson<{ result: QueryResults }>(href({ runId }));
      setResultPage(0);
      setResult({ data: response.result, runId });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to open saved results.");
    }
  }

  function actions(row: Job) {
    if (kind === "query") return <button className="secondary small" disabled={pending} onClick={() => void send("execute", row)}>Run query</button>;
    if (kind === "sharing") return <>
      {mayWrite && ["Draft", "Revoked", "Provisioning"].includes(row.shareState) &&
        <button className="secondary small" disabled={pending || row.status === "Running"} onClick={() => void send("provision", row)}>Provision</button>}
      {mayWrite && row.shareState === "Provisioned" &&
        <button className="secondary small" disabled={pending || row.status === "Running"} onClick={() => void send("run", row)}>Synchronize</button>}
      {snapshot?.canWrite && !["Draft", "Revoked"].includes(row.shareState) &&
        <button className="secondary small" disabled={pending || row.status === "Running"} onClick={() => void send("revoke", row)}>Revoke</button>}
    </>;
    if (!mayWrite) return null;
    return <>
      <button className="secondary small" disabled={pending || row.status === "Running"} onClick={() => void send("run", row)}>{info.action}</button>
      {kind === "extension" && row.config.kind === "extension" && row.config.mode === "incremental" &&
        <button className="secondary small" disabled={pending || row.status === "Running"} onClick={() => void send("full", row)}>Full refresh</button>}
    </>;
  }

  const extensionEditor=kind === "extension" && Boolean(snapshot) && editing !== null;
  const closeEditor=()=>{if(!pending){setEditing(null);setMembership(undefined);}};
  const membershipSummary=membership && <Notice>
        Current {membership.current.toLocaleString()} · Add {membership.added.toLocaleString()}
        {membership.removed !== null && ` · Remove ${membership.removed.toLocaleString()}`}
        {membership.projected !== null && ` · Estimated ${membership.projected.toLocaleString()} members`}
        {membership.more && ` · First ${membership.rows.toLocaleString()} changes only. More rows are available.`}
      </Notice>;
  const configurationForm=snapshot && editing !== null && (
    <form className={styles.form} onSubmit={event => sendForm("save", event)}>
        {kind !== "extension" && <div className={styles.cardHeading}><h3>{job ? job.name : kind === "query" ? "New query" : "New configuration"}</h3>
          <button type="button" className="secondary small" onClick={() => setEditing(null)}>Close</button>
        </div>}
        <FormField label="Name"><input value={form.name} onChange={event => change("name", event.target.value)} required maxLength={200}/></FormField>
        <ConfigurationFields kind={kind} form={form} change={change} snapshot={snapshot}/>
        {kind !== "query" && <div className={styles.grid}>
          <FormField label="Schedule"><select value={form.intervalMinutes} onChange={event => change("intervalMinutes", Number(event.target.value))}>
            <option value={0}>On demand</option><option value={15}>Every 15 minutes</option><option value={60}>Hourly</option><option value={1440}>Daily</option>
          </select></FormField>
          {form.intervalMinutes > 0 && <label><input type="checkbox" checked={form.active} onChange={event => change("active", event.target.checked)}/> Enable scheduled runs</label>}
        </div>}
        <div className={styles.rowActions}>
          {mayWrite && <button className="primary" disabled={pending} type="submit">Save configuration</button>}
          <button className="secondary" disabled={pending} type="button" onClick={() => sendForm("test")}>Test configuration</button>
          {kind === "extension" && mayWrite && <button className="secondary" disabled={pending || !snapshot.configured} type="button" onClick={() => sendForm("preview")}>Preview membership</button>}
          {kind === "query" && <>
            <button className="secondary" disabled={pending} type="button" onClick={() => sendForm("preview")}>Preview 50 rows</button>
            <button className="secondary" disabled={pending} type="button" onClick={() => sendForm("execute")}>Run query</button>
          </>}
        </div>
      </form>
  );
  return <Card title={info.title} actions={<div className={styles.rowActions}>
    <button type="button" className="secondary small" aria-label={`Refresh ${info.title}`} onClick={() => void reload()}><RefreshCw size={15}/></button>
    {(mayWrite || kind === "query" && snapshot) && kind !== "extension" && <button className="primary small" onClick={() => open()}><Plus size={15}/> {kind === "query" ? "New query" : "Add configuration"}</button>}
  </div>}>
    <div className={styles.form}>
      <p>{info.description}</p>
      {!extensionEditor && error && <Notice error>{error}</Notice>}
      {!extensionEditor && message && <Notice>{message}</Notice>}
      {!snapshot && !error && <Empty>Loading warehouse configuration…</Empty>}
      {snapshot && !snapshot.configured && <Notice>{info.issue} Ask your workspace administrator to configure it on the server.</Notice>}
      {snapshot && snapshot.data.length > 0 && <div className={styles.tableWrap}><table>
        <thead><tr><th>Name</th>{kind === "extension" && <th>Type</th>}<th>Status</th><th>{kind === "query" ? "Saved at" : "Last successful batch"}</th><th>Actions</th></tr></thead>
        <tbody>{snapshot.data.map(row => <tr key={row.id}>
          <td><button className="link-button" onClick={() => open(row)}>{row.name}</button>
            {row.memberCount !== null && <small className={styles.description}>{row.memberCount.toLocaleString()} members</small>}
            {row.shareName && <small className={styles.description}>{row.shareName}</small>}
          </td>
          {kind === "extension" && row.config.kind === "extension" && <td>{row.config.mode === "full" ? "SQL full refresh" : "SQL incremental refresh"}</td>}
          <td><Badge>{kind === "sharing" ? row.shareState : kind === "query" ? "Saved" : row.status}</Badge>
            {row.error && <small className={styles.description}>{row.error}</small>}
            {row.scheduledAt && <small className={styles.description}>{`Next attempt ${timestamp(row.scheduledAt)}`}</small>}
          </td>
          <td>{timestamp(kind === "query" ? row.updatedAt : row.lastSuccessAt)}</td>
          <td><div className={styles.rowActions}>{actions(row)}</div></td>
        </tr>)}</tbody>
      </table></div>}
      {create&&!mayWrite&&snapshot&&<Notice>Data edit permission is required to configure SQL extensions.</Notice>}
      {snapshot && !snapshot.data.length && editing === null && <Empty>{kind === "query" ? "No saved warehouse queries." : "No configurations yet."}</Empty>}
      {extensionEditor ?
        <Modal title={job ? job.name : form.mode === "full" ? "New SQL full refresh extension" : "New SQL incremental refresh extension"}
          onClose={closeEditor}>
          {error && <Notice error>{error}</Notice>}
          {message && <Notice>{message}</Notice>}
          {!snapshot?.configured && <Notice>{info.issue}</Notice>}
          {configurationForm}
          {membershipSummary}
        </Modal> : <>{configurationForm}{membershipSummary}</>}
      {result && <><div className={styles.cardHeading}><h3>{result.data.rows.length.toLocaleString()} result rows</h3>
        {result.runId && <a className="secondary small" href={href({ runId: result.runId, format: "csv" })}><Download size={15}/> Download CSV</a>}
      </div>
      {result.data.truncated && <Notice>Showing the first {result.data.rows.length.toLocaleString()} rows.</Notice>}
      <div className={styles.tableWrap}><table>
        <thead><tr>{result.data.columns.map((column, index) => <th key={index}>{column.name}</th>)}</tr></thead>
        <tbody>{result.data.rows.slice(resultPage * 100, (resultPage + 1) * 100).map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell ?? "NULL"}</td>)}</tr>)}</tbody>
      </table></div>
      {result.data.rows.length > 100 && <div className={styles.rowActions}>
        <button className="secondary small" type="button" disabled={resultPage === 0} onClick={() => setResultPage(page => page - 1)}>Previous 100</button>
        <span aria-live="polite">{resultPage * 100 + 1}–{Math.min((resultPage + 1) * 100, result.data.rows.length)} of {result.data.rows.length}</span>
        <button className="secondary small" type="button" disabled={(resultPage + 1) * 100 >= result.data.rows.length} onClick={() => setResultPage(page => page + 1)}>Next 100</button>
      </div>}</>}
      {snapshot && snapshot.history.length > 0 && <div>
        <h3>Run history</h3>
        <div className={styles.tableWrap}><table><thead><tr><th>Run</th><th>Started</th><th>Status</th><th>Rows</th></tr></thead>
          <tbody>{snapshot.history.map(run => <tr key={run.id}>
            <td>{run.hasResult ? <button className="link-button" onClick={() => void openResult(run.id)}>{run.name}</button> : run.name}</td>
            <td>{timestamp(run.startedAt)}</td><td>{run.status} {run.error && <small className={styles.description}>{run.error}</small>}</td>
            <td>{run.rowCount.toLocaleString()}</td>
          </tr>)}</tbody>
        </table></div>
      </div>}
      {job && kind === "currents" && Boolean(snapshot?.batches[job.id]?.length) && <div>
        <h3>Avro batches</h3>
        <div className={styles.tableWrap}><table><thead><tr><th>Object key</th><th>Rows</th><th>Delivered</th><th>Actions</th></tr></thead>
          <tbody>{snapshot?.batches[job.id]?.map(batch => <tr key={batch.id}>
            <td>{batch.objectKey}</td><td>{batch.rowCount}</td><td>{timestamp(batch.deliveredAt)}</td><td>
              {batch.deliveredAt && mayWrite && <button className="secondary small" disabled={pending} onClick={() => void send("replay", job, { batchId: batch.id })}>Replay batch</button>}
            </td>
          </tr>)}</tbody>
        </table></div>
      </div>}
    </div>
  </Card>;
}

function ConfigurationFields({ kind, form, change, snapshot }: {
  kind: DataPlatformKind; form: Form; change: <K extends keyof Form>(key: K, value: Form[K]) => void; snapshot: Snapshot;
}) {
  if (kind === "query" || kind === "extension") return <>
    {kind === "extension" && <FormField label="Refresh mode"><select value={form.mode} onChange={event => change("mode", event.target.value)}>
      <option value="full">Full snapshot</option><option value="incremental">Incremental changes</option>
    </select></FormField>}
    <FormField label="SQL" help={kind === "extension" ? (form.mode === "incremental"
      ? "Return EXTERNAL_ID, IS_MEMBER, UPDATED_AT, and SOURCE_ID."
      : "Return one EXTERNAL_ID column with the external user IDs.") : "Enter a single Snowflake SELECT statement."}>
      <textarea rows={7} spellCheck={false} value={form.sql} onChange={event => change("sql", event.target.value)} required maxLength={20000}/>
    </FormField>
    {kind === "query" && snapshot.canUsePii && <label><input type="checkbox" checked={form.pii} disabled={!snapshot.piiConfigured && !form.pii} onChange={event => change("pii", event.target.checked)}/> Use the PII query role</label>}
  </>;
  if (kind === "currents") return <div className={styles.grid}>
    <FormField label="Event types" help="Enter a comma-separated list or leave blank to include all supported message and user events.">
      <input value={form.events} onChange={event => change("events", event.target.value)} placeholder="delivered, opened, clicked"/>
    </FormField>
    <FormField label="Historical start time" help="Enter a timestamp with a time zone. Leave blank to export events recorded after this integration is created.">
      <input value={form.since} onChange={event => change("since", event.target.value)} placeholder="2026-12-01T00:00:00Z"/>
    </FormField>
  </div>;
  if (kind === "sharing") return <>
    <FormField label="Recipient account"><input value={form.account} onChange={event => change("account", event.target.value)} required placeholder="ORGANIZATION.ACCOUNT"/></FormField>
    <fieldset><legend>Shared datasets</legend>
      <div className={styles.rowActions}>
        {["message_events", "user_events"].map(dataset => <label key={dataset}><input type="checkbox" checked={form.datasets.includes(dataset)}
          onChange={event => change("datasets", event.target.checked ? [...form.datasets, dataset] : form.datasets.filter(item => item !== dataset))}/>
          {dataset === "message_events" ? "Message events" : "User events"}</label>)}
      </div>
    </fieldset>
  </>;
  return <>
    <div className={styles.grid}>
      <FormField label="Snowflake table or view"><input value={form.table} onChange={event => change("table", event.target.value)} required placeholder="DATABASE.SCHEMA.SOURCE"/></FormField>
      {kind === "ingestion" ? <FormField label="Destination data"><select value={form.dataType} onChange={event => change("dataType", event.target.value)}>
        <option value="profiles">User profiles</option><option value="events">Custom events</option><option value="purchases">Purchases</option>
        <option value="catalog">Catalog items</option><option value="deletions">Deletion requests (deactivate)</option>
      </select></FormField> : <FormField label="Connected Source use"><select value={form.mode} onChange={event => change("mode", event.target.value)}>
        <option value="membership">Audience membership</option><option value="canvas">Canvas event stream</option>
      </select></FormField>}
      {(kind === "ingestion" || form.mode === "canvas") && <>
        <FormField label="UTC update timestamp column"><input value={form.cursorColumn} onChange={event => change("cursorColumn", event.target.value)} required/></FormField>
        <FormField label="Stable source ID column"><input value={form.idColumn} onChange={event => change("idColumn", event.target.value)} required/></FormField>
      </>}
      {kind === "ingestion" && form.dataType === "catalog" && <FormField label="Destination catalog"><select value={form.catalogId} onChange={event => change("catalogId", event.target.value)} required>
        <option value="">Choose a catalog</option>{snapshot.catalogs.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
      </select></FormField>}
      {kind === "connected" && form.mode === "canvas" && <FormField label="Destination Canvas"><select value={form.canvasId} onChange={event => change("canvasId", event.target.value)} required>
        <option value="">Choose a Canvas</option>{snapshot.canvases.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
      </select></FormField>}
    </div>
    {kind === "ingestion" && <FormField label="Column mapping" help={'Map local fields to Snowflake columns, for example {"external_id":"CUSTOMER_ID"}. An empty mapping uses matching source names.'}>
      <textarea rows={4} spellCheck={false} value={form.fields} onChange={event => change("fields", event.target.value)}/>
    </FormField>}
    {kind === "connected" && <p>{form.mode === "membership" ? "The view supplies an EXTERNAL_ID column." : "The stream supplies EXTERNAL_ID and an EVENT_CONTEXT object that Canvas resolves during delivery."}</p>}
  </>;
}
