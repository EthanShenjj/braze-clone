import 'server-only';
import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {DecisioningConfig} from './decisioning-model';
import {MLRuntimeError} from './ml-common';

export function decisioningEnvironmentMap(key: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(process.env[key] ?? '{}'); }
  catch { throw new MLRuntimeError('The warehouse connection configuration is invalid.', 503); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MLRuntimeError('The warehouse connection configuration is invalid.', 503);
  }
  return value as Record<string, unknown>;
}

export function decisioningWarehouseToken(name: unknown) {
  if (typeof name !== 'string' || !/^BRAZE_DECISIONING_[A-Z0-9_]{1,100}$/.test(name) ||
      ['BRAZE_DECISIONING_FEATURE_SOURCES', 'BRAZE_DECISIONING_OUTCOME_TOKENS'].includes(name)) return undefined;
  const token = process.env[name];
  return token && /^[\x21-\x7e]{16,512}$/.test(token) ? token : undefined;
}

export function warehouseSource(workspaceId: string, sources = decisioningEnvironmentMap('BRAZE_DECISIONING_FEATURE_SOURCES')) {
  if (!Object.hasOwn(sources, workspaceId)) return null;
  const entry = sources[workspaceId];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new MLRuntimeError('The workspace feature source configuration is invalid.', 503);
  }
  const {url, name, tokenEnv, intervalMinutes = 60} = entry as Record<string, unknown>;
  const token = decisioningWarehouseToken(tokenEnv);
  let endpoint: URL | undefined;
  if (typeof url === 'string' && url.length <= 2048) {
    try { endpoint = new URL(url); } catch { /* Validation below uses a redacted error. */ }
  }
  if (!endpoint || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash ||
      typeof name !== 'string' || !name.trim() || name.length > 100 || !token ||
      typeof intervalMinutes !== 'number' || !Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) {
    throw new MLRuntimeError('Configure a named HTTPS feature source, token and valid sync interval.', 503);
  }
  return {endpoint, name: name.trim(), token, tokenEnv: String(tokenEnv), intervalMinutes};
}

export function warehouseMappings(config: DecisioningConfig) {
  return config.features.filter(feature => feature.source === 'warehouse');
}

export function warehouseSourceKey(source: NonNullable<ReturnType<typeof warehouseSource>>, mappings: ReturnType<typeof warehouseMappings>) {
  const fields = mappings.map(({key, path}) => [key, path || key]).sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha256').update(JSON.stringify([source.endpoint.href, source.tokenEnv, fields])).digest('hex');
}

export function readWarehouseFeatures(db: DatabaseSync, workspaceId: string, agentId: string, userId: string, config: DecisioningConfig, at: string) {
  const values: Record<string, number> = Object.create(null);
  const fields = warehouseMappings(config);
  if (!fields.length || config.tier !== 'pro' || config.mode !== 'real' || process.env.VERCEL) return values;
  let source: ReturnType<typeof warehouseSource>;
  try { source = warehouseSource(workspaceId); } catch { return values; }
  if (!source) return values;
  const key = warehouseSourceKey(source, fields);
  for (const row of db.prepare(`SELECT feature_key, value FROM decisioning_warehouse_features
    WHERE workspace_id=? AND agent_id=? AND source_key=? AND user_id=? AND available_at<=? AND value IS NOT NULL`
  ).all(workspaceId, agentId, key, userId, at)) {
    values[String(row.feature_key)] = Number(row.value);
  }
  return values;
}

export function initializeDecisioningWarehouse(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS decisioning_warehouse_features (
      workspace_id TEXT NOT NULL, agent_id TEXT NOT NULL, source_key TEXT NOT NULL, user_id TEXT NOT NULL,
      feature_key TEXT NOT NULL, value REAL, observed_at TEXT NOT NULL, available_at TEXT NOT NULL,
      PRIMARY KEY(workspace_id, agent_id, source_key, user_id, feature_key)
    );
    CREATE TABLE IF NOT EXISTS decisioning_feature_sync_state (
      workspace_id TEXT NOT NULL, agent_id TEXT NOT NULL, source_key TEXT NOT NULL,
      cursor TEXT, last_attempt_at TEXT, last_success_at TEXT, next_attempt_at TEXT, error TEXT,
      lease TEXT, lease_until TEXT, PRIMARY KEY(workspace_id, agent_id, source_key)
    );
    CREATE TABLE IF NOT EXISTS decisioning_outcome_feed (
      workspace_id TEXT NOT NULL, agent_id TEXT NOT NULL, sequence INTEGER NOT NULL,
      decision_id TEXT NOT NULL UNIQUE,
      PRIMARY KEY(workspace_id, agent_id, sequence)
    );
    CREATE TRIGGER IF NOT EXISTS decisioning_publish_outcome
    AFTER UPDATE OF trained_at ON decisioning_decisions
    WHEN OLD.trained_at IS NULL AND NEW.trained_at IS NOT NULL AND NEW.exposed_at IS NOT NULL AND NEW.reward IS NOT NULL
      AND EXISTS (SELECT 1 FROM decisioning_versions v WHERE v.id=NEW.version_id
        AND v.workspace_id=NEW.workspace_id AND v.agent_id=NEW.agent_id
        AND json_extract(v.config_json, '$.tier')='pro' AND json_extract(v.config_json, '$.mode')='real')
    BEGIN
      INSERT OR IGNORE INTO decisioning_outcome_feed(workspace_id, agent_id, sequence, decision_id)
      SELECT NEW.workspace_id, NEW.agent_id, COALESCE(MAX(sequence),0)+1, NEW.id
      FROM decisioning_outcome_feed WHERE workspace_id=NEW.workspace_id AND agent_id=NEW.agent_id;
    END;
    INSERT OR IGNORE INTO decisioning_outcome_feed(workspace_id, agent_id, sequence, decision_id)
    SELECT d.workspace_id, d.agent_id,
      COALESCE((SELECT MAX(sequence) FROM decisioning_outcome_feed feeds WHERE feeds.workspace_id=d.workspace_id AND feeds.agent_id=d.agent_id),0)
        + ROW_NUMBER() OVER (PARTITION BY d.workspace_id,d.agent_id ORDER BY d.trained_at,d.id), d.id
    FROM decisioning_decisions d JOIN decisioning_versions v ON v.id=d.version_id AND v.workspace_id=d.workspace_id AND v.agent_id=d.agent_id
    WHERE d.trained_at IS NOT NULL AND d.exposed_at IS NOT NULL AND d.reward IS NOT NULL
      AND json_extract(v.config_json, '$.tier')='pro' AND json_extract(v.config_json, '$.mode')='real'
      AND NOT EXISTS (SELECT 1 FROM decisioning_outcome_feed feeds WHERE feeds.decision_id=d.id);
  `);
}
