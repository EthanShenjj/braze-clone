import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { predictiveDatabase, workspaceTransaction } from "../braze-store";
import { DataPlatformError, type DataPlatformConfig, type DataPlatformKind } from "./model";

type Action = "run" | "full" | "provision" | "revoke";
export type DataJob = {
  id: string; workspace_id: string; kind: DataPlatformKind; name: string; config_json: string;
  active: number; interval_minutes: number; version: number; cursor: string | null; last_success_at: string | null;
  scheduled_at: string | null; request_action: Action | null; retry_at: string | null; lease: string | null;
  lease_until: string | null; error: string | null; failures: number; updated_at: string; membership_ready: number;
  share_state: "Draft" | "Provisioning" | "Provisioned" | "Revoking" | "Revoked";
};

export type RunRecord = {
  id: string; config_id: string | null; name: string; status: string; action: string; started_at: string;
  completed_at: string | null; row_count: number; error: string | null; pii: number; result_json: string | null;
};

let initialized: DatabaseSync | undefined;

export function dataDatabase() {
  const db = predictiveDatabase();
  if (db === initialized) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_data_configs (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, config_json TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0, interval_minutes INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1,
      cursor TEXT, last_success_at TEXT, scheduled_at TEXT, request_action TEXT, retry_at TEXT, lease TEXT, lease_until TEXT,
      error TEXT, failures INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, membership_ready INTEGER NOT NULL DEFAULT 0,
      share_state TEXT NOT NULL DEFAULT 'Draft'
    );
    CREATE INDEX IF NOT EXISTS workspace_data_workspace ON workspace_data_configs(workspace_id,kind,updated_at);
    CREATE TABLE IF NOT EXISTS workspace_data_runs (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, config_id TEXT, name TEXT NOT NULL,
      status TEXT NOT NULL, action TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT, row_count INTEGER NOT NULL DEFAULT 0,
      error TEXT, pii INTEGER NOT NULL DEFAULT 0, result_json TEXT
    );
    CREATE INDEX IF NOT EXISTS workspace_data_run_history ON workspace_data_runs(workspace_id,kind,started_at DESC);
    CREATE TABLE IF NOT EXISTS workspace_data_members (
      workspace_id TEXT NOT NULL, config_id TEXT NOT NULL, user_id TEXT NOT NULL,
      PRIMARY KEY(workspace_id,config_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS workspace_data_remote_profiles (
      config_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, identity TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_data_deactivations (
      workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(workspace_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS workspace_data_import_ids (
      workspace_id TEXT NOT NULL, config_id TEXT NOT NULL, source_id TEXT NOT NULL,
      PRIMARY KEY(workspace_id,config_id,source_id)
    );
  `);
  initialized = db;
  return db;
}

export function readJob(workspace: string, kind: DataPlatformKind, id: string) {
  const row = dataDatabase().prepare("SELECT * FROM workspace_data_configs WHERE workspace_id=? AND kind=? AND id=?")
    .get(workspace, kind, id) as DataJob | undefined;
  if (!row) throw new DataPlatformError("This configuration was not found in the workspace.", 404);
  return row;
}

export function jobConfig(row: DataJob): DataPlatformConfig {
  return JSON.parse(row.config_json) as DataPlatformConfig;
}

export function shareSuffix(workspace: string, id: string) {
  return createHash("sha256").update(JSON.stringify([workspace, id])).digest("hex").slice(0, 24).toUpperCase();
}

export function bindRemoteIdentity(job: DataJob, identity?: string) {
  if (!identity) return;
  const db = dataDatabase(), hash = createHash("sha256").update(identity).digest("hex");
  workspaceTransaction(() => {
    assertLease(db, job);
    db.prepare("INSERT OR IGNORE INTO workspace_data_remote_profiles VALUES (?,?,?)").run(job.id, job.workspace_id, hash);
    if (!db.prepare("SELECT 1 FROM workspace_data_remote_profiles WHERE config_id=? AND workspace_id=? AND identity=?")
      .get(job.id, job.workspace_id, hash)) {
      throw new DataPlatformError("The server connection now points to a different source or destination. Restore it or create a new configuration.", 409);
    }
  });
}

export function jobView(db: DatabaseSync, row: DataJob) {
  const members = row.membership_ready ? Number(db.prepare(
    "SELECT count(*) AS count FROM workspace_data_members WHERE workspace_id=? AND config_id=?",
  ).get(row.workspace_id, row.id)?.count) : null;
  return {
    id: row.id, name: row.name, config: jobConfig(row), active: Boolean(row.active), intervalMinutes: row.interval_minutes,
    version: row.version, lastSuccessAt: row.last_success_at, scheduledAt: row.retry_at ?? row.scheduled_at,
    status: row.lease && row.lease_until && row.lease_until > new Date().toISOString() ? "Running"
      : row.error ? "Failed" : row.request_action ? "Queued" : row.last_success_at ? "Ready" : "Draft",
    error: row.error, updatedAt: row.updated_at, memberCount: members, shareState: row.share_state,
    shareName: row.kind === "sharing" && row.share_state === "Provisioned" ? "WORKSPACE_SHARE_" + shareSuffix(row.workspace_id, row.id) : undefined,
  };
}

export function assertVersion(row: DataJob, version: unknown) {
  if (row.version !== version) throw new DataPlatformError("This configuration changed. Reload and try again.", 409);
  if (row.lease && row.lease_until && row.lease_until > new Date().toISOString()) {
    throw new DataPlatformError("Work is in progress. Retry after the current batch.", 409);
  }
}

export function future(at: string, minutes: number) {
  return new Date(Date.parse(at) + minutes * 60000).toISOString();
}

function sourceShape(config: DataPlatformConfig) {
  if (config.kind === "ingestion") {
    const { fields: _fields, ...identity } = config;
    return JSON.stringify(identity);
  }
  return JSON.stringify(config);
}

export function saveDataJob(workspace: string, name: string, config: DataPlatformConfig, active: boolean, interval: number,
  at: string, id?: string, version?: unknown) {
  const db = dataDatabase();
  return workspaceTransaction(() => {
    const { kind } = config;
    const existing = id ? readJob(workspace, kind, id) : undefined;
    if (existing) {
      assertVersion(existing, version);
      const before = jobConfig(existing);
      const changed = JSON.stringify(config) !== JSON.stringify(before);
      if (kind === "sharing" && changed && existing.share_state !== "Draft") {
        throw new DataPlatformError("Create a new configuration to change a recipient or dataset after provisioning starts.", 409);
      }
      if (changed && ["ingestion", "connected", "currents"].includes(kind)
        && (existing.cursor || existing.last_success_at || existing.request_action || existing.error) && sourceShape(config) !== sourceShape(before)) {
        throw new DataPlatformError("Create a new configuration to change a source or event selection after synchronization starts.", 409);
      }
      const resetCursor = kind === "extension" && changed;
      db.prepare(`UPDATE workspace_data_configs SET name=?, config_json=?, active=?, interval_minutes=?,
        version=version+1, updated_at=?, cursor=CASE WHEN ? THEN NULL ELSE cursor END, scheduled_at=?,
        retry_at=NULL,
        error=NULL, failures=0, lease=NULL, lease_until=NULL WHERE id=?`)
        .run(name, JSON.stringify(config), Number(active), interval, at, Number(resetCursor),
          existing.request_action || active && interval ? at : null, existing.id);
      return jobView(db, readJob(workspace, kind, existing.id));
    }

    const newId = (kind === "extension" || kind === "connected" && config.mode === "membership" ? "whm_" : "data_") + randomUUID();
    db.prepare(`INSERT INTO workspace_data_configs
      (id,workspace_id,kind,name,config_json,active,interval_minutes,scheduled_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(newId, workspace, kind, name, JSON.stringify(config), Number(active), interval, active && interval && kind !== "sharing" ? at : null, at);
    return jobView(db, readJob(workspace, kind, newId));
  });
}

export function requestJob(workspace: string, kind: DataPlatformKind, id: string, version: unknown, action: Action, at: string) {
  const db = dataDatabase();
  return workspaceTransaction(() => {
    const job = readJob(workspace, kind, id);
    assertVersion(job, version);
    if (kind === "query" || action === "full" && kind !== "extension" ||
      ["provision", "revoke"].includes(action) && kind !== "sharing") throw new DataPlatformError("Choose an available action.");
    if (kind === "sharing") {
      if (action === "run" && job.share_state !== "Provisioned") throw new DataPlatformError("Provision the share before synchronizing.");
      if (action === "revoke" && ["Draft", "Revoked"].includes(job.share_state)) throw new DataPlatformError("There is no active share to revoke.");
    }
    if (job.request_action && job.request_action !== action && action !== "revoke") {
      throw new DataPlatformError("Another action is already queued for this configuration.", 409);
    }
    db.prepare(`UPDATE workspace_data_configs SET request_action=?, scheduled_at=?, retry_at=NULL, version=version+1,
      active=CASE WHEN ?='revoke' THEN 0 ELSE active END,
      share_state=CASE WHEN ?='revoke' THEN 'Revoking' WHEN ?='provision' THEN 'Provisioning' ELSE share_state END,
      error=NULL, failures=0, lease=NULL, lease_until=NULL, updated_at=? WHERE id=?`)
      .run(action, at, action, action, action, at, id);
    return jobView(db, readJob(workspace, kind, id));
  });
}

export function eligibleJobs(at: string, realAt: string, limit: number, workspace?: string, id?: string) {
  const filter = [workspace ? "workspace_id=?" : "", id ? "id=?" : ""].filter(Boolean).map(clause => ` AND ${clause}`).join("");
  return dataDatabase().prepare(`SELECT * FROM workspace_data_configs WHERE kind<>'query'
    AND (request_action IS NOT NULL OR active=1 AND (kind<>'sharing' OR share_state='Provisioned'))
    AND COALESCE(retry_at,scheduled_at) <= ? AND (lease_until IS NULL OR lease_until <= ?) ${filter}
    ORDER BY COALESCE(retry_at,scheduled_at),updated_at,id LIMIT ?`)
    .all(at, realAt, ...(workspace ? [workspace] : []), ...(id ? [id] : []), limit) as DataJob[];
}

export function claimJob(job: DataJob, at: string, realAt: string) {
  const db = dataDatabase();
  return workspaceTransaction(() => {
    const lease = randomUUID(), runId = randomUUID();
    const claimed = db.prepare(`UPDATE workspace_data_configs SET lease=?, lease_until=? WHERE id=? AND version=?
      AND (lease_until IS NULL OR lease_until<=?) AND COALESCE(retry_at,scheduled_at)<=?
      AND (request_action IS NOT NULL OR active=1)`)
      .run(lease, future(realAt, 10), job.id, job.version, realAt, at);
    if (!claimed.changes) return null;
    db.prepare(`UPDATE workspace_data_runs SET status='Interrupted',completed_at=?,error='A worker lease expired before verification.'
      WHERE workspace_id=? AND config_id=? AND status='Running'`).run(at, job.workspace_id, job.id);
    db.prepare(`INSERT INTO workspace_data_runs (id, workspace_id, kind, config_id, name, status, action, started_at)
      VALUES (?,?,?,?,?,'Running',?,?)`).run(runId, job.workspace_id, job.kind, job.id, job.name, job.request_action ?? "run", at);
    return { ...readJob(job.workspace_id, job.kind, job.id), lease, runId };
  });
}

export function assertLease(db: DatabaseSync, job: DataJob) {
  if (!job.lease || !db.prepare("SELECT 1 FROM workspace_data_configs WHERE id=? AND lease=? AND version=? AND lease_until>?")
    .get(job.id, job.lease, job.version, new Date().toISOString())) throw new DataPlatformError("The job lease expired. The worker will retry.", 409);
}

export function finishJob(job: DataJob & { runId: string }, at: string, result: {
  rows: number; cursor?: string | null; more?: boolean; error?: string; membershipReady?: boolean;
  shareState?: DataJob["share_state"];
}) {
  const db = dataDatabase();
  assertLease(db, job);
  const retries = result.error ? job.failures + 1 : 0;
  const retryAt = result.error ? future(at, Math.min(60, 2 ** Math.min(retries, 6))) : null;
  const request = result.error || result.more ? job.request_action : null;
  const next = result.error ? job.scheduled_at : result.more ? at
    : job.active && job.interval_minutes && result.shareState !== "Revoked" ? future(at, job.interval_minutes) : null;
  db.prepare(`UPDATE workspace_data_configs SET cursor=?, last_success_at=?, scheduled_at=?, request_action=?,
    retry_at=?, lease=NULL, lease_until=NULL, error=?, failures=?, membership_ready=?, share_state=? WHERE id=? AND lease=?`)
    .run(result.cursor === undefined ? job.cursor : result.cursor, result.error ? job.last_success_at : at, next, request,
      retryAt, result.error ?? null, retries, Number(result.membershipReady ?? Boolean(job.membership_ready)),
      result.shareState ?? job.share_state, job.id, job.lease);
  const status = result.error ? "Failed" : result.more ? "Batch committed" : "Succeeded";
  db.prepare("UPDATE workspace_data_runs SET status=?,completed_at=?,row_count=?,error=? WHERE id=? AND workspace_id=?")
    .run(status, at, result.rows, result.error ?? null, job.runId, job.workspace_id);
  return { id: job.id, name: job.name, runId: job.runId, status, rows: result.rows, error: result.error ?? null };
}

export function runView(row: RunRecord) {
  return {
    id: row.id, configId: row.config_id, name: row.name, status: row.status, action: row.action,
    startedAt: row.started_at, completedAt: row.completed_at, rowCount: row.row_count, error: row.error,
    pii: Boolean(row.pii), hasResult: row.result_json !== null,
  };
}
