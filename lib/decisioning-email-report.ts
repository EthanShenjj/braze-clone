import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { predictiveDatabase, getUser, workspaceTransaction, setUserSubscription } from './braze-store';
import { requireAgent, version } from './decisioning-store';
import { MLRuntimeError, mlWorkspace } from './ml-common';

const dayMs = 86_400_000;
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const dayStart = (day: string) => `${day}T00:00:00.000Z`;
function dateInput(day: string) {
  const time = Date.parse(dayStart(day));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(time) || utcDay(time) !== day) throw new MLRuntimeError('Choose valid reporting dates.');
  return time;
}

const blank = () => ({ sent: 0, delivered: 0, uniqueOpens: 0, uniqueClicks: 0, bounced: 0, unsubscribed: 0, complaints: 0 });
type EmailMetrics = ReturnType<typeof blank>;

export function decisioningEmailPerformance(id: string, workspace: string, options: { from?: string | null; to?: string | null } = {}) {
  const db = predictiveDatabase(), ws = mlWorkspace(workspace), agent = requireAgent(db, id, ws);
  const config = agent.versionId ? version(db, agent.versionId, agent.id, ws).config : agent.data.config;
  if (config.tier !== 'go' || config.mode !== 'real') throw new MLRuntimeError('Email performance requires a real Go agent.', 409);
  const now = Date.now(), to = options.to ?? utcDay(now), from = options.from ?? utcDay(dateInput(to) - 29 * dayMs);
  const first = dateInput(from), last = dateInput(to);
  if (last < first || last - first >= 366 * dayMs) throw new MLRuntimeError('Choose an ordered date range of up to 366 days.');
  const rows = db.prepare(`WITH matched AS (
    SELECT d.id,d.cohort,e.event_type,e.data_json
    FROM decisioning_decisions d LEFT JOIN message_events e
      ON e.user_id=d.user_id AND e.channel='email' AND e.campaign_id=d.expected_campaign_id
      AND COALESCE(json_extract(e.data_json,'$.runtimeDispatchId'),json_extract(e.data_json,'$.attributes.runtimeDispatchId'))=d.dispatch_id
      AND json_extract(e.data_json,'$.workspaceId')=d.workspace_id
      AND COALESCE(json_extract(e.data_json,'$.decisioning.agentId'),json_extract(e.data_json,'$.attributes.decisioning.agentId'))=d.agent_id
      AND COALESCE(json_extract(e.data_json,'$.decisioning.decisionId'),json_extract(e.data_json,'$.attributes.decisioning.decisionId'))=d.id
      AND e.created_at>=d.exposed_at AND e.created_at<=?
      AND COALESCE(json_extract(e.data_json,'$.test'),0)=0 AND COALESCE(json_extract(e.data_json,'$.seed'),0)=0
      AND COALESCE(json_extract(e.data_json,'$.simulated'),0)=0
    WHERE d.workspace_id=? AND d.agent_id=? AND d.exposed_at>=? AND d.exposed_at<?
      AND json_extract(d.action_json,'$.channel')='email'
  ), per_send AS (
    SELECT cohort, MAX(CASE WHEN event_type='delivered' AND
      (COALESCE(json_extract(data_json,'$.external'),0)=0 OR json_extract(data_json,'$.decisioningReceipt')='provider') THEN 1 ELSE 0 END) delivered,
      MAX(CASE WHEN event_type='opened' AND (COALESCE(json_extract(data_json,'$.external'),0)=0 OR EXISTS(
        SELECT 1 FROM resources t WHERE t.type='email-tracking-token' AND t.id=json_extract(matched.data_json,'$.attributes.trackingTokenId')
        AND json_extract(t.data_json,'$.decisioning.decisionId')=matched.id)) THEN 1 ELSE 0 END) opened,
      MAX(CASE WHEN event_type='clicked' AND COALESCE(json_extract(data_json,'$.bot'),0)=0 AND
      (COALESCE(json_extract(data_json,'$.external'),0)=0 OR EXISTS(
        SELECT 1 FROM resources t WHERE t.type='email-tracking-token' AND t.id=json_extract(matched.data_json,'$.attributes.trackingTokenId')
        AND json_extract(t.data_json,'$.decisioning.decisionId')=matched.id)) THEN 1 ELSE 0 END) clicked,
      MAX(CASE WHEN event_type IN ('bounced','hard_bounce','soft_bounce') AND json_extract(data_json,'$.decisioningReceipt')='provider' THEN 1 ELSE 0 END) bounced,
      MAX(CASE WHEN event_type='unsubscribed' AND json_extract(data_json,'$.decisioningReceipt')='subscription' THEN 1 ELSE 0 END) unsubscribed,
      MAX(CASE WHEN event_type='complained' AND json_extract(data_json,'$.decisioningReceipt')='provider' THEN 1 ELSE 0 END) complaints
    FROM matched GROUP BY id,cohort
  ) SELECT cohort,COUNT(*) sent,SUM(delivered) delivered,SUM(opened) uniqueOpens,SUM(clicked) uniqueClicks,
    SUM(bounced) bounced,SUM(unsubscribed) unsubscribed,SUM(complaints) complaints FROM per_send GROUP BY cohort`
  ).all(new Date(now).toISOString(), ws, agent.id, dayStart(from), new Date(last + dayMs).toISOString()) as (EmailMetrics & { cohort: 'AI' | 'Random' })[];
  const byCohort = { AI: blank(), Random: blank() }, totals = blank();
  for (const { cohort, ...metrics } of rows) byCohort[cohort] = metrics;
  for (const key of Object.keys(totals) as (keyof EmailMetrics)[]) totals[key] = byCohort.AI[key] + byCohort.Random[key];
  return { from, to, timeZone: 'UTC', totals, byCohort };
}

export function recordGoEmailReceipt(agentId: string, workspace: string, token: string | null, input: Record<string, unknown>) {
  const ws = mlWorkspace(workspace);
  if (process.env.VERCEL) throw new MLRuntimeError('Email receipts require persistent hosting.', 503);
  let tokenNames: Record<string, string>;
  try { tokenNames = JSON.parse(process.env.BRAZE_DECISIONING_EMAIL_RECEIPT_TOKENS ?? '{}'); }
  catch { throw new MLRuntimeError('Email receipt credentials are unavailable.', 503); }
  const tokenName = tokenNames && Object.hasOwn(tokenNames, ws) ? tokenNames[ws] : '';
  const expected = typeof tokenName === 'string' && /^BRAZE_DECISIONING_[A-Z0-9_]+$/.test(tokenName) ? process.env[tokenName] : undefined;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const provided = token?.match(/^Bearer ([^\s]{1,512})$/i)?.[1];
  if (!expected || !/^[!-~]{16,512}$/.test(expected) || !provided || !timingSafeEqual(digest(provided), digest(expected))) throw new MLRuntimeError('A valid workspace receipt credential is required.', 401);
  const { eventId, dispatchId, type } = input;
  if (typeof eventId !== 'string' || !eventId || eventId.length > 200 || typeof dispatchId !== 'string' || !dispatchId || dispatchId.length > 200 ||
      typeof type !== 'string' || !['delivered', 'hard_bounce', 'soft_bounce', 'complained'].includes(type)) throw new MLRuntimeError('Provide a provider event ID, dispatch ID and supported email receipt type.');
  const db = predictiveDatabase(), agent = requireAgent(db, agentId, ws);
  if (agent.data.config.tier !== 'go' || agent.data.config.mode !== 'real') throw new MLRuntimeError('Email receipts require a real Go agent.', 409);
  const d = db.prepare(`SELECT id,user_id,expected_campaign_id,exposed_at FROM decisioning_decisions
    WHERE workspace_id=? AND agent_id=? AND dispatch_id=? AND exposed_at IS NOT NULL AND json_extract(action_json,'$.channel')='email'`).get(ws, agentId, dispatchId);
  if (!d?.expected_campaign_id) throw new MLRuntimeError('No verified email send matches this dispatch.', 404);
  const id = `go-receipt:${digest(JSON.stringify([ws, agentId, eventId])).toString('hex')}`;
  const receipt = db.prepare('INSERT OR IGNORE INTO message_events VALUES (?,?,?,?,?,?,?)').run(id, String(d.expected_campaign_id), 'email', String(d.user_id), type, new Date().toISOString(), JSON.stringify({
    workspaceId: ws, runtimeDispatchId: dispatchId, decisioning: { agentId, decisionId: d.id, dispatchId }, external: true, decisioningReceipt: 'provider',
  }));
  return { recorded: true, duplicate: receipt.changes === 0 };
}

export function confirmEmailSubscription(userId: string, optIn: boolean, tokenId: string, token: Record<string, unknown>) {
  return workspaceTransaction(() => {
    const user = getUser(userId);
    setUserSubscription(userId, optIn);
    if (optIn || !user || user.emailSubscriptionStatus === 'unsubscribed' || token.previewOnly === true || token.action !== 'unsubscribe') return;
    const decisioning = token.decisioning as { agentId?: string; decisionId?: string } | undefined;
    const ws = String(user.attributes.workspaceId ?? user.attributes.workspace_id ?? 'local');
    if (!decisioning?.agentId || !decisioning.decisionId || typeof token.runtimeDispatchId !== 'string' || typeof token.campaignId !== 'string') return;
    const db = predictiveDatabase();
    const sent = db.prepare(`SELECT 1 FROM decisioning_decisions WHERE id=? AND agent_id=? AND workspace_id=? AND user_id=?
      AND dispatch_id=? AND expected_campaign_id=? AND exposed_at IS NOT NULL AND json_extract(action_json,'$.channel')='email'`)
      .get(decisioning.decisionId, decisioning.agentId, ws, userId, token.runtimeDispatchId, token.campaignId);
    if (!sent) return;
    db.prepare('INSERT OR IGNORE INTO message_events VALUES (?,?,?,?,?,?,?)').run(`go-unsubscribe:${tokenId}`, token.campaignId, 'email', userId, 'unsubscribed', new Date().toISOString(), JSON.stringify({
      workspaceId: ws, runtimeDispatchId: token.runtimeDispatchId, decisioning, decisioningReceipt: 'subscription',
    }));
  });
}
