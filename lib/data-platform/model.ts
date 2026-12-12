export const dataPlatformKinds = ["ingestion", "connected", "currents", "sharing", "query", "extension"] as const;
export type DataPlatformKind = typeof dataPlatformKinds[number];

export type IngestionType = "profiles" | "events" | "purchases" | "catalog" | "deletions";
export type ShareDataset = "message_events" | "user_events";
export type Cursor = { updatedAt: string; id: string };
export type DataPlatformConfig =
  | { kind: "ingestion"; table: string; cursorColumn: string; idColumn: string; dataType: IngestionType; catalogId?: string; fields: Record<string, string> }
  | { kind: "connected"; mode: "membership" | "canvas"; table: string; cursorColumn: string; idColumn: string; canvasId?: string }
  | { kind: "currents"; events: string[]; since: string | null }
  | { kind: "sharing"; account: string; datasets: ShareDataset[] }
  | { kind: "query"; sql: string; pii: boolean }
  | { kind: "extension"; sql: string; mode: "full" | "incremental" };

export class DataPlatformError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function asObject(input: unknown, label = "Configuration"): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new DataPlatformError(`${label} must be an object.`);
  return input as Record<string, unknown>;
}

export function requiredText(value: unknown, label: string, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0")) {
    throw new DataPlatformError(`Enter ${label} with 1–${max} characters.`);
  }
  return value.trim();
}

export function workspaceKey(value: unknown) {
  const key = requiredText(value, "a workspace ID");
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(key)) throw new DataPlatformError("Invalid workspace ID.");
  return key;
}

export function platformKind(value: string): DataPlatformKind {
  if (!(dataPlatformKinds as readonly string[]).includes(value)) throw new DataPlatformError("Data workspace not found.", 404);
  return value as DataPlatformKind;
}

export function simpleName(value: unknown, label = "a Snowflake identifier") {
  const identifier = requiredText(value, label, 128);
  if (!/^[A-Z_][A-Z0-9_$]*$/i.test(identifier)) throw new DataPlatformError(`Use an unquoted Snowflake identifier for ${label}.`);
  return identifier.toUpperCase();
}

export function tableName(value: unknown) {
  const parts = requiredText(value, "a Snowflake table or view", 390).split(".");
  if (parts.length !== 3) throw new DataPlatformError("Enter a fully qualified Snowflake table or view in DATABASE.SCHEMA.NAME format.");
  return parts.map(part => simpleName(part)).join(".");
}

export function accountName(value: unknown) {
  const account = requiredText(value, "a Snowflake recipient account", 255);
  if (!/^[a-z][a-z0-9_]{0,126}\.[a-z][a-z0-9_]{0,126}$/i.test(account)) {
    throw new DataPlatformError("Use a Snowflake recipient account in ORGANIZATION.ACCOUNT format.");
  }
  return account.toUpperCase();
}

export function isoTime(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || !Number.isFinite(Date.parse(value))) throw new DataPlatformError("Enter a valid timestamp with a time zone.");
  return new Date(value).toISOString();
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) throw new DataPlatformError(`Choose ${label}.`);
  return value as T;
}

export function frequency(value: unknown, kind: DataPlatformKind) {
  const minutes = value ?? 0;
  if (typeof minutes !== "number" || ![0, 15, 60, 1440].includes(minutes) || (kind === "query" && minutes !== 0)) {
    throw new DataPlatformError("Choose on demand, every 15 minutes, hourly, or daily.");
  }
  return minutes;
}

export function readOnlyStatement(value: unknown, limit: number) {
  const sql = requiredText(value, "a Snowflake SELECT statement", 20000);
  // Only parse tokens outside strings/comments. The subquery grammar and connector's restricted role also enforce read-only execution.
  const tokens: string[] = [];
  for (let index = 0; index < sql.length;) {
    const tail = sql.slice(index);
    const skipped = /^(?:\s+|--[^\r\n]*|\/\*[\s\S]*?\*\/|\$\$[\s\S]*?\$\$|'(?:''|\\[\s\S]|[^'\\])*')/.exec(tail);
    if (skipped) { index += skipped[0].length; continue; }
    const quoted = /^"(?:[^"]|"")*"/.exec(tail)?.[0];
    if (quoted) {
      tokens.push(quoted.slice(1, -1).replaceAll('""', '"').toUpperCase());
      index += quoted.length;
      continue;
    }
    const word = /^[A-Z_][A-Z0-9_$]*/i.exec(tail)?.[0];
    if (word) {
      tokens.push(word.toUpperCase());
      index += word.length;
      continue;
    }
    if (/[;'"`$@]/.test(sql[index]) || tail.startsWith("/*")) throw new DataPlatformError("Use one SELECT statement without a terminator or stage reference.");
    index += 1;
  }
  if (!["SELECT", "WITH"].includes(tokens[0]) || tokens.some(token => token.startsWith("SYSTEM$") ||
    ["RESULT_SCAN", "GET_PRESIGNED_URL", "GET_STAGE_LOCATION", "GET_DDL", "DIRECTORY", "TO_QUERY", "NEXTVAL", "GETNEXTVAL"].includes(token))) {
    throw new DataPlatformError("Only read-only Snowflake SELECT statements are supported.");
  }
  return { sql, statement: `SELECT * FROM (\n${sql}\n) AS WORKSPACE_QUERY LIMIT ${limit}` };
}

export function platformConfig(kind: DataPlatformKind, input: unknown): DataPlatformConfig {
  const data = asObject(input);
  if (kind === "ingestion" || kind === "connected") {
    const table = tableName(data.table);
    const cursorColumn = simpleName(data.cursorColumn ?? "UPDATED_AT", "the update timestamp column");
    const idColumn = simpleName(data.idColumn ?? "SOURCE_ID", "the stable ID column");
    if (cursorColumn === idColumn) throw new DataPlatformError("Choose distinct timestamp and stable ID columns.");
    if (kind === "ingestion") {
      const dataType = enumValue(data.dataType, ["profiles", "events", "purchases", "catalog", "deletions"], "a data type");
      const mapping = Object.entries(asObject(data.fields ?? {}, "Column mapping"));
      if (mapping.length > 50) throw new DataPlatformError("Map at most 50 columns.");
      const fields = Object.fromEntries(mapping.map(([target, source]) => {
        if (!/^[a-z][a-z0-9_]{0,79}$/.test(target) || ["constructor", "prototype", "workspace_id"].includes(target)) {
          throw new DataPlatformError("Use lowercase field names containing letters, digits, and underscores.");
        }
        return [target, simpleName(source, "a source column")];
      }));
      const catalogId = dataType === "catalog" ? requiredText(data.catalogId, "a catalog ID") : undefined;
      return { kind, table, cursorColumn, idColumn, dataType, catalogId, fields };
    }
    const mode = enumValue(data.mode, ["membership", "canvas"], "a Connected Source use");
    return { kind, mode, table, cursorColumn, idColumn, canvasId: mode === "canvas" ? requiredText(data.canvasId, "a Canvas ID") : undefined };
  }
  if (kind === "currents") {
    if (!Array.isArray(data.events) || data.events.length > 50) throw new DataPlatformError("Choose up to 50 event types.");
    const events = [...new Set(data.events.map(event => requiredText(event, "an event type", 100)))];
    return { kind, events, since: data.since ? isoTime(data.since) : null };
  }
  if (kind === "sharing") {
    if (!Array.isArray(data.datasets) || !data.datasets.length || data.datasets.length > 2) throw new DataPlatformError("Choose one or both published datasets.");
    const datasets = [...new Set(data.datasets.map(dataset => enumValue(dataset, ["message_events", "user_events"] as const, "a published dataset")))];
    return { kind, account: accountName(data.account), datasets };
  }
  const { sql } = readOnlyStatement(data.sql, 0);
  if (kind === "query") return { kind, sql, pii: data.pii === true };
  return { kind, sql, mode: enumValue(data.mode, ["full", "incremental"], "a membership refresh mode") };
}
