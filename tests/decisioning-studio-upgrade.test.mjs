import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export {}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const path = new URL(specifier, context.parentURL);
    if (!/\.[a-z]+$/i.test(path.pathname) && existsSync(fileURLToPath(path) + '.ts')) return next(path.href + '.ts', context);
  }
  return next(specifier, context);
} });
process.env.BRAZE_DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'decisioning-studio-upgrade-')), 'test.sqlite');
process.env.MESSAGE_DELIVERY_ENABLED = 'false';

const store = await import('../lib/braze-store.ts');
const svc = await import('../lib/decisioning-service.ts');
const { defaultDecisioningConfig, defaultDecisioningAction } = await import('../lib/decisioning-model.ts');
const db = store.predictiveDatabase();

function setup(t, workspaceId) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-01T10:00:00.000Z') });
  const userId = `${workspaceId}-1`;
  store.applyProfileRows([{ external_id: userId, email: `${userId}@example.test`, attributes: { workspaceId } }]);
  const segment = store.createResource({ type: 'segments', name: 'Audience', status: 'Active', data: { workspaceId, filters: [] } });
  const config = defaultDecisioningConfig('go');
  config.segmentId = segment.id;
  config.repeatDays = 0;
  config.schedule.quietStart = config.schedule.quietEnd = '00:00';
  Object.assign(config.actions[0], { subject: 'An offer', body: '<p>Our offer</p>' });
  const draft = svc.createDecisioningDraft({ workspaceId, name: 'Creative test', data: { config } });
  const published = svc.promoteDecisioning(draft.id, { workspaceId, expectedUpdatedAt: draft.updatedAt });
  const agent = svc.decisioningAction(draft.id, { workspaceId, expectedUpdatedAt: published.updatedAt, action: 'launch' });
  const publish = (revision, newConfig) => {
    const updated = svc.saveDecisioningDraft(agent.id, { workspaceId, expectedUpdatedAt: revision, data: { config: newConfig } });
    return svc.promoteDecisioning(agent.id, { workspaceId, expectedUpdatedAt: updated.updatedAt });
  };
  return { workspaceId, userId, config, agent, publish };
}

function message(input, type, extra = {}) {
  const id = `${input.dispatchId}-${type}`;
  db.prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(id, input.expectedCampaignId, 'email', input.userId, type, new Date().toISOString(), JSON.stringify({
    workspaceId: input.workspaceId,
    runtimeDispatchId: input.dispatchId,
    decisioning: { agentId: input.agentId, decisionId: input.decisionId, dispatchId: input.dispatchId },
    ...extra,
  }));
  return id;
}

test('a compatible Go publication preserves learning and ingests late feedback once', async t => {
  const { workspaceId, userId, config, agent, publish } = setup(t, 'go-retain');
  const send = () => svc.processDecisioningWork({ workspaceId, agentId: agent.id, limit: 1, async dispatch(input) {
    message(input, 'accepted');
    message(input, 'clicked');
    return { accepted: true, status: 'accepted' };
  } });
  await send();
  t.mock.timers.setTime(Date.parse('2026-11-02T10:00:01Z'));
  assert.equal(svc.processDecisioningLearning({ workspaceId }).learned, 1);
  const trained = svc.previewDecisioning(agent.id, { workspaceId, userId }).candidates[0].score;
  await send();
  const extra = { ...defaultDecisioningAction(), subject: 'Second offer', body: '<p>New creative</p>' };
  const next = publish(agent.updatedAt, { ...config, actions: [...config.actions, extra] });
  assert.notEqual(next.versionId, agent.versionId);
  assert.equal(svc.previewDecisioning(agent.id, { workspaceId, userId }).candidates[0].score, trained);
  t.mock.timers.setTime(Date.parse('2026-11-03T10:00:02Z'));
  assert.equal(svc.processDecisioningLearning({ workspaceId }).learned, 1);
  assert.equal(svc.processDecisioningLearning({ workspaceId }).learned, 0);
  assert.equal(svc.getDecisioningReport(agent.id, workspaceId).policyUpdates, 2);
  const changed = { ...config.actions[0], subject: 'Different offer' };
  publish(next.updatedAt, { ...config, actions: [changed, extra] });
  assert.equal(svc.getDecisioningReport(agent.id, workspaceId).policyUpdates, 0);
});

test('Go email reporting separates provider acceptance and engagement from the learning signal', async t => {
  const { workspaceId, agent } = setup(t, 'go-report');
  let sent;
  await svc.processDecisioningWork({ workspaceId, agentId: agent.id, limit: 1, async dispatch(input) {
    sent = input;
    message(input, 'accepted');
    message(input, 'opened');
    message(input, 'clicked');
    message(input, 'bot_clicked', { bot: true });
    return { accepted: true, status: 'accepted' };
  } });
  const route = await import('../app/api/decisioning/[id]/[operation]/route.ts');
  const context = { params: Promise.resolve({ id: agent.id, operation: 'email-performance' }) };
  const report = async day => {
    const response = await route.GET(new Request(`http://local/api/report?workspaceId=${workspaceId}&from=${day}&to=${day}`), context);
    assert.equal(response.status, 200);
    return response.json();
  };
  const result = await report('2026-11-01');
  assert.equal(result.totals.sent, 1);
  assert.equal(result.totals.delivered, 0);
  assert.equal(result.totals.uniqueOpens, 1);
  assert.equal(result.totals.uniqueClicks, 1);
  assert.equal(result.byCohort.AI.sent + result.byCohort.Random.sent, 1);
  assert.equal((await report('2026-10-31')).totals.sent, 0);
  assert.equal(svc.getDecisioningDetail(agent.id, workspaceId).decisionLog.find(d => d.id === sent.decisionId).reward, null);

  t.mock.timers.setTime(Date.parse('2026-11-01T10:04:00Z'));
  message(sent, 'delivered', { external: true });
  assert.equal((await report('2026-11-01')).totals.delivered, 0);
  const tokenEnv = 'BRAZE_DECISIONING_TEST_EMAIL_TOKEN';
  process.env.BRAZE_DECISIONING_EMAIL_RECEIPT_TOKENS = JSON.stringify({ [workspaceId]: tokenEnv });
  process.env[tokenEnv] = 'fixture-email-receipts-2026';
  t.after(() => { delete process.env.BRAZE_DECISIONING_EMAIL_RECEIPT_TOKENS; delete process.env[tokenEnv]; });
  const receipt = (type, token) => route.POST(new Request('http://local/api/email-receipts', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ workspaceId, type, dispatchId: sent.dispatchId, eventId: `fixture-${type}` }),
  }), { params: Promise.resolve({ id: agent.id, operation: 'email-receipts' }) });
  assert.equal((await receipt('delivered', 'invalid')).status, 401);
  assert.deepEqual(await (await receipt('delivered', process.env[tokenEnv])).json(), { recorded: true, duplicate: false });
  assert.deepEqual(await (await receipt('delivered', process.env[tokenEnv])).json(), { recorded: true, duplicate: true });
  assert.equal((await receipt('hard_bounce', process.env[tokenEnv])).status, 200);
  const subscription = await import('../app/email/subscription/[token]/route.ts');
  const unsubscribe = store.createResource({ type: 'email-subscription-token', name: 'Unsubscribe fixture', data: {
    action: 'unsubscribe', userId: sent.userId, campaignId: sent.expectedCampaignId, workspaceId,
    expiresAt: Date.now() + 60_000, runtimeDispatchId: sent.dispatchId,
    decisioning: { agentId: agent.id, decisionId: sent.decisionId, dispatchId: sent.dispatchId },
  } });
  assert.equal((await subscription.POST(new Request('http://local/email/subscription', { method: 'POST' }), { params: Promise.resolve({ token: unsubscribe.id }) })).status, 200);
  const updated = await report('2026-11-01');
  assert.equal(updated.totals.delivered, 1);
  assert.equal(updated.totals.bounced, 1);
  assert.equal(updated.totals.unsubscribed, 1);
  assert.equal(updated.totals.uniqueClicks, 1);
});

test('a Go creative library supplies the combinations that actual scheduled dispatch uses', async t => {
  const { workspaceId, userId, config, agent, publish } = setup(t, 'go-library');
  const { defaultGoCreative } = await import('../lib/decisioning-creatives.ts');
  const base = { ...defaultGoCreative(), name: 'Seasonal creative', body: '<a href="{{decisioning.cta_url}}">{{decisioning.cta_text}}</a>',
    subjects: [{ id: 'light', value: 'Here is your offer' }, { id: 'bold', value: 'An offer for today' }],
    ctas: [{ id: 'visit', text: 'View offer', url: 'https://shop.example.test' }, { id: 'browse', text: 'Browse now', url: 'https://shop.example.test/list' }],
  };
  publish(agent.updatedAt, { ...config, actions: [], goCreatives: [base] });
  const preview = svc.previewDecisioning(agent.id, { workspaceId, userId });
  assert.equal(preview.candidates.length, 4);
  assert.ok(preview.candidates.every(action => !action.reasons.length));
  let dispatched;
  await svc.processDecisioningWork({ workspaceId, agentId: agent.id, limit: 1, async dispatch(input) {
    dispatched = input;
    message(input, 'accepted');
    return { accepted: true, status: 'accepted' };
  } });
  assert.ok(preview.candidates.some(action => action.actionId === dispatched.action.id));
  assert.ok(base.subjects.some(option => option.value === dispatched.action.subject));
  assert.ok(base.ctas.some(option => dispatched.action.body.includes(option.text) && dispatched.action.body.includes(option.url)));
  assert.equal(svc.getDecisioningDetail(agent.id, workspaceId).decisionLog[0].actionId, dispatched.action.id);
});
