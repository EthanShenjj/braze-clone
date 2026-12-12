import "server-only";

import { randomUUID } from "node:crypto";
import { predictiveDatabase, workspaceTransaction } from "./braze-store";
import {
  engagementCsv, engagementPeriod, engagementRows, engagementScheduleInput,
  nextEngagementRun, scheduledEngagementPeriod,
  type EngagementFilter, type EngagementScheduleInput,
} from "./engagement-report-model";
import { engagementEvents, engagementOwners, ReportingError } from "./reporting-store";

type ScheduleRecord = { id: string; workspace_id: string; enabled: number; config_json: string; next_at: string; created_at: string };
type RunRecord = {
  id: string; schedule_id: string; workspace_id: string; scheduled_at: string; status: string; config_json: string;
  next_attempt_at: string; attempt_count: number; first_attempt_at: string; lease_id: string; payload_json: string | null;
};
type AttemptResult = { status: "accepted"; providerId: string } | { status: "retry" | "failed"; detail: string; delay?: number };

let initialized: ReturnType<typeof predictiveDatabase> | undefined;

function reportDatabase() {
  const db = predictiveDatabase();
  if (db !== initialized) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS engagement_report_schedules (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, enabled INTEGER NOT NULL, config_json TEXT NOT NULL,
        next_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS engagement_report_schedules_due
        ON engagement_report_schedules(enabled, next_at, id);
      CREATE INDEX IF NOT EXISTS engagement_report_schedule_workspace
        ON engagement_report_schedules(workspace_id, created_at);
      CREATE TABLE IF NOT EXISTS engagement_report_runs (
        id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL, workspace_id TEXT NOT NULL, scheduled_at TEXT NOT NULL,
        status TEXT NOT NULL, config_json TEXT NOT NULL, next_attempt_at TEXT NOT NULL, attempt_count INTEGER NOT NULL DEFAULT 0,
        first_attempt_at TEXT, lease_until TEXT, lease_id TEXT, payload_json TEXT, provider_id TEXT, detail TEXT, updated_at TEXT NOT NULL,
        UNIQUE(schedule_id, scheduled_at)
      );
      CREATE INDEX IF NOT EXISTS engagement_report_runs_ready
        ON engagement_report_runs(status, next_attempt_at, scheduled_at);
      CREATE INDEX IF NOT EXISTS engagement_report_runs_workspace
        ON engagement_report_runs(workspace_id, scheduled_at DESC);
      CREATE TABLE IF NOT EXISTS engagement_report_attempts (
        run_id TEXT NOT NULL, attempt INTEGER NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
        status TEXT NOT NULL, provider_id TEXT, detail TEXT, PRIMARY KEY(run_id, attempt)
      );
    `);
    initialized = db;
  }
  return db;
}

function scheduleView(row: ScheduleRecord) {
  return {
    id: row.id,
    enabled: Boolean(row.enabled),
    config: JSON.parse(row.config_json) as EngagementScheduleInput,
    nextAt: row.enabled ? row.next_at : null,
    createdAt: row.created_at,
  };
}

function reportProvider() {
  const apiKey = process.env.BRAZE_REPORT_RESEND_API_KEY?.trim();
  const from = process.env.BRAZE_REPORT_FROM_EMAIL?.trim();
  return apiKey && from && !/[\r\n]/.test(from) ? { apiKey, from } : undefined;
}

export function engagementReportPreview(workspaceId: string, period: ReturnType<typeof engagementPeriod>, filter: EngagementFilter) {
  const rows = engagementRows(engagementEvents(workspaceId, period.startAt, period.before, filter), filter, period.timeZone);
  return { period, rows };
}

type VisibleRun = {
  id: string; scheduleId: string; scheduledAt: string; status: string; attemptCount: number;
  nextAttemptAt: string; providerId: string | null; detail: string | null;
};
type VisibleAttempt = {
  runId: string; attempt: number; startedAt: string; finishedAt: string | null; status: string;
  providerId: string | null; detail: string | null;
};

export function listEngagementSchedules(workspaceId: string) {
  const db = reportDatabase();
  const schedules = (db.prepare(`
    SELECT id,workspace_id,enabled,config_json,next_at,created_at FROM engagement_report_schedules
    WHERE workspace_id=? ORDER BY created_at DESC,id
  `).all(workspaceId) as ScheduleRecord[]).map(scheduleView);
  const recent = db.prepare(`
    SELECT id,schedule_id AS scheduleId,scheduled_at AS scheduledAt,status,attempt_count AS attemptCount,
      next_attempt_at AS nextAttemptAt,provider_id AS providerId,detail
    FROM engagement_report_runs WHERE workspace_id=? ORDER BY scheduled_at DESC,id LIMIT 50
  `).all(workspaceId) as VisibleRun[];
  const attempts = db.prepare(`
    SELECT run_id AS runId,attempt,started_at AS startedAt,finished_at AS finishedAt,status,provider_id AS providerId,detail
    FROM engagement_report_attempts WHERE run_id IN (SELECT value FROM json_each(?)) ORDER BY attempt
  `).all(JSON.stringify(recent.map(run => run.id))) as VisibleAttempt[];
  return {
    schedules,
    runs: recent.map(run => ({ ...run, attempts: attempts.filter(attempt => attempt.runId === run.id) })),
    senderConfigured: Boolean(reportProvider()) && !process.env.VERCEL,
  };
}

export type EngagementScheduleList = ReturnType<typeof listEngagementSchedules>;

export function createEngagementSchedule(workspaceId: string, input: Record<string, unknown>, at = new Date()) {
  if (process.env.VERCEL) throw new ReportingError("Engagement schedules require a persistent report worker.", 503);
  const config = engagementScheduleInput(input);
  if (config.ownerIds.length) {
    const allowed = new Set(engagementOwners(workspaceId).filter(owner => config.source === "all" || config.source === owner.source).map(owner => owner.id));
    if (config.ownerIds.some(id => !allowed.has(id))) throw new ReportingError("Select messages in this workspace and source.");
  }
  const db = reportDatabase();
  const now = at.toISOString();
  const row = {
    id: randomUUID(), workspace_id: workspaceId, enabled: 1, config_json: JSON.stringify(config),
    next_at: nextEngagementRun(config, at).toISOString(), created_at: now,
  };
  db.prepare(`
    INSERT INTO engagement_report_schedules (id,workspace_id,enabled,config_json,next_at,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?)
  `).run(row.id, workspaceId, row.enabled, row.config_json, row.next_at, now, now);
  return scheduleView(row);
}

export function setEngagementScheduleEnabled(workspaceId: string, id: string, enabled: boolean, at = new Date()) {
  if (process.env.VERCEL) throw new ReportingError("Engagement schedules require a persistent report worker.", 503);
  const db = reportDatabase();
  return workspaceTransaction(() => {
    const row = db.prepare("SELECT * FROM engagement_report_schedules WHERE workspace_id=? AND id=?").get(workspaceId, id) as ScheduleRecord | undefined;
    if (!row) throw new ReportingError("Report schedule not found.", 404);
    if (Boolean(row.enabled) === enabled) return scheduleView(row);
    const now = at.toISOString();
    const next = enabled ? nextEngagementRun(JSON.parse(row.config_json), at).toISOString() : row.next_at;
    db.prepare("UPDATE engagement_report_schedules SET enabled=?,next_at=?,updated_at=? WHERE id=?").run(Number(enabled), next, now, id);
    if (!enabled) db.prepare(`
      UPDATE engagement_report_runs SET status='canceled',detail='Schedule paused.',updated_at=?
      WHERE schedule_id=? AND status IN ('queued','retry')
    `).run(now, id);
    return scheduleView({ ...row, enabled: Number(enabled), next_at: next });
  });
}

const retryMinutes = [1, 5, 30, 120];
const maxAttempts = retryMinutes.length + 1;
const minuteMs = 60_000;
const retryWindowMs = 23 * 60 * minuteMs;

function queueDueReports(db: ReturnType<typeof reportDatabase>, at: Date, limit: number) {
  const now = at.toISOString();
  return workspaceTransaction(() => {
    const due = db.prepare(`
      SELECT * FROM engagement_report_schedules WHERE enabled=1 AND next_at<=? ORDER BY next_at,id LIMIT ?
    `).all(now, limit) as ScheduleRecord[];
    const insert = db.prepare(`INSERT OR IGNORE INTO engagement_report_runs
      (id,schedule_id,workspace_id,scheduled_at,status,config_json,next_attempt_at,updated_at)
      VALUES (?,?,?,?,'queued',?,?,?)`);
    const advance = db.prepare("UPDATE engagement_report_schedules SET next_at=?,updated_at=? WHERE id=?");
    let scheduled = 0;
    for (const row of due) {
      const next = nextEngagementRun(JSON.parse(row.config_json), new Date(row.next_at)).toISOString();
      scheduled += Number(insert.run(randomUUID(), row.id, row.workspace_id, row.next_at, row.config_json, now, now).changes);
      advance.run(next, now, row.id);
    }
    return scheduled;
  });
}

function claimReportRun(db: ReturnType<typeof reportDatabase>, at: Date) {
  const now = at.toISOString();
  const earliest = new Date(at.getTime() - retryWindowMs).toISOString();
  return workspaceTransaction(() => {
    const run = db.prepare(`
      SELECT r.*,s.enabled FROM engagement_report_runs r
      JOIN engagement_report_schedules s ON s.id=r.schedule_id
      WHERE (r.status IN ('queued','retry') AND r.next_attempt_at<=?) OR (r.status='processing' AND r.lease_until<=?)
      ORDER BY r.next_attempt_at,r.scheduled_at,r.id LIMIT 1
    `).get(now, now) as (RunRecord & { enabled: number }) | undefined;
    if (!run) return;
    if (run.status === "processing") db.prepare(`
      UPDATE engagement_report_attempts
      SET status='interrupted',detail='Worker stopped before recording a provider response.',finished_at=?
      WHERE run_id=? AND attempt=? AND finished_at IS NULL
    `).run(now, run.id, run.attempt_count);
    if (!run.enabled || run.attempt_count >= maxAttempts || (run.first_attempt_at && run.first_attempt_at <= earliest)) {
      const status = !run.enabled ? "canceled" : "failed";
      db.prepare("UPDATE engagement_report_runs SET status=?,detail=?,updated_at=?,lease_until=NULL,lease_id=NULL,payload_json=NULL WHERE id=?")
        .run(status, status === "canceled" ? "Schedule paused." : "Provider acceptance could not be verified within the retry window.", now, run.id);
      return { status } as const;
    }
    const lease = randomUUID();
    db.prepare(`UPDATE engagement_report_runs SET status='processing', lease_until=?,lease_id=?,
      attempt_count=attempt_count+1,first_attempt_at=COALESCE(first_attempt_at,?),updated_at=? WHERE id=?`)
      .run(new Date(at.getTime() + minuteMs).toISOString(), lease, now, now, run.id);
    db.prepare("INSERT INTO engagement_report_attempts (run_id,attempt,started_at,status) VALUES (?,?,?,'processing')")
      .run(run.id, run.attempt_count + 1, now);
    return { run: { ...run, lease_id: lease, first_attempt_at: run.first_attempt_at ?? now, attempt_count: run.attempt_count + 1 } };
  });
}

async function attemptReportDelivery(db: ReturnType<typeof reportDatabase>, run: RunRecord): Promise<AttemptResult> {
  const provider = reportProvider();
  if (!provider) return { status: "failed", detail: "Configure the report Resend key and sender address." };
  let body = run.payload_json;
  if (!body) {
    try {
      const config = JSON.parse(run.config_json) as EngagementScheduleInput;
      const period = scheduledEngagementPeriod(new Date(run.scheduled_at), config);
      const { rows } = engagementReportPreview(run.workspace_id, period, config);
      const content = Buffer.from(engagementCsv(period, rows), "utf8");
      if (content.length > 5_000_000) return { status: "failed", detail: "CSV exceeds 5 MB. Reduce the report window or message selection." };
      body = JSON.stringify({
        from: provider.from, to: config.recipients, subject: `Engagement report: ${config.name}`,
        text: `Attached are recorded engagement metrics from ${period.from} through ${period.to} (${period.timeZone}).`,
        attachments: [{ filename: `engagement-${period.from}-${period.to}.csv`, content: content.toString("base64") }],
      });
      const saved = db.prepare("UPDATE engagement_report_runs SET payload_json=? WHERE id=? AND lease_id=?").run(body, run.id, run.lease_id);
      if (saved.changes === 0) return { status: "retry", detail: "The report lease expired before sending." };
    } catch {
      return { status: "retry", detail: "The CSV could not be generated." };
    }
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `engagement-report/${run.id}` },
      body, redirect: "error", signal: AbortSignal.timeout(4_000),
    });
    const payload: { id?: unknown; name?: unknown } = await response.json().catch(() => ({})) ?? {};
    if (response.ok && typeof payload.id === "string" && payload.id.length > 0 && payload.id.length <= 150) return { status: "accepted", providerId: payload.id };
    const retry = response.ok || response.status === 408 || response.status === 429 || response.status >= 500 ||
      (response.status === 409 && payload.name === "concurrent_idempotent_requests");
    const retryAfter = response.headers.get("retry-after");
    const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 0;
    return { status: retry ? "retry" : "failed", detail: response.ok ? "Resend returned no acceptance ID." : `Resend returned HTTP ${response.status}.`, delay: seconds * 1000 };
  } catch {
    return { status: "retry", detail: "Resend did not return a response." };
  }
}

function finishReportRun(db: ReturnType<typeof reportDatabase>, run: RunRecord, outcome: AttemptResult, at: Date) {
  const now = at.toISOString();
  const providerId = outcome.status === "accepted" ? outcome.providerId : null;
  const detail = outcome.status === "accepted" ? null : outcome.detail;
  const delay = outcome.status === "retry" ? outcome.delay ?? 0 : 0;
  const next = at.getTime() + Math.max((retryMinutes[run.attempt_count - 1] ?? 0) * minuteMs, delay);
  return workspaceTransaction(() => {
    const claimed = db.prepare(`
      SELECT s.enabled FROM engagement_report_runs r JOIN engagement_report_schedules s ON s.id=r.schedule_id
      WHERE r.id=? AND r.lease_id=?
    `).get(run.id, run.lease_id) as { enabled: number } | undefined;
    if (!claimed) return "stale";
    let result: "accepted" | "retry" | "failed" | "canceled" = outcome.status;
    if (result === "retry") {
      if (!claimed.enabled) result = "canceled";
      else if (run.attempt_count >= maxAttempts || next >= Date.parse(run.first_attempt_at) + retryWindowMs) result = "failed";
    }
    db.prepare(`
      UPDATE engagement_report_runs SET status=?,provider_id=?,detail=?,next_attempt_at=?,updated_at=?,
      lease_until=NULL,lease_id=NULL,payload_json=CASE WHEN ?='retry' THEN payload_json END WHERE id=?
    `).run(result, providerId, detail, result === "retry" ? new Date(next).toISOString() : now, now, result, run.id);
    db.prepare(`UPDATE engagement_report_attempts SET status=?,provider_id=?,detail=?,finished_at=? WHERE run_id=? AND attempt=?`)
      .run(outcome.status, providerId, detail, now, run.id, run.attempt_count);
    return result;
  });
}

export async function processScheduledReports({ at = new Date(), limit = 5 }: { at?: Date; limit?: number } = {}) {
  const counts = { scheduled: 0, processed: 0, accepted: 0, retried: 0, failed: 0 };
  if (process.env.VERCEL) return counts;
  const db = reportDatabase();
  const maximum = Number.isInteger(limit) ? Math.min(10, Math.max(1, limit)) : 5;
  counts.scheduled = queueDueReports(db, at, maximum);
  for (let index = 0; index < maximum; index++) {
    const claim = claimReportRun(db, at);
    if (!claim) break;
    counts.processed++;
    if (!claim.run) {
      if (claim.status === "failed") counts.failed++;
      continue;
    }
    const outcome = await attemptReportDelivery(db, claim.run);
    const result = finishReportRun(db, claim.run, outcome, at);
    if (result === "accepted") counts.accepted++;
    if (result === "retry") counts.retried++;
    if (result === "failed") counts.failed++;
  }
  return counts;
}
