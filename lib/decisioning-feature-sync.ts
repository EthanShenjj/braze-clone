import 'server-only';
import {createHash, randomUUID, timingSafeEqual} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {predictiveDatabase} from './braze-store';
import {engineId, profile, requireAgent, scope, version} from './decisioning-store';
import type {DecisioningConfig} from './decisioning-model';
import {mlAtomic, MLRuntimeError, mlWorkspace} from './ml-common';
import {decisioningEnvironmentMap, decisioningWarehouseToken, warehouseMappings, warehouseSource, warehouseSourceKey} from './decisioning-warehouse-data';

const PAGE_SIZE = 500;
const MIN_RETRY_MS = 60_000;
const now = () => new Date().toISOString();
const after = (at: string, delta: number) => new Date(Date.parse(at) + delta).toISOString();

type SyncState = {
  cursor: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  next_attempt_at: string | null;
  error: string | null;
  lease: string | null;
  lease_until: string | null;
};

type Source = NonNullable<ReturnType<typeof warehouseSource>>;
type SyncJob = {id: string; workspaceId: string; source: Source; sourceKey: string; versionId: string; fields: Map<string, string>};

function state(db: DatabaseSync, job: Pick<SyncJob, 'id' | 'workspaceId' | 'sourceKey'>) {
  return db.prepare(`SELECT cursor,last_attempt_at,last_success_at,next_attempt_at,error,lease,lease_until
    FROM decisioning_feature_sync_state WHERE workspace_id=? AND agent_id=? AND source_key=?`
  ).get(job.workspaceId, job.id, job.sourceKey) as SyncState | undefined;
}

function fieldsFor(config: DecisioningConfig) {
  const mappings = warehouseMappings(config);
  const fields = new Map<string, string>();
  for (const {key, path} of mappings) {
    const alias = path || key;
    if (fields.has(alias)) throw new MLRuntimeError('Give each warehouse feature a unique source column.');
    fields.set(alias, key);
  }
  return {mappings, fields};
}

function publishedJob(db: DatabaseSync, id: string, workspaceId: string, source: Source): SyncJob {
  const agent = requireAgent(db, id, workspaceId);
  if (agent.status !== 'Active' || !agent.versionId) {
    throw new MLRuntimeError('Launch a published Pro agent before syncing warehouse features.', 409);
  }
  const {config} = version(db, agent.versionId, id, workspaceId);
  if (config.tier !== 'pro' || config.mode !== 'real') {
    throw new MLRuntimeError('Warehouse sync requires a real Pro agent.', 409);
  }
  const {mappings, fields} = fieldsFor(config);
  if (!fields.size) throw new MLRuntimeError('Publish at least one warehouse feature mapping before syncing.', 409);
  return {id, workspaceId, source, sourceKey: warehouseSourceKey(source, mappings), versionId: agent.versionId, fields};
}

export function getDecisioningFeatureSyncStatus(id: string, workspace: unknown) {
  const workspaceId = mlWorkspace(workspace);
  const db = predictiveDatabase();
  const agent = requireAgent(db, id, workspaceId);
  const config = agent.versionId ? version(db, agent.versionId, id, workspaceId).config : agent.data.config;
  const view = {configured: false, sourceName: null as string | null, status: 'unconfigured', lastAttemptAt: null as string | null,
    lastSuccessAt: null as string | null, nextAttemptAt: null as string | null, error: null as string | null};
  if (config.tier !== 'pro' || config.mode !== 'real' || process.env.VERCEL) return {...view, status: 'unavailable'};
  let source: Source | null;
  try { source = warehouseSource(workspaceId); }
  catch (error) { return {...view, status: 'invalid', error: (error as Error).message}; }
  if (!source) return view;
  const mappings = warehouseMappings(config);
  const published = agent.status === 'Active' && Boolean(agent.versionId) && mappings.length > 0;
  const current = mappings.length ? state(db, {id, workspaceId, sourceKey: warehouseSourceKey(source, mappings)}) : undefined;
  const syncing = Boolean(current?.lease_until && current.lease_until > now());
  return {
    configured: true, sourceName: source.name,
    status: !published ? 'inactive' : syncing ? 'running' : current?.error ? 'failed' : current?.last_success_at ? 'ready' : 'pending',
    lastAttemptAt: current?.last_attempt_at ?? null, lastSuccessAt: current?.last_success_at ?? null,
    nextAttemptAt: current?.next_attempt_at ?? null, error: current?.error ?? null,
  };
}

function claim(db: DatabaseSync, id: string, workspaceId: string, source: Source, scheduled: boolean) {
  return mlAtomic(db, () => {
    const job = publishedJob(db, id, workspaceId, source);
    const current = state(db, job);
    const at = now();
    if (current?.lease_until && current.lease_until > at) {
      throw new MLRuntimeError('A warehouse sync is already running.', 409);
    }
    const tooSoon = scheduled ? current?.next_attempt_at && current.next_attempt_at > at
      : current?.last_attempt_at && after(current.last_attempt_at, 15_000) > at;
    if (tooSoon) throw new MLRuntimeError('Warehouse sync is not due yet.', 409);
    const lease = randomUUID();
    db.prepare(`INSERT INTO decisioning_feature_sync_state(workspace_id,agent_id,source_key,last_attempt_at,lease,lease_until)
      VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id,agent_id,source_key) DO UPDATE SET
      last_attempt_at=excluded.last_attempt_at,lease=excluded.lease,lease_until=excluded.lease_until`
    ).run(workspaceId, id, job.sourceKey, at, lease, after(at, 20_000));
    return {...job, lease, cursor: current?.cursor ?? null};
  });
}

type ClaimedJob = ReturnType<typeof claim>;
type FeaturePage = { rows: Array<{userId: string; observedAt: string; values: Array<[string, number | null]>}>; cursor: string | null; hasMore: boolean};

function decode(body: Record<string, unknown>, job: ClaimedJob, at: string): FeaturePage {
  const {rows: payload, nextCursor, hasMore = false} = body;
  const invalid = () => new MLRuntimeError('The feature source returned an invalid page. Check its row schema and cursor.', 502);
  if (!Array.isArray(payload) || payload.length > PAGE_SIZE || typeof hasMore !== 'boolean') throw invalid();
  if (nextCursor !== undefined && (typeof nextCursor !== 'string' || !/^[\x21-\x7e]{1,1024}$/.test(nextCursor))) throw invalid();
  if ((payload.length || hasMore) && (typeof nextCursor !== 'string' || nextCursor === job.cursor)) throw invalid();
  const rows: FeaturePage['rows'] = [];
  for (const row of payload) {
    if (!row || typeof row.userId !== 'string' || !row.userId.trim() || row.userId.length > 250 ||
        typeof row.observedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(row.observedAt) ||
        !Number.isFinite(Date.parse(row.observedAt)) || !row.values || typeof row.values !== 'object' || Array.isArray(row.values)) throw invalid();
    const entries = Object.entries(row.values);
    if (!entries.length || entries.length > job.fields.size) throw invalid();
    const observedAt = new Date(row.observedAt).toISOString();
    if (observedAt > at) throw invalid();
    const values: Array<[string, number | null]> = [];
    for (const [column, value] of entries) {
      const feature = job.fields.get(column);
      if (!feature || value !== null && (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e12)) throw invalid();
      values.push([feature, value as number | null]);
    }
    rows.push({userId: row.userId, observedAt, values});
  }
  return {rows, cursor: typeof nextCursor === 'string' ? nextCursor : job.cursor, hasMore};
}

async function readFeaturePage(response: Response): Promise<Record<string, unknown>> {
  const maxBytes = 1_000_000;
  if (!response.body || Number(response.headers.get('content-length')) > maxBytes) throw new Error('Invalid response body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let length = 0, text = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBytes) {
        await reader.cancel();
        throw new Error('Response body too large');
      }
      text += decoder.decode(value, {stream: true});
    }
  } finally { reader.releaseLock(); }
  const body = JSON.parse(text + decoder.decode());
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid JSON response');
  return body as Record<string, unknown>;
}

async function fetchPage(job: ClaimedJob) {
  const url = new URL(job.source.endpoint);
  url.searchParams.set('workspaceId', job.workspaceId);
  url.searchParams.set('agentId', job.id);
  url.searchParams.set('limit', String(PAGE_SIZE));
  if (job.cursor === null) url.searchParams.delete('cursor');
  else url.searchParams.set('cursor', job.cursor);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let body: Record<string, unknown>;
  try {
    const response = await fetch(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: controller.signal,
      headers: {Accept: 'application/json', Authorization: `Bearer ${job.source.token}`},
    });
    if (!response.ok) throw new Error('Non-success status');
    body = await readFeaturePage(response);
  } catch {
    throw new MLRuntimeError('Unable to read the configured warehouse feature source. Check its connection and response limits.', 502);
  } finally { clearTimeout(timeout); }
  return decode(body, job, now());
}

function publish(db: DatabaseSync, job: ClaimedJob, page: FeaturePage) {
  return mlAtomic(db, () => {
    const current = state(db, job);
    const at = now();
    if (current?.lease !== job.lease || !current.lease_until || current.lease_until <= at) {
      throw new MLRuntimeError('The warehouse sync lease expired. Retry from the saved cursor.', 409);
    }
    const source = warehouseSource(job.workspaceId);
    const currentJob = source && publishedJob(db, job.id, job.workspaceId, source);
    if (!currentJob || currentJob.versionId !== job.versionId || currentJob.sourceKey !== job.sourceKey) {
      throw new MLRuntimeError('The published feature configuration changed during sync. Run it again.', 409);
    }
    const put = db.prepare(`INSERT INTO decisioning_warehouse_features VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(workspace_id,agent_id,source_key,user_id,feature_key) DO UPDATE SET
      value=excluded.value,observed_at=excluded.observed_at,available_at=excluded.available_at
      WHERE excluded.observed_at>decisioning_warehouse_features.observed_at`);
    let valuesWritten = 0;
    let skippedRows = 0;
    for (const row of page.rows) {
      if (!profile(db, job.workspaceId, row.userId)) { skippedRows++; continue; }
      for (const [feature, value] of row.values) {
        valuesWritten += Number(put.run(job.workspaceId, job.id, job.sourceKey, row.userId, feature, value, row.observedAt, at).changes);
      }
    }
    db.prepare(`UPDATE decisioning_feature_sync_state SET cursor=?,last_success_at=?,next_attempt_at=?,error=NULL,
      lease=NULL,lease_until=NULL WHERE workspace_id=? AND agent_id=? AND source_key=? AND lease=?`
    ).run(page.cursor, at, after(at, page.hasMore ? 10_000 : currentJob.source.intervalMinutes * 60_000), job.workspaceId, job.id, job.sourceKey, job.lease);
    return {rows: page.rows.length, valuesWritten, skippedRows};
  });
}

async function run(db: DatabaseSync, id: string, workspaceId: string, source: Source, scheduled: boolean) {
  const job = claim(db, id, workspaceId, source, scheduled);
  try { return publish(db, job, await fetchPage(job)); }
  catch (error) {
    const safe = error instanceof MLRuntimeError ? error : new MLRuntimeError('Warehouse sync failed while saving data.', 503);
    db.prepare(`UPDATE decisioning_feature_sync_state SET next_attempt_at=?,error=?,lease=NULL,lease_until=NULL
      WHERE workspace_id=? AND agent_id=? AND source_key=? AND lease=?`
    ).run(after(now(), MIN_RETRY_MS), safe.message, workspaceId, id, job.sourceKey, job.lease);
    throw safe;
  }
}

export async function syncDecisioningFeatures(id: string, workspace: unknown) {
  if (process.env.VERCEL) throw new MLRuntimeError('Warehouse sync requires persistent self-hosted storage.', 503);
  const ws = mlWorkspace(workspace);
  const db = predictiveDatabase();
  requireAgent(db, id, ws);
  const source = warehouseSource(ws);
  if (!source) throw new MLRuntimeError('A server-side feature source is not configured for this workspace.', 503);
  const result = await run(db, id, ws, source, false);
  return {...getDecisioningFeatureSyncStatus(id, ws), ...result};
}

export async function processDecisioningFeatureSync({workspaceId, limit = 1}: {workspaceId?: string; limit?: number} = {}) {
  const results: Array<{id: string; state: 'synced' | 'failed'; error?: string; valuesWritten?: number}> = [];
  if (process.env.VERCEL) return {processed: 0, results};
  if (!Number.isInteger(limit) || limit < 1 || limit > 5) throw new MLRuntimeError('Choose a feature sync limit between 1 and 5.');
  const configured = decisioningEnvironmentMap('BRAZE_DECISIONING_FEATURE_SOURCES');
  const scopeIds = Object.keys(configured).filter(id => !workspaceId || id === workspaceId);
  if (!scopeIds.length) return {processed: 0, results};
  const db = predictiveDatabase();
  const agents = db.prepare(`SELECT r.id, v.workspace_id FROM resources r JOIN decisioning_versions v ON v.id=json_extract(r.data_json,'$.versionId')
    WHERE r.type='ai-decisioning' AND r.status='Active' AND json_extract(r.data_json,'$.engine')=?
    AND v.agent_id=r.id AND v.workspace_id=COALESCE(json_extract(r.data_json,'$.workspaceId'),'local')
    AND v.workspace_id IN (SELECT value FROM json_each(?))
    AND json_extract(v.config_json,'$.mode')='real' AND json_extract(v.config_json,'$.tier')='pro'
    AND EXISTS (SELECT 1 FROM json_each(v.config_json,'$.features') f WHERE json_extract(f.value,'$.source')='warehouse')
    ORDER BY COALESCE((SELECT MAX(last_attempt_at) FROM decisioning_feature_sync_state s
      WHERE s.workspace_id=v.workspace_id AND s.agent_id=r.id),'') ASC,r.id ASC`
  ).all(engineId, JSON.stringify(scopeIds));
  // A bad configuration or in-flight claim must not starve a different workspace.
  const errors: string[] = [];
  for (const row of agents) {
    const id = String(row.id), ws = String(row.workspace_id);
    if (results.length >= limit) break;
    try {
      const source = warehouseSource(ws, configured);
      if (!source) continue;
      const data = await run(db, id, ws, source, true);
      results.push({id, state: 'synced', valuesWritten: data.valuesWritten});
    } catch (error) {
      if (error instanceof MLRuntimeError && error.status === 409) continue;
      if (error instanceof MLRuntimeError && error.status === 502) {
        results.push({id, state: 'failed', error: error.message});
      } else {
        errors.push('A Pro warehouse sync could not run. Check the source configuration.');
      }
    }
  }
  return {processed: results.length, results, ...(errors.length ? {error: errors[0]} : {})};
}

function outcomeAuthorization(workspaceId: string, authorization: string | null) {
  const keys = decisioningEnvironmentMap('BRAZE_DECISIONING_OUTCOME_TOKENS');
  const expected = Object.hasOwn(keys, workspaceId) ? decisioningWarehouseToken(keys[workspaceId]) : undefined;
  const provided = /^Bearer ([\x21-\x7e]{16,512})$/i.exec(authorization ?? '')?.[1];
  const hash = (value: string) => createHash('sha256').update(value).digest();
  if (!expected || !provided || !timingSafeEqual(hash(expected), hash(provided))) {
    throw new MLRuntimeError('A valid workspace outcome export token is required.', 401);
  }
}

export function exportDecisioningOutcomes(id: string, url: URL, authorization: string | null) {
  const workspaceId = mlWorkspace(url.searchParams.get('workspaceId'));
  outcomeAuthorization(workspaceId, authorization);
  if (process.env.VERCEL) throw new MLRuntimeError('Decisioning outcome export requires persistent self-hosted storage.', 503);
  const db = predictiveDatabase();
  const agent = requireAgent(db, id, workspaceId);
  if (agent.data.config.tier !== 'pro' || agent.data.config.mode !== 'real') {
    throw new MLRuntimeError('Outcome export requires a real Pro agent.', 409);
  }
  const cursor = url.searchParams.get('cursor') ?? '0', limit = url.searchParams.get('limit') ?? '100';
  if (!/^\d{1,15}$/.test(cursor) || !/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 500) {
    throw new MLRuntimeError('Provide a valid cursor and an outcome limit between 1 and 500.');
  }
  const pulled = db.prepare(`SELECT f.sequence,d.id,d.user_id,d.dispatch_id,d.version_id,d.action_id,d.action_json,d.cohort,
      d.expected_campaign_id,d.created_at,d.exposed_at,d.mature_at,d.trained_at,d.reward,json_extract(v.config_json,'$.objective') objective,
      (SELECT COUNT(*) FROM decisioning_rewards rw WHERE rw.decision_id=d.id AND rw.workspace_id=f.workspace_id AND rw.agent_id=f.agent_id) attributed_events
    FROM decisioning_outcome_feed f JOIN decisioning_decisions d ON d.id=f.decision_id AND d.workspace_id=f.workspace_id AND d.agent_id=f.agent_id
    JOIN decisioning_versions v ON v.id=d.version_id AND v.workspace_id=f.workspace_id AND v.agent_id=f.agent_id
    WHERE f.workspace_id=? AND f.agent_id=? AND f.sequence>? ORDER BY f.sequence LIMIT ?`
  ).all(workspaceId, id, Number(cursor), Number(limit) + 1);
  const page = pulled.slice(0, Number(limit));
  const rows = page.filter(row => profile(db, workspaceId, String(row.user_id))).map(row => {
    const action = JSON.parse(String(row.action_json));
    const objective = JSON.parse(String(row.objective));
    return {
      decisionId: row.id, userId: row.user_id, dispatchId: row.dispatch_id, versionId: row.version_id,
      actionId: row.action_id, channel: action.channel, destinationId: row.expected_campaign_id, cohort: row.cohort,
      decidedAt: row.created_at, exposedAt: row.exposed_at, matureAt: row.mature_at, finalizedAt: row.trained_at,
      outcome: {type: objective.type, eventName: objective.eventName, property: objective.property, currency: objective.currency,
        value: row.reward, attributedEvents: row.attributed_events},
    };
  });
  return {rows, nextCursor: String(page.at(-1)?.sequence ?? cursor), hasMore: pulled.length > page.length};
}
