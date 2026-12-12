import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const path = new URL(specifier, context.parentURL);
      if (!/\.[a-z]+$/i.test(path.pathname) && existsSync(fileURLToPath(path) + ".ts")) return nextResolve(`${path.href}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const directory = mkdtempSync(join(tmpdir(), "performance-overview-"));
process.env.BRAZE_DATABASE_PATH = join(directory, "data.sqlite");
const store = await import("../lib/braze-store.ts");
const workspaceRoute = await import("../app/api/workspace/[module]/route.ts");
const sdk = await import("../app/api/sdk/route.ts");
const conn = store.predictiveDatabase();
after(() => {
  conn.close();
  rmSync(directory, { recursive: true });
});

const workspaceId = "overview-test";
const now = Date.parse("2026-10-10T12:00:00Z");
const range = { from: "2026-10-08", to: "2026-10-10" };
const app = (name, scope = workspaceId) => store.createResource({
  type: "app-settings", name, status: "Active", data: {
    workspaceId: scope, platform: "Web", packageId: `${name.toLowerCase()}.example.test`, apiIdentifier: `overview-${name.toLowerCase()}`,
  },
});
const primary = app("Primary");
const secondary = app("Secondary");
const foreign = app("Foreign", "foreign-workspace");

store.applyProfileRows([
  { external_id: "overview_a", country: "SG", attributes: { created_at: "2026-09-01" } },
  { external_id: "overview_b", country: "DE", attributes: { created_at: "2026-10-09" } },
  { external_id: "overview_c", country: "SG", attributes: { created_at: "2026-10-10" } },
], workspaceId);
store.applyProfileRows([{ external_id: "overview_foreign" }], "foreign-workspace");

const segment = store.createResource({
  type: "segments", name: "Singapore users", status: "Active", data: {
    workspaceId, audienceGroups: [{ id: "group", operator: "AND", exclude: false, rules: [{ id: "country", field: "country", operator: "equals", value: "SG" }] }],
  },
});

function track(user, day, properties = {}, source = "session", name = "session_start") {
  store.trackProfileEvent({ userId: `overview_${user}`, name, source, createdAt: `${day}Z`, properties });
}

track("a", "2026-09-01T10:00:00", { appId: primary.id });
track("c", "2026-09-10T10:00:00", { appId: primary.id });
track("a", "2026-10-05T10:00:00", { appId: primary.id });
track("a", "2026-10-08T12:00:00", { appId: primary.id, appVersion: "1.2.0" });
track("a", "2026-10-08T13:00:00", { app_id: primary.id, app_version: "1.2.0" });
track("a", "2026-10-08T13:30:00", { appId: primary.id }, "custom");
track("b", "2026-10-09T00:00:00", { appId: primary.id });
track("b", "2026-10-09T01:00:00", { appId: primary.id }, "uninstall", "app_uninstalled");
track("a", "2026-10-09T10:00:00", { appId: secondary.id, appVersion: "2.0" });
track("b", "2026-10-10T13:00:00", { appId: primary.id });
track("foreign", "2026-10-09T00:00:00", { appId: foreign.id });
store.createResource({ type: "user-events", name: "Starts Session", status: "Recorded", data: {
  workspaceId, userId: "overview_c", createdAt: "2026-10-10T09:00:00Z",
} });

const overview = (extra = {}) => store.workspacePerformanceOverview(workspaceId, new URLSearchParams({ ...range, ...extra }), now);

test("reports scoped lifetime totals, first sessions per app and rolling MAU across the range boundary", () => {
  const report = overview();
  assert.equal(report.totals.users, 3);
  assert.equal(report.totals.sessions, 8);
  assert.deepEqual(report.totals.byApp.map(({ users, sessions }) => [users, sessions]), [[3, 6], [1, 1]]);
  assert.deepEqual(report.daily.map(row => [row.sessions, row.dau, row.mau, row.newUsers]), [
    [2, 1, 2, 0], [2, 2, 3, 2], [1, 1, 3, 1],
  ]);
  assert.deepEqual(report.summary.mau, { value: 3, change: 50 });
  assert.ok(Math.abs(report.summary.sessions.change - 400) < 1e-10);
  assert.equal(report.summary.newUsers.change, null);
  const filtered = overview({ appId: primary.id });
  assert.deepEqual(filtered.daily.map(row => row.sessions), [2, 1, 0]);
  assert.deepEqual(filtered.daily.map(row => row.mau), [2, 3, 2]);
  assert.equal(filtered.summary.newUsers.value, 1);
  assert.equal(filtered.totals.sessions, 8);
});

test("supports version, segment and hour trends using scoped event data", () => {
  const versions = overview({ breakdown: "version" }).trend.series;
  assert.deepEqual(versions.map(line => [line.label, line.values]), [
    ["Unknown version", [0, 1, 1]], ["1.2.0", [2, 0, 0]], ["2.0", [0, 1, 0]],
  ]);
  const params = { breakdown: "segment", segmentId: segment.id };
  assert.deepEqual(overview(params).trend.series[0].values, [2, 1, 1]);
  assert.deepEqual(overview({ ...params, statistic: "dau" }).trend.series[0].values, [1, 1, 1]);
  assert.deepEqual(overview({ statistic: "uninstalls" }).trend.series[0].values, [0, 1, 0]);
  assert.deepEqual(overview({ statistic: "users" }).trend.series[0].values, [1, 2, 3]);
  assert.deepEqual(overview({ statistic: "users", appId: primary.id }).trend.series[0].values, [2, 3, 3]);
  const hourly = overview({ statistic: "sessionsPerHour" }).trend;
  assert.equal(hourly.labels.length, 24);
  assert.equal(hourly.series[0].values.reduce((sum, value) => sum + value, 0), 5);
  assert.equal(hourly.series[0].values[13], 1);
});

test("reads only matching channel and app event facts and excludes test and filtered events", () => {
  const insert = conn.prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)");
  const add = (id, user, type, scope, data = {}, at = "2026-10-08T12:00:00.000Z") => {
    insert.run(id, "performance-message-owner", "push", `overview_${user}`, type, at, JSON.stringify({ workspaceId: scope, ...data }));
  };
  add("overview_evt_1", "a", "delivered", workspaceId, { appId: primary.id });
  add("overview_evt_2", "b", "delivered", workspaceId);
  add("overview_evt_3", "a", "test_delivered", workspaceId);
  add("overview_evt_4", "foreign", "delivered", "foreign-workspace");
  add("overview_evt_5", "a", "clicked", workspaceId, { filtered: true });
  add("overview_evt_6", "a", "opened", workspaceId, {}, "2026-10-10T13:00:00.000Z");
  const values = (options, label) => overview({ statistic: "push", ...options }).trend.series.find(line => line.label.endsWith(label)).values;
  assert.deepEqual(values({}, "Deliveries"), [2, 0, 0]);
  assert.deepEqual(values({ appId: primary.id }, "Deliveries"), [1, 0, 0]);
  assert.deepEqual(values({ breakdown: "segment", segmentId: segment.id }, "Deliveries"), [1, 0, 0]);
  assert.deepEqual(values({}, "Clicks"), [0, 0, 0]);
  assert.deepEqual(values({}, "Opens"), [0, 0, 0]);
});

test("the workspace route validates filters and SDK sessions keep app, version and workspace", async () => {
  const context = { params: Promise.resolve({ module: "performance" }) };
  const request = (options = {}) => workspaceRoute.GET(new Request(`http://localhost/api/workspace/performance?${new URLSearchParams({ workspaceId, ...range, ...options })}`), context);
  assert.equal((await request({ from: "2026-02-30" })).status, 400);
  assert.equal((await request({ from: "2024-10-08" })).status, 400);
  assert.equal((await request({ appId: foreign.id })).status, 400);
  assert.equal((await request({ statistic: "mau", breakdown: "version" })).status, 400);
  assert.equal((await request({ breakdown: "segment", segmentId: "foreign-segment" })).status, 400);
  const payload = await (await request()).json();
  assert.equal(payload.daily.length, 3);
  assert.equal(payload.userEvents, undefined);

  const response = await sdk.POST(new Request("http://localhost/api/sdk", {
    method: "POST", headers: { "x-app-identifier": primary.data.apiIdentifier },
    body: JSON.stringify({ external_id: "overview_sdk", session: true, time: "2026-10-10T05:00:00Z", app_version: " 3.0 " }),
  }));
  assert.equal(response.status, 200, await response.text());
  const scoped = overview({ appId: primary.id, breakdown: "version" });
  assert.equal(scoped.totals.users, 4);
  assert.deepEqual(scoped.trend.series.find(line => line.label === "3.0").values, [0, 0, 1]);
});
