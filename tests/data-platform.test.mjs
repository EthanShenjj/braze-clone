import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test, { after } from "node:test";
import avro from "avsc";

await import("../scripts/register-runtime.mjs");
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  return next(specifier, context);
} });

const dir = mkdtempSync(join(tmpdir(), "workspace-data-test-"));
process.env.BRAZE_DATABASE_PATH = join(dir, "test.sqlite");
after(() => rmSync(dir, { recursive: true, force: true }));

const { applyProfileRows, createCanvas, getUser, launchCanvasGraph, listResources, trackProfileEvent } = await import("../lib/braze-store.ts");
const { warehouseMembershipOptions, warehouseMembershipSQL } = await import("../lib/data-platform/audience-membership.ts");
const { resolveWarehouseCanvasEvent } = await import("../lib/data-platform/canvas-context.ts");
const { defaultCanvasWizard } = await import("../lib/canvas-wizard-model.ts");
const { platformConfig, readOnlyStatement } = await import("../lib/data-platform/model.ts");
const { snowflakeWarehouse } = await import("../lib/data-platform/snowflake.ts");
const { dataDatabase, readJob } = await import("../lib/data-platform/store.ts");
const service = await import("../lib/data-platform/service.ts");
const { GET, POST } = await import("../app/api/data-platform/[kind]/route.ts");

const at = "2026-12-08T02:00:00.000Z";
const retryAt = "2026-12-08T02:03:00.000Z";
const sourceAt = "2026-12-08T01:30:00.123456789Z";
const result = (names, rows) => ({ columns: names.map(([name, type]) => ({ name, type })), rows });
const cfg = (workspace, kind, config, fields = {}) => service.savePlatform(workspace, platformConfig(kind, config),
  { name: kind, ...fields }, at);
const queue = (workspace, kind, job, action = "run", when = at) => service.queuePlatformAction(workspace, kind,
  { id: job.id, version: job.version, action }, when);
const pass = (workspaceId, connect, options = {}, upload) => service.processDataPlatformWork({ at, workspaceId, ...options }, { connect, ...(upload && { upload }) });

test("Snowflake SQL API uses a signed connection, binds values, polls and assembles every partition", async () => {
  const workspace = "rest-protocol";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.BRAZE_DATA_SNOWFLAKE_KEY_PROTOCOL_TEST = privateKey.export({ format: "pem", type: "pkcs8" });
  process.env.BRAZE_DATA_SNOWFLAKE = JSON.stringify({ [workspace]: { query: {
    account: "unit-sandbox", user: "query_user", warehouse: "test_wh", database: "test_db", schema: "test_schema",
    role: "test_query", privateKeyEnv: "BRAZE_DATA_SNOWFLAKE_KEY_PROTOCOL_TEST",
  } } });
  const calls = [];
  const request = async (url, init) => {
    calls.push({ url, init });
    const jwt = init.headers.Authorization.replace("Bearer ", "").split(".");
    assert.equal(verify("RSA-SHA256", Buffer.from(jwt.slice(0, 2).join(".")), publicKey, Buffer.from(jwt[2], "base64url")), true);
    assert.equal(JSON.parse(Buffer.from(jwt[1], "base64url")).sub, "UNIT-SANDBOX.QUERY_USER");
    assert.equal(url.origin, "https://unit-sandbox.snowflakecomputing.com");
    if (calls.length === 1) return Response.json({ statementHandle: "handle-1" }, { status: 202 });
    if (calls.length === 2) return Response.json({
      statementHandle: "handle-1", resultSetMetaData: { numRows: 3, rowType: [{ name: "ID", type: "text" }], partitionInfo: [{}, {}] },
      data: [["one"]],
    });
    return Response.json({ data: [["two"], ["three"]] });
  };
  try {
    const warehouse = snowflakeWarehouse(workspace, "query", request);
    const found = await warehouse.execute("SELECT ?", ["value"], 3);
    assert.deepEqual(found.rows, [["one"], ["two"], ["three"]]);
    const submitted = JSON.parse(calls[0].init.body);
    assert.equal(submitted.parameters.MULTI_STATEMENT_COUNT, "1");
    assert.equal(submitted.bindings["1"].value, "value");
    assert.equal(submitted.role, "TEST_QUERY");
    assert.equal(calls[2].url.searchParams.get("partition"), "1");
    assert.equal(calls[2].init.redirect, "error");
  } finally {
    delete process.env.BRAZE_DATA_SNOWFLAKE;
    delete process.env.BRAZE_DATA_SNOWFLAKE_KEY_PROTOCOL_TEST;
  }
});

test("CDI rolls back failed batches, retries tied source keys, and uses a single idempotent native event path", async () => {
  const workspace = "data-retry";
  applyProfileRows([{ external_id: "cdi_alice", country: "US" }], workspace);
  const job = cfg(workspace, "ingestion", { table: "db.schema.events", dataType: "events" });
  queue(workspace, "ingestion", job);
  const input = [
    [sourceAt, "event-1", JSON.stringify({ EXTERNAL_ID: "cdi_alice", NAME: "new-order" })],
    [sourceAt, "event-2", JSON.stringify({ EXTERNAL_ID: "cdi_bob", NAME: "renew" })],
  ];
  const statements = [];
  const warehouse = { execute: async (sql, binds) => {
    statements.push({ sql, binds });
    return result([["CURSOR_TIME", "text"], ["CURSOR_ID", "text"], ["SOURCE_ROW", "object"]], input);
  } };
  assert.equal((await pass(workspace, () => warehouse)).results[0].status, "Failed");
  assert.equal(readJob(workspace, "ingestion", job.id).cursor, null);
  assert.equal(listResources("user-events").filter(row => row.data.workspaceId === workspace).length, 0);
  applyProfileRows([{ external_id: "cdi_bob" }], workspace);
  assert.equal((await pass(workspace, () => warehouse, { at: retryAt })).results[0].rows, 2);
  assert.deepEqual(JSON.parse(readJob(workspace, "ingestion", job.id).cursor), { updatedAt: sourceAt, id: "event-2" });
  assert.equal(listResources("user-events").filter(row => row.data.workspaceId === workspace).length, 2);
  assert.match(statements[0].sql, /ORDER BY src.UPDATED_AT::TIMESTAMP_NTZ, COLLATE\(src.SOURCE_ID::VARCHAR, 'utf8'\)/);
  queue(workspace, "ingestion", readJob(workspace, "ingestion", job.id), "run", retryAt);
  input.splice(0, 2, ["2026-12-08T01:35:00.000000000Z", "event-2", JSON.stringify({ EXTERNAL_ID: "cdi_bob", NAME: "renew" })]);
  assert.equal((await pass(workspace, () => warehouse, { at: retryAt })).results[0].rows, 0);
  assert.deepEqual(statements.at(-1).binds.slice(1), [sourceAt, sourceAt, "event-2"]);
  assert.equal(listResources("user-events").filter(row => row.data.workspaceId === workspace).length, 2);
});

test("CDI deletion requests deactivate existing users without recreating them through later CDI upserts", async () => {
  const workspace = "data-deactivate";
  const userId = "cdi_tombstone";
  applyProfileRows([{ external_id: userId, country: "US" }], workspace);
  const source = result([["CURSOR_TIME", "text"], ["CURSOR_ID", "text"], ["SOURCE_ROW", "object"]],
    [[sourceAt, "mark", JSON.stringify({ EXTERNAL_ID: userId, COUNTRY: "CN" })]]);
  for (const dataType of ["deletions", "profiles"]) {
    queue(workspace, "ingestion", cfg(workspace, "ingestion", { table: "db.schema." + dataType, dataType }));
    await pass(workspace, () => ({ execute: async () => source }));
  }
  const user = getUser(userId);
  assert.equal(user.reachable, false);
  assert.equal(user.attributes.pending_deletion, true);
  assert.equal(user.country, "US");
});

test("connected memberships persist only IDs and SQL extensions publish scoped snapshots with incremental removals", async () => {
  const workspace = "data-members";
  applyProfileRows([{ external_id: "known_member" }], workspace);
  const connected = cfg(workspace, "connected", { table: "db.schema.audience", mode: "membership" });
  queue(workspace, "connected", connected);
  await pass(workspace, () => ({ execute: async () => result([["EXTERNAL_ID", "text"]], [["known_member"], ["unknown_member"]]) }));
  assert.equal(getUser("unknown_member"), null);
  const db = dataDatabase(), values = [];
  const membership = warehouseMembershipSQL(db, workspace, connected.id, values);
  assert.deepEqual(values, [workspace, connected.id]);
  assert.ok(db.prepare(`SELECT id FROM users u WHERE ${membership}`).get(...values));
  assert.equal(warehouseMembershipOptions(db, "some-other-workspace").length, 0);
  assert.throws(() => warehouseMembershipSQL(db, "some-other-workspace", connected.id, []), /workspace/);
  const extension = cfg(workspace, "extension", { sql: "SELECT * FROM db.schema.changes", mode: "incremental" }, { active: true, intervalMinutes: 15 });
  const fields = [["EXTERNAL_ID", "text"], ["IS_MEMBER", "boolean"], ["CURSOR_TIME", "text"], ["CURSOR_ID", "text"]];
  const changes = [["known_member", "true", sourceAt, "a"]];
  const connect = () => ({ execute: async () => result(fields, changes) });
  assert.equal((await pass(workspace, connect)).results[0].status, "Succeeded");
  assert.equal(service.platformSnapshot(workspace, "extension", false).data[0].memberCount, 1);
  changes.splice(0, 1, ["known_member", "false", "2026-12-08T01:35:00.000000000Z", "b"]);
  const beforePreview=readJob(workspace,"extension",extension.id);
  const preview=await service.previewExtensionMembership(workspace,{
    id:extension.id,version:beforePreview.version, config:{sql:"SELECT * FROM db.schema.changes",mode:"incremental"},
  },{connect});
  assert.deepEqual(preview,{current:1,added:0,removed:1,projected:0,rows:1,more:false});
  assert.equal(readJob(workspace,"extension",extension.id).cursor,beforePreview.cursor);
  assert.equal(service.platformSnapshot(workspace,"extension",false).data[0].memberCount,1);
  assert.equal((await pass(workspace, connect, { at: "2026-12-08T02:15:00.000Z" })).results[0].status, "Succeeded");
  assert.equal(service.platformSnapshot(workspace, "extension", false).data[0].memberCount, 0);
  assert.equal(warehouseMembershipOptions(db, workspace).find(row => row.id === extension.id).id, extension.id);
});

test("Connected Canvas events persist scoped references and load context from Snowflake on demand", async () => {
  const workspace = "data-canvas";
  const userId = "connected_canvas_user";
  applyProfileRows([{ external_id: userId, country: "US" }], workspace);
  const wizard = structuredClone(defaultCanvasWizard);
  wizard.entry.type = "api";
  wizard.audience.filters = [{ id: "country", field: "country", operator: "is", value: "US" }];
  const canvas = createCanvas({ name: "Warehouse events", workspaceId: workspace, wizard, graph: {
    nodes: [
      { id: "entry", kind: "entry", label: "Entry", x: 0, y: 0 },
      { id: "hold", kind: "delay", label: "Hold", x: 0, y: 100, config: { durationHours: 1 } },
    ],
    edges: [["entry", "hold"]],
  } });
  launchCanvasGraph(canvas.id, { at: "2026-12-08T01:00:00.000Z" });
  const source = cfg(workspace, "connected", { table: "db.schema.events", mode: "canvas", canvasId: canvas.id });
  queue(workspace, "connected", source);
  await pass(workspace, () => ({ execute: async () => result([["CURSOR_TIME", "text"], ["CURSOR_ID", "text"], ["SOURCE_ROW", "object"]],
    [[sourceAt, "event_ref", JSON.stringify({ external_id: userId, event_context: { secret: "persisted context is prohibited" } })]]) }));
  const enrollment = listResources("canvas-runtime-state").find(row => row.data.canvasId === canvas.id && row.data.kind === "enrollment");
  const ref = { sourceId: source.id, eventId: "event_ref" };
  assert.deepEqual(enrollment.data.entryProperties, { warehouseEventRef: ref });
  assert.equal(Object.hasOwn(getUser(userId).attributes, "event_context"), false);
  const connect = () => ({ execute: async (_sql, bindings) => {
    assert.deepEqual(bindings, ["event_ref", userId]);
    return result([["EVENT_CONTEXT", "variant"]], [[JSON.stringify({ item: "from latest source" })]]);
  } });
  const db = dataDatabase();
  assert.deepEqual(await resolveWarehouseCanvasEvent(db, workspace, userId, ref, canvas.id, connect), {
    item: "from latest source", warehouseEventRef: ref,
  });
  await assert.rejects(resolveWarehouseCanvasEvent(db, workspace, userId, ref, "foreign_canvas", connect), /not a Canvas event stream/);
  await assert.rejects(resolveWarehouseCanvasEvent(db, workspace, userId, { ...ref, eventId: "unknown" }, canvas.id, connect), /has not been recorded/);
});

test("Currents retries unchanged Avro bytes, filters test and cross-workspace events and replays at the same key", async () => {
  const workspace = "data-currents";
  process.env.BRAZE_DATA_S3 = JSON.stringify({ [workspace]: { bucket: "unit-fixture", region: "us-east-1", ownerAccount: "123456789012" } });
  const current = cfg(workspace, "currents", { events: ["paid"], since: "2026-01-01T00:00:00.000Z" });
  queue(workspace, "currents", current);
  applyProfileRows([{ external_id: "currents_user" }], workspace);
  applyProfileRows([{ external_id: "foreign_currents_user" }], "foreign-currents");
  const emitted = trackProfileEvent({ userId: "currents_user", name: "paid", properties: { email: "omit@source" }, createdAt: "2026-12-08T01:00:00.000Z" });
  trackProfileEvent({ userId: "foreign_currents_user", name: "paid", createdAt: "2026-12-08T01:00:00.000Z" });
  const sent = [];
  const upload = async (_destination, key, bytes, digest) => {
    sent.push({ key, bytes, digest });
    if (sent.length === 1) throw new Error("simulated network timeout");
  };
  try {
    assert.equal((await pass(workspace, () => { throw new Error("Unused"); }, {}, upload)).results[0].status, "Failed");
    assert.equal(readJob(workspace, "currents", current.id).cursor, null);
    assert.equal((await pass(workspace, () => { throw new Error("Unused"); }, { at: retryAt }, upload)).results[0].rows, 1);
    assert.deepEqual(sent[0], sent[1]);
    const events = [];
    for await (const row of Readable.from([sent[0].bytes]).pipe(new avro.streams.BlockDecoder())) events.push(row);
    assert.deepEqual(events.map(row => row.event_id), [emitted.id]);
    assert.equal(events[0].details.includes("omit@source"), false);
    const batch = service.platformSnapshot(workspace, "currents", true).batches[current.id].find(row => row.deliveredAt);
    await service.replayPlatformBatch(workspace, { id: current.id, batchId: batch.id }, { upload });
    assert.deepEqual(sent[1], sent[2]);
  } finally { delete process.env.BRAZE_DATA_S3; }
});

test("Secure Sharing provisions only the allowed workspace view and revokes its own share", async () => {
  const workspace = "data-share";
  const share = cfg(workspace, "sharing", { account: "tenant.consumer", datasets: ["user_events"] });
  applyProfileRows([{ external_id: "share_user" }], workspace);
  trackProfileEvent({ userId: "share_user", name: "warehouse-share" });
  queue(workspace, "sharing", share, "provision");
  const statements = [];
  const warehouse = {
    namespace: { database: "TEST_DB", schema: "SHARES" }, shareAccounts: ["TENANT.CONSUMER"],
    async execute(sql, values) { statements.push({ sql, values }); return result([], []); },
  };
  assert.equal((await pass(workspace, () => warehouse)).results[0].status, "Batch committed");
  assert.equal((await pass(workspace, () => warehouse, { at: retryAt })).results[0].status, "Succeeded");
  assert.ok(statements.some(({ sql }) => sql.includes("CREATE SECURE VIEW") && sql.includes("WHERE DATASET='user_events'")));
  assert.equal(statements.some(({ sql }) => sql.includes("GRANT SELECT ON TABLE")), false);
  assert.ok(statements.find(({ sql }) => sql.includes("MERGE INTO")).values[0].includes("warehouse-share"));
  queue(workspace, "sharing", readJob(workspace, "sharing", share.id), "revoke", retryAt);
  assert.equal((await pass(workspace, () => warehouse, { at: retryAt })).results[0].status, "Succeeded");
  assert.match(statements.at(-1).sql, /^DROP SHARE IF EXISTS WORKSPACE_SHARE_[0-9A-F]{24}$/);
  assert.equal(readJob(workspace, "sharing", share.id).share_state, "Revoked");
});

test("Query Builder scopes PII history, rejects writes, and exports formula-safe bounded results", async () => {
  const workspace = "data-query";
  assert.throws(() => readOnlyStatement("DELETE FROM PEOPLE", 10), /read-only/);
  assert.throws(() => readOnlyStatement("SELECT 1; DELETE FROM PEOPLE", 10), /terminator/);
  assert.throws(() => readOnlyStatement("SELECT SYSTEM$CANCEL_QUERY('id')", 10), /read-only/);
  assert.match(readOnlyStatement("WITH data AS (SELECT ';' a) SELECT * FROM data", 10).statement, /LIMIT 10$/);
  const config = platformConfig("query", { sql: "SELECT name FROM pii_table", pii: true });
  const saved = service.savePlatform(workspace, config, { name: "Sensitive query" }, at);
  const token = "test_data_access_token_very_long_enough";
  const tokenHash = createHash("sha256").update(token).digest("hex");
  process.env.BRAZE_WORKSPACE_FEATURE_ACCESS = JSON.stringify([{ tokenHash, workspaces: { [workspace]: ["data.read", "data.write"] } }]);
  const route = { params: Promise.resolve({ kind: "query" }) };
  const url = `https://dashboard.invalid/api/data-platform/query?workspaceId=${workspace}`;
  try {
    const withPii = await service.runWarehouseQuery(workspace, config, false, readJob(workspace, "query", saved.id), {
      connect(_ws, profile) {
        assert.equal(profile, "pii");
        return { execute: async () => result([["NAME", "text"]], [["=SUM(1,2)"]]) };
      },
    });
    assert.match(service.queryCsv(withPii.result), /"'=SUM\(1,2\)"/);
    assert.equal((await GET(new Request(url), route)).status, 403);
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    assert.equal((await POST(new Request(url, { method: "POST", headers, body: JSON.stringify({ workspaceId: workspace, action:"execute", id:saved.id }) }), route)).status, 403);
    assert.equal((await GET(new Request(url + `&runId=${withPii.run.id}&format=csv`, { headers }), route)).status, 403);
    const visible = await (await GET(new Request(url, { headers }), route)).json();
    assert.deepEqual(visible.history, []);
    assert.deepEqual(visible.data, []);
  } finally { delete process.env.BRAZE_WORKSPACE_FEATURE_ACCESS; }
});
