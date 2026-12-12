import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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

const dir = mkdtempSync(join(tmpdir(), 'braze-frequency-audience-'));
Object.assign(process.env, {
  BRAZE_DATABASE_PATH: join(dir, 'test.sqlite'),
  MESSAGE_DELIVERY_ENABLED: 'true',
  MESSAGE_DELIVERY_ENDPOINT: 'https://gateway.example.test/delivery',
  MESSAGE_DELIVERY_API_KEY: 'fixture-key',
  KAKAO_GATEWAY_WORKSPACES: 'kakao-test',
});
delete process.env.RESEND_API_KEY;
const store = await import('../lib/braze-store.ts');
const { createManagedSubscriptionGroup } = await import('../lib/audience-management-store.ts');
const { defaultCanvasWizard, canvasWizardIssues } = await import('../lib/canvas-wizard-model.ts');
const { canvasNextEntryAt } = await import('../lib/canvas-runtime-model.ts');
const { subscriptionDateRange } = await import('../lib/audience-management-model.ts');
const { frequencyChannel } = await import('../lib/frequency-capping-model.ts');
const { messageDeliveryCapability } = await import('../lib/message-delivery.ts');
const { POST: subscriptionRoute } = await import('../app/api/subscription-groups/route.ts');
const { GET: frequencyRoute } = await import('../app/api/frequency-capping/route.ts');
after(() => { store.predictiveDatabase().close(); rmSync(dir, { recursive: true, force: true }); });

test('workspace frequency API labels follow active MMS capabilities without splitting the SMS quota', async () => {
  const read = async workspace => (await frequencyRoute(new Request('http://localhost/api/frequency-capping?workspaceId=' + workspace)).json()).capabilities.smsChannelLabel;
  createManagedSubscriptionGroup({ name: 'SMS', channel: 'SMS' }, 'sms-only');
  const mms = createManagedSubscriptionGroup({ name: 'MMS', channel: 'SMS', capabilities: { sms: true, mms: true, rcs: false } }, 'with-mms');
  assert.equal(await read('sms-only'), 'SMS');
  assert.equal(await read('with-mms'), 'SMS/MMS/RCS');
  store.updateSubscriptionGroup(mms.id, { status: 'Archived' }, 'with-mms');
  assert.equal(await read('with-mms'), 'SMS');
  assert.deepEqual(['sms', 'mms', 'rcs'].map(frequencyChannel), ['sms', 'sms', 'sms']);
});

test('email estimates and sends match after an explicit include-unsubscribed selection', async t => {
  const workspaceId = 'email-subscription-parity';
  const users = [
    { external_id: 'email-opted', email: 'opted@example.test', email_subscription_status: 'opted_in' },
    { external_id: 'email-subscribed', email: 'subscribed@example.test', email_subscription_status: 'subscribed' },
    { external_id: 'email-unsubscribed', email: 'unsubscribed@example.test', email_subscription_status: 'unsubscribed' },
    { external_id: 'email-suppressed', email: 'suppressed@example.test', email_subscription_status: 'unsubscribed' },
    { external_id: 'email-no-group', email: 'no-group@example.test', email_subscription_status: 'unsubscribed' },
  ];
  store.applyProfileRows(users, workspaceId);
  const group = createManagedSubscriptionGroup({ name: 'Email', channel: 'Email' }, workspaceId);
  for (const { external_id } of users.slice(0, 4)) store.setSubscriptionMember(group.id, external_id, 'subscribed');
  store.createResource({ type: 'audience-suppression-lists', name: 'Suppressed email', status: 'Active', data: {
    workspaceId, audienceGroups: [{ id: 'exclude', operator: 'AND', exclude: false, rules: [
      { id: 'email', field: 'id', operator: 'equals', value: 'email-suppressed' },
    ] }],
  } });
  const gateway = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'email-accepted' }));
  for (const [mode, expected] of [
    ['all', ['opted@example.test', 'subscribed@example.test']],
    ['opted-in', ['opted@example.test']],
    ['all-including-unsubscribed', ['opted@example.test', 'subscribed@example.test', 'unsubscribed@example.test']],
  ]) {
    gateway.mock.resetCalls();
    const campaign = store.upsertCampaign({
      id: `cmp_email_parity_${mode}`, name: mode, channel: 'email', subject: 'Receipt', body: '<p>Receipt</p>',
      config: { workspaceId, controlGroup: 0, subscribeEligibility: mode, subscriptionGroupId: group.id },
    });
    assert.equal(store.estimateConfiguredAudience(campaign).reachable, expected.length);
    const launch = await store.launchCampaign(campaign.id);
    assert.equal(launch.run.accepted, expected.length);
    assert.deepEqual(gateway.mock.calls.map(({ arguments: args }) => JSON.parse(args[1].body).recipient).sort(), expected);
  }

  gateway.mock.resetCalls();
  const legacy = store.upsertCampaign({
    id: 'cmp_legacy_mail_queue', name: 'Legacy queued mail', schedule: 'API-triggered', channel: 'email',
    subject: 'Receipt', body: '<p>Receipt</p>', config: { workspaceId, controlGroup: 0, subscribeEligibility: 'all' },
  });
  await store.launchCampaign(legacy.id);
  store.triggerCampaign(legacy.id, ['email-subscribed']);
  store.applyProfileRows([{ external_id: 'email-subscribed', email_subscription_status: 'unsubscribed' }], workspaceId);
  await store.processCampaignJobs();
  assert.equal(gateway.mock.callCount(), 0, 'An already queued legacy all send must still exclude a newly unsubscribed user');
});

test('Campaign and Canvas evaluate nested AND/OR and exclusion groups in the same order', () => {
  const workspaceId = 'group-parity';
  store.applyProfileRows([
    { external_id: 'aud-us', country: 'US' },
    { external_id: 'aud-ca', country: 'CA' },
    { external_id: 'aud-exclude', country: 'US' },
    { external_id: 'aud-mx', country: 'MX' },
  ], workspaceId);
  const rule = (field, value) => ({ id: value, field, operator: 'equals', value });
  const groups = [
    { id: 'exclude', operator: 'AND', exclude: true, rules: [rule('id', 'aud-exclude'), rule('country', 'US')] },
    { id: 'us', operator: 'AND', rules: [rule('country', 'US')] },
    { id: 'ca', operator: 'OR', rules: [rule('country', 'CA')] },
  ];
  const draft = { channel: 'push', config: { workspaceId, audienceGroups: groups, audienceGroupOperator: 'OR' } };
  const audience = { ...defaultCanvasWizard.audience, filterGroups: groups, groupOperator: 'OR' };
  assert.deepEqual(store.configuredAudienceUsers(draft).map(user => user.id), ['aud-ca', 'aud-us']);
  assert.equal(store.previewCanvasAudience(audience, workspaceId).matching, 2);
  assert.equal(store.previewCanvasAudience(audience, workspaceId, 'aud-exclude').lookup.matchesFilters, false);
  assert.equal(store.previewCanvasAudience({ ...audience, groupOperator: 'AND' }, workspaceId).matching, 0);
  const canvas = store.createCanvas({
    workspaceId, name: 'Grouped audience',
    wizard: { ...defaultCanvasWizard, audience, entry: { ...defaultCanvasWizard.entry, timing: 'immediate' } },
    graph: {
      nodes: [{ id: 'entry', kind: 'entry', label: 'Entry', x: 0, y: 0 },
        { id: 'after', kind: 'update', label: 'After entry', x: 0, y: 1, config: { attribute: 'entered', value: 'yes' } }],
      edges: [['entry', 'after']],
    },
  });
  assert.equal(store.launchCanvasGraph(canvas.id).entered, 2);
});

test('KakaoTalk gateway retries idempotently and Campaign and Canvas compete for the same quota', async t => {
  const workspaceId = 'kakao-test';
  const response = await subscriptionRoute(new Request('http://localhost/api/subscription-groups', {
    method: 'POST',
    body: JSON.stringify({ workspaceId, name: 'KakaoTalk group', channel: 'KakaoTalk' }),
  }));
  assert.equal(response.status, 201);
  const group = await response.json();
  const users = ['kakao-high', 'kakao-canvas', 'kakao-invalid'];
  store.applyProfileRows(users.map((external_id, i) => ({
    external_id, first_name: 'QA', email: external_id + '@example.test', attributes: { phone: i < 2 ? '+82105550100' + i : 'invalid' },
  })), workspaceId);
  for (const user of users) store.setSubscriptionMember(group.id, user, 'subscribed');
  store.saveFrequencyCapping({
    enabled: true, rules: [{ id: 'shared', type: 'any', messages: 1, seconds: 86400 }],
    categories: [{ id: 'priority', name: 'Priority' }, { id: 'normal', name: 'Normal' }],
    prioritization: { enabled: true, categoryIds: ['priority', 'normal'] },
  }, null, workspaceId);
  const settings = { subscriptionGroupId: group.id, channelValues: { kakaoTemplateId: 'receipt', kakaoTemplateVariables: { name: '{{first_name}}' } } };
  let attempts = 0;
  const gateway = t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) return new Response('temporary', { status: 503 });
    return Response.json({ id: 'kakao-accepted' });
  });
  const makeCampaign = (id, channel, userId, category, extra = {}) => store.upsertCampaign({
    id, name: id, channel, subject: 'Receipt', body: channel === 'email' ? '<p>Receipt</p>' : '',
    config: {
      workspaceId, ...extra, controlGroup: 0,
      audienceGroups: [{ id: 'only', operator: 'AND', rules: [{ id: 'id', field: 'id', operator: 'equals', value: userId }] }],
      delivery: { frequencyCapping: true, prioritizeMessages: true, frequencyCategoryId: category },
    },
  });
  assert.equal(messageDeliveryCapability('kakao', 'other-workspace').configured, false);
  const low = makeCampaign('cmp_kakao_low', 'email', users[0], 'normal');
  const high = makeCampaign('cmp_kakao_high', 'kakao', users[0], 'priority', settings);
  await store.launchCampaign(low.id);
  await store.launchCampaign(high.id);
  await store.processCampaignJobs();
  assert.equal(gateway.mock.callCount(), 2);
  const [first, second] = gateway.mock.calls.map(({ arguments: args }) => args[1]);
  assert.ok(first.headers['Idempotency-Key']);
  assert.equal(first.headers['Idempotency-Key'], second.headers['Idempotency-Key']);
  assert.deepEqual(JSON.parse(second.body), {
    campaignId: high.id, channel: 'kakao', recipient: '+821055501000', message: { templateId: 'receipt', variables: { name: 'QA' } },
    test: false, subscriptionGroupId: group.id,
  });
  const wizard = structuredClone(defaultCanvasWizard);
  wizard.entry.timing = 'immediate';
  wizard.audience.filters = [{ id: 'ids', field: 'id', operator: 'is_any_of', value: JSON.stringify(users) }];
  const canvas = store.createCanvas({ workspaceId, name: 'KakaoTalk Canvas', wizard, graph: {
    nodes: [
      { id: 'entry', kind: 'entry', label: 'Entry', x: 0, y: 0 },
      { id: 'kakao', kind: 'message', label: 'KakaoTalk', x: 0, y: 0, config: { channel: 'kakao', ...settings } },
    ],
    edges: [['entry', 'kakao']],
  } });
  const now = new Date().toISOString();
  assert.equal(store.launchCanvasGraph(canvas.id, { at: now }).entered, 3);
  await store.processCanvasRuntime(now);
  assert.equal(gateway.mock.callCount(), 3);
  assert.equal(JSON.parse(gateway.mock.calls[2].arguments[1].body).recipient, '+821055501001');
  assert.ok(store.activityLog(100).some(row => row.campaign_id === canvas.id && row.user_id === users[0] && row.event_type === 'frequency_capped'));
});

test('Canvas drafts reject duplicate aliases while legacy rules keep the smaller valid cap', () => {
  const canvas = store.createCanvas({ name: 'Rate rules compatibility' });
  const limits = [{ channel: 'SMS', perMinute: 500000 }, { channel: 'sms', perMinute: 75 }, { channel: 'KakaoTalk', perMinute: 25 }];
  const send = { ...canvas.wizard.send, rateEnabled: true, rateMode: 'channel', channelLimits: limits };
  const wizard = { ...canvas.wizard, send };
  assert.throws(() => store.updateCanvas(canvas.id, { wizard }), /one rate limit per channel/);
  assert.throws(() => store.createCanvas({ name: 'Duplicate channel fixture', wizard }), /one rate limit per channel/);
  store.predictiveDatabase().prepare("UPDATE resources SET data_json=json_set(data_json,'$.wizard.send',json(?)) WHERE id=?")
    .run(JSON.stringify(send), canvas.id);
  const reopened = store.getCanvas(canvas.id);
  assert.deepEqual(reopened.wizard.send.channelLimits, [{ channel: 'SMS', perMinute: 75 }, { channel: 'KakaoTalk', perMinute: 25 }]);
  assert.equal(canvasWizardIssues(reopened.wizard, store.getCanvasWorkspace(canvas.id).graph)
    .some(issue => issue.step === 'sendSettings'), false);
});

test('Canvas fixed-time entry uses the saved IANA time zone and preserves the legacy company default', () => {
  const entry = { ...defaultCanvasWizard.entry, timing: 'designated', frequency: 'Once', startDate: '2027-01-08', startTime: '10:00' };
  const after = '2027-01-07T00:00:00.000Z';
  assert.equal(canvasNextEntryAt(entry, after), '2027-01-08T15:00:00.000Z');
  assert.equal(canvasNextEntryAt({ ...entry, timeZone: 'America/Los_Angeles' }, after), '2027-01-08T18:00:00.000Z');
  assert.equal(canvasNextEntryAt({ ...entry, timeZone: 'Asia/Tokyo' }, after), '2027-01-08T01:00:00.000Z');
  assert.equal(canvasNextEntryAt({ ...entry, localTimeZone: true }, after, 'Asia/Tokyo'), '2027-01-08T01:00:00.000Z');
});

test('subscription chart presets use seven and thirty inclusive UTC dates', () => {
  const now = new Date('2026-01-04T17:05:00.000Z');
  assert.deepEqual(subscriptionDateRange('Last 7 Days', now), { label: 'Last 7 Days', from: '2025-12-29', to: '2026-01-04' });
  assert.deepEqual(subscriptionDateRange('Last 30 Days', now), { label: 'Last 30 Days', from: '2025-12-06', to: '2026-01-04' });
  assert.deepEqual(subscriptionDateRange('Yesterday', now), { label: 'Yesterday', from: '2026-01-03', to: '2026-01-03' });
});
