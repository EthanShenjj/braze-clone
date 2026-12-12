import "server-only";
import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { accountName, asObject, DataPlatformError, simpleName } from "./model";

export type WarehouseProfile = "source" | "query" | "pii" | "share";
export type WarehouseResult = { columns: { name: string; type: string }[]; rows: (string | null)[][] };
export type Warehouse = {
  execute(statement: string, bindings?: string[], maxRows?: number): Promise<WarehouseResult>;
  identity?: string;
  namespace?: { database: string; schema: string };
  shareAccounts?: string[];
};

export function platformEnvironment(variable: string, workspaceId: string) {
  try {
    const map = asObject(JSON.parse(process.env[variable] ?? "{}"));
    return Object.hasOwn(map, workspaceId) ? asObject(map[workspaceId]) : undefined;
  } catch {
    throw new DataPlatformError("The server workspace connection configuration is invalid.", 503);
  }
}

function credential(value: unknown, prefix: string) {
  if (typeof value !== "string" || !value.startsWith(prefix) || !/^[A-Z0-9_]{1,100}$/.test(value.slice(prefix.length))) return undefined;
  return process.env[value];
}

function configuration(workspaceId: string, profile: WarehouseProfile) {
  const workspace = platformEnvironment("BRAZE_DATA_SNOWFLAKE", workspaceId);
  if (!workspace?.[profile]) throw new DataPlatformError(`Configure the Snowflake ${profile} connection for this workspace on the server.`, 503);
  try {
    const input = asObject(workspace[profile]);
    const account = String(input.account ?? "");
    if (!/^[a-z0-9][a-z0-9-]{1,150}(?:\.[a-z0-9][a-z0-9-]{0,30}){0,4}$/i.test(account)) throw new Error();
    const jwtAccount = input.jwtAccount === undefined ? account.split(".")[0] : String(input.jwtAccount);
    if (!/^[A-Z0-9][A-Z0-9-]{1,150}$/i.test(jwtAccount)) throw new Error();
    const user = simpleName(input.user);
    const secret = credential(input.privateKeyEnv, "BRAZE_DATA_SNOWFLAKE_KEY_");
    const passphrase = input.passphraseEnv === undefined ? undefined : credential(input.passphraseEnv, "BRAZE_DATA_SNOWFLAKE_PASSPHRASE_");
    if (!secret || input.passphraseEnv && !passphrase) throw new Error();
    const key = createPrivateKey({ key: secret.replaceAll("\\n", "\n"), passphrase });
    if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error();
    const role = simpleName(input.role);
    if (["ACCOUNTADMIN", "SYSADMIN", "SECURITYADMIN", "USERADMIN", "ORGADMIN", "PUBLIC"].includes(role)) throw new Error();
    for (const [other, value] of Object.entries(workspace)) {
      if (other === profile || !["source", "query", "pii", "share"].includes(other) || !value || typeof value !== "object") continue;
      const peer = value as Record<string, unknown>;
      if (String(peer.account).toUpperCase() === account.toUpperCase() &&
        (String(peer.user).toUpperCase() === user || String(peer.role).toUpperCase() === role)) throw new Error();
    }
    const warehouse = simpleName(input.warehouse), database = simpleName(input.database), schema = simpleName(input.schema);
    const shareAccounts = profile === "share" && Array.isArray(input.accounts) ? input.accounts.map(accountName) : [];
    return { account, jwtAccount, user, key, role, warehouse, database, schema, shareAccounts };
  } catch {
    throw new DataPlatformError(`The Snowflake ${profile} connection is incomplete or invalid.`, 503);
  }
}

export function warehouseConfigured(workspaceId: string, profile: WarehouseProfile) {
  try { return Boolean(platformEnvironment("BRAZE_DATA_SNOWFLAKE", workspaceId)?.[profile]); } catch { return false; }
}

const responseByteLimit = 8 * 1024 * 1024;

async function boundedJson(response: Response, budget: { remaining: number }) {
  const reader = response.body?.getReader();
  if (!reader) throw new DataPlatformError("Snowflake returned an empty response.", 502);
  const chunks: Buffer[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    budget.remaining -= value.length;
    if (budget.remaining < 0) {
      void reader.cancel().catch(() => {});
      throw new DataPlatformError("Snowflake results exceed the byte limit. Return fewer columns or smaller values.", 413);
    }
    chunks.push(Buffer.from(value));
  }
  try { return asObject(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
  catch { throw new DataPlatformError("Snowflake returned an invalid response.", 502); }
}

export function snowflakeWarehouse(workspaceId: string, profile: WarehouseProfile, request: typeof fetch = fetch): Warehouse {
  const config = configuration(workspaceId, profile);
  const endpoint = new URL(`https://${config.account}.snowflakecomputing.com/api/v2/statements`);
  const subject = `${config.jwtAccount.toUpperCase()}.${config.user}`;
  const fingerprint = createHash("sha256").update(createPublicKey(config.key).export({ type: "spki", format: "der" })).digest("base64");
  function headers() {
    const issued = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(JSON.stringify({ iss: `${subject}.SHA256:${fingerprint}`, sub: subject, iat: issued, exp: issued + 300 })).toString("base64url");
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const unsigned = `${header}.${claims}`;
    return {
      Authorization: `Bearer ${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), config.key).toString("base64url")}`,
      "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "WorkspaceData/1.0",
    };
  }

  return {
    identity: `${endpoint.origin}/${config.database}/${config.schema}`,
    namespace: { database: config.database, schema: config.schema },
    shareAccounts: config.shareAccounts,
    async execute(statement, values = [], maxRows = 10000) {
      const abort = AbortSignal.timeout(28000);
      const budget = { remaining: responseByteLimit };
      const submit = new URL(endpoint);
      submit.searchParams.set("requestId", randomUUID());
      submit.searchParams.set("async", "true");

      async function call(url: URL, options: RequestInit = {}) {
        const response = await request(url, { ...options, headers: headers(), signal: abort, redirect: "error", cache: "no-store" });
        if (!response.ok) {
          void response.body?.cancel().catch(() => {});
          const status = response.status;
          throw new DataPlatformError(status === 401 || status === 403
            ? "Snowflake rejected the configured service credentials or role."
            : status === 422 ? "Snowflake rejected the statement. Check its syntax, columns, and role grants."
            : status === 429 ? "Snowflake is busy. Retry the operation."
            : "Snowflake could not complete the statement.", status === 429 ? 503 : status === 422 ? 400 : 502);
        }
        return { status: response.status, json: await boundedJson(response, budget) };
      }

      function handleUrl(handle: unknown) {
        if (typeof handle !== "string" || !/^[A-Z0-9-]{1,128}$/i.test(handle)) throw new DataPlatformError("Snowflake returned an invalid statement handle.", 502);
        return new URL(`${endpoint.pathname}/${handle}`, endpoint);
      }

      try {
        let response = await call(submit, {
          method: "POST",
          body: JSON.stringify({
            statement, warehouse: config.warehouse, database: config.database, schema: config.schema, role: config.role, timeout: 20,
            parameters: {
              MULTI_STATEMENT_COUNT: "1", TIMEZONE: "UTC",
              DATE_OUTPUT_FORMAT: "YYYY-MM-DD",
              TIMESTAMP_NTZ_OUTPUT_FORMAT: 'YYYY-MM-DD"T"HH24:MI:SS.FF9"Z"',
              TIMESTAMP_LTZ_OUTPUT_FORMAT: 'YYYY-MM-DD"T"HH24:MI:SS.FF9TZH:TZM',
              TIMESTAMP_TZ_OUTPUT_FORMAT: 'YYYY-MM-DD"T"HH24:MI:SS.FF9TZH:TZM',
            },
            bindings: Object.fromEntries(values.map((value, index) => [String(index + 1), { type: "TEXT", value }])),
          }),
        });
        while ([202, 206].includes(response.status)) {
          const poll = handleUrl(response.json.statementHandle);
          await delay(400, undefined, { signal: abort });
          response = await call(poll);
        }
        const meta = asObject(response.json.resultSetMetaData);
        const columns = (Array.isArray(meta.rowType) ? meta.rowType : []).map(column => {
          const item = asObject(column);
          return { name: String(item.name ?? ""), type: String(item.type ?? "text") };
        });
        if (!columns.length || columns.length > 200 || columns.some(column => !column.name)) {
          throw new DataPlatformError("Snowflake must return between 1 and 200 named columns.", 502);
        }
        const expectedRows = Number(meta.numRows);
        if (!Number.isSafeInteger(expectedRows) || expectedRows < 0 || expectedRows > maxRows || response.json.code === "391908") {
          throw new DataPlatformError("Snowflake results exceed the configured row limit or are incomplete.", 413);
        }
        const rows: WarehouseResult["rows"] = [];

        function addRows(value: unknown) {
          if (!Array.isArray(value)) throw new DataPlatformError("Snowflake returned invalid result rows.", 502);
          for (const row of value) {
            if (!Array.isArray(row) || row.length !== columns.length ||
              row.some(cell => cell !== null && typeof cell !== "string") || rows.length >= maxRows) {
              throw new DataPlatformError("Snowflake returned an invalid or oversized result.", 502);
            }
            rows.push(row);
          }
        }

        addRows(response.json.data);
        const partitions = Array.isArray(meta.partitionInfo) ? meta.partitionInfo : [];
        if (partitions.length > 100 || partitions.reduce((bytes, item) => bytes + Number(item?.uncompressedSize || 0), 0) > responseByteLimit) {
          throw new DataPlatformError("Snowflake results exceed the byte limit.", 413);
        }
        for (let partition = 1; partition < partitions.length; partition++) {
          const url = handleUrl(response.json.statementHandle);
          url.searchParams.set("partition", String(partition));
          addRows((await call(url)).json.data);
        }
        if (rows.length !== expectedRows) throw new DataPlatformError("Snowflake returned an incomplete result.", 502);
        return { columns, rows };
      } catch (error) {
        if (error instanceof DataPlatformError && error.status !== 400) throw error;
        if (error instanceof DataPlatformError && error.message.startsWith("Snowflake rejected")) throw error;
        throw new DataPlatformError(abort.aborted ? "The Snowflake statement timed out." : "The Snowflake request could not be completed.", 502);
      }
    },
  };
}

export function resultRecords(result: WarehouseResult): Record<string, unknown>[] {
  const names = result.columns.map(column => column.name.toLowerCase());
  if (new Set(names).size !== names.length) throw new DataPlatformError("Alias the source columns so their names are unique.");
  return result.rows.map(row => Object.fromEntries(row.map((cell, index) => {
    const type = result.columns[index].type.toLowerCase();
    if (cell === null) return [names[index], null];
    if (type === "boolean") return [names[index], cell === "true"];
    if (["fixed", "real"].includes(type) && Number.isFinite(Number(cell)) && (Number.isSafeInteger(Number(cell)) || type === "real")) {
      return [names[index], Number(cell)];
    }
    if (["object", "array", "variant"].includes(type)) {
      try { return [names[index], JSON.parse(cell)]; }
      catch { throw new DataPlatformError("Snowflake returned invalid JSON in a source column."); }
    }
    return [names[index], cell];
  })));
}
