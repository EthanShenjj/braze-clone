// Offline observations for report.md. Run in its own Node process, from the project root.
import { isDeepStrictEqual } from 'node:util'

Object.assign(process.env, {
  BRAZE_DATABASE_PATH: ':memory:', MESSAGE_DELIVERY_ENABLED: 'false', WEBHOOK_DELIVERY_ENABLED: 'false',
  PUSH_TEST_GATEWAY_ENABLED: 'false',
})
let requests = 0
globalThis.fetch = async () => { requests++; throw new Error('Offline audit') }
const store = await import('../../../lib/braze-store.ts')
const { defaultCanvasWizard } = await import('../../../lib/canvas-wizard-model.ts')
const { canvasLongestDuration, canvasOptimizerIssues } = await import('../../../lib/canvas-builder-model.ts')
const { canvasStepIssues } = await import('../../../lib/canvas-step-model.ts')
const { canvasProfileRuntimeChanges } = await import('../../../lib/canvas-event-model.ts')
const { canvasTriggerMatches, canvasOptimizerDecision } = await import('../../../lib/canvas-runtime-model.ts')
const { runPreview } = await import('../../../lib/canvas-preview.ts')
const { validateFrequencySettings } = await import('../../../lib/frequency-capping-model.ts')
const { defaultWebhookVariant } = await import('../../../lib/webhook-model.ts')
const at = '2026-12-12T12:00:00.000Z'
const hour = h => new Date(Date.parse(at) + h * 3600000).toISOString()
const node = (id, kind, config = {}) => ({ id, kind, label: id, config, x: 0, y: 100 })
const update = node('after', 'update', { attribute: 'continued', value: 'yes' })
const delay = h => node('wait', 'delay', { delayMode: 'duration', delayValue: h, delayUnit: 'Hours' })
const push = (id, message) => node(id, 'message', { channel: 'push', subject: 'Audit', message })
const variable = (name, type, value) => ({ id: name, name, type, value })
const context = (id, ...contextVariables) => node(id, 'context', { contextVariables })
const order = { id: 'buy', type: 'Perform Custom Event', eventName: 'order' }
const paths = (trigger, target) => node('listen', 'action_paths', {
  evaluationValue: 1, evaluationUnit: 'Hours', rankedPaths: false,
  paths: [{ id: 'same', name: 'Same', triggers: [trigger], nextNodeId: target },
    { id: 'everyone_else', name: 'Other', exit: true }],
})
const observations = []
function check(id, expected, actual) {
  observations.push({ id, expected, actual, matches: isDeepStrictEqual(actual, expected) })
}
function attempt(callback) {
  try { return callback() } catch (error) { return { error: error.message.slice(0, 180) } }
}
function fixture(workspaceId, steps, { audience, send, conversions = [], attrs, edges } = {}) {
  const userId = workspaceId + '_user'
  store.applyProfileRows([{ external_id: userId, first_name: 'Test', country: 'US',
    email: userId + '@example.invalid', attributes: { workspaceId, push_token: 'offline', ...attrs } }], workspaceId)
  const wizard = structuredClone(defaultCanvasWizard)
  wizard.entry.type = 'api'
  wizard.audience.filters = [{ id: 'where', field: 'country', operator: 'is', value: 'US' }]
  Object.assign(wizard.audience, audience)
  Object.assign(wizard.send, send)
  wizard.conversionEvents = conversions
  const nodes = [node('start', 'entry'), ...steps]
  const graph = { nodes, edges: edges ?? steps.map((step, i) => [nodes[i].id, step.id]) }
  const { id } = store.createCanvas({ workspaceId, name: workspaceId, wizard, graph })
  const enter = (h = 0, properties = {}, requestId = 'entry-' + h) =>
    store.triggerCanvas(id, [userId], properties, requestId, hour(h))
  const events = () => store.activityLog(1000).filter(row => row.campaign_id === id)
  const preview = (eventInputs = []) => runPreview({
    workspaceId, canvasId: id, graph, wizard, user: store.getUser(userId), at, eventInputs,
  })
  return { id, userId, workspaceId, graph, wizard, enter, events, preview,
    launch: () => store.launchCanvasGraph(id, { at }),
    continued: () => store.getUser(userId).attributes.continued === 'yes',
    values: run => store.getResource('canvas-context:' + run.id + ':' + userId)?.data.values,
    event: (h, properties = {}) => store.trackProfileEvent({ userId, name: 'order', properties, createdAt: hour(h) }),
  }
}

// Run the stop/resume case first, before other scheduled jobs exist.
{
  const f = fixture('stopped', [delay(1), push('next', 'Reminder')])
  f.launch()
  f.enter()
  store.updateCanvas(f.id, { status: 'Stopped' })
  await store.processCanvasRuntime(hour(1.5))
  check('stop_while_waiting', [], f.events().map(e => e.event_type))
  store.updateCanvas(f.id, { status: 'Active' })
  await store.processCanvasRuntime(hour(2))
  check('restart_after_expiry', [], f.events().map(e => e.event_type))
}
{
  const f = fixture('duration', [delay(1), update], { audience: { reentryEnabled: true, reentryMode: 'duration' } })
  f.launch()
  f.enter()
  await store.processCanvasRuntime(hour(1))
  check('duration_first_run_completed', true, f.continued())
  check('reentry_after_max_duration', 1, f.enter(2).entered)
}
{
  const f = fixture('overlap', [delay(24), update], {
    audience: { reentryEnabled: true, reentryMode: 'window', reentryValue: 1, reentryUnit: 'Hours' },
  })
  f.launch()
  check('first_entry', 1, f.enter(0, { sku: 'TRAIL-01' }).entered)
  check('before_reentry_window', 0, f.enter(0.5, { sku: 'TRAIL-02' }).entered)
  check('overlapping_skus_after_window', 1, f.enter(2, { sku: 'TRAIL-02' }).entered)
}
{
  const f = fixture('expired', [node('past', 'delay', {
    delayMode: 'date', delayDate: '2026-12-12', delayTime: '11:00', delayTimezone: 'UTC',
  }), push('expired_push', 'Reminder')])
  f.launch()
  f.enter()
  check('past_absolute_date', [], f.events().map(e => e.event_type))
}
{
  const f = fixture('offset', [node('wait', 'delay', {
    delayMode: 'date', personalizeDelay: true, delayExpression: '{{canvas_entry_properties.when}}',
    delayDate: '2026-12-13', delayTime: '10:00', delayTimezone: 'UTC', specificTime: true,
  }), update])
  f.launch()
  const run = f.enter(0, { when: '2026-12-13T08:00:00-08:00' })
  const window = store.listResources('canvas-runtime-state').find(r => r.data.runId === run.id && r.data.kind === 'delay-window')
  check('string_offset_specific_time', '2026-12-13T18:00:00.000Z', window?.data.dueAt)
}
{
  const f = fixture('time_zone', [node('wait', 'delay', {
    delayMode: 'date', delayDate: '2026-12-13', delayTime: '09:00', delayTimezone: 'user',
  }), update], { attrs: { time_zone: 'Asia/Shanghai' } })
  f.launch()
  const preview = await f.preview()
  const run = f.enter()
  const window = store.listResources('canvas-runtime-state').find(r => r.data.runId === run.id && r.data.kind === 'delay-window')
  check('preview_user_zone', '2026-12-13T01:00:00.000Z', preview.steps[1].departureAt)
  check('runtime_user_zone', '2026-12-13T01:00:00.000Z', window?.data.dueAt)
}
{
  const f = fixture('conversion', [delay(48), update], { conversions: [
    { id: 'checkout', type: 'Performs Custom Event', eventName: 'order', appScope: 'all', deadline: 1, unit: 'Days' },
  ] })
  f.launch()
  f.enter()
  check('longest_path_hours', 48, canvasLongestDuration(f.graph, new Date(at)).seconds / 3600)
  f.event(60)
  check('conversion_at_60h_of_72h', 1, f.events().filter(e => e.event_type === 'conversion').length)
}
{
  const f = fixture('control', [delay(48), update], { conversions: [
    { id: 'checkout', type: 'Performs Custom Event', eventName: 'order', appScope: 'all', deadline: 1, unit: 'Days' },
  ] })
  f.launch()
  f.enter()
  f.event(5)
  f.event(6)
  check('conversion_deduplication', 1, f.events().filter(e => e.event_type === 'conversion').length)
}
{
  const f = fixture('seconds', [paths(order, 'after'), update])
  Object.assign(f.graph.nodes[1].config, { evaluationValue: 5, evaluationUnit: 'Seconds' })
  check('longest_path_seconds', 5, canvasLongestDuration(f.graph, new Date(at)).seconds)
}
{
  const f = fixture('binary', [node('decision', 'branch', { attribute: 'country', value: 'US' }), update])
  check('decision_unconnected_no_exits', true, attempt(() => f.launch().entered === 0))
}
{
  const f = fixture('event_data', [paths(order, 'm1'), push('m1', 'first-{{event_properties.${sku}}}'),
    push('m2', 'second-{{event_properties.${sku}}}')])
  f.launch()
  f.enter(0, { sku: 'TRAIL-01' })
  const properties = { sku: 'TRAIL-02' }
  const preview = await f.preview([{ id: 'order1', workspaceId: f.workspaceId, userId: f.userId,
    kind: 'custom', name: 'order', at: hour(0.5), properties }])
  f.event(0.5, properties)
  const sent = Object.fromEntries(f.events().map(e => {
    const data = JSON.parse(e.data_json)
    return [data.nodeId, data.message?.platforms?.[0]?.body ?? data.error]
  }).sort(([a], [b]) => a.localeCompare(b)))
  const expected = { m1: 'first-TRAIL-02', m2: 'second-' }
  check('event_properties_preview', expected, Object.fromEntries(preview.steps.filter(s => s.message).map(s => [s.nodeId, s.message.body])))
  check('event_properties_runtime', expected, sent)
}
{
  const group = id => ({ id, name: id, nextNodeId: 'after', filterGroups: [
    { id, operator: 'AND', rules: [{ id, field: 'country', operator: 'equals', value: 'US' }] },
  ] })
  const f = fixture('order_lock', [node('groups', 'audience_paths', {
    paths: [group('one'), group('two'), { id: 'everyone_else', name: 'Other', exit: true }],
  }), update])
  f.launch()
  const graph = structuredClone(f.graph)
  const [one, two, rest] = graph.nodes[1].config.paths
  graph.nodes[1].config.paths = [two, one, rest]
  attempt(() => store.saveCanvasGraph(graph, undefined, f.id))
  check('audience_order_locked_after_launch', true, store.getCanvasWorkspace(f.id).graph.nodes[1].config.paths[0].id === 'one')
}
{
  const f = fixture('exit_preview', [paths(order, 'after'), update],
    { audience: { exceptions: [order.type], exceptionDetails: [order] } })
  f.launch()
  f.enter()
  const preview = await f.preview([{ id: 'order2', workspaceId: f.workspaceId, userId: f.userId,
    kind: 'custom', name: 'order', at: hour(0.5) }])
  f.event(0.5)
  check('exit_before_action_live', false, f.continued())
  check('exit_before_action_preview', false, preview.steps.some(s => s.nodeId === 'after'))
}
for (const rhs of ['TRAIL-01', '{{context.${sku}}}']) {
  const dynamic = rhs !== 'TRAIL-01'
  const trigger = { ...order, propertiesEnabled: true, propertyFilters: [{ id: 'g', operator: 'AND',
    rules: [{ id: 'r', field: 'sku', operator: 'equals', value: rhs }] }] }
  const f = fixture(dynamic ? 'dynamic' : 'literal', [paths(trigger, 'after'), update])
  f.launch()
  f.enter(0, { sku: 'TRAIL-01' })
  f.event(0.25, { sku: 'TRAIL-02' })
  check(f.workspaceId + '_different_sku', false, f.continued())
  f.event(0.5, { sku: 'TRAIL-01' })
  check(f.workspaceId + '_same_sku', true, f.continued())
}
{
  const f = fixture('changes', [update])
  const changes = canvasProfileRuntimeChanges({ email: 'a@example.invalid', attributes: { products: ['one'] } },
    { email: 'b@example.invalid', attributes: { products: ['two'] } },
    { workspaceId: f.workspaceId, userId: f.userId, id: 'change', at })
  check('email_address_updated', true, changes.some(e => canvasTriggerMatches({ type: 'Add an Email Address' }, e)))
  check('array_change_trigger', false, changes.some(e => canvasTriggerMatches({ type: 'Change Custom Attribute Value', attribute: 'products' }, e)))
}
{
  const f = fixture('official', [context('product', variable('sku_copy', 'String', '{{context.${sku}}}'),
    variable('product', 'Object', '{"stock":7}'), variable('stock', 'String', '{{context.${product}.stock}}'),
    variable('local', 'Number', '{{canvas_context.product.stock}}')), update])
  f.launch()
  const values = f.values(f.enter(0, { sku: 'TRAIL-01' }))
  check('official_entry_variable', 'TRAIL-01', values.sku_copy)
  check('official_same_step_reference', '7', values.stock)
  check('local_same_step_reference', 7, values.local)
}
{
  const body = '{{context.${sku}}}-{{context.${product}.stock}}'
  const variant = { ...defaultWebhookVariant(body), url: 'https://example.invalid/offline', body, bodyType: 'text' }
  const f = fixture('overwrite', [context('v1', variable('product', 'Object', '{"stock":7}')),
    context('v2', variable('product', 'Object', '{"stock":3}')),
    node('hook', 'message', { channel: 'webhook', message: body, channelValues: { webhookVariants: [variant] } })])
  f.launch()
  f.enter(0, { sku: 'TRAIL-01' })
  check('webhook_uses_latest_value', 'TRAIL-01-3', JSON.parse(f.events()[0].data_json).message?.body)
}
for (const [name, code] of [['invalid_number', 'wrong'], ['abort_one_variable', '{% abort_message("skip") %}']]) {
  const f = fixture(name, [context('v1', variable('stock', 'Number', '7')),
    context('v2', variable('stock', 'Number', code), variable('other', 'Boolean', 'true')), update])
  f.launch()
  check(name, { stock: 7, other: true, continued: true }, attempt(() => {
    const run = f.enter()
    return { ...f.values(run), continued: f.continued() }
  }))
}
{
  const f = fixture('cc', [context('call', variable('product', 'Object',
    '{% connected_content https://example.invalid/product :save p %}{{ p | as_json_string }}')), update])
  f.launch()
  check('unavailable_product_without_retry_continues', true, attempt(() => { f.enter(); return f.continued() }))
}
{
  const f = fixture('size', [context('value', variable('text', 'String', '{{canvas_entry_properties.text}}'),
    variable('copy', 'String', '{{canvas_entry_properties.text}}')), update])
  f.launch()
  const data = f.values(f.enter(0, { text: 'x'.repeat(30000) }))
  check('context_50kb_keeps_first_only', ['text'], Object.keys(data))
  check('invalid_name_length', true, canvasStepIssues(context('c', variable('a'.repeat(101), 'String', 'x'))).length > 0)
  check('oversize_definition', true, canvasStepIssues(context('c', variable('a', 'String', 'x'.repeat(10241)))).length > 0)
}
check('default_frequency_rules', 15, store.getFrequencyCappingSnapshot('cap').capabilities.maxRules)
check('frequency_rule_rejects_101', true, (() => {
  try { validateFrequencySettings({ enabled: true, rules: [{ id: 'r', type: 'any', seconds: 86400, messages: 101 }] }) }
  catch { return true }
  return false
})())
{
  const f = fixture('batch', [context('v', variable('qty', 'Number', '{{custom_attribute.${qty}}}')), update],
    { attrs: { qty: 7 } })
  store.applyProfileRows([{ external_id: 'bad_value', email: 'bad@example.invalid', country: 'US',
    attributes: { workspaceId: f.workspaceId, qty: 'bad' } }], f.workspaceId)
  f.launch()
  const result = attempt(() => store.triggerCanvas(f.id, [f.userId, 'bad_value'], {}, 'multi', at).entered)
  check('one_invalid_member_in_batch', { result: 2, good: true, bad: true }, {
    result, good: f.continued(), bad: store.getUser('bad_value').attributes.continued === 'yes',
  })
}
{
  const f = fixture('empty_result', [context('old', variable('title', 'String', 'original')),
    context('empty', variable('title', 'String', '{{canvas_entry_properties.unknown}}')), update])
  f.launch()
  check('empty_result_keeps_old_value', 'original', f.values(f.enter()).title)
}
{
  const f = fixture('size_entry', [update])
  f.launch()
  check('entry_properties_over_50kb', false, attempt(() => f.enter(0, { text: 'z'.repeat(60000) }).entered > 0))
}
{
  const f = fixture('cart_events', [context('read', variable('sku', 'String', '{{canvas_entry_properties.sku}}')),
    delay(12), update], { audience: { reentryEnabled: true, reentryMode: 'window', reentryValue: 1, reentryUnit: 'Hours' } })
  Object.assign(f.wizard.entry, { type: 'action', startDate: '2026-12-01', startTime: '00:00',
    triggers: [order.type], triggerDetails: [{ id: 'cart', type: order.type, eventName: 'add_to_cart' }] })
  store.updateCanvas(f.id, { wizard: f.wizard })
  f.launch()
  const cart = (sku, h) => store.trackProfileEvent({ userId: f.userId, name: 'add_to_cart', properties: { sku }, createdAt: hour(h) })
  cart('TRAIL-01', 0)
  cart('TRAIL-02', 2)
  const skus = () => store.listResources('canvas-context').filter(row => row.data.canvasId === f.id)
    .map(row => row.data.values.sku).sort()
  check('action_entry_parallel_skus', ['TRAIL-01', 'TRAIL-02'], skus())
  await store.processCanvasRuntime(hour(12))
  cart('TRAIL-03', 15)
  check('action_entry_after_wait', true, skus().includes('TRAIL-03'))
}
{
  const f = fixture('alias', [paths({ id: 'link', type: 'Interact With Campaign', campaignId: 'source',
    interaction: 'clicked_alias_email', alias: 'product' }, 'after'), update])
  const other = 'alias_second'
  store.applyProfileRows([{ external_id: other, email: store.getUser(f.userId).email, country: 'US',
    attributes: { workspaceId: f.workspaceId } }], f.workspaceId)
  store.upsertCampaign({ id: 'source', name: 'Source', channel: 'email', status: 'Active',
    subject: 'Product', body: 'Hello', config: { workspaceId: f.workspaceId } })
  const start = new Date(Date.now() - 60000).toISOString()
  store.launchCanvasGraph(f.id, { at: start })
  const run = store.triggerCanvas(f.id, [f.userId, other], {}, 'shared', start)
  check('shared_email_enrollments', 2, run.entered)
  store.recordExternalEvent('source', { event: 'clicked', userId: f.userId, attributes: { alias: 'product' } })
  check('shared_email_original', true, f.continued())
  check('shared_email_second', true, store.getUser(other).attributes.continued === 'yes')
}
{
  const f = fixture('scheduled_local', [update], { attrs: { timezone: 'Asia/Shanghai' } })
  const start = '2026-12-13T00:00:00.000Z'
  Object.assign(f.wizard.entry, { type: 'scheduled', timing: 'designated', frequency: 'Once',
    startDate: '2026-12-14', startTime: '09:00', localTimeZone: true })
  store.updateCanvas(f.id, { wizard: f.wizard })
  const country = value => store.applyProfileRows([{ external_id: f.userId, country: value }], f.workspaceId)
  country('CN')
  store.launchCanvasGraph(f.id, { at: start })
  await store.processCanvasRuntime('2026-12-13T20:00:00.000Z') // 09:00 UTC+13
  country('US')
  await store.processCanvasRuntime('2026-12-14T01:00:00.000Z') // 09:00 Asia/Shanghai
  check('ineligible_at_first_local_schedule_check', false, f.continued())
}
{
  const f = fixture('quiet', [push('notice', 'Notice')], { attrs: { time_zone: 'Asia/Shanghai' },
    send: { quietEnabled: true, quietMode: 'custom', quietStart: '19:00', quietEnd: '21:00', quietFallback: 'abort' } })
  f.launch()
  check('quiet_hours_preview', 'skipped', (await f.preview()).steps.at(-1).status)
  f.enter()
  check('quiet_hours_preparation', 'quiet_hours_aborted', f.events()[0].event_type)
}
{
  const f = fixture('api_quiet', [update], { attrs: { timezone: 'UTC' } })
  const now = Date.now()
  const hhmm = hours => new Date(now + hours * 3600000).toISOString().slice(11, 16)
  const campaign = store.upsertCampaign({ id: 'api_quiet_cmp', name: 'API quiet hours', channel: 'push',
    status: 'Active', schedule: 'API-triggered', subject: 'Time', body: 'Hello',
    config: { workspaceId: f.workspaceId, controlGroup: 0,
      delivery: { quietHours: true, quietStart: hhmm(-1), quietEnd: hhmm(1) } } })
  const { queued } = store.triggerCampaign(campaign.id, [f.userId])
  check('api_quiet_accepted', 1, queued)
  await store.processCampaignJobs()
  const job = store.listResources('campaign-jobs').find(row => row.data.campaignId === campaign.id)
  check('api_quiet_requeued', false, job?.status === 'Pending' && job.data.dueAt > job.data.originalDueAt)
}
{
  const f = fixture('email_liquid', [context('product', variable('product', 'Object', '{"name":"Boots"}')),
    node('mail', 'message', { channel: 'email', subject: 'A={{context.${product}.name}} B={{canvas_context.product.name}}',
      message: 'Cart' })])
  f.launch()
  f.enter()
  const data = JSON.parse(f.events()[0].data_json)
  check('email_subject_official_and_local', 'A=Boots B=Boots', data.message?.subject ?? data.error ?? 'No subject')
}
{
  const f = fixture('push_liquid', [context('product', variable('product', 'Object', '{"name":"Boots"}')),
    push('push', 'A={{context.${product}.name}} B={{canvas_context.product.name}}')])
  f.launch()
  f.enter()
  const data = JSON.parse(f.events()[0].data_json)
  check('push_body_official_and_local', 'A=Boots B=Boots', data.message?.platforms?.[0]?.body ?? data.error ?? 'No body')
}
{
  const f = fixture('json', [context('serialize',
    variable('product', 'Object', '{{canvas_entry_properties.product | as_json_string}}')), update])
  f.launch()
  check('object_serialization_filter', 7, attempt(() => f.values(f.enter(0, { product: { stock: 7 } })).product.stock))
}
{
  const config = { channel: 'push', optimizationEvent: 'opens', optimizerComponents: [{
    id: 'body', type: 'Body Content', variants: [{ id: 'a', value: 'A' }, { id: 'b', value: 'B' }],
  }] }
  const decision = canvasOptimizerDecision(config, 'id', 'user', [
    { selections: { body: 'a' }, exposures: 30, clicks: 0, opens: 0 },
    { selections: { body: 'b' }, exposures: 30, clicks: 0, opens: 0 },
  ])
  check('optimizer_no_signal', false, decision.status === 'optimized')
  check('optimizer_push_rejects_click_goal', true, canvasOptimizerIssues({ ...config, optimizationEvent: 'clicks' }).length > 0)
  const six = structuredClone(config)
  six.optimizerComponents[0].variants = Array.from({ length: 6 }, (_, i) => ({ id: String(i), value: 'v' + i }))
  check('optimizer_rejects_six_variants', true, canvasOptimizerIssues(six).length > 0)
}

// Compare admission only. The offline endpoint marks future candidates as configured.
// Nothing below invokes a worker, a channel provider or a delivery API.
for (const kind of ['direct', 'through_context', 'same_priority']) {
  const workspaceId = 'priority_' + kind
  store.saveFrequencyCapping({
    enabled: true, rules: [{ id: 'daily', type: 'any', messages: 1, seconds: 86400 }],
    categories: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }],
    prioritization: { enabled: true, categoryIds: ['high', 'low'] },
  }, null, workspaceId)
  const priority = { prioritizeMessages: true, frequencyCategoryId: 'high' }
  const middle = kind === 'through_context' ? [context('context', variable('product', 'String', 'widget'))] : []
  const f = fixture(workspaceId, [delay(2), ...middle, push('high', 'High')], { send: priority })
  Object.assign(f.wizard.entry, { type: 'scheduled', timing: 'immediate' })
  store.updateCanvas(f.id, { wizard: f.wizard })
  check('entered_' + kind, 1, f.launch().entered)
  let owner
  if (kind === 'same_priority') {
    const later = store.createCanvas({ name: 'Later', workspaceId, wizard: f.wizard, graph: {
      nodes: [node('start', 'entry'), delay(0.5), push('now', 'Earlier due')],
      edges: [['start', 'wait'], ['wait', 'now']],
    } })
    store.launchCanvasGraph(later.id, { at: hour(0.5) })
    owner = { entityId: later.id, entityType: 'canvas' }
  } else {
    const campaign = store.upsertCampaign({ id: workspaceId + '_low', name: 'Now', channel: 'push', status: 'Active',
      schedule: 'Scheduled', subject: 'Low', body: 'Hello', config: { workspaceId, controlGroup: 0,
        delivery: { timing: 'now', prioritizeMessages: true, frequencyCategoryId: 'low' } } })
    owner = { entityId: campaign.id, entityType: 'campaign' }
  }
  Object.assign(process.env, { MESSAGE_DELIVERY_ENABLED: 'true', MESSAGE_DELIVERY_API_KEY: 'offline',
    MESSAGE_DELIVERY_ENDPOINT: 'https://example.invalid/disabled' })
  const decision = store.reserveFrequencyDispatch({ workspaceId, userId: f.userId, ...owner, channel: 'push',
    dispatchId: kind, timestamp: hour(1), obey: true, count: true, priorityJobId: 'current', priorityDueAt: hour(1) })
  process.env.MESSAGE_DELIVERY_ENABLED = 'false'
  check('priority_protects_earlier_canvas_' + kind, true, Boolean(decision.priority))
}
console.log(JSON.stringify({ requests, total: observations.length, differences: observations.filter(o => !o.matches).length, observations }, null, 2))
store.predictiveDatabase().close()
