import { createHmac, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { audienceSuppressionMatches, getUser, listResources, predictiveDatabase, workspacePreviewUser } from "./braze-store";
import { atomic, digest, envObject, field, NativeMessagingError, object, property, safeEqual } from "./native-messaging/core.ts";

function migrate(database: DatabaseSync) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS transactional_email_templates (
      workspace_id TEXT NOT NULL,id TEXT NOT NULL,provider_template_id TEXT NOT NULL,sender TEXT NOT NULL,
      variables_json TEXT NOT NULL,approved INTEGER NOT NULL,revision TEXT NOT NULL, PRIMARY KEY(workspace_id,id)
    );
    CREATE TABLE IF NOT EXISTS transactional_email_jobs (
      id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,idempotency_key TEXT NOT NULL,fingerprint TEXT NOT NULL,
      template_id TEXT NOT NULL,template_revision TEXT NOT NULL,user_id TEXT,recipient TEXT NOT NULL,
      provider_template_id TEXT NOT NULL,sender TEXT NOT NULL,variables_json TEXT NOT NULL,
      status TEXT NOT NULL,provider_id TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
      due_at INTEGER NOT NULL,deadline INTEGER NOT NULL, lease TEXT, attempts INTEGER NOT NULL DEFAULT 0, failure TEXT,
      UNIQUE(workspace_id,idempotency_key), UNIQUE(workspace_id,provider_id)
    );
    CREATE INDEX IF NOT EXISTS transactional_email_due ON transactional_email_jobs(status,due_at);
    CREATE TABLE IF NOT EXISTS transactional_email_suppression (
      workspace_id TEXT NOT NULL, recipient TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(workspace_id,recipient)
    );
    CREATE TABLE IF NOT EXISTS transactional_email_events (
      workspace_id TEXT NOT NULL, webhook_id TEXT NOT NULL, provider_id TEXT NOT NULL,status TEXT NOT NULL,
      created_at INTEGER NOT NULL,PRIMARY KEY(workspace_id,webhook_id)
    );
    CREATE INDEX IF NOT EXISTS transactional_email_provider_events ON transactional_email_events(workspace_id,provider_id);
  `);
}

type TemplateRow = {
  workspace_id: string; id: string; provider_template_id: string; sender: string;
  variables_json: string; approved: number; revision: string;
};
type JobRow = {
  id: string; workspace_id: string; user_id: string | null; recipient: string; template_id: string; template_revision: string;
  provider_template_id: string; sender: string; variables_json: string; provider_id: string | null;
  status: string; fingerprint: string; created_at: number; updated_at: number; due_at: number;
  deadline: number; attempts: number; lease: string | null; failure: string | null;
};
const config = (workspaceId: string) => object(property(envObject("BRAZE_TRANSACTIONAL_EMAIL"), workspaceId));

function email(value: unknown) {
  const address = field(value, "email address", 254).toLowerCase();
  if (!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(address)) throw new NativeMessagingError("Provide one valid email address.");
  return address;
}

function senderAllowed(workspaceId: string, sender: string) {
  const senders = config(workspaceId).senders;
  return Array.isArray(senders) && senders.includes(sender);
}

export function saveTransactionalTemplate(database: DatabaseSync, workspaceId: string, input: Record<string, unknown>) {
  const id = field(input.id, "template ID"), approved = input.approved;
  if (typeof approved !== "boolean") throw new NativeMessagingError("Set approved to true or false.");
  migrate(database);
  if (!approved) {
    if (!database.prepare("UPDATE transactional_email_templates SET approved=0,revision=? WHERE workspace_id=? AND id=?").run(randomUUID(), workspaceId, id).changes) {
      throw new NativeMessagingError("Transactional template not found.", 404);
    }
    return { id, approved };
  }
  const providerId = field(input.providerTemplateId, "published Resend template ID"), sender = field(input.sender, "sender", 320);
  if (!senderAllowed(workspaceId, sender)) throw new NativeMessagingError("Choose a configured transactional sender.", 409);
  const variables = input.variables ?? [];
  if (!Array.isArray(variables) || variables.length > 30 || variables.some(key => typeof key !== "string" || !/^[A-Za-z0-9_]{1,50}$/.test(key) || ["FIRST_NAME", "LAST_NAME", "EMAIL", "UNSUBSCRIBE_URL"].includes(key))) {
    throw new NativeMessagingError("Provide valid Resend template variable names.");
  }
  const keys = [...new Set(variables as string[])].sort(), revision = digest(JSON.stringify([sender, providerId, keys]));
  database.prepare(`INSERT INTO transactional_email_templates VALUES(?,?,?,?,?,1,?) ON CONFLICT(workspace_id,id) DO UPDATE SET
    provider_template_id=excluded.provider_template_id,sender=excluded.sender,variables_json=excluded.variables_json,approved=1,revision=excluded.revision`)
    .run(workspaceId, id, providerId, sender, JSON.stringify(keys), revision);
  return { id, providerTemplateId: providerId, sender, variables: keys, approved, revision };
}

export function listTransactionalTemplates(database: DatabaseSync, workspaceId: string) {
  migrate(database);
  const rows = database.prepare("SELECT * FROM transactional_email_templates WHERE workspace_id=? ORDER BY id").all(workspaceId) as TemplateRow[];
  return rows.map(row => ({ id: row.id, providerTemplateId: row.provider_template_id, sender: row.sender, approved: Boolean(row.approved), variables: JSON.parse(row.variables_json), revision: row.revision }));
}

export function updateTransactionalSuppression(database: DatabaseSync, workspaceId: string, input: Record<string, unknown>) {
  const address = email(input.email);
  if (typeof input.suppressed !== "boolean") throw new NativeMessagingError("Set suppressed to true or false.");
  migrate(database);
  if (input.suppressed) saveSuppression(database, workspaceId, address, "manual");
  else database.prepare("DELETE FROM transactional_email_suppression WHERE workspace_id=? AND recipient=?").run(workspaceId, address);
  return { email: address, suppressed: input.suppressed };
}

function saveSuppression(database: DatabaseSync, workspaceId: string, address: string, reason: string) {
  database.prepare("INSERT OR REPLACE INTO transactional_email_suppression VALUES(?,?,?)").run(workspaceId, address, reason);
}

function recipientAllowed(database: DatabaseSync, workspaceId: string, address: string, userId: string | null) {
  if (database.prepare("SELECT 1 FROM transactional_email_suppression WHERE workspace_id=? AND recipient=?").get(workspaceId, address)) return false;
  if (userId) {
    const user = getUser(userId);
    if (!user || String(user.attributes.workspaceId ?? user.attributes.workspace_id ?? "local") !== workspaceId ||
      user.email.trim().toLowerCase() !== address || !user.reachable || audienceSuppressionMatches(userId, { workspaceId, channel: "email" }).length) return false;
  }
  return !listResources("suppression-lists").some(row => {
    if (row.status === "Archived" || String(row.data.workspaceId ?? "local") !== workspaceId) return false;
    const entry = row.name.trim().toLowerCase().replace(/^@/, "");
    return address === entry || address.endsWith(`@${entry}`);
  });
}

function jobStatus(row: JobRow) {
  return {
    id: row.id, templateId: row.template_id, status: row.status, providerId: row.provider_id,
    attempts: row.attempts, failure: row.failure, createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function transactionalEmailStatus(database: DatabaseSync, workspaceId: string, id: string) {
  migrate(database);
  const row = database.prepare("SELECT * FROM transactional_email_jobs WHERE workspace_id=? AND id=?").get(workspaceId, id) as JobRow | undefined;
  if (!row) throw new NativeMessagingError("Transactional email not found.", 404);
  return jobStatus(row);
}

export function queueTransactionalEmail(database: DatabaseSync, workspaceId: string, key: string, input: Record<string, unknown>) {
  const templateId = field(input.templateId, "transactional template ID");
  const idempotencyKey = field(key, "Idempotency-Key", 200);
  if (!/^[\x21-\x7e]+$/.test(idempotencyKey)) throw new NativeMessagingError("Use visible ASCII for Idempotency-Key.");
  const userId = input.userId === undefined ? null : field(input.userId, "recipient user ID");
  const hasEmail = input.email !== undefined;
  if (Boolean(userId) === hasEmail) throw new NativeMessagingError("Choose one recipient user ID or email address.");
  const address = hasEmail ? email(input.email) : null;
  const pairs = Object.entries(object(input.variables)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (pairs.length > 30 || pairs.some(([name, value]) => !/^[A-Za-z0-9_]{1,50}$/.test(name) || !(typeof value === "string" && value.length <= 2000 || typeof value === "number" && Number.isSafeInteger(value)))) {
    throw new NativeMessagingError("Use valid template variable names and string or safe integer values.");
  }
  if (input.variables !== undefined && (!input.variables || typeof input.variables !== "object" || Array.isArray(input.variables))) {
    throw new NativeMessagingError("Provide template variables as an object.");
  }
  const variables = Object.fromEntries(pairs);
  const fingerprint = digest(JSON.stringify([templateId, userId, address, variables]));
  migrate(database);
  return atomic(database, () => {
    const previous = database.prepare("SELECT * FROM transactional_email_jobs WHERE workspace_id=? AND idempotency_key=?").get(workspaceId, idempotencyKey) as JobRow | undefined;
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new NativeMessagingError("This idempotency key was used for a different request.", 409);
      return { ...jobStatus(previous), duplicate: true };
    }
    const apiKey = config(workspaceId).apiKey;
    if (process.env.MESSAGE_DELIVERY_ENABLED !== "true" || typeof apiKey !== "string" || !apiKey) {
      throw new NativeMessagingError("Transactional email delivery is unavailable.", 503);
    }
    const template = database.prepare("SELECT * FROM transactional_email_templates WHERE workspace_id=? AND id=? AND approved=1").get(workspaceId, templateId) as TemplateRow | undefined;
    if (!template) throw new NativeMessagingError("Choose an approved transactional template.", 409);
    if (JSON.stringify(pairs.map(([name]) => name)) !== template.variables_json) throw new NativeMessagingError("Provide exactly the approved template variables.");
    const profile = userId ? getUser(userId) : workspacePreviewUser(workspaceId, address!);
    if (userId && (!profile || String(profile.attributes.workspaceId ?? profile.attributes.workspace_id ?? "local") !== workspaceId)) {
      throw new NativeMessagingError("The requested recipient is unavailable in this workspace.", 404);
    }
    const resolved = userId ? email(profile?.email) : address!;
    const matchedUserId = profile?.email.trim().toLowerCase() === resolved ? profile.id : null;
    const now = Date.now(), suppressed = !recipientAllowed(database, workspaceId, resolved, matchedUserId);
    const row = database.prepare(`INSERT INTO transactional_email_jobs
      (id,workspace_id,idempotency_key,fingerprint,template_id,template_revision,user_id,recipient,provider_template_id,sender,
       variables_json,status,created_at,updated_at,due_at,deadline)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`)
      .get(randomUUID(), workspaceId, idempotencyKey, fingerprint, templateId, template.revision, matchedUserId, resolved,
        template.provider_template_id, template.sender, suppressed ? "{}" : JSON.stringify(variables), suppressed ? "suppressed" : "queued",
        now, now, now, now + 23 * 3600_000) as JobRow;
    return { ...jobStatus(row), duplicate: false };
  });
}

const eventRanks: Record<string, number> = { accepted: 0, sent: 1, delivery_delayed: 2, failed: 3, delivered: 4, opened: 5, clicked: 6, bounced: 7, complained: 8, suppressed: 9 };

function settleProviderEvents(database: DatabaseSync, workspaceId: string, providerId: string) {
  const job = database.prepare("SELECT * FROM transactional_email_jobs WHERE workspace_id=? AND provider_id=?").get(workspaceId, providerId) as JobRow | undefined;
  if (!job) return;
  const events = database.prepare("SELECT status,created_at FROM transactional_email_events WHERE workspace_id=? AND provider_id=? ORDER BY created_at").all(workspaceId, providerId) as Array<{ status: string; created_at: number }>;
  let current = job.status;
  for (const event of events) {
    if (eventRanks[event.status] > eventRanks[current]) current = event.status;
  }
  if (current === job.status) return;
  if (["bounced", "complained", "suppressed"].includes(current)) saveSuppression(database, workspaceId, job.recipient, current);
  database.prepare("UPDATE transactional_email_jobs SET status=?,updated_at=? WHERE id=?").run(current, Date.now(), job.id);
}

function finish(database: DatabaseSync, row: JobRow, status: string, now: number, failure: string | null = null, providerId: string | null = null) {
  atomic(database, () => {
    const result = database.prepare("UPDATE transactional_email_jobs SET status=?,updated_at=?,provider_id=?,failure=?,lease=NULL,variables_json='{}' WHERE id=? AND lease=?")
      .run(status, now, providerId, failure, row.id, row.lease);
    if (result.changes && providerId) settleProviderEvents(database, row.workspace_id, providerId);
  });
}

export async function processTransactionalEmails({ limit = 10, now = Date.now() }: { limit?: number; now?: number } = {}) {
  if (process.env.MESSAGE_DELIVERY_ENABLED !== "true" || !process.env.BRAZE_TRANSACTIONAL_EMAIL) return 0;
  const database = predictiveDatabase();
  migrate(database);
  database.prepare(`UPDATE transactional_email_jobs SET status='failed',failure='The provider retry window expired.',updated_at=?,lease=NULL,variables_json='{}'
    WHERE status IN ('queued','sending') AND deadline<=? AND due_at<=?`).run(now, now, now);
  const lease = randomUUID();
  const jobs = database.prepare(`UPDATE transactional_email_jobs SET status='sending',lease=?,due_at=?,updated_at=?,attempts=attempts+1
    WHERE id IN (SELECT id FROM transactional_email_jobs WHERE status IN ('queued','sending') AND due_at<=? AND deadline>? ORDER BY due_at LIMIT ?)
    RETURNING *`).all(lease, now + 90_000 + Math.min(50, Math.max(1, limit)) * 20_000, now, now, now, Math.min(50, Math.max(1, limit))) as JobRow[];
  for (const job of jobs) {
    try {
      const providerKey = config(job.workspace_id).apiKey;
      const active = database.prepare("SELECT 1 FROM transactional_email_templates WHERE workspace_id=? AND id=? AND revision=? AND approved=1")
        .get(job.workspace_id, job.template_id, job.template_revision);
      if (!active) { finish(database, job, "failed", now, "Template approval changed before dispatch."); continue; }
      if (!recipientAllowed(database, job.workspace_id, job.recipient, job.user_id)) { finish(database, job, "suppressed", now); continue; }
      if (typeof providerKey !== "string" || !providerKey || !senderAllowed(job.workspace_id, job.sender)) {
        finish(database, job, "failed", now, "The workspace sender configuration is unavailable.");
        continue;
      }
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${providerKey}`, "Content-Type": "application/json", "Idempotency-Key": `transactional/${job.id}` },
        body: JSON.stringify({ from: job.sender, to: [job.recipient], template: { id: job.provider_template_id, variables: JSON.parse(job.variables_json) } }),
        redirect: "error", signal: AbortSignal.timeout(20_000),
      });
      const payload = object(await response.json().catch(() => ({})));
      if (response.ok && typeof payload.id === "string" && payload.id) { finish(database, job, "accepted", now, null, payload.id); continue; }
      if (!response.ok && response.status !== 429 && response.status !== 409 && response.status < 500) {
        finish(database, job, "failed", now, `Resend rejected the request (HTTP ${response.status}).`);
        continue;
      }
    } catch {
      // The same provider idempotency key protects a retry after an ambiguous failure.
    }
    const due = now + Math.min(3600_000, 10_000 * 2 ** Math.min(job.attempts, 8));
    database.prepare("UPDATE transactional_email_jobs SET status='queued',due_at=?,updated_at=?,lease=NULL,failure=? WHERE id=? AND lease=?")
      .run(Math.min(job.deadline, due), now, "Provider acceptance is pending retry.", job.id, lease);
  }
  return jobs.length;
}

export function receiveResendWebhook(database: DatabaseSync, workspaceId: string, headers: Headers, raw: Uint8Array, now = Date.now()) {
  const secret = config(workspaceId).webhookSecret;
  if (typeof secret !== "string" || !secret.startsWith("whsec_")) throw new NativeMessagingError("This webhook is unavailable.", 404);
  const id = headers.get("svix-id") ?? "", stamp = headers.get("svix-timestamp") ?? "";
  const signature = headers.get("svix-signature") ?? "";
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id) || !/^\d{1,12}$/.test(stamp) || Math.abs(now / 1000 - Number(stamp)) > 300) {
    throw new NativeMessagingError("Invalid webhook signature.", 401);
  }
  const mac = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${stamp}.`).update(raw).digest("base64");
  if (!signature.split(" ").some(part => part.startsWith("v1,") && safeEqual(part.slice(3), mac))) throw new NativeMessagingError("Invalid webhook signature.", 401);
  const payload = object(JSON.parse(Buffer.from(raw).toString("utf8"))), data = object(payload.data);
  const type = typeof payload.type === "string" && payload.type.startsWith("email.") ? payload.type.slice(6) : "";
  const timestamp = Date.parse(String(payload.created_at ?? ""));
  const providerId = data.email_id;
  if (!Object.hasOwn(eventRanks, type) || type === "accepted" || typeof providerId !== "string" || !providerId || providerId.length > 200 || !Number.isFinite(timestamp)) return { recorded: false };
  migrate(database);
  return atomic(database, () => {
    const insert = database.prepare("INSERT OR IGNORE INTO transactional_email_events VALUES(?,?,?,?,?)").run(workspaceId, id, providerId, type, timestamp);
    if (insert.changes) settleProviderEvents(database, workspaceId, providerId);
    return { recorded: Boolean(insert.changes) };
  });
}
