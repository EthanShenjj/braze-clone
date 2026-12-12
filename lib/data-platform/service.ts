import "server-only";
import { randomUUID } from "node:crypto";
import { listResources, workspaceTransaction } from "../braze-store";
import { currentsBatches, prepareCurrents, replayCurrentsBatch, s3Destination, writeS3Object, type ObjectWriter } from "./currents";
import { initializeEventFeed } from "./event-feed";
import { DataPlatformError, frequency, isoTime, platformConfig, readOnlyStatement, requiredText, workspaceKey, type DataPlatformConfig, type DataPlatformKind } from "./model";
import { prepareShare } from "./sharing";
import { snowflakeWarehouse, warehouseConfigured, type Warehouse, type WarehouseProfile, type WarehouseResult } from "./snowflake";
import { assertLease, assertVersion, bindRemoteIdentity, claimJob, dataDatabase, eligibleJobs, finishJob, jobConfig, jobView, readJob, requestJob, runView, saveDataJob, type DataJob, type RunRecord } from "./store";
import { checkSource, prepareExtension, prepareSource, previewExtension, type PreparedBatch } from "./warehouse-sync";

type Connect = (workspaceId: string, profile: WarehouseProfile) => Warehouse;
type Runtime = { connect: Connect; upload: ObjectWriter };
const defaultRuntime: Runtime = { connect: snowflakeWarehouse, upload: writeS3Object };

function availability(workspace: string, kind: DataPlatformKind) {
  if (kind === "currents") {
    try { s3Destination(workspace); return true; } catch { return false; }
  }
  return warehouseConfigured(workspace, kind === "sharing" ? "share" : kind === "query" || kind === "extension" ? "query" : "source");
}

export function platformSnapshot(workspace: string, kind: DataPlatformKind, pii: boolean) {
  const db = dataDatabase();
  const jobs = db.prepare(`SELECT * FROM workspace_data_configs WHERE workspace_id=? AND kind=?
    AND (? OR kind<>'query' OR COALESCE(json_extract(config_json,'$.pii'),0)=0) ORDER BY updated_at DESC,id LIMIT 200`)
    .all(workspace, kind, Number(pii)) as DataJob[];
  const runs = db.prepare(`SELECT id,config_id,name,status,action,started_at,completed_at,row_count,error,pii,
    CASE WHEN result_json IS NULL THEN NULL ELSE 'available' END AS result_json FROM workspace_data_runs
    WHERE workspace_id=? AND kind=? AND (? OR pii=0) ORDER BY started_at DESC,id LIMIT 50`)
    .all(workspace, kind, Number(pii)) as RunRecord[];
  const options = (type: string) => listResources(type).filter(row => String(row.data.workspaceId ?? "local") === workspace && row.status !== "Archived")
    .map(({ id, name }) => ({ id, name }));
  return {
    data: jobs.map(row => jobView(db, row)), history: runs.map(runView),
    configured: availability(workspace, kind), piiConfigured: kind === "query" && pii && warehouseConfigured(workspace, "pii"),
    catalogs: kind === "ingestion" ? options("catalogs") : [], canvases: kind === "connected" ? options("canvas") : [],
    batches: kind === "currents" ? Object.fromEntries(jobs.map(job => [job.id, currentsBatches(job)])) : {},
  };
}

export function savePlatform(workspace: string, config: DataPlatformConfig, input: Record<string, unknown>, at = new Date().toISOString()) {
  const interval = frequency(input.intervalMinutes, config.kind);
  const id = input.id === undefined || input.id === "" ? undefined : requiredText(input.id, "a configuration ID");
  const db = dataDatabase();
  if (!id && config.kind === "currents") initializeEventFeed();
  return workspaceTransaction(() => {
    const saved = saveDataJob(workspace, requiredText(input.name, "a configuration name"), config, input.active === true, interval, at, id, input.version);
    if (!id && config.kind === "currents" && config.since === null) {
      const checkpoint = db.prepare("SELECT COALESCE(max(sequence),0) AS n FROM workspace_data_event_feed WHERE workspace_id=?").get(workspace)?.n;
      db.prepare("UPDATE workspace_data_configs SET cursor=? WHERE id=?").run(String(checkpoint ?? 0), saved.id);
    }
    return saved;
  });
}

export function configFromRequest(workspace: string, kind: DataPlatformKind, input: Record<string, unknown>) {
  const job = input.id ? readJob(workspace, kind, requiredText(input.id, "a configuration ID")) : undefined;
  return { job, config: job ? jobConfig(job) : platformConfig(kind, input.config) };
}

export async function testPlatformConnection(workspace: string, config: DataPlatformConfig, runtime: Runtime = defaultRuntime) {
  if (config.kind === "currents") {
    // The write path is validated by uploading the first configured batch.
    s3Destination(workspace);
    return { configured: true, verified: false };
  }
  const profile = config.kind === "sharing" ? "share" : config.kind === "query" && config.pii ? "pii"
    : config.kind === "query" || config.kind === "extension" ? "query" : "source";
  const warehouse = runtime.connect(workspace, profile);
  if (config.kind === "ingestion" || config.kind === "connected") await checkSource(warehouse, config);
  else if (config.kind === "query" || config.kind === "extension") {
    const fields = config.kind === "extension" ? (config.mode === "incremental" ? "EXTERNAL_ID, IS_MEMBER, UPDATED_AT, SOURCE_ID" : "EXTERNAL_ID") : "*";
    const { sql } = readOnlyStatement(config.sql, 0);
    await warehouse.execute(`SELECT ${fields} FROM (\n${sql}\n) LIMIT 0`, [], 0);
  } else {
    if (!warehouse.shareAccounts?.includes(config.account)) throw new DataPlatformError("The selected account is not on the workspace's same-region recipient allowlist.", 403);
    await warehouse.execute("SELECT CURRENT_ROLE(), CURRENT_REGION()", [], 1);
  }
  return { configured: true, verified: true };
}

export async function previewExtensionMembership(workspace: string, input: Record<string, unknown>, runtime: Runtime = defaultRuntime) {
  const config = platformConfig("extension", input.config);
  if (config.kind !== "extension") throw new DataPlatformError("Choose a SQL Segment Extension.");
  const job = input.id ? readJob(workspace, "extension", requiredText(input.id, "a configuration ID")) : undefined;
  if (job) assertVersion(job, input.version);
  const previous = job ? jobConfig(job) : undefined;
  const useCursor = previous?.kind === "extension" && previous.mode === config.mode && previous.sql === config.sql;
  const at = new Date().toISOString();
  const state = { ...job, id: job?.id ?? "", workspace_id: workspace, cursor: useCursor ? job?.cursor ?? null : null,
    request_action: null } as DataJob;
  const result = await previewExtension(state, config, runtime.connect(workspace, "query"), at);
  if (job) {
    const current = readJob(workspace, "extension", job.id);
    if (current.version !== job.version || current.cursor !== job.cursor || current.last_success_at !== job.last_success_at)
      throw new DataPlatformError("The membership changed during preview. Run the preview again.", 409);
  }
  return result;
}

export function queuePlatformAction(workspace: string, kind: DataPlatformKind, input: Record<string, unknown>, at = new Date().toISOString()) {
  const action = input.action;
  if (action !== "run" && action !== "full" && action !== "provision" && action !== "revoke") throw new DataPlatformError("Choose a job action.");
  return requestJob(workspace, kind, requiredText(input.id, "a configuration ID"), input.version, action, at);
}

export async function replayPlatformBatch(workspace: string, input: Record<string, unknown>, runtime: Runtime = defaultRuntime) {
  const job = readJob(workspace, "currents", requiredText(input.id, "a Currents configuration ID"));
  const config = jobConfig(job);
  if (config.kind !== "currents") throw new DataPlatformError("Choose a Currents configuration.");
  return replayCurrentsBatch(job, config, requiredText(input.batchId, "a batch ID"), runtime.upload);
}

type WorkerOptions = { at?: string; limit?: number; workspaceId?: string; id?: string };

function prepare(job: DataJob, at: string, runtime: Runtime): Promise<PreparedBatch> {
  const workspace = job.workspace_id;
  const config = jobConfig(job);
  if (config.kind === "query") throw new DataPlatformError("SQL queries run on demand in Query Builder.");
  if (config.kind === "currents") {
    bindRemoteIdentity(job, JSON.stringify(s3Destination(workspace)));
    return prepareCurrents(job, config, at, runtime.upload);
  }
  const warehouse = runtime.connect(workspace, config.kind === "sharing" ? "share" : config.kind === "extension" ? "query" : "source");
  bindRemoteIdentity(job, warehouse.identity);
  if (config.kind === "sharing") return prepareShare(job, config, warehouse);
  if (config.kind === "extension") return prepareExtension(job, config, warehouse, at);
  return prepareSource(job, config, warehouse, at);
}

export async function processDataPlatformWork(options: WorkerOptions = {}, overrides?: Partial<Runtime>) {
  const runtime = { ...defaultRuntime, ...overrides };
  const workspace = options.workspaceId === undefined ? undefined : workspaceKey(options.workspaceId);
  const at = options.at === undefined ? new Date().toISOString() : isoTime(options.at);
  const requestedLimit = options.limit ?? 2;
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1) throw new DataPlatformError("Provide a positive worker limit.");
  const limit = Math.min(20, requestedLimit);
  const db = dataDatabase();
  const results: ReturnType<typeof finishJob>[] = [];
  for (const candidate of eligibleJobs(at, new Date().toISOString(), limit, workspace, options.id)) {
    const job = claimJob(candidate, at, new Date().toISOString());
    if (!job) continue;
    try {
      const batch = await prepare(job, at, runtime);
      results.push(workspaceTransaction(() => {
        assertLease(db, job);
        const count = batch.commit?.() ?? batch.rows;
        return finishJob(job, at, { ...batch, rows: count });
      }));
    } catch (cause) {
      const error = cause instanceof DataPlatformError ? cause.message : "The batch could not be committed. Check the source mapping and workspace targets.";
      try { results.push(workspaceTransaction(() => finishJob(job, at, { rows: 0, error }))); }
      catch { /* The lease moved to another worker. Its durable run will record the outcome. */ }
    }
  }
  return { processed: results.length, results };
}

export type QueryResults = WarehouseResult & { truncated: boolean };

function queryRun(workspace: string, runId: string) {
  const row = dataDatabase().prepare("SELECT * FROM workspace_data_runs WHERE workspace_id=? AND kind='query' AND id=?")
    .get(workspace, runId) as RunRecord | undefined;
  if (!row) throw new DataPlatformError("This query run was not found in the workspace.", 404);
  return row;
}

export function getQueryResults(workspace: string, runId: string, allowPii: boolean) {
  const row = queryRun(workspace, runId);
  if (row.pii && !allowPii) throw new DataPlatformError("PII access is required to open this query result.", 403);
  if (!row.result_json) throw new DataPlatformError("This run has no saved results.", 404);
  return { run: runView(row), result: JSON.parse(row.result_json) as QueryResults };
}

export async function runWarehouseQuery(workspace: string, config: Extract<DataPlatformConfig, { kind: "query" }>,
  preview: boolean, job?: DataJob, runtime: Runtime = defaultRuntime) {
  const limit = preview ? 50 : 2000;
  const { statement } = readOnlyStatement(config.sql, limit + 1);
  const db = dataDatabase();
  const runId = randomUUID(), at = new Date().toISOString();
  if (!preview) db.prepare(`INSERT INTO workspace_data_runs (id,workspace_id,kind,config_id,name,status,action,started_at,pii)
    VALUES (?,?,'query',?,?,'Running','query',?,?)`).run(runId, workspace, job?.id ?? null, job?.name ?? "Untitled query", at, Number(config.pii));
  try {
    const raw = await runtime.connect(workspace, config.pii ? "pii" : "query").execute(statement, [], limit + 1);
    const result: QueryResults = { columns: raw.columns, rows: raw.rows.slice(0, limit), truncated: raw.rows.length > limit };
    if (preview) return { result };
    db.prepare(`UPDATE workspace_data_runs SET status='Succeeded',completed_at=?,row_count=?,result_json=? WHERE id=? AND workspace_id=?`)
      .run(new Date().toISOString(), result.rows.length, JSON.stringify(result), runId, workspace);
    // Bound stored result bytes across repeated runs. Older run metadata remains available.
    db.prepare(`UPDATE workspace_data_runs SET result_json=NULL WHERE workspace_id=? AND kind='query' AND result_json IS NOT NULL
      AND id NOT IN (SELECT id FROM workspace_data_runs WHERE workspace_id=? AND kind='query' AND result_json IS NOT NULL
        ORDER BY completed_at DESC,id DESC LIMIT 25)`).run(workspace, workspace);
    return { run: runView(queryRun(workspace, runId)), result };
  } catch (error) {
    if (!preview) db.prepare(`UPDATE workspace_data_runs SET status='Failed',completed_at=?,error=? WHERE id=? AND workspace_id=?`)
      .run(new Date().toISOString(), error instanceof DataPlatformError ? error.message : "The query could not be completed.", runId, workspace);
    throw error;
  }
}

export function queryCsv(result: QueryResults) {
  const escape = (value: string | null) => {
    let text = value ?? "";
    if (/^[\s\u0000-\u001f]*[=@+\-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return [result.columns.map(column => escape(column.name)), ...result.rows.map(row => row.map(escape))].map(row => row.join(",")).join("\r\n");
}
