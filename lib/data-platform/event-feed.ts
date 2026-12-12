import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { workspaceTransaction } from "../braze-store";
import { dataDatabase } from "./store";

export type WorkspaceDataEvent = {
  sequence: number; dataset: "message_events" | "user_events"; event_id: string; event_type: string;
  user_id: string; occurred_at: string; owner_id: string; channel: string; details: string;
};

let initialized: DatabaseSync | undefined;

// Ledger sequence reflects commit order, even when the producer sends a backdated event.
export function initializeEventFeed() {
  const db = dataDatabase();
  if (initialized === db) return db;
  const createLedger = `
    CREATE TABLE IF NOT EXISTS workspace_data_event_feed (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL, dataset TEXT NOT NULL, event_id TEXT NOT NULL,
      event_type TEXT NOT NULL, user_id TEXT NOT NULL, occurred_at TEXT NOT NULL, owner_id TEXT NOT NULL, channel TEXT NOT NULL,
      details TEXT NOT NULL, UNIQUE(dataset,event_id)
    );
    CREATE INDEX IF NOT EXISTS workspace_data_feed_workspace ON workspace_data_event_feed(workspace_id,sequence);
    CREATE TABLE IF NOT EXISTS workspace_data_feed_schema (version INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS workspace_data_currents_batches (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, config_id TEXT NOT NULL, from_sequence INTEGER NOT NULL, through_sequence INTEGER NOT NULL,
      object_key TEXT NOT NULL, destination_hash TEXT NOT NULL, object_hash TEXT NOT NULL, created_at TEXT NOT NULL,
      row_count INTEGER NOT NULL, delivered_at TEXT, UNIQUE(config_id,from_sequence)
    );
    CREATE INDEX IF NOT EXISTS workspace_data_currents_history ON workspace_data_currents_batches(workspace_id,config_id,created_at DESC);
  `;
  const insert = `INSERT OR IGNORE INTO workspace_data_event_feed
    (workspace_id,dataset,event_id,event_type,user_id,occurred_at,owner_id,channel,details)`;

  const messageFields = (alias: string) => `COALESCE(
      (SELECT COALESCE(json_extract(c.config_json,'$.workspaceId'),'local') FROM campaigns c WHERE c.id=${alias}.campaign_id),
      (SELECT COALESCE(json_extract(r.data_json,'$.workspaceId'),'local') FROM resources r WHERE r.id=${alias}.campaign_id AND r.type IN ('canvas','banners')),
      json_extract(${alias}.data_json,'$.workspaceId'),'local'),
    'message_events',${alias}.id,${alias}.event_type,${alias}.user_id,${alias}.created_at,${alias}.campaign_id,${alias}.channel,
    json_object(
      'variantId',json_extract(${alias}.data_json,'$.variantId'),
      'nodeId',json_extract(${alias}.data_json,'$.nodeId'),
      'canvasRunId',json_extract(${alias}.data_json,'$.canvasRunId'),
      'conversionIndex',json_extract(${alias}.data_json,'$.conversionIndex'),
      'revenue',json_extract(${alias}.data_json,'$.revenue'),
      'currency',json_extract(${alias}.data_json,'$.currency'))`;
  const eventFields = (alias: string) => `COALESCE(json_extract(${alias}.data_json,'$.workspaceId'),'local'),
    'user_events', ${alias}.id, ${alias}.name, json_extract(${alias}.data_json,'$.userId'),
    COALESCE(json_extract(${alias}.data_json,'$.createdAt'),${alias}.updated_at),'','',
    json_object('productId',json_extract(${alias}.data_json,'$.productId'),'price',json_extract(${alias}.data_json,'$.price'),
      'quantity',json_extract(${alias}.data_json,'$.quantity'),'currency',json_extract(${alias}.data_json,'$.currency'))`;
  const actual = (alias: string) => ["test", "simulated", "seed", "filtered", "bot"].flatMap(flag => [flag, "attributes." + flag])
    .map(path => `lower(CAST(COALESCE(json_extract(${alias}.data_json,'$.${path}'),0) AS TEXT)) NOT IN ('1','true')`).join(" AND ");
  const isMessage = (alias: string) => `${actual(alias)} AND substr(${alias}.event_type,1,5)<>'test_'`;
  const isUserEvent = (alias: string) => `${alias}.type='user-events' AND ${actual(alias)}
    AND json_type(${alias}.data_json,'$.userId')='text'`;

  workspaceTransaction(() => {
    db.exec(createLedger);
    if (db.prepare("SELECT 1 FROM workspace_data_feed_schema WHERE version=1").get()) return;
    db.exec(`
      CREATE TRIGGER workspace_data_feed_on_message AFTER INSERT ON message_events WHEN ${isMessage("NEW")}
      BEGIN ${insert} SELECT ${messageFields("NEW")}; END;
      CREATE TRIGGER workspace_data_feed_on_user_event AFTER INSERT ON resources WHEN ${isUserEvent("NEW")}
      BEGIN ${insert} SELECT ${eventFields("NEW")}; END;
      ${insert} SELECT ${messageFields("e")} FROM message_events e WHERE ${isMessage("e")} ORDER BY e.rowid;
      ${insert} SELECT ${eventFields("r")} FROM resources r WHERE ${isUserEvent("r")} ORDER BY r.rowid;
      INSERT INTO workspace_data_feed_schema VALUES (1);
    `);
  });
  initialized = db;
  return db;
}

export function eventCursor(cursor: string | null) {
  const sequence = cursor ? Number(cursor) : 0;
  if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error("Invalid workspace data event sequence.");
  return sequence;
}

export function readEventBatch(workspace: string, after: number, through = Number.MAX_SAFE_INTEGER) {
  const db = initializeEventFeed();
  return db.prepare(`SELECT sequence,dataset,event_id,event_type,user_id,occurred_at,owner_id,channel,details
    FROM workspace_data_event_feed WHERE workspace_id=? AND sequence>? AND sequence<=? ORDER BY sequence LIMIT 101`)
    .all(workspace, after, through) as WorkspaceDataEvent[];
}
