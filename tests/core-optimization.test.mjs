import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export {}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const candidate = new URL(specifier, context.parentURL);
    if (!/\.[a-z]+$/i.test(candidate.pathname) && existsSync(fileURLToPath(candidate) + '.ts')) return next(candidate.href + '.ts', context);
  }
  return next(specifier, context);
} });

const directory = mkdtempSync(join(tmpdir(), 'braze-optimization-'));
process.env.BRAZE_DATABASE_PATH = join(directory, 'fixture.sqlite');
process.env.MESSAGE_DELIVERY_ENABLED = 'false';
process.env.PUSH_TEST_GATEWAY_ENABLED = 'true';

const store = await import('../lib/braze-store.ts');
const sdk = await import('../app/api/sdk/route.ts');
const { defaultCanvasWizard } = await import('../lib/canvas-wizard-model.ts');
const { defaultPredictiveDefinition } = await import('../lib/predictive-model.ts');
const { predictiveVersion, getPredictiveUserScores } = await import('../lib/predictive-store.ts');
const predictive = await import('../lib/predictive-service.ts');
const db = store.predictiveDatabase();
after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });

const start = '2026-10-01T12:00:00.000Z';
const day = offset => new Date(Date.parse(start) + offset * 86400000).toISOString();
const node = (id, kind, config = {}) => ({ id, kind, label: id, x: 0, y: 100, config });
function addUser(workspaceId, id) {
  store.applyProfileRows([{ external_id: id, email: id + '@example.invalid', country: 'QA', attributes: { timezone: 'UTC' } }], workspaceId);
}
function sdkApp(workspaceId) {
  return store.createResource({ type: 'app-settings', name: 'Integration QA app', status: 'Active',
    data: { workspaceId, platform: 'Web', packageId: workspaceId + '.example.invalid', apiIdentifier: workspaceId + '-key' } });
}
async function registerDevice(app, userId, fields = {}) {
  const response = await sdk.POST(new Request('http://localhost/api/sdk', {
    method: 'POST', headers: { 'X-App-Identifier': app.data.apiIdentifier },
    body: JSON.stringify({ external_id: userId, push_device: { id: 'web-1', token: 'token-' + userId, platform: 'Web', ...fields } }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
}
function makeCanvas(workspaceId, nodes, edges, segmentId, send) {
  const wizard = structuredClone(defaultCanvasWizard);
  wizard.entry.type = send ? 'scheduled' : 'api';
  wizard.entry.timing = 'immediate';
  if (send) Object.assign(wizard.send, send);
  if (segmentId) wizard.audience.segmentIds = [segmentId];
  else wizard.audience.filters = [{ id: 'country', field: 'country', operator: 'is', value: 'QA' }];
  return store.createCanvas({ name: workspaceId, workspaceId, wizard, graph: { nodes, edges } });
}
function events(ownerId) {
  return store.activityLog(1000).filter(row => row.campaign_id === ownerId);
}

test('a future Canvas message reserves shared quota against an earlier Campaign and local Push receipts are idempotent', async () => {
  const workspaceId = 'priority-integration', userId = 'priority-user';
  addUser(workspaceId, userId);
  const app = sdkApp(workspaceId);
  await registerDevice(app, userId);
  await registerDevice(app, userId, { token: 'rotated-token' });
  store.saveFrequencyCapping({
    enabled: true, rules: [{ id: 'daily', type: 'any', messages: 1, seconds: 86400 }],
    categories: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }],
    prioritization: { enabled: true, categoryIds: ['high', 'low'] },
  }, store.getFrequencyCappingSnapshot(workspaceId).updatedAt, workspaceId);
  const delivery = { prioritizeMessages: true, frequencyCategoryId: 'high', priorityRetryDays: 0 };
  const canvas = makeCanvas(workspaceId, [
    node('entry','entry'), node('delay','delay',{ delayMode: 'duration', delayValue: 1, delayUnit: 'Hours' }),
    node('push','message',{ channel: 'push', subject: 'High', message: 'Hello', channelValues: { platforms: ['Web'] } }),
  ], [['entry','delay'],['delay','push']], undefined, delivery);
  assert.equal(store.launchCanvasGraph(canvas.id, { at: start }).entered, 1);

  const campaign = store.upsertCampaign({
    id: 'priority-low', name: 'Low priority', channel: 'push', status: 'Active', schedule: 'Scheduled',
    subject: 'Low', body: 'Hello', config: {
      workspaceId, controlGroup: 0, channelValues: { platforms: ['Web'] },
      delivery: { timing: 'now', prioritizeMessages: true, frequencyCategoryId: 'low', priorityRetryDays: 1 },
    },
  });
  store.createResource({ id: 'priority-low-job', type: 'campaign-jobs', name: campaign.name, status: 'Pending',
    data: { campaignId: campaign.id, userId, dueAt: start, attempts: 0 } });
  const webhook = store.upsertCampaign({
    id: 'priority-webhook', name: 'Low priority webhook', channel: 'webhook', status: 'Active', schedule: 'One time', body: '{"ready":true}',
    config: { workspaceId, controlGroup: 0, channelValues: { method: 'POST', url: 'https://example.invalid/hook' },
      delivery: { timing: 'now', prioritizeMessages: true, frequencyCategoryId: 'low', priorityRetryDays: 0 } },
  });
  store.createResource({ id: 'priority-webhook-job', type: 'campaign-jobs', name: webhook.name, status: 'Pending',
    data: { campaignId: webhook.id, userId, dueAt: start, attempts: 0 } });

  await store.processCanvasRuntime(start);
  const retry = events(campaign.id).find(row => row.event_type === 'priority_retry');
  assert.ok(retry, JSON.stringify(events(campaign.id)));
  assert.equal(JSON.parse(retry.data_json).retryAt, day(1));
  const skipped = events(webhook.id).find(row => row.event_type === 'priority_skipped');
  assert.ok(skipped, JSON.stringify(store.getResource('priority-webhook-job').data));
  assert.equal(JSON.parse(skipped.data_json).priority.higherCategoryId, 'high');
  assert.deepEqual(store.pushTestGatewaySnapshot(workspaceId).deliveries, []);

  const highDue = '2026-10-01T13:00:00.000Z';
  await Promise.all([store.processCanvasRuntime(highDue), store.processCanvasRuntime(highDue)]);
  const [deliveryAttempt] = store.pushTestGatewaySnapshot(workspaceId).deliveries;
  assert.equal(deliveryAttempt?.owner_id, canvas.id);
  assert.equal(deliveryAttempt.status, 'accepted');
  assert.equal('token' in deliveryAttempt, false);
  assert.deepEqual(store.pushTestGatewaySnapshot('another-workspace').deliveries, []);
  assert.throws(() => store.pushTestGatewayReceipt('another-workspace', deliveryAttempt.id, 'delivery-1', 'delivered'), /workspace/);
  assert.deepEqual(store.pushTestGatewayReceipt(workspaceId, deliveryAttempt.id, 'delivery-1', 'delivered'), { status: 'delivered', duplicate: false });
  assert.deepEqual(store.pushTestGatewayReceipt(workspaceId, deliveryAttempt.id, 'delivery-1', 'delivered'), { status: 'delivered', duplicate: true });
  assert.equal(store.pushTestGatewayReceipt(workspaceId, deliveryAttempt.id, 'open-1', 'opened').status, 'opened');
  assert.equal(events(canvas.id).filter(row => row.event_type === 'test_delivered').length, 1);
  assert.equal(events(canvas.id).some(row => row.event_type === 'delivered'), false);
  await store.processCanvasRuntime(day(1));
  assert.equal(store.pushTestGatewaySnapshot(workspaceId).deliveries.filter(row => row.owner_id === campaign.id).length, 1);
  await registerDevice(app, userId, { enabled: false });
  store.createResource({ id: 'priority-disabled-job', type: 'campaign-jobs', name: campaign.name, status: 'Pending',
    data: { campaignId: campaign.id, userId, dueAt: day(2), attempts: 0 } });
  await store.processCanvasRuntime(day(2));
  assert.equal(store.pushTestGatewaySnapshot(workspaceId).deliveries.length, 2);
  assert.equal(events(campaign.id).filter(row => row.event_type === 'test_prepared').length, 1);
});

test('daily Segment Extension membership, user labels and resource tags stay in scope', async () => {
  const workspaceId = 'extension-integration', userId = 'ext-reader', other = 'ext-other';
  addUser(workspaceId, userId);
  addUser(workspaceId, other);
  addUser('foreign-extension', 'ext-foreign');
  store.trackProfileEvent({ userId, name: 'article_read', source: 'custom', createdAt: start, properties: { tier: 'featured' } });
  store.trackProfileEvent({ userId: other, name: 'article_read', source: 'custom', createdAt: start, properties: { tier: 'standard' } });
  store.trackProfileEvent({ userId: 'ext-foreign', name: 'article_read', source: 'custom', createdAt: start, properties: { tier: 'featured' } });

  const base = store.createResource({ type: 'segments', name: 'Local audience', status: 'Active', data: { workspaceId, filters: [{ id: 'country', field: 'country', operator: 'is', value: 'QA' }] } });
  const definition = { baseSegmentId: base.id, operator: 'AND', daily: true,
    conditions: [{ id: 'read', event: 'article_read', days: 7, count: 1, operator: 'at_least', property: 'tier', value: 'featured' }] };
  assert.equal(store.segmentExtensionAction(workspaceId, { action: 'preview', definition }, start).members, 1);
  const saved = store.segmentExtensionAction(workspaceId, { action: 'save', name: 'Featured readers', definition }, start);
  assert.equal(saved.version, 0);
  await store.processCanvasRuntime(day(1));
  const [published] = store.segmentExtensionsSnapshot(workspaceId).data;
  assert.equal(published.version, 1);
  assert.deepEqual(store.getResource(saved.id).data.userIds, [userId]);
  const rule = { id: 'extension', field: 'membership:extension', operator: 'equals', value: 'true', params: { extensionId: saved.id } };
  assert.deepEqual(store.configuredAudienceUsers({
    channel: 'push', config: { workspaceId, audienceGroups: [{ id: 'target', operator: 'AND', rules: [rule] }] },
  }).map(user => user.id), [userId]);
  assert.throws(() => store.segmentExtensionAction('foreign-extension', { action: 'refresh', id: saved.id, expectedUpdatedAt: published.updatedAt }, day(1)), /workspace/);
  store.updateResource(base.id, { status: 'Archived' });
  const failure = store.segmentExtensionAction(workspaceId, { action: 'refresh', id: saved.id, expectedUpdatedAt: published.updatedAt }, day(1));
  assert.equal(failure.status, 'Failed');
  assert.equal(failure.version, 1);
  assert.deepEqual(store.getResource(saved.id).data.userIds, [userId]);

  store.changeWorkspaceUserLabels(workspaceId, [userId, other], ['Engaged','engaged'], 'add');
  assert.equal(store.campaignFormCapabilities(workspaceId).attributeTypes.user_labels, 'array');
  assert.throws(() => store.changeWorkspaceUserLabels(workspaceId, [userId, 'ext-foreign'], ['Engaged'], 'remove'), /workspace/);
  assert.deepEqual(store.getUser(userId).attributes.user_labels, ['engaged']);
  store.changeWorkspaceUserLabels(workspaceId, [userId], ['ENGAGED'], 'remove');
  assert.deepEqual(store.getUser(userId).attributes.user_labels, []);

  const tagged = store.createResource({ type: 'segments', name: 'Tag fixture', data: { workspaceId } });
  store.bulkTagResources('segments', [tagged.id], ['Initial'], workspaceId, 'add');
  store.bulkTagResources('segments', [tagged.id], ['Second'], workspaceId, 'add');
  store.bulkTagResources('segments', [tagged.id], ['Initial'], workspaceId, 'remove');
  assert.deepEqual(store.getResource(tagged.id).data.tags, ['Second']);
  store.bulkTagResources('segments', [tagged.id], [], workspaceId, 'replace');
  assert.deepEqual(store.getResource(tagged.id).data.tags, []);
});

test('an SDK pull uses current IAM priority and order for already-prepared messages', () => {
  const workspaceId = 'iam-integration', userId = 'iam-rank-user';
  addUser(workspaceId, userId);
  for (const [id, order] of [['iam-priority-one', 2], ['iam-priority-two', 1]]) {
    store.upsertCampaign({ id, name: id, channel: 'iam', status: 'Active', config: { workspaceId, delivery: { iamPriority: 'High', iamOrder: order } } });
    store.createResource({ id: id + '-sdk', type: 'sdk-messages', status: 'Available', name: id,
      data: { workspaceId, userId, campaignId: id, channel: 'iam', priority: 'Low', order: 15, payload: {} } });
  }
  const shown = () => store.sdkCampaignMessages(userId).in_app_messages.map(row => row.data.campaignId);
  assert.deepEqual(shown(), ['iam-priority-two']);
  const current = store.getCampaign('iam-priority-one');
  store.upsertCampaign({ ...current, config: { ...current.config, delivery: { iamPriority: 'High', iamOrder: 0 } } });
  assert.deepEqual(shown(), ['iam-priority-one']);
});

test('real LightGBM scoring drives a Segment, an Agent fallback, and a local Push receipt', async t => {
  const workspaceId = 'prediction-to-push';
  const userId = 'prediction-user-230';
  const insertUser = db.prepare('INSERT INTO users(id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json) VALUES(?,?,?,?,?,?,?,?)');
  const insertEvent = db.prepare("INSERT INTO resources VALUES(?, 'user-events', 'session_start', 'Recorded', '', ?, ?)");
  db.exec('BEGIN');
  for (let i = 0; i < 240; i++) {
    const id = 'prediction-user-' + i;
    insertUser.run(id, id + '@example.invalid', 'QA', 'QA', 'New', 1, 1, JSON.stringify({ workspaceId, created_at: day(-100) }));
    const record = offset => insertEvent.run(crypto.randomUUID(), start, JSON.stringify({ workspaceId, userId: id, createdAt: day(offset) }));
    record(-.25);
    if (i >= 120) record(.25);
    if (i >= 180) record(1.25);
  }
  db.exec('COMMIT');
  const definition = { ...defaultPredictiveDefinition(), fullFilter: true, windowDays: 1,
    churn: { operator: 'AND', rules: [{ id: 'session', action: 'do_not', eventType: 'session', eventName: 'session' }] } };
  let { model } = predictive.createPredictiveEvent({ workspaceId, name: 'QA churn prediction', kind: 'churn', mode: 'full', definition });
  const action = (name, at) => predictive.predictiveAction(model.id, { workspaceId, action: name, expectedUpdatedAt: model.updatedAt }, at, 'churn');
  model = (await action('build', start)).model;
  assert.equal(model.status, 'Collecting');
  const work = await predictive.processPredictiveWork({ workspaceId, at: day(1) });
  assert.equal(work.results[0]?.state, 'Succeeded', JSON.stringify(work));
  const detail = predictive.getPredictiveEvent(model.id, workspaceId, 0, 100, false, 'churn');
  model = detail.model;
  assert.equal(model.scoreCount, 120);
  assert.match(detail.analytics.engine, /LightGBM/);
  assert.match(predictiveVersion(db, model).model_text, /tree\nversion=/);
  assert.ok(getPredictiveUserScores(db, workspaceId, userId).length);
  assert.deepEqual(getPredictiveUserScores(db, 'local', userId), []);
  const { resource: segment } = await action('create-segment', day(1));

  const app = sdkApp(workspaceId);
  await registerDevice(app, userId);
  const agent = store.createResource({ type: 'canvas-step-agents', name: 'QA Agent', status: 'Active',
    data: { workspaceId, objective: 'Choose a follow-up score', instructions: 'Return a numeric score', fallbackOutput: 9 } });
  const canvas = makeCanvas(workspaceId, [
    node('entry','entry'), node('agent','agent',{ agentId: agent.id, outputVariable: 'score', outputType: 'Number' }),
    node('profile','update',{ updateMode: 'ui', updates: [{ id: 'score', attribute: 'last_agent_score', action: 'update', value: '{{canvas_context.score}}', personalize: true }] }),
    node('push','message',{ channel: 'push', subject: 'Score', message: 'Hello', channelValues: { platforms: ['Web'] } }),
  ], [['entry','agent'],['agent','profile'],['profile','push']], segment.id);

  process.env.CANVAS_AGENT_ENDPOINT = 'https://agent.example.invalid/jobs';
  process.env.CANVAS_AGENT_API_KEY = 'fixture-key';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'completed', output: 'invalid number' }));
  try {
    store.launchCanvasGraph(canvas.id, { at: day(1) });
    const run = store.triggerCanvas(canvas.id, [userId, 'prediction-user-0'], {}, 'score-audience', day(1));
    assert.equal(run.entered, 1);
    await store.processCanvasRuntime(day(1));
    await store.processCanvasRuntime(day(1));
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(store.getUser(userId).attributes.last_agent_score, 9);
    assert.equal(store.getCanvasWorkspace(canvas.id).runs.find(row => row.id === run.id).completed, 1);
    const fallback = events(canvas.id).find(row => row.event_type === 'agent_fallback');
    assert.ok(fallback);
    assert.equal(JSON.parse(fallback.data_json).outputSource, 'fallback');
    const [delivery] = store.pushTestGatewaySnapshot(workspaceId).deliveries;
    assert.equal(delivery?.owner_id, canvas.id);
    assert.equal(store.pushTestGatewayReceipt(workspaceId, delivery.id, 'prediction-delivery', 'delivered').status, 'delivered');
  } finally {
    delete process.env.CANVAS_AGENT_ENDPOINT;
    delete process.env.CANVAS_AGENT_API_KEY;
  }
});
