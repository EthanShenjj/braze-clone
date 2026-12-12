import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
await import("../scripts/register-runtime.mjs");

const directory = mkdtempSync(join(tmpdir(), "engagement-report-"));
process.env.BRAZE_DATABASE_PATH = join(directory, "data.sqlite");
process.env.BRAZE_REPORT_RESEND_API_KEY = "fixture_key";
process.env.BRAZE_REPORT_FROM_EMAIL = "reports@example.test";
process.env.BRAZE_WORKSPACE_SESSION_SECRET = "test-session-secret-local-only-32-bytes";
delete process.env.VERCEL;

const token = "workspace_report_test_token_only_01";
const readOnly = "workspace_report_test_token_only_02";
const workspace = "report-fixture";
const foreign = "report-other";
process.env.BRAZE_WORKSPACE_FEATURE_ACCESS = JSON.stringify([
  { tokenHash: createHash("sha256").update(token).digest("hex"), workspaces: { [workspace]: ["reports.read", "reports.schedule"] } },
  { tokenHash: createHash("sha256").update(readOnly).digest("hex"), workspaces: { [workspace]: ["reports.read"] } },
]);

const { predictiveDatabase, createResource } = await import("../lib/braze-store.ts");
const { engagementFilter, engagementRows, engagementScheduleInput, nextEngagementRun, scheduledEngagementPeriod } = await import("../lib/engagement-report-model.ts");
const { campaignReportOptions } = await import("../lib/reporting-model.ts");
const { loadCampaignJourney } = await import("../lib/reporting-store.ts");
const { createEngagementSchedule, listEngagementSchedules, processScheduledReports, setEngagementScheduleEnabled } = await import("../lib/engagement-report-store.ts");
const schedules = await import("../app/api/reports/engagement/schedules/route.ts");
const engagement = await import("../app/api/reports/engagement/route.ts");
const journeyRoute = await import("../app/api/campaigns/[id]/analytics/journey/route.ts");
const access = await import("../app/api/workspace-feature-access/route.ts");
const db = predictiveDatabase();
after(() => {
  db.close();
  rmSync(directory, { recursive: true });
});

const campaign = "report-test-campaign";
const otherCampaign = "report-other-campaign";
const canvas = createResource({ type: "canvas", name: "Fixture Canvas", data: { workspaceId: workspace } });
const iso = value => new Date(value).toISOString();
const addCampaign = db.prepare(`
  INSERT INTO campaigns(id,name,channel,status,schedule,edited_at,config_json) VALUES (?,?,'email','Active','One time',?,?)
`);
addCampaign.run(campaign, "=Fixture Report", iso("2026-08-01"), JSON.stringify({ workspaceId: workspace }));
addCampaign.run(otherCampaign, "Foreign Campaign", iso("2026-08-01"), JSON.stringify({ workspaceId: foreign }));
const insertMessage = db.prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)");
let nextId = 0;

function message(user, event, date, data = {}, owner = campaign, scope = workspace) {
  insertMessage.run(`report-msg-${++nextId}`, owner, "email", user, event, iso(date), JSON.stringify({ workspaceId: scope, ...data }));
}

function activity(userId, name, date, data = {}, scope = workspace) {
  createResource({ type: "user-events", name, data: { workspaceId: scope, userId, createdAt: iso(date), ...data } });
}

const reportWindow = { from: "2026-08-01", to: "2026-08-05" };
const baseConfig = {
  name: "Fixture report", recipients: ["alpha@example.test", "beta@example.test"], timeZone: "America/Los_Angeles",
  frequency: "daily", time: "09:00", lookbackDays: 1, source: "all", grouping: "day",
};

message("u1", "accepted", "2026-08-01T12:00:00Z", { variantId: "blue" });
message("u1", "delivered", "2026-08-01T12:02:00Z", { variantId: "blue" });
message("u2", "sent", "2026-08-01T12:00:00Z", { variantId: "blue" });
message("u3", "control", "2026-08-01T12:00:00Z", { variantId: "blue" });
message("u4", "sent", "2026-08-05T12:00:00Z", { variantId: "blue" });
message("u5", "delivered", "2026-08-01T12:00:00Z", { simulated: true, variantId: "blue" });
message("u6", "test_sent", "2026-08-01T12:00:00Z", { variantId: "red" });
message("u7", "sent", "2026-08-01T12:00:00Z", { variantId: "red", delivery: { mode: "preview" } });
message("u8", "sent", "2026-08-01T12:00:00Z", { variantId: "red" }, campaign, foreign);
message("u9", "delivered", "2026-08-01T12:00:00Z", {}, otherCampaign, foreign);

activity("u1", "purchase", "2026-08-01T11:00:00Z");
activity("u1", "session_start", "2026-08-01T13:00:00Z");
activity("u1", "purchase", "2026-08-02T14:00:00Z");
activity("u2", "purchase", "2026-08-01T12:45:00Z");
activity("u2", "session_start", "2026-08-01T13:00:00Z");
activity("u2", "purchase", "2026-08-02T13:00:00Z", { properties: { test: true } });
activity("u2", "purchase", "2026-08-02T14:00:00Z", {}, foreign);
activity("u3", "Start Session", "2026-08-02T13:00:00Z");
activity("u3", "purchase", "2026-08-03T02:00:00Z", { productId: "p" });
activity("u4", "session_start", "2026-08-05T12:00:00Z");
activity("u1", "session_start", "2026-09-01T14:00:00Z");

function reportOptions(extra = {}) {
  return campaignReportOptions(new URLSearchParams({ ...reportWindow, ...extra }));
}

function req(path, { method = "GET", credential = token, data, origin, cookie } = {}) {
  return new Request("http://localhost" + path, {
    method,
    headers: { ...(credential ? { Authorization: "Bearer " + credential } : {}), ...(data ? { "Content-Type": "application/json" } : {}), ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
}

test("orders funnel steps after exposure, excludes immature cohorts, and groups holdout separately", () => {
  const report = loadCampaignJourney(campaign, workspace, reportOptions({ observationDays: "2" }), Date.parse("2026-08-05T18:00:00Z"));
  const blue = report.rows.find(row => row.cohort === "variant:blue");
  const holdout = report.rows.find(row => row.cohort === "control");
  assert.equal(blue.entered, 3);
  assert.deepEqual(blue.cells.map(cell => [cell.eligible, cell.completed]), [[2, 2], [2, 1]]);
  assert.equal(holdout.entered, 1);
  assert.deepEqual(holdout.cells.map(cell => cell.rate), [100, 100]);
  assert.equal(report.rows.length, 2);

  const daily = loadCampaignJourney(campaign, workspace, reportOptions({ observationDays: "2", grouping: "variant-day" }), Date.parse("2026-08-05T18:00:00Z"));
  const recent = daily.rows.find(row => row.date === "2026-08-05");
  assert.deepEqual(recent.cells[0], { eligible: 0, completed: 0, rate: null });
});

test("deduplicates retention, enforces completed intervals and distinguishes range from rolling after day 30", () => {
  const early = Date.parse("2026-08-05T18:00:00Z");
  const late = Date.parse("2026-09-06T18:00:00Z");
  const rolling = reportOptions({ kind: "retention" });
  const range = reportOptions({ kind: "retention", retention: "range" });
  const blueRow = result => result.rows.find(row => row.cohort === "variant:blue");
  const earlyRolling = blueRow(loadCampaignJourney(campaign, workspace, rolling, early));
  assert.deepEqual(earlyRolling.cells.map(cell => cell.eligible), [2, 2, 2, 0, 0, 0]);
  assert.deepEqual(earlyRolling.cells.map(cell => cell.completed), [2, 0, 0, 0, 0, 0]);
  const earlyRange = blueRow(loadCampaignJourney(campaign, workspace, range, early));
  assert.deepEqual(earlyRange.cells.map(cell => cell.eligible), [2, 2, 0, 0, 0, 0]);
  assert.equal(blueRow(loadCampaignJourney(campaign, workspace, rolling, late)).cells[5].completed, 1);
  assert.equal(blueRow(loadCampaignJourney(campaign, workspace, range, late)).cells[5].completed, 0);
});

test("calculates local recurrence and lookback across short months, daylight-saving gaps, and repeated hours", () => {
  const config = extra => engagementScheduleInput({ ...baseConfig, ...extra });
  assert.equal(nextEngagementRun(config({ time: "02:30" }), new Date("2026-03-08T00:00:00Z")).toISOString(), "2026-03-08T10:30:00.000Z");
  const fall = nextEngagementRun(config({ time: "01:30" }), new Date("2026-11-01T00:00:00Z"));
  assert.equal(fall.toISOString(), "2026-11-01T08:30:00.000Z");
  assert.equal(nextEngagementRun(config({ time: "01:30" }), fall).toISOString(), "2026-11-02T09:30:00.000Z");
  assert.equal(nextEngagementRun(config({ frequency: "monthly", monthDay: 31 }), new Date("2026-02-01T00:00:00Z")).toISOString(), "2026-02-28T17:00:00.000Z");
  assert.equal(nextEngagementRun(config({ frequency: "weekly", weekdays: [2, 4] }), new Date("2026-08-04T17:00:00Z")).toISOString(), "2026-08-06T16:00:00.000Z");
  const period = scheduledEngagementPeriod(new Date("2026-03-09T16:00:00Z"), config({}));
  assert.equal(Date.parse(period.before) - Date.parse(period.startAt), 23 * 3_600_000);
});

test("enforces scoped bearer or signed dashboard permissions for previews, CSVs, and schedules", async () => {
  const endpoint = "/api/reports/engagement";
  const query = `?workspaceId=${workspace}&from=${reportWindow.from}&to=${reportWindow.to}`;
  assert.equal(engagement.GET(req(endpoint + query, { credential: "" })).status, 403);
  assert.equal(engagement.GET(req(endpoint + `?workspaceId=${foreign}`)).status, 403);
  assert.equal((await schedules.POST(req(endpoint + "/schedules" + query, { credential: readOnly, method: "POST", data: baseConfig }))).status, 403);
  assert.equal((await journeyRoute.GET(req(`/api/campaigns/${otherCampaign}/analytics/journey` + query), { params: Promise.resolve({ id: otherCampaign }) })).status, 404);
  const session = await access.POST(req("/api/workspace-feature-access", { credential: "", method: "POST", origin: "http://localhost", data: { token } }));
  assert.equal(session.status, 200);
  const cookie = session.headers.get("Set-Cookie").split(";")[0];
  const exportResponse = engagement.GET(req(endpoint + query + "&format=csv", { credential: "", cookie }));
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get("Content-Disposition"), /engagement-report\.csv/);
  const csv = await exportResponse.text();
  assert.match(csv, /"Provider accepted","Delivered"/);
  assert.match(csv, /"'=Fixture Report"/);
  assert.doesNotMatch(csv, /Foreign Campaign/);

  const retentionResponse = await journeyRoute.GET(req(`/api/campaigns/${campaign}/analytics/journey` + query + "&kind=retention&format=csv"), { params: Promise.resolve({ id: campaign }) });
  assert.equal(retentionResponse.status, 200);
  assert.match(await retentionResponse.text(), /"Campaign holdout"/);
  const result = await schedules.PATCH(req(endpoint + "/schedules" + query, { credential: "", cookie, origin: "https://other.example", method: "PATCH", data: { id: "any", enabled: true } }));
  assert.equal(result.status, 403);
});

test("queues each occurrence once, freezes the attachment across retry, and records actual provider acceptance", async t => {
  const createAt = new Date("2026-08-06T15:55:00Z");
  const due = new Date("2026-08-06T16:00:00Z");
  const active = createEngagementSchedule(workspace, baseConfig, createAt);
  assert.equal(active.nextAt, due.toISOString());
  assert.throws(() => createEngagementSchedule(workspace, { ...baseConfig, ownerIds: [otherCampaign] }, createAt));
  message("canvas-user", "delivered", "2026-08-05T10:00:00Z", {}, canvas.id);
  const captured = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    captured.push({ url, ...options });
    if (captured.length === 1) return Response.json({ name: "rate_limit" }, { status: 429, headers: { "Retry-After": "120" } });
    return Response.json({ id: "resend-fixture-id" });
  });
  const ticks = await Promise.all([processScheduledReports({ at: due }), processScheduledReports({ at: due })]);
  assert.equal(ticks.reduce((count, worker) => count + worker.scheduled, 0), 1);
  assert.equal(ticks.reduce((count, worker) => count + worker.retried, 0), 1);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].url, "https://api.resend.com/emails");
  const payload = JSON.parse(captured[0].body);
  assert.deepEqual(payload.to, baseConfig.recipients);
  const attachment = Buffer.from(payload.attachments[0].content, "base64").toString();
  assert.match(attachment, /"2026-08-05","2026-08-05","America\/Los_Angeles"/);
  assert.match(attachment, /"Fixture Canvas"/);
  assert.doesNotMatch(attachment, /Foreign Campaign/);

  message("u1", "clicked", "2026-08-05T17:00:00Z");
  assert.equal((await processScheduledReports({ at: new Date("2026-08-06T16:01:00Z") })).processed, 0);
  assert.equal((await processScheduledReports({ at: new Date("2026-08-06T16:02:00Z") })).accepted, 1);
  assert.equal(captured[1].headers["Idempotency-Key"], captured[0].headers["Idempotency-Key"]);
  assert.equal(captured[1].body, captured[0].body);
  const runs = listEngagementSchedules(workspace).runs;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].providerId, "resend-fixture-id");
  assert.deepEqual(runs[0].attempts.map(entry => entry.status), ["retry", "accepted"]);
  assert.equal(listEngagementSchedules(foreign).runs.length, 0);
  assert.throws(() => setEngagementScheduleEnabled(foreign, active.id, false, due));
  const paused = setEngagementScheduleEnabled(workspace, active.id, false, due);
  assert.equal(paused.nextAt, null);
  assert.equal((await processScheduledReports({ at: new Date("2026-08-07T16:00:00Z") })).processed, 0);
});

test("recovers an interrupted lease with the same send request and rejects a late worker result", async t => {
  const start = new Date("2026-08-08T15:55:00Z");
  const due = new Date("2026-08-08T16:00:00Z");
  const schedule = createEngagementSchedule(workspace, { ...baseConfig, name: "Restart fixture" }, start);
  const sent = [];
  let workerStarted, lateResponse;
  const started = new Promise(resolve => { workerStarted = resolve; });
  const pending = new Promise(resolve => { lateResponse = resolve; });
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    sent.push(options);
    if (sent.length === 1) {
      workerStarted();
      return pending;
    }
    return Response.json({ id: "same-accepted-id" });
  });
  const first = processScheduledReports({ at: due });
  await started;
  try {
    assert.equal(listEngagementSchedules(workspace).runs.find(run => run.scheduleId === schedule.id).status, "processing");
    const restarted = await processScheduledReports({ at: new Date("2026-08-08T16:01:00Z") });
    assert.equal(restarted.accepted, 1);
    assert.equal(sent[0].body, sent[1].body);
    assert.equal(sent[0].headers["Idempotency-Key"], sent[1].headers["Idempotency-Key"]);
  } finally {
    lateResponse(Response.json({ id: "stale-worker-result" }));
  }
  assert.equal((await first).accepted, 0);
  const run = listEngagementSchedules(workspace).runs.find(run => run.scheduleId === schedule.id);
  assert.equal(run.providerId, "same-accepted-id");
  assert.deepEqual(run.attempts.map(attempt => attempt.status), ["interrupted", "accepted"]);
  setEngagementScheduleEnabled(workspace, schedule.id, false, new Date("2026-08-08T16:01:00Z"));
});

test("stops transient failures at the retry maximum and refuses to send past an expired acceptance window", async t => {
  const at = value => new Date(`2026-08-09T${value}:00Z`);
  const schedule = createEngagementSchedule(workspace, { ...baseConfig, name: "Retry limit fixture" }, at("15:55"));
  let sends = 0;
  t.mock.method(globalThis, "fetch", async () => {
    sends++;
    return Response.json({ name: "temporary_failure" }, { status: 503 });
  });
  for (const time of ["16:00", "16:01", "16:06", "16:36"]) assert.equal((await processScheduledReports({ at: at(time) })).retried, 1);
  assert.equal((await processScheduledReports({ at: at("18:36") })).failed, 1);
  assert.equal((await processScheduledReports({ at: at("19:36") })).processed, 0);
  assert.equal(sends, 5);
  const run = listEngagementSchedules(workspace).runs.find(item => item.scheduleId === schedule.id);
  assert.equal(run.status, "failed");
  assert.equal(run.attemptCount, 5);
  setEngagementScheduleEnabled(workspace, schedule.id, false, at("19:37"));

  const expiry = createEngagementSchedule(workspace, { ...baseConfig, name: "Acceptance window fixture" }, at("19:40"));
  assert.equal((await processScheduledReports({ at: new Date("2026-08-10T16:00:00Z") })).retried, 1);
  const expired = await processScheduledReports({ at: new Date("2026-08-11T15:00:00Z") });
  assert.equal(expired.failed, 1);
  assert.equal(sends, 6);
  const terminal = listEngagementSchedules(workspace).runs.find(item => item.scheduleId === expiry.id);
  assert.equal(terminal.attemptCount, 1);
  assert.match(terminal.detail, /acceptance could not be verified/i);
});

test("KakaoTalk is selectable in engagement reports and includes legacy channel receipts", () => {
  const event = { campaign_id: "kakao-fixture", campaign_name: "KakaoTalk fixture", source: "Campaign", user_id: "member",
    created_at: "2026-08-01T12:02:00.000Z", event_type: "delivered" };
  const rows = engagementRows([
    { ...event, channel: "kakao" }, { ...event, channel: "kakaotalk" }, { ...event, channel: "line" },
  ], engagementFilter({ channel: "kakao" }), "UTC");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].channel, "kakao");
  assert.equal(rows[0].delivered, 2);
  assert.equal(engagementScheduleInput({ ...baseConfig, channel: "kakao" }).channel, "kakao");
});
