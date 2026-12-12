import "server-only";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { asObject, DataPlatformError, platformConfig } from "./model";
import { resultRecords, snowflakeWarehouse, type Warehouse } from "./snowflake";

export async function resolveWarehouseCanvasEvent(db: DatabaseSync, workspaceId: string, userId: string, reference: unknown, canvasId: string,
  connect: (workspaceId: string) => Warehouse = id => snowflakeWarehouse(id, "source")) {
  const { sourceId, eventId } = asObject(reference, "Warehouse event reference");
  if (typeof sourceId !== "string" || !/^data_[0-9a-f-]{36}$/.test(sourceId) ||
    typeof eventId !== "string" || !eventId || eventId.length > 220) {
    throw new DataPlatformError("The warehouse event reference is invalid.");
  }
  const row = db.prepare("SELECT config_json FROM workspace_data_configs WHERE workspace_id=? AND id=? AND kind='connected'")
    .get(workspaceId, sourceId);
  if (!row) throw new DataPlatformError("The Canvas warehouse event source is unavailable.", 404);
  const config = platformConfig("connected", JSON.parse(String(row.config_json)));
  if (config.kind !== "connected" || config.mode !== "canvas" || config.canvasId !== canvasId) throw new DataPlatformError("The warehouse source is not a Canvas event stream.");
  const recorded = db.prepare("SELECT 1 FROM workspace_data_import_ids WHERE workspace_id=? AND config_id=? AND source_id=?")
    .get(workspaceId, sourceId, eventId);
  if (!recorded) throw new DataPlatformError("The Canvas warehouse event has not been recorded.", 404);
  const warehouse = connect(workspaceId);
  if (warehouse.identity) {
    const identity = createHash("sha256").update(warehouse.identity).digest("hex");
    if (!db.prepare("SELECT 1 FROM workspace_data_remote_profiles WHERE config_id=? AND workspace_id=? AND identity=?")
      .get(sourceId, workspaceId, identity)) throw new DataPlatformError("The Canvas event source connection changed after this reference was saved.", 409);
  }
  const result = await warehouse.execute(`SELECT EVENT_CONTEXT FROM ${config.table}
    WHERE COLLATE(${config.idColumn}::VARCHAR, 'utf8')=COLLATE(?, 'utf8') AND EXTERNAL_ID::VARCHAR=?
    ORDER BY ${config.cursorColumn} DESC LIMIT 1`, [eventId, userId], 1);
  const matching = resultRecords(result);
  if (!matching.length) throw new DataPlatformError("The source no longer contains this user's Canvas event.", 404);
  const context = asObject(matching[0].event_context ?? {}, "Warehouse event context");
  if (Buffer.byteLength(JSON.stringify(context)) > 16384) throw new DataPlatformError("Canvas event context is limited to 16 KB per event.");
  return { ...context, warehouseEventRef: { sourceId, eventId } };
}
