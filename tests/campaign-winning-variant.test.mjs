import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

await import("../scripts/register-runtime.mjs");
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  return next(specifier, context);
} });
process.env.BRAZE_DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "winning-campaign-")), "fixture.sqlite");
const store = await import("../lib/braze-store.ts");
const { selectWinningVariant } = await import("../lib/campaign-experiment.ts");
const { reviewCampaignOptimization, stopCampaignOptimization } = await import("../lib/campaign-optimization.ts");

const start = Date.parse("2026-12-10T00:00:00Z");
const hour = 3600000;
const iso = ms => new Date(ms).toISOString();
const endpoint = "https://winning-campaign.example.test/send";
const id = "cmp_winning_variant";
const workspaceId = "winning-local-tests";
const draft = {
  id, name: "Winning variant fixture", channel: "push", schedule: "One time", subject: "Offer", body: "Original text",
  config: { workspaceId, optimizationMode: "winning-variant", winningVariant: { samplePercent: 50 },
    controlGroup: 10, variantSplits: [45, 45], delivery: { timing: "now" },
    messageVariants: [{ id: "a", name: "A", subject: "First" }, { id: "b", name: "B", subject: "Second" }] },
};

test("winning selection distinguishes significant result, fallback and lack of real sends", () => {
  const variants = [30, 6].map((responded, index) => ({ id: String(index), name: "", assigned: 40, sent: 40, responded }));
  assert.deepEqual(selectWinningVariant(variants, "pause"), { winnerId: "0", reason: "significant" });
  variants[1].responded = 29;
  assert.deepEqual(selectWinningVariant(variants, "pause"), { winnerId: null, reason: "insufficient-evidence" });
  assert.deepEqual(selectWinningVariant(variants, "send-best"), { winnerId: "0", reason: "best-observed" });
  assert.deepEqual(selectWinningVariant([], "send-best"), { winnerId: null, reason: "no-exposure" });
});

test("stopping requires three days, sufficient evidence, low expected upside and an explicit stopping policy", () => {
  const adaptive = { ...draft, schedule: "API-triggered",
    config: { ...draft.config, optimizationMode: "conversion-adaptive", optimizationStopPolicy: "confidence",
      delivery: { reeligible: true, reentryDays: 1 }, conversionEvents: [{ type: "Performs Custom Event", eventName: "order_completed", deadline: 1, unit: "Hours" }] } };
  const trials = ["a", "b"].flatMap(variantId => Array.from({ length: 120 }, (_, i) => ({
    variantId, dispatchId: variantId + i, userId: "u" + i, at: iso(start),
    ...(i<(variantId==="a"?100:10)?{convertedAt:iso(start+60000)}:{}),
  })));
  const at = iso(start+72*hour), reviewed = { ...reviewCampaignOptimization(adaptive,trials,at), nextReviewAt: iso(start+84*hour) };
  assert.equal(stopCampaignOptimization(adaptive,reviewed,iso(start),iso(start+72*hour-1)).state,"optimizing");
  const stopped=stopCampaignOptimization(adaptive,reviewed,iso(start),at);
  assert.equal(stopped.state,"stopped");
  assert.equal(stopped.winnerId,"a");
  assert.deepEqual(stopped.variants.map(row=>row.weight),[90,0]);
  const legacy={ ...adaptive, config: { ...adaptive.config, optimizationStopPolicy: undefined } };
  assert.equal(stopCampaignOptimization(legacy,reviewed,iso(start),at).state,"optimizing");
});

test("single-send launches sample only, freezes the result, and releases eligible reserved users once", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(start) });
  process.env.MESSAGE_DELIVERY_ENABLED = "true";
  process.env.MESSAGE_DELIVERY_ENDPOINT = endpoint;
  process.env.MESSAGE_DELIVERY_API_KEY = "fixture-only";
  t.after(() => {
    delete process.env.MESSAGE_DELIVERY_ENABLED;
    delete process.env.MESSAGE_DELIVERY_ENDPOINT;
    delete process.env.MESSAGE_DELIVERY_API_KEY;
  });
  const accepted = new Map();
  t.mock.method(globalThis, "fetch", async (url, { body, headers }) => {
    assert.equal(String(url), endpoint);
    const payload = JSON.parse(body), dispatchId = headers["Idempotency-Key"];
    assert.ok(dispatchId);
    assert.ok(!accepted.has(payload.recipient));
    accepted.set(payload.recipient, dispatchId);
    return Response.json({ status: "accepted", id: dispatchId });
  });
  store.applyProfileRows(Array.from({ length: 120 }, (_, index) => ({
    external_id: "winning-test-" + index, email: "winning-" + index + "@example.test",
  })), workspaceId);
  store.upsertCampaign(draft);
  const { run } = await store.launchCampaign(id);
  assert.equal(accepted.size, 0);
  assert.equal((await store.launchCampaign(id)).run.alreadyLaunched, true);
  let result = store.getCampaignAnalytics(id).winningVariant;
  assert.equal(result.state, "Testing");
  assert.equal(run.queued, result.groups.sample);
  await store.processCanvasRuntime(iso(start));
  assert.equal(accepted.size, result.groups.sample);
  const conn = store.predictiveDatabase();
  const testMembers = conn.prepare("SELECT user_id FROM campaign_experiment_members WHERE group_name='sample' AND variant_id='a'").all();
  t.mock.timers.setTime(start + hour);
  for (const row of testMembers) {
    store.recordExternalEvent(id, { userId: row.user_id, event: "opened", attributes: { dispatchId: accepted.get(row.user_id) } });
    store.recordExternalEvent(id, { userId: row.user_id, event: "opened", attributes: { dispatchId: accepted.get(row.user_id) } });
  }
  const releasedWithoutConsent = conn.prepare("SELECT user_id FROM campaign_experiment_members WHERE group_name='reserve' LIMIT 1").get().user_id;
  conn.prepare("UPDATE users SET reachable=0 WHERE id=?").run(releasedWithoutConsent);
  t.mock.timers.setTime(start + 4 * hour - 1);
  await store.processCanvasRuntime();
  assert.equal(accepted.size, result.groups.sample);
  t.mock.timers.setTime(start + 4 * hour);
  await store.processCanvasRuntime();
  await store.processCanvasRuntime();
  result = store.getCampaignAnalytics(id).winningVariant;
  assert.equal(result.state, "Completed");
  assert.deepEqual(result.result, { winnerId: "a", reason: "significant" });
  assert.equal(result.variants.find(row => row.id==="a").responded, testMembers.length);
  assert.equal(accepted.size, result.groups.sample + result.groups.reserve - 1);
  assert.ok(!accepted.has(releasedWithoutConsent));
  assert.equal(result.delivery.accepted, result.groups.reserve - 1);
  const lastCount = accepted.size;
  await store.processCanvasRuntime();
  assert.equal(accepted.size, lastCount);
});
