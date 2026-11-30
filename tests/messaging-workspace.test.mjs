import test, { after } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

import { defaultInAppSurvey, surveyAnswerLabels } from "../lib/in-app-survey.ts";
import { calendarItemPath, occursOn } from "../lib/content-calendar-model.ts";
import { variantsFor } from "../lib/in-app-model.ts";
import { defaultCanvasWizard } from "../lib/canvas-wizard-model.ts";
import { canvasNextEntryAt } from "../lib/canvas-runtime-model.ts";
import { nextScheduledTime } from "../lib/campaign-scheduling.ts";
import { defaultWebhookVariant, validateWebhookVariant } from "../lib/webhook-model.ts";

registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
  if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
    const candidate = new URL(specifier, context.parentURL);
    if (!/\.[a-z]+$/i.test(candidate.pathname) && existsSync(`${fileURLToPath(candidate)}.ts`)) return next(`${candidate.href}.ts`, context);
  }
  return next(specifier, context);
} });

const directory = mkdtempSync(join(tmpdir(), "messaging-workspace-"));
process.env.BRAZE_DATABASE_PATH = join(directory, "test.sqlite");
process.env.MESSAGE_DELIVERY_ENABLED = "false";
const store = await import("../lib/braze-store.ts");
const { workspaceSnapshot, workspaceAction, getPublishedPage, submitLandingPage } = await import("../lib/workspace-service.ts");
const { prepareInAppPreview } = await import("../lib/in-app-runtime.ts");
after(() => rmSync(directory, { recursive: true, force: true }));

test("survey submissions validate the rendered choices and record once in the campaign directory", () => {
  const variant = {
    ...variantsFor({})[0], editorMode: "survey", survey: { ...defaultInAppSurvey(), title: "What do you prefer, {{first_name}}?" },
  };
  const rendered = prepareInAppPreview(variant, { first_name: "Dana" });
  assert.equal(rendered.survey.title, "What do you prefer, Dana?");
  assert.throws(() => surveyAnswerLabels(rendered.survey, ["choice_1", "choice_2"]), /valid survey answer/);
  assert.throws(() => surveyAnswerLabels({ ...rendered.survey, multiple: true }, ["choice_1", "choice_1"]), /valid survey answer/);
  const campaign = store.upsertCampaign({ id: "cmp_survey_qa", name: "Survey QA", channel: "iam", status: "Active", config: { iamVariants: [variant] } });
  const message = store.createResource({ type: "sdk-messages", name: campaign.name, status: "Available", data: { channel: "iam", payload: rendered, campaignId: campaign.id, userId: "user_1" } });
  assert.throws(() => store.submitSdkSurvey("user_2", message.id, ["choice_1"]), /not found/);
  assert.throws(() => store.submitSdkSurvey("user_1", message.id, ["missing"]), /valid survey answer/);
  assert.equal(store.submitSdkSurvey("user_1", message.id, ["choice_1"]).recorded, true);
  assert.equal(store.submitSdkSurvey("user_1", message.id, ["choice_1"]).recorded, true);
  assert.equal(store.getResource(message.id).status, "Dismissed");
  const library = workspaceSnapshot("survey-library", new URLSearchParams());
  assert.equal(library.entries.find(row => row.data.ownerId === campaign.id).data.responses, 1);
  assert.deepEqual(library.responses.find(row => row.data.messageId === message.id).data.answers, ["Choice 1"]);
  assert.equal(store.workspaceEventRows().filter(row => row.campaign_id === campaign.id && row.event_type === "survey_submitted").length, 1);
});

test("publishing a changed landing page moves its slug only when the draft is published", async () => {
  const draft = store.createResource({ type: "landing-pages", name: "Landing QA", data: { slug: "first-qa", title: "First", html: "<h1>First</h1>" } });
  const published = await workspaceAction("landing-pages", { action: "publish", id: draft.id, expectedUpdatedAt: draft.updatedAt });
  const changed = store.updateResource(draft.id, { data: { ...published.data, slug: "second-qa", html: "<h1>Second</h1>" } });
  assert.equal(getPublishedPage("first-qa").data.html, "<h1>First</h1>");
  assert.equal(getPublishedPage("second-qa"), null);
  assert.match(store.smsWorkspaceVariables("local", {}).landing_page[draft.id], /\/pages\/first-qa$/);
  assert.throws(() => store.createResource({ type: "landing-pages", name: "Duplicate", data: { slug: "first-qa", title: "Other" } }), /unique/);
  await workspaceAction("landing-pages", { action: "publish", id: changed.id, expectedUpdatedAt: changed.updatedAt });
  assert.equal(getPublishedPage("first-qa"), null);
  assert.equal(getPublishedPage("second-qa").data.html, "<h1>Second</h1>");
  assert.match(store.smsWorkspaceVariables("local", {}).landing_page[draft.id], /\/pages\/second-qa$/);
});

test("calendar uses Canvas entry schedules and routes both views to the Canvas", () => {
  const wizard = structuredClone(defaultCanvasWizard);
  Object.assign(wizard.entry, { startDate: "2026-11-30", startTime: "15:00", frequency: "Weekly", endEnabled: true, endDate: "2026-12-07" });
  const canvas = store.createCanvas({ name: "Calendar QA", wizard });
  const { entries } = workspaceSnapshot("calendar", new URLSearchParams());
  const item = entries.find(entry => entry.id === canvas.id);
  assert.equal(item.channel, "canvas");
  assert.equal(item.time, "15:00");
  assert.equal(occursOn(item, "2026-12-07"), true);
  assert.equal(occursOn(item, "2026-12-14"), false);
  assert.equal(calendarItemPath(item), `/engagement/canvas/${canvas.id}`);
});

test("monthly schedules clamp to the last day and return to the original day when possible", () => {
  const campaign = { channel: "email", config: { delivery: { timing: "scheduled", frequency: "Monthly", startDate: "2026-01-31", sendTime: "10:00", timezone: "UTC" } } };
  const entry = { ...defaultCanvasWizard.entry, timing: "designated", frequency: "Monthly", startDate: "2026-01-31", startTime: "10:00", timeZone: "UTC" };
  const item = { frequency: "Monthly", date: entry.startDate };
  for (const [after, expected] of [["2026-01-31", "2026-02-28"], ["2026-02-28", "2026-03-31"]]) {
    const cursor = `${after}T10:00:00.000Z`;
    const scheduled = `${expected}T10:00:00.000Z`;
    assert.equal(nextScheduledTime(campaign, new Date(cursor), {}, true).toISOString(), scheduled);
    assert.equal(canvasNextEntryAt(entry, cursor), scheduled);
    assert.equal(occursOn(item, expected), true);
  }
  assert.equal(occursOn(item, "2026-03-03"), false);
});

test("webhook validation checks the same locale that will be used to send the request", () => {
  const draft = { ...defaultWebhookVariant(), url: "{% translation endpoint %}https://example.test{% endtranslation %}", translations: { ja: { endpoint: "invalid" } } };
  assert.deepEqual(validateWebhookVariant(draft, {}, "en"), []);
  assert.match(validateWebhookVariant(draft, {}, "ja").join(" "), /valid webhook URL/);
});

test("a standalone banner persists for other users after one user dismisses it", () => {
  const banner = store.createResource({ type: "banners", name: "Banner QA", status: "Active", data: { placement: "home", title: "Welcome", body: "Open the app", priority: 20 } });
  const first = store.getUser("user_1");
  const second = store.getUser("user_2");
  assert.equal(store.sdkWorkspaceBanners(first)[0].id, banner.id);
  store.sdkMessageReceipt(first.id, banner.id, "dismissed");
  store.sdkMessageReceipt(first.id, banner.id, "dismissed");
  const log = workspaceSnapshot("diagnostics", new URLSearchParams({ source: "banner", q: banner.id }));
  assert.equal(log.data.length, 1);
  assert.equal(log.data[0].event_type, "dismissed");
  assert.equal(log.data[0].user_id, first.id);
  assert.equal(store.sdkWorkspaceBanners(first).some(row => row.id === banner.id), false);
  assert.equal(store.sdkWorkspaceBanners(second).some(row => row.id === banner.id), true);
  store.updateResource(banner.id, { data: { ...banner.data, expiresAt: "2020-01-01T00:00:00Z" } });
  assert.equal(store.sdkWorkspaceBanners(second).some(row => row.id === banner.id), false);
});

test("a published landing form keeps its survey version and records responses in its own workspace", async () => {
  const workspaceId = "landing_workspace";
  const scope = new URLSearchParams({ workspaceId });
  const survey = store.createResource({ type: "surveys", name: "Source survey", status: "Active", data: {
    workspaceId, questions: [{ id: "channel", label: "Preferred channel", type: "multiple_choice", options: ["SMS", "Email"], required: true }],
  } });
  const draft = store.createResource({ type: "landing-pages", name: "Survey landing", data: { workspaceId, slug: "survey-workspace-qa", title: "Survey landing", html: "<h1>Sign up</h1><script>alert(1)</script>", collectEmail: true, surveyId: survey.id } });
  assert.equal((await workspaceAction("landing-pages", { action: "preview", html: draft.data.html })).html, "<h1>Sign up</h1>");
  await assert.rejects(workspaceAction("landing-pages", { action: "publish", id: draft.id, workspaceId: "local", expectedUpdatedAt: draft.updatedAt }), /workspace/);
  const first = await workspaceAction("landing-pages", { action: "publish", id: draft.id, workspaceId, expectedUpdatedAt: draft.updatedAt });
  const page = getPublishedPage(draft.data.slug);
  store.updateResource(survey.id, { data: { ...survey.data, questions: [{ id: "new_channel", label: "New channel", type: "text", required: true }] } });
  assert.equal(getPublishedPage(draft.data.slug).survey.data.questions[0].id, "channel");
  assert.throws(() => submitLandingPage(draft.data.slug, { email: "lead@example.test", answers: { channel: ["SMS", "SMS"] } }), /valid options/);
  const wizard = structuredClone(defaultCanvasWizard);
  const trigger = { id: "landing-survey", type: "Interact with Landing Page", landingPageId: draft.id, interaction: "survey" };
  Object.assign(wizard.entry, { type: "action", startDate: "2025-01-01", triggers: [trigger.type], triggerDetails: [trigger] });
  wizard.audience.filters = [{ id: "lifecycle", field: "lifecycle", operator: "is", value: "New" }];
  const graph = {
    nodes: [
      { id: "entry", kind: "entry", label: "Entry", x: 0, y: 0 },
      { id: "update", kind: "update", label: "Mark submission", x: 0, y: 100, config: { attribute: "completed_landing_survey", value: "yes" } },
    ],
    edges: [["entry", "update"]],
  };
  const canvas = store.createCanvas({ name: "Landing survey entry", workspaceId, wizard, graph });
  assert.equal(store.launchCanvasGraph(canvas.id).entered, 0);
  submitLandingPage(draft.data.slug, { email: "lead@example.test", consent: true, publicationId: page.data.publicationId, answers: { channel: ["SMS"] } });
  const library = workspaceSnapshot("survey-library", scope);
  const response = library.responses.find(row => row.data.surveyId === survey.id);
  assert.equal(library.landingResponses[survey.id], 1);
  assert.equal(response.data.questionLabels.channel, "Preferred channel");
  assert.equal(store.workspacePreviewUser(workspaceId, "lead@example.test").id, response.data.userId);
  assert.equal(store.workspacePreviewUser("local", "lead@example.test"), null);
  assert.equal(workspaceSnapshot("survey-library", new URLSearchParams()).responses.some(row => row.id === response.id), false);
  assert.equal(store.getUser(response.data.userId).attributes.completed_landing_survey, "yes");
  const interactions = store.listResources("user-events").filter(row => row.data.userId === response.data.userId);
  assert.deepEqual(interactions.map(event => event.data.properties.interaction).sort(), ["form", "survey"]);
  submitLandingPage(draft.data.slug, { email: " LEAD@example.test ", publicationId: page.data.publicationId, answers: { channel: ["Email"] } });
  assert.equal(store.searchUsers("lead@example.test", 0, 20, workspaceId).total, 1);
  assert.equal(store.getUser(response.data.userId).emailSubscriptionStatus, "opted_in");
  assert.equal(workspaceSnapshot("survey-library", scope).landingResponses[survey.id], 2);
  await workspaceAction("landing-pages", { action: "publish", id: draft.id, workspaceId, expectedUpdatedAt: first.updatedAt });
  assert.throws(() => submitLandingPage(draft.data.slug, { email: "lead@example.test", publicationId: page.data.publicationId, answers: { channel: ["SMS"] } }), /page was updated/);
});

test("survey choices reject duplicate or blank labels", () => {
  for (const options of [["Same", " same "], ["Same", "   "]]) {
    assert.throws(() => store.createResource({ type: "surveys", name: "Invalid options", data: {
      questions: [{ id: "choice", label: "Pick a choice", type: "single_choice", options }],
    } }), /distinct, non-empty options/);
  }
  const survey = { ...defaultInAppSurvey(), multiple: true };
  assert.equal(prepareInAppPreview({ ...variantsFor({})[0], editorMode: "survey", survey }, {}).survey.helperText, "Select one or more.");
  assert.equal(prepareInAppPreview({ ...variantsFor({})[0], editorMode: "survey", survey: { ...survey, helperText: "Custom hint" } }, {}).survey.helperText, "Custom hint");
});

test("random email tests require an explicit address and retain the selected Liquid profile", async () => {
  const campaign = store.upsertCampaign({
    id: "cmp_random_email_test", name: "Random preview QA", channel: "email", status: "Draft",
    subject: "Hello {{first_name}}", body: "<p>Test email</p>",
    config: { emailSending: { fromAddress: "braze@mta-a348.bftmail.com" } },
  });
  const user = store.getUser("user_2");
  await assert.rejects(store.sendTestCampaign(campaign.id, { mode: "random", previewUserId: user.id }), /test email address/);
  await assert.rejects(store.sendTestCampaign(campaign.id, { mode: "random", recipient: "qa@example.test" }), /Load a preview user/);
  const result = await store.sendTestCampaign(campaign.id, { mode: "random", previewUserId: user.id, recipient: "qa@example.test" });
  assert.equal(result.recipient, "qa@example.test");
  assert.ok(result.message.subject.includes(user.firstName));
  assert.equal(result.capability.mode, "preview");
  const token = store.listResources("email-subscription-token").find(row => row.data.campaignId === campaign.id);
  assert.equal(token.data.previewOnly, true);
  assert.equal(token.data.userId, "");
  const subscription = await import("../app/email/subscription/[token]/route.ts");
  const checked = await subscription.POST(new Request("http://localhost", { method: "POST" }), { params: Promise.resolve({ token: token.id }) });
  assert.equal(checked.status, 200);
  assert.equal(store.getUser(user.id).emailSubscriptionStatus, user.emailSubscriptionStatus);
});

test("observability finds events beyond 10,000 rows and paginates within the workspace", () => {
  const workspaceId = "diagnostics_qa";
  const conn = new DatabaseSync(process.env.BRAZE_DATABASE_PATH);
  try {
    conn.prepare(`WITH RECURSIVE counter(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM counter WHERE n<10000)
      INSERT INTO message_events
      SELECT 'diag_new_'||n,'diag_owner','email','diag_user','delivered','2026-10-02T00:00:00.000Z',json_object('workspaceId',?)
      FROM counter`).run(workspaceId);
    conn.prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)").run("diag_oldest", "diag_owner", "email", "diag_user", "test_prepared", "2026-10-01T00:00:00.000Z", JSON.stringify({ workspaceId, nodeId: "late-search-step" }));
  } finally { conn.close(); }
  const fetchPage = (params = {}) => workspaceSnapshot("diagnostics", new URLSearchParams({ workspaceId, ...params }));
  const first = fetchPage();
  assert.equal(first.data.length, 50);
  assert.equal(first.counts.delivered, 10000);
  assert.equal(first.nextOffset, 50);
  assert.deepEqual(fetchPage({ offset: "10000" }).data.map(row => row.id), ["diag_oldest"]);
  assert.deepEqual(fetchPage({ q: "late-search-step", type: "prepared", environment: "Test" }).data.map(row => row.id), ["diag_oldest"]);
  assert.deepEqual(fetchPage({ workspaceId: "local", q: "diag_oldest" }).data, []);
});

test("an in-app survey advances its Canvas action path once and only appears in the owning workspace", () => {
  const workspaceId = "survey_canvas_workspace", userId = "survey_canvas_user";
  store.applyProfileRows([{ external_id: userId, email: "canvas-survey@example.test", first_name: "Dana", country: "US" }], workspaceId);
  const variant = { ...variantsFor({})[0], editorMode: "survey", survey: defaultInAppSurvey() };
  const wizard = structuredClone(defaultCanvasWizard);
  wizard.entry.timing = "immediate";
  wizard.audience.filters = [{ id: "country", field: "country", operator: "is", value: "US" }];
  const graph = {
    nodes: [
      { id: "entry", kind: "entry", label: "Entry", x: 0, y: 0 },
      { id: "survey", kind: "message", label: "Survey step", x: 0, y: 100, config: { channel: "iam", message: variant.survey.title, iamVariants: [variant] } },
      { id: "actions", kind: "action_paths", label: "Wait for reply", x: 0, y: 200, config: { evaluationValue: 10, evaluationUnit: "Minutes", paths: [
        { id: "submitted", name: "Submitted", nextNodeId: "yes", triggers: [{ id: "survey-response", type: "Interact With Step", stepScope: "previous", interaction: "submitted_iam_survey" }] },
        { id: "everyone_else", name: "Everyone Else", nextNodeId: "no" },
      ] } },
      { id: "yes", kind: "update", label: "Mark response", x: 0, y: 300, config: { attribute: "survey_result", value: "submitted" } },
      { id: "no", kind: "update", label: "Mark timeout", x: 200, y: 300, config: { attribute: "survey_result", value: "timeout" } },
    ],
    edges: [["entry", "survey"], ["survey", "actions"], ["actions", "yes"], ["actions", "no"]],
  };
  const canvas = store.createCanvas({ name: "Survey action path", workspaceId, wizard, graph });
  const run = store.launchCanvasGraph(canvas.id, { at: new Date(Date.now() - 1000).toISOString() });
  assert.equal(run.completed, 0);
  const [message] = store.sdkCampaignMessages(userId).in_app_messages;
  assert.equal(message.data.canvasId, canvas.id);
  store.submitSdkSurvey(userId, message.id, ["choice_1"]);
  store.submitSdkSurvey(userId, message.id, ["choice_1"]);
  assert.equal(store.getUser(userId).attributes.survey_result, "submitted");
  assert.equal(store.getCanvasWorkspace(canvas.id).runs.find(item => item.id === run.id).completed, 1);
  const params = new URLSearchParams({ workspaceId });
  const library = workspaceSnapshot("survey-library", params);
  assert.equal(library.entries.find(row => row.data.ownerId === canvas.id).data.responses, 1);
  assert.equal(workspaceSnapshot("diagnostics", params).data.filter(row => row.event_type === "survey_submitted").length, 1);
  assert.equal(workspaceSnapshot("diagnostics", new URLSearchParams()).data.some(row => row.campaign_id === canvas.id), false);
});
