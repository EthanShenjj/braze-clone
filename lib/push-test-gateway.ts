import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { DeliveryResult } from "./message-delivery";

export function pushTestGatewayEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.PUSH_TEST_GATEWAY_ENABLED === "true";
}

const receiptTypes = ["delivered", "failed", "opened"] as const;
type ReceiptType = typeof receiptTypes[number];
type PushDevice = { workspace_id: string; app_id: string; user_id: string; device_id: string; platform: string; token: string };
type PushAttempt = {
  id: string; workspace_id: string; owner_id: string; user_id: string; app_id: string; device_id: string; platform: string;
  status: "accepted" | ReceiptType; dispatch_id: string; created_at: string; updated_at: string; context_json: string;
};

function initialize(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_test_devices (
      workspace_id TEXT NOT NULL, app_id TEXT NOT NULL, user_id TEXT NOT NULL, device_id TEXT NOT NULL,
      platform TEXT NOT NULL, token TEXT NOT NULL, enabled INTEGER NOT NULL,
      PRIMARY KEY(workspace_id,app_id,user_id,device_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_push_test_token ON push_test_devices(workspace_id,app_id,platform,token) WHERE enabled=1;
    CREATE TABLE IF NOT EXISTS push_test_attempts (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, owner_id TEXT NOT NULL, dispatch_id TEXT NOT NULL,
      user_id TEXT NOT NULL, app_id TEXT NOT NULL, device_id TEXT NOT NULL, platform TEXT NOT NULL,
      status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, context_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS push_test_workspace_attempts ON push_test_attempts(workspace_id,created_at DESC,id DESC);
    CREATE TABLE IF NOT EXISTS push_test_receipts (
      workspace_id TEXT NOT NULL,event_id TEXT NOT NULL,attempt_id TEXT NOT NULL,type TEXT NOT NULL,
      PRIMARY KEY(workspace_id,event_id)
    );
  `);
}

export function savePushTestDevice(db: DatabaseSync, workspaceId: string, appId: string, userId: string, input: Record<string, unknown>) {
  if (!pushTestGatewayEnabled()) throw new Error("Enable the local Push test gateway first.");
  const { id, token, platform, enabled = true } = input;
  if (typeof id !== "string" || !id.trim() || id.length > 200 || typeof enabled !== "boolean") throw new Error("Enter a device ID and registration state.");
  initialize(db);
  if (!enabled) {
    db.prepare("UPDATE push_test_devices SET enabled=0 WHERE workspace_id=? AND app_id=? AND user_id=? AND device_id=?")
      .run(workspaceId, appId, userId, id);
    return;
  }
  if (typeof token !== "string" || !token.trim() || token.length > 4096 || typeof platform !== "string" || !["iOS","Android","Web"].includes(platform)) {
    throw new Error("Choose iOS, Android or Web and provide a device token.");
  }
  const owner = db.prepare("SELECT user_id,device_id FROM push_test_devices WHERE workspace_id=? AND app_id=? AND platform=? AND token=? AND enabled=1")
    .get(workspaceId, appId, platform, token);
  if (owner && (owner.user_id !== userId || owner.device_id !== id)) throw new Error("This device token already has an active registration for this app.");
  db.prepare(`INSERT INTO push_test_devices VALUES (?,?,?,?,?,?,1)
    ON CONFLICT(workspace_id,app_id,user_id,device_id) DO UPDATE SET platform=excluded.platform,token=excluded.token,enabled=1`)
    .run(workspaceId, appId, userId, id, platform, token);
}

function testDevices(db: DatabaseSync, workspaceId: string, userId: string) {
  initialize(db);
  return db.prepare(`SELECT d.app_id,d.device_id,d.platform FROM push_test_devices d JOIN resources a ON a.id=d.app_id AND a.type='app-settings'
    WHERE d.workspace_id=? AND d.user_id=? AND d.enabled=1 AND a.status='Active'
      AND COALESCE(json_extract(a.data_json,'$.workspaceId'),'local')=d.workspace_id ORDER BY d.app_id,d.device_id`)
    .all(workspaceId,userId) as Pick<PushDevice,"app_id"|"device_id"|"platform">[];
}

export function hasPushTestDevice(db: DatabaseSync, workspaceId: string, userId: string, appIds: readonly unknown[], platforms: readonly unknown[]) {
  return testDevices(db,workspaceId,userId).some(device=>platforms.includes(device.platform)&&(!appIds.length||appIds.includes(device.app_id)));
}

export function acceptPushTestDispatch(db: DatabaseSync, input: {
  workspaceId: string; ownerId: string; userId: string; dispatchId: string; message: Record<string, unknown>; appIds: string[]; context: Record<string, unknown>;
}): DeliveryResult {
  if (!pushTestGatewayEnabled()) throw new Error("Enable the local Push test gateway first.");
  const { workspaceId, ownerId, userId, dispatchId, message, appIds, context } = input;
  const platforms = new Set(Array.isArray(message.platforms) ? message.platforms.map(item => item?.platform) : []);
  const devices = testDevices(db,workspaceId,userId);
  const insert = db.prepare("INSERT OR IGNORE INTO push_test_attempts VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
  const at = new Date().toISOString();
  const accepted = devices.filter(device => platforms.has(device.platform) && (!appIds.length || appIds.includes(device.app_id))).map(device => {
    const id = `push_test_${createHash("sha256").update(JSON.stringify([workspaceId, ownerId, dispatchId, userId, device.app_id, device.device_id])).digest("hex").slice(0,32)}`;
    insert.run(id, workspaceId, ownerId, dispatchId, userId, device.app_id, device.device_id, device.platform, "accepted", at, at, JSON.stringify(context));
    return id;
  });
  return accepted.length ? { mode: "test_gateway", status: "accepted", delivered: false, providerId: accepted[0], test: true }
    : { mode: "test_gateway", status: "prepared", delivered: false, reason: "No active test device matches this user, app and platform.", test: true };
}

export function listPushTestAttempts(db: DatabaseSync, workspaceId: string) {
  if (!pushTestGatewayEnabled()) return [];
  initialize(db);
  return db.prepare(`SELECT p.id,p.owner_id,p.user_id,p.app_id,p.platform,p.status,p.created_at,p.updated_at,a.name AS app_name
    FROM push_test_attempts p LEFT JOIN resources a ON a.id=p.app_id WHERE p.workspace_id=?
    ORDER BY p.created_at DESC,p.id DESC LIMIT 100`).all(workspaceId);
}

export function applyPushTestReceipt(db: DatabaseSync, workspaceId: string, attemptId: string, eventId: string, type: string) {
  if (!pushTestGatewayEnabled()) throw new Error("Enable the local Push test gateway first.");
  if (!eventId || eventId.length > 200 || !receiptTypes.includes(type as ReceiptType)) throw new Error("Choose a valid receipt and event ID.");
  initialize(db);
  const attempt = db.prepare("SELECT * FROM push_test_attempts WHERE workspace_id=? AND id=?").get(workspaceId, attemptId) as PushAttempt | undefined;
  if (!attempt) throw new Error("Choose a test delivery from this workspace.");
  const existing = db.prepare("SELECT attempt_id,type FROM push_test_receipts WHERE workspace_id=? AND event_id=?").get(workspaceId, eventId);
  if (existing) {
    if (existing.attempt_id !== attemptId || existing.type !== type) throw new Error("This event ID is already in use.");
    return { status: attempt.status, duplicate: true };
  }
  if (!(attempt.status === "accepted" && (type === "delivered" || type === "failed") || attempt.status === "delivered" && type === "opened")) {
    throw new Error("This receipt does not follow the current delivery status.");
  }
  const at = new Date().toISOString();
  db.prepare("UPDATE push_test_attempts SET status=?,updated_at=? WHERE id=?").run(type, at, attemptId);
  db.prepare("INSERT INTO push_test_receipts VALUES (?,?,?,?)").run(workspaceId, eventId, attemptId, type);
  db.prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)").run(`evt_${randomUUID()}`, attempt.owner_id, "push", attempt.user_id, `test_${type}`, at,
    JSON.stringify({ ...JSON.parse(attempt.context_json), workspaceId, appId: attempt.app_id, dispatchId: attempt.dispatch_id,
      providerId: attemptId, test: true, simulated: true, frequencyCounted: false }));
  return { status: type, duplicate: false };
}
