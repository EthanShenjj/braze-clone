import "server-only";
import { createHash } from "node:crypto";
import { applyProfileRows, getCanvas, getResource, removeCatalogItem, trackProfileEvent, triggerCanvas, upsertCatalogItem } from "../braze-store";
import { asObject, DataPlatformError, readOnlyStatement, requiredText, type Cursor, type DataPlatformConfig } from "./model";
import { resultRecords, type Warehouse } from "./snowflake";
import { assertLease, dataDatabase, type DataJob } from "./store";

const pageSize = 100;
const membershipLimit = 20000;
type SourceConfig = Extract<DataPlatformConfig, { kind: "ingestion" | "connected" }>;
type ExtensionConfig = Extract<DataPlatformConfig, { kind: "extension" }>;
const format = `'YYYY-MM-DD"T"HH24:MI:SS.FF9"Z"'`;

function scopeOf(alias: string) {
  return `COALESCE(json_extract(${alias}.attributes_json,'$.workspaceId'), json_extract(${alias}.attributes_json,'$.workspace_id'), 'local')`;
}

export function localUserExists(workspace: string, userId: string) {
  return Boolean(dataDatabase().prepare(`SELECT 1 FROM users u WHERE id=? AND ${scopeOf("u")}=?`).get(userId, workspace));
}

function externalId(value: unknown, label = "an external user ID") {
  if (typeof value !== "string" || !value || value.trim() !== value || value.length > 220 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new DataPlatformError(`Source rows require ${label} with 1–220 characters and no surrounding spaces.`);
  }
  return value;
}

function preciseTimestamp(value: unknown) {
  const match = typeof value === "string" ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{9})Z$/.exec(value) : null;
  if (!match || !Number.isFinite(Date.parse(String(value)))) throw new DataPlatformError("The cursor requires a valid UTC update timestamp.");
  return String(value);
}

function compareCursor(left: Cursor, right: Cursor) {
  return left.updatedAt === right.updatedAt ? Buffer.compare(Buffer.from(left.id), Buffer.from(right.id)) : left.updatedAt < right.updatedAt ? -1 : 1;
}

function extractCursor(record: Record<string, unknown>) {
  return { updatedAt: preciseTimestamp(record.cursor_time), id: externalId(record.cursor_id, "a stable row ID") };
}

function sourceRows(records: Record<string, unknown>[], previous: Cursor | null): Array<Record<string, unknown> & { cursor: Cursor }> {
  return records.map(record => {
    const cursor = extractCursor(record);
    if (previous && compareCursor(cursor, previous) <= 0) {
      throw new DataPlatformError("The source returned duplicate or out-of-order cursor keys. Use a unique stable ID for rows with the same update timestamp.");
    }
    previous = cursor;
    return { ...record, cursor };
  });
}

function keysetQuery(table: string, cursorColumn: string, idColumn: string, payload: string, cursor: Cursor | null, at: string, limit: number) {
  const time = `src.${cursorColumn}::TIMESTAMP_NTZ`, id = `COLLATE(src.${idColumn}::VARCHAR, 'utf8')`;
  const parseTime = `TO_TIMESTAMP_NTZ(?, ${format})`;
  const timeCutoff = new Date(Date.parse(at) - 120000).toISOString().replace(/Z$/, "000000Z");
  const after = cursor ? ` AND (${time} > ${parseTime} OR (${time} = ${parseTime} AND ${id} > COLLATE(?, 'utf8')))` : "";
  return {
    sql: `SELECT TO_CHAR(${time}, ${format}) AS cursor_time, src.${idColumn}::VARCHAR AS cursor_id, ${payload}
      FROM ${table} src WHERE ${time} <= ${parseTime}${after}
      ORDER BY ${time}, ${id} LIMIT ${limit}`,
    bindings: cursor ? [timeCutoff, cursor.updatedAt, cursor.updatedAt, cursor.id] : [timeCutoff],
  };
}

function cursorFrom(job: DataJob) {
  return job.cursor ? JSON.parse(job.cursor) as Cursor : null;
}

export async function checkSource(warehouse: Warehouse, config: SourceConfig) {
  if (config.kind === "connected" && config.mode === "membership") {
    await warehouse.execute(`SELECT EXTERNAL_ID FROM ${config.table} LIMIT 1`, [], 1);
    return;
  }
  const mapping = config.kind === "ingestion" ? Object.values(config.fields) : [];
  const additional = config.kind === "connected" ? ["EXTERNAL_ID", "EVENT_CONTEXT"] : mapping;
  await warehouse.execute(`SELECT ${[...new Set([config.cursorColumn, config.idColumn, ...additional])].join(", ")} FROM ${config.table} LIMIT 1`, [], 1);
  const malformed = await warehouse.execute(`SELECT 1 FROM ${config.table}
    WHERE ${config.cursorColumn} IS NULL OR ${config.idColumn} IS NULL
    OR LENGTH(${config.idColumn}::VARCHAR) NOT BETWEEN 1 AND 220 LIMIT 1`, [], 1);
  if (malformed.rows.length) throw new DataPlatformError("Every source row needs a non-null updated timestamp and a stable row ID.");
}

export type PreparedBatch = {
  rows: number;
  cursor?: string | null;
  more?: boolean;
  membershipReady?: boolean;
  shareState?: DataJob["share_state"];
  commit?: () => number | void;
};

function mapSource(config: Extract<DataPlatformConfig, { kind: "ingestion" }>, raw: unknown) {
  const entries = Object.entries(asObject(raw, "Warehouse source row")).map(([key, value]) => [key.toLowerCase(), value] as const);
  const source = Object.fromEntries(entries);
  if (Object.keys(config.fields).length) return Object.fromEntries(Object.entries(config.fields).map(([key, column]) => {
    const name = column.toLowerCase();
    if (!Object.hasOwn(source, name)) throw new DataPlatformError("A mapped source column is absent. Check the saved column mapping.");
    return [key, source[name]];
  }));
  const reserved = new Set([config.cursorColumn.toLowerCase(), config.idColumn.toLowerCase()]);
  const nativeFields = new Set(["external_id", "item_id", "created_at", "event_time"]);
  return Object.fromEntries(entries.filter(([key]) => !reserved.has(key) || nativeFields.has(key)));
}

function jsonField(value: unknown, label: string) {
  return value === null || value === undefined ? {} : asObject(value, label);
}

function safeProfile(row: Record<string, unknown>, id: string) {
  const { attributes, workspace_id: _scope, workspaceid: _scope2, id: _id, external_id: _externalId, ...rest } = row;
  const custom = jsonField(attributes, "Attributes");
  const forbidden = ["workspaceId", "workspace_id", "pending_deletion", "__proto__", "constructor", "prototype"];
  if (forbidden.some(key => Object.hasOwn(custom, key)) || Object.hasOwn(rest, "pending_deletion")) {
    throw new DataPlatformError("Profile attributes contain a reserved key.");
  }
  return { ...rest, external_id: id, attributes: custom };
}

function eventTime(value: unknown) {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new DataPlatformError("The event time must be a valid timestamp.");
  return new Date(value).toISOString();
}

function applyIngestion(job: DataJob, config: Extract<DataPlatformConfig, { kind: "ingestion" }>, sourceIdentity: string,
  input: Array<{ id: string; row: Record<string, unknown> }>) {
  const db = dataDatabase(), workspace = job.workspace_id;
  const seen = db.prepare("INSERT OR IGNORE INTO workspace_data_import_ids VALUES (?,?,?)");
  if (config.dataType === "catalog") {
    const catalog = getResource(config.catalogId!);
    if (!catalog || catalog.type !== "catalogs" || String(catalog.data.workspaceId ?? "local") !== workspace) {
      throw new DataPlatformError("Choose a catalog in this workspace.");
    }
    for (const { id, row } of input) {
      const itemId = externalId(row.item_id ?? id, "a catalog item ID");
      if (row.deleted === true) removeCatalogItem(catalog.id, itemId);
      else upsertCatalogItem(catalog.id, {
        id: itemId, name: requiredText(row.name ?? itemId, "a catalog item name", 200), fields: jsonField(row.fields, "Catalog fields"),
      });
    }
    return input.length;
  }
  if (config.dataType === "profiles") {
    const profiles = input.map(({ row }) => safeProfile(row, externalId(row.external_id)));
    // Deactivation records keep warehouse upserts from re-enabling an existing or future profile.
    const suppressed = db.prepare("SELECT 1 FROM workspace_data_deactivations WHERE workspace_id=? AND user_id=?");
    const eligible = profiles.filter(({ external_id }) => !suppressed.get(workspace, external_id));
    return eligible.length ? applyProfileRows(eligible, workspace).processed : 0;
  }
  if (config.dataType === "deletions") {
    const mark = db.prepare("INSERT OR IGNORE INTO workspace_data_deactivations VALUES (?,?)");
    const deactivate = db.prepare(`UPDATE users AS u SET reachable=0,
      attributes_json=json_set(attributes_json,'$.pending_deletion',json('true')) WHERE id=? AND ${scopeOf("u")}=?`);
    for (const { row } of input) {
      const userId = externalId(row.external_id);
      mark.run(workspace, userId);
      deactivate.run(userId, workspace);
    }
    return input.length;
  }

  const sourceKey = "ingest:" + createHash("sha256").update(JSON.stringify([sourceIdentity, config.table, config.idColumn, config.dataType])).digest("hex");
  let inserted = 0;
  for (const { id, row } of input) {
    if (!seen.run(workspace, sourceKey, id).changes) continue;
    const userId = externalId(row.external_id);
    if (!localUserExists(workspace, userId)) throw new DataPlatformError("An event refers to an unknown workspace user. Sync profiles first.");
    const base = {
      userId, name: requiredText(row.name ?? (config.dataType === "purchases" ? "purchase" : undefined), "an event name", 200),
      createdAt: eventTime(row.event_time ?? row.created_at),
      properties: jsonField(row.properties, "Event properties"),
    };
    if (config.dataType === "purchases") {
      if (row.price === null || row.price === undefined) throw new DataPlatformError("Purchases require a price.");
      trackProfileEvent({
        ...base, source: "purchase", productId: requiredText(row.product_id, "a product ID"),
        price: Number(row.price), quantity: Number(row.quantity ?? 1), currency: String(row.currency ?? "USD").toUpperCase(),
      });
    } else trackProfileEvent({ ...base, source: "custom" });
    inserted++;
  }
  return inserted;
}

function scopedCanvas(config: Extract<DataPlatformConfig, { kind: "connected" }>, workspace: string) {
  const canvas = getCanvas(config.canvasId!);
  if (!canvas || String(canvas.workspaceId ?? "local") !== workspace || canvas.status !== "Active" || canvas.wizard.entry.type !== "api") {
    throw new DataPlatformError("Choose an active API-triggered Canvas from this workspace.");
  }
  return canvas;
}

function applyCanvasEvents(job: DataJob, config: Extract<DataPlatformConfig, { kind: "connected" }>, sourceIdentity: string,
  input: Array<{ id: string; at: string; row: Record<string, unknown> }>) {
  const canvas = scopedCanvas(config, job.workspace_id);
  const seen = dataDatabase().prepare("INSERT OR IGNORE INTO workspace_data_import_ids VALUES (?,?,?)");
  let entered = 0;
  for (const event of input) {
    if (!seen.run(job.workspace_id, job.id, event.id).changes) continue;
    const userId = externalId(event.row.external_id);
    if (!localUserExists(job.workspace_id, userId)) throw new DataPlatformError("A Connected Source event refers to a user outside this workspace or a profile that has yet to be imported.");
    const reference = { sourceId: job.id, eventId: event.id };
    const request = "warehouse_" + createHash("sha256").update(JSON.stringify([job.workspace_id, canvas.id, sourceIdentity, config.table, config.idColumn, event.id])).digest("hex");
    entered += triggerCanvas(canvas.id, [userId], { warehouseEventRef: reference }, request, event.at).entered;
  }
  return entered;
}

type Membership = { id: string; active: boolean };

function compareMembership(job: DataJob, changes: Membership[], replace: boolean, more: boolean) {
  const db = dataDatabase();
  const unique = [...new Map(changes.map(change => [change.id, change])).values()];
  const difference = db.prepare(`
    WITH incoming AS (
      SELECT json_extract(value,'$.id') AS user_id, json_extract(value,'$.active') AS active FROM json_each(?)
    )
    SELECT
      (SELECT count(*) FROM workspace_data_members WHERE workspace_id=? AND config_id=?) AS current,
      count(CASE WHEN incoming.active=1 AND m.user_id IS NULL THEN 1 END) AS added,
      count(CASE WHEN incoming.active=0 AND m.user_id IS NOT NULL THEN 1 END) AS removed,
      count(CASE WHEN incoming.active=1 AND m.user_id IS NOT NULL THEN 1 END) AS retained
    FROM incoming
    LEFT JOIN workspace_data_members m ON m.workspace_id=? AND m.config_id=? AND m.user_id=incoming.user_id
  `).get(JSON.stringify(unique), job.workspace_id, job.id, job.workspace_id, job.id) as
    {current:number;added:number;removed:number;retained:number};
  const { current, added }=difference;
  const removed=replace ? more ? null : current-difference.retained : difference.removed;
  return { current, added, removed, projected: more ? null : current+added-(removed??0), rows:changes.length, more };
}

function membershipBatch(job: DataJob, members: Array<{ id: string; active: boolean }>, replace: boolean): PreparedBatch {
  return {
    rows: members.length, membershipReady: true,
    commit() {
      const db = dataDatabase();
      assertLease(db, job);
      if (replace) db.prepare("DELETE FROM workspace_data_members WHERE workspace_id=? AND config_id=?").run(job.workspace_id, job.id);
      const insert = db.prepare("INSERT OR IGNORE INTO workspace_data_members VALUES (?,?,?)");
      const remove = db.prepare("DELETE FROM workspace_data_members WHERE workspace_id=? AND config_id=? AND user_id=?");
      for (const { id, active } of members) (active ? insert : remove).run(job.workspace_id, job.id, id);
    },
  };
}

function membershipResult(job: DataJob, rows: Record<string, unknown>[]) {
  if (rows.length > membershipLimit) throw new DataPlatformError("The membership exceeds 20,000 source rows. Narrow the warehouse query.", 413);
  return membershipBatch(job, rows.map(row => ({ id: externalId(row.external_id), active: row.is_member !== false })), true);
}

export async function prepareSource(job: DataJob, config: SourceConfig, warehouse: Warehouse, at: string): Promise<PreparedBatch> {
  if (config.kind === "connected" && config.mode === "membership") {
    const result = await warehouse.execute(`SELECT DISTINCT EXTERNAL_ID::VARCHAR AS EXTERNAL_ID FROM ${config.table} LIMIT ${membershipLimit + 1}`, [], membershipLimit + 1);
    return membershipResult(job, resultRecords(result));
  }
  if (config.kind === "connected") scopedCanvas(config, job.workspace_id);
  // Project only the connected event fields. Ingestion supports native row columns and a configurable projection.
  const payload = config.kind === "connected"
    ? "OBJECT_CONSTRUCT_KEEP_NULL('external_id', src.EXTERNAL_ID) AS source_row"
    : "OBJECT_CONSTRUCT_KEEP_NULL(src.*) AS source_row";
  const cursor = cursorFrom(job);
  const query = keysetQuery(config.table, config.cursorColumn, config.idColumn, payload, cursor, at, pageSize + 1);
  const records = sourceRows(resultRecords(await warehouse.execute(query.sql, query.bindings, pageSize + 1)), cursor);
  const page = records.slice(0, pageSize);
  const input = page.map(row => ({
    id: row.cursor.id, at: row.cursor.updatedAt,
    row: config.kind === "ingestion" ? mapSource(config, row.source_row) : asObject(row.source_row),
  }));
  return {
    rows: input.length, more: records.length > pageSize,
    cursor: page.length ? JSON.stringify(page.at(-1)!.cursor) : job.cursor,
    commit: () => config.kind === "ingestion"
      ? applyIngestion(job, config, warehouse.identity ?? "", input) : applyCanvasEvents(job, config, warehouse.identity ?? "", input),
  };
}

async function readExtensionMembers(job: DataJob, config: ExtensionConfig, warehouse: Warehouse, at: string, preview = false) {
  const { sql } = readOnlyStatement(config.sql, membershipLimit + 1);
  const table = `(\n${sql}\n)`;
  if (config.mode === "full") {
    const result = await warehouse.execute(
      `SELECT DISTINCT EXTERNAL_ID::VARCHAR AS EXTERNAL_ID FROM ${table} LIMIT ${membershipLimit + 1}`, [], membershipLimit + 1,
    );
    const records = resultRecords(result);
    const batch = fullExtensionMembers(records, preview);
    return { ...batch, replace: true, cursor: null };
  }
  const cursor = cursorFrom(job);
  if (!cursor || job.request_action === "full") {
    const result = await warehouse.execute(`SELECT src.EXTERNAL_ID::VARCHAR AS EXTERNAL_ID, src.IS_MEMBER::BOOLEAN AS IS_MEMBER,
      TO_CHAR(src.UPDATED_AT::TIMESTAMP_NTZ, ${format}) AS cursor_time, src.SOURCE_ID::VARCHAR AS cursor_id
      FROM ${table} src
      WHERE src.UPDATED_AT::TIMESTAMP_NTZ <= TO_TIMESTAMP_NTZ(?, ${format})
      QUALIFY ROW_NUMBER() OVER (PARTITION BY src.EXTERNAL_ID::VARCHAR
        ORDER BY src.UPDATED_AT::TIMESTAMP_NTZ DESC, COLLATE(src.SOURCE_ID::VARCHAR, 'utf8') DESC)=1
      ORDER BY cursor_time, COLLATE(cursor_id, 'utf8') LIMIT ${membershipLimit + 1}`,
      [new Date(Date.parse(at) - 120000).toISOString().replace(/Z$/, "000000Z")], membershipLimit + 1);
    const records = sourceRows(resultRecords(result), null);
    for (const row of records) if (typeof row.is_member !== "boolean") throw new DataPlatformError("Incremental memberships require a non-null IS_MEMBER boolean.");
    return { ...fullExtensionMembers(records, preview), replace: true, cursor: records.length ? JSON.stringify(records.at(-1)!.cursor) : null };
  }
  const query = keysetQuery(table, "UPDATED_AT", "SOURCE_ID",
    "src.EXTERNAL_ID::VARCHAR AS EXTERNAL_ID, src.IS_MEMBER::BOOLEAN AS IS_MEMBER", cursor, at, pageSize + 1);
  const records = sourceRows(resultRecords(await warehouse.execute(query.sql, query.bindings, pageSize + 1)), cursor);
  const page = records.slice(0, pageSize);
  const members = page.map(row => {
    if (typeof row.is_member !== "boolean") throw new DataPlatformError("Incremental memberships require a non-null IS_MEMBER boolean.");
    return { id: externalId(row.external_id), active: row.is_member };
  });
  return {
    members, replace: false, more: records.length > pageSize,
    cursor: page.length ? JSON.stringify(page.at(-1)!.cursor) : job.cursor,
  };
}

function fullExtensionMembers(rows: Record<string, unknown>[], preview: boolean) {
  if (!preview && rows.length > membershipLimit) throw new DataPlatformError("The membership exceeds 20,000 source rows. Narrow the warehouse query.", 413);
  return {members:rows.slice(0,membershipLimit).map(row => ({ id: externalId(row.external_id), active: row.is_member !== false })),more:rows.length>membershipLimit};
}

export async function prepareExtension(job: DataJob, config: ExtensionConfig, warehouse: Warehouse, at: string): Promise<PreparedBatch> {
  const batch = await readExtensionMembers(job, config, warehouse, at);
  return { ...membershipBatch(job, batch.members, batch.replace), more: batch.more, cursor: batch.cursor };
}

export async function previewExtension(job: DataJob, config: ExtensionConfig, warehouse: Warehouse, at: string) {
  const batch = await readExtensionMembers(job, config, warehouse, at, true);
  return compareMembership(job, batch.members, batch.replace, batch.more);
}
