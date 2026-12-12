import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { MessageDraft } from "./campaign-shared";
import { atomic, digest, envObject, field, NativeMessagingError, object, property, type DispatchContext, type MessageScope, type WriteFact } from "./native-messaging/core.ts";
import { sendApns, sendFcm, sendWeb, webSubscription, type Platform, type Subscription } from "./native-messaging/push-providers.ts";

type DeviceKind = Platform | "activity-start" | "activity-update";
type DeviceRow = {
  workspace_id: string; app_id: string; user_id: string; installation_id: string; kind: DeviceKind;
  activity_id: string; address: string; address_hash: string; generation: string;
};

function migrate(database: DatabaseSync) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS native_push_devices (
      workspace_id TEXT NOT NULL, app_id TEXT NOT NULL, user_id TEXT NOT NULL, installation_id TEXT NOT NULL,
      kind TEXT NOT NULL, activity_id TEXT NOT NULL, address TEXT NOT NULL, address_hash TEXT NOT NULL, generation TEXT NOT NULL,
      PRIMARY KEY(workspace_id,app_id,installation_id,kind,activity_id), UNIQUE(workspace_id,app_id,kind,address_hash)
    );
    CREATE INDEX IF NOT EXISTS native_push_recipient ON native_push_devices(workspace_id,user_id,app_id);
    CREATE TABLE IF NOT EXISTS native_push_attempts (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, app_id TEXT NOT NULL, user_id TEXT NOT NULL, installation_id TEXT NOT NULL,
      generation TEXT NOT NULL, owner_id TEXT NOT NULL, dispatch_id TEXT NOT NULL, status TEXT NOT NULL,
      provider_id TEXT, proof_hash TEXT NOT NULL, details_json TEXT NOT NULL, test INTEGER NOT NULL,
      started_at INTEGER NOT NULL, receipt_until INTEGER NOT NULL,
      UNIQUE(workspace_id,user_id,dispatch_id,generation)
    );
    CREATE TABLE IF NOT EXISTS native_push_receipts (
      attempt_id TEXT NOT NULL, event TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(attempt_id,event)
    );
    CREATE TABLE IF NOT EXISTS native_push_dispatch_receipts (
      workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, dispatch_id TEXT NOT NULL, event TEXT NOT NULL,
      PRIMARY KEY(workspace_id,user_id,dispatch_id,event)
    );
  `);
}

export function nativePushCapabilities(workspaceId?: string) {
  const apps = envObject("BRAZE_NATIVE_PUSH_APPS");
  const workspaces = workspaceId === undefined ? Object.values(apps) : [property(apps, workspaceId)];
  const providers = workspaces.flatMap(workspace => Object.values(object(workspace))).map(config => object(config).provider);
  return { apns: providers.includes("apns"), fcm: providers.includes("fcm"), webPush: providers.includes("web") };
}

export function nativePushConfigured(workspaceId?: string) {
  const capabilities = nativePushCapabilities(workspaceId);
  return Object.values(capabilities).some(Boolean);
}

export function pushAppConfig(workspaceId: string, appId: string) {
  return object(property(property(envObject("BRAZE_NATIVE_PUSH_APPS"), workspaceId), appId));
}

const platform = (kind: DeviceKind): Platform => kind.startsWith("activity-") ? "apns" : kind as Platform;
const appPlatforms: Record<Platform, string[]> = { apns: ["ios", "react native", "flutter", "unity"], fcm: ["android", "react native", "flutter", "unity", "fireos"], web: ["web"] };

export function installationId(value: unknown) { return field(value, "installation ID", 160); }

export function updatePushDevice(database: DatabaseSync, scope: MessageScope, app: Record<string, unknown>, input: Record<string, unknown>) {
  const installation = installationId(input.installationId);
  const action = input.action ?? "register";
  if (action !== "register" && action !== "unregister") throw new NativeMessagingError("Choose register or unregister.");
  const kind = field(input.kind, "device kind", 32) as DeviceKind;
  if (!["apns", "fcm", "web", "activity-start", "activity-update"].includes(kind)) throw new NativeMessagingError("Choose a supported device kind.");
  const activityId = kind === "activity-update" ? field(input.activityId, "activity ID") : "";
  const { workspaceId, appId, userId } = scope;
  const keys = [workspaceId, appId, installation, kind, activityId] as const;
  migrate(database);
  if (action === "unregister") {
    const result = database.prepare("DELETE FROM native_push_devices WHERE workspace_id=? AND app_id=? AND installation_id=? AND kind=? AND activity_id=? AND user_id=?").run(...keys, userId);
    return { registered: false, removed: Number(result.changes) === 1 };
  }
  const provider = platform(kind), config = pushAppConfig(workspaceId, appId);
  if (!appPlatforms[provider].includes(String(app.platform ?? "").toLowerCase()) || config.provider !== provider) {
    throw new NativeMessagingError("Configure a matching push provider for this app.", 409);
  }
  if (provider === "apns" && config.bundleId !== app.packageId) throw new NativeMessagingError("The APNs bundle ID must match this app.", 409);
  let address: string, hash: string;
  if (provider === "web") {
    const subscription = webSubscription(input.subscription);
    address = JSON.stringify(subscription);
    hash = digest(subscription.endpoint);
  } else {
    const token = field(input.token, "push token", 4096);
    const valid = provider === "apns" ? /^(?:[0-9a-f]{2}){16,256}$/i.test(token) : /^[a-zA-Z0-9:_-]{20,4096}$/.test(token);
    if (!valid) throw new NativeMessagingError("Provide a valid native push token.");
    address = provider === "apns" ? token.toLowerCase() : token;
    hash = digest(address);
  }
  return atomic(database, () => {
    const existing = database.prepare("SELECT user_id,address,generation FROM native_push_devices WHERE workspace_id=? AND app_id=? AND installation_id=? AND kind=? AND activity_id=?").get(...keys) as Pick<DeviceRow, "user_id" | "address" | "generation"> | undefined;
    if (existing && existing.user_id !== userId) throw new NativeMessagingError("This installation is already registered.", 409);
    const duplicate = database.prepare("SELECT user_id, installation_id, activity_id FROM native_push_devices WHERE workspace_id=? AND app_id=? AND kind=? AND address_hash=?").get(workspaceId, appId, kind, hash) as Pick<DeviceRow, "user_id" | "installation_id" | "activity_id"> | undefined;
    if (duplicate && (duplicate.user_id !== userId || duplicate.installation_id !== installation || duplicate.activity_id !== activityId)) {
      throw new NativeMessagingError("This push address is already registered.", 409);
    }
    const generation = existing?.address === address ? existing.generation : randomUUID();
    database.prepare(`INSERT INTO native_push_devices VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(workspace_id,app_id,installation_id,kind,activity_id) DO UPDATE SET address=excluded.address,address_hash=excluded.address_hash,generation=excluded.generation`)
      .run(workspaceId, appId, userId, installation, kind, activityId, address, hash, generation);
    return { registered: true, kind, installationId: installation, ...(activityId ? { activityId } : {}) };
  });
}

function matchingDevices(database: DatabaseSync, workspaceId: string, userId: string, wanted: DeviceKind[]) {
  const rows = database.prepare(`SELECT d.* FROM native_push_devices d
    JOIN resources a ON a.id=d.app_id AND a.type='app-settings' AND a.status='Active'
    AND coalesce(json_extract(a.data_json,'$.workspaceId'),'local')=d.workspace_id
    JOIN users u ON u.id=d.user_id
    AND coalesce(json_extract(u.attributes_json,'$.workspaceId'),json_extract(u.attributes_json,'$.workspace_id'),'local')=d.workspace_id
    WHERE d.workspace_id=? AND d.user_id=? AND d.kind IN (${wanted.map(() => "?").join(",")})`)
    .all(workspaceId, userId, ...wanted) as DeviceRow[];
  return rows.filter(row => property(pushAppConfig(workspaceId, row.app_id), "provider") === platform(row.kind));
}

function invalidate(database: DatabaseSync, row: DeviceRow) {
  database.prepare("DELETE FROM native_push_devices WHERE workspace_id=? AND app_id=? AND user_id=? AND installation_id=? AND kind=? AND activity_id=? AND generation=?")
    .run(row.workspace_id, row.app_id, row.user_id, row.installation_id, row.kind, row.activity_id, row.generation);
}

function text(value: unknown) { return typeof value === "string" ? value : undefined; }

function ttl(message: Record<string, unknown>) {
  if (message.ttl === undefined || message.ttl === "") return 86400;
  const value = Number(message.ttl);
  return Number.isSafeInteger(value) ? Math.min(2_419_200, Math.max(0, value)) : 86400;
}

function normalizedPlatform(value: unknown) {
  const label = String(object(value).platform ?? value).toLowerCase();
  if (/ios|apns|apple/.test(label)) return "apns";
  if (/android|fcm/.test(label)) return "fcm";
  if (/web|browser/.test(label)) return "web";
  return "";
}

function pushTargets(config: Record<string, unknown>, message: Record<string, unknown> = {}) {
  const values = object(config.channelValues), selected = values.appIds ?? config.appIds;
  const settings = { ...values, ...object(message.settings) };
  const appIds = Array.isArray(selected) && selected.length ? selected : undefined;
  const platforms = message.platforms ?? settings.platforms ?? ["iOS", "Android"];
  const chosen = Array.isArray(platforms) ? platforms.map(normalizedPlatform) : [];
  const silent = (message.silent ?? settings.silent) === true;
  const allowed = (["apns", "fcm", "web"] as Platform[]).filter(p => chosen.includes(p) && !(silent && p === "web"));
  return { settings, appIds, platforms, allowed, silent };
}

export function hasNativePushDevice(database: DatabaseSync, workspaceId: string, userId: string, config: Record<string, unknown>) {
  const { allowed, appIds } = pushTargets(config);
  if (!allowed.length) return false;
  migrate(database);
  return matchingDevices(database, workspaceId, userId, allowed).some(row => !appIds || appIds.includes(row.app_id));
}

export async function sendNativePush(campaign: MessageDraft, message: Record<string, unknown>, context: DispatchContext, test: boolean) {
  const { database, userId, dispatchId } = context, config = campaign.config ?? {};
  const workspaceId = String(config.workspaceId ?? "local"), ownerId = field(campaign.id, "message owner");
  const { settings, appIds, platforms, allowed, silent } = pushTargets(config, message);
  migrate(database);
  const devices = allowed.length ? matchingDevices(database, workspaceId, userId, allowed).filter(row => !appIds || appIds.includes(row.app_id)) : [];
  if (!devices.length) throw new NativeMessagingError("The recipient has no matching registered push devices.", 422);
  const details = {
    channel: "push", test, canvasRunId: config.canvasRunId, nodeId: config.canvasNodeId ?? config.nodeId,
    runtimeDispatchId: dispatchId, dispatchId,
  };
  const seconds = ttl({ ...settings, ...message }), accepted: string[] = [], failed: string[] = [];
  for (const device of devices) {
    const app = pushAppConfig(workspaceId, device.app_id), now = Date.now();
    const id = randomUUID(), proof = randomBytes(24).toString("base64url");
    const claim = database.prepare(`INSERT INTO native_push_attempts
      (id,workspace_id,app_id,user_id,installation_id,generation,owner_id,dispatch_id,status,proof_hash,details_json,test,started_at,receipt_until)
      VALUES(?,?,?,?,?,?,?,?,'sending',?,?,?,?,?) ON CONFLICT(workspace_id,user_id,dispatch_id,generation) DO UPDATE SET
      id=excluded.id, status='sending', proof_hash=excluded.proof_hash, started_at=excluded.started_at, receipt_until=excluded.receipt_until
      WHERE native_push_attempts.status='failed' RETURNING id`)
      .get(id, workspaceId, device.app_id, userId, device.installation_id, device.generation, ownerId, dispatchId, digest(proof), JSON.stringify(details), Number(test), now, now + (seconds + 30 * 86400) * 1000);
    if (!claim) {
      const earlier = database.prepare("SELECT status,provider_id FROM native_push_attempts WHERE workspace_id=? AND user_id=? AND dispatch_id=? AND generation=?")
        .get(workspaceId, userId, dispatchId, device.generation);
      if (earlier?.status === "accepted") accepted.push(String(earlier.provider_id ?? ""));
      else failed.push("A delivery attempt is still pending.");
      continue;
    }
    const content = (Array.isArray(platforms) ? platforms.map(object).find(p => normalizedPlatform(p) === device.kind) : undefined) ?? {};
    const { aps, headers: compiledHeaders, ttl: _ttl, notification, ...custom } = object(content.payload);
    const headers = object(compiledHeaders);
    const subject = text(content.title ?? message.title ?? message.subject), body = text(content.body ?? message.body);
    const destination = settings.clickAction === "Open app" ? undefined : text(message.destination ?? settings.destination);
    const payload = { ...custom, title: subject, body, destination, receiptId: id, receiptProof: proof };
    try {
      const data = { ...payload, silent, image: text(message.imageAndroid ?? message.image ?? settings.imageAndroid),
        ...(notification ? { androidNotification: JSON.stringify(notification) } : {}) };
      const expiration = seconds ? Math.min(Math.floor(now / 1000) + seconds, Number(headers["apns-expiration"]) || Infinity) : 0;
      const result = device.kind === "apns" ? await sendApns(app, device.address, {
        ...payload, image: text(settings.imageIos),
        aps: silent ? { "content-available": 1 } : {
          ...object(aps), alert: { title: subject, body },
        },
      }, { id, silent, expiry: expiration, collapseId: text(headers["apns-collapse-id"] ?? message.collapseKey) })
        : device.kind === "fcm" ? await sendFcm(app, device.address,
          Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])),
          seconds, silent ? "NORMAL" : "HIGH")
          : await sendWeb(app, webSubscription(JSON.parse(device.address)) as Subscription, data, seconds);
      atomic(database, () => {
        if (result.invalid) invalidate(database, device);
        const providerId = result.error ? null : result.providerId ?? id;
        database.prepare("UPDATE native_push_attempts SET status=?,provider_id=? WHERE id=?")
          .run(result.error ? "failed" : "accepted", providerId, id);
        if (providerId) accepted.push(providerId);
        if (result.error) failed.push(result.error);
      });
    } catch {
      // A network interruption may have occurred after a provider accepted the request.
      // Keep the attempt pending so a retry cannot duplicate a potentially displayed push.
      failed.push("A push provider could not confirm acceptance.");
    }
  }
  if (!accepted.length) throw new NativeMessagingError(failed[0] ?? "No push provider accepted the request.", 502);
  return { providerId: accepted[0], providerIds: accepted, ...(failed.length ? { reason: `${failed.length} device attempts did not confirm acceptance.` } : {}) };
}

export function receivePushReceipt(database: DatabaseSync, input: Record<string, unknown>, writeFact: WriteFact) {
  const id = field(input.receiptId, "receipt ID"), proof = field(input.receiptProof, "receipt proof"), event = field(input.event, "receipt type");
  if (event !== "displayed" && event !== "opened") throw new NativeMessagingError("Choose displayed or opened.");
  migrate(database);
  return atomic(database, () => {
    const attempt = database.prepare(`SELECT p.* FROM native_push_attempts p
      JOIN native_push_devices d ON d.generation=p.generation AND d.workspace_id=p.workspace_id AND d.app_id=p.app_id AND d.user_id=p.user_id
      JOIN resources a ON a.id=p.app_id AND a.type='app-settings' AND a.status='Active'
        AND coalesce(json_extract(a.data_json,'$.workspaceId'),'local')=p.workspace_id
      JOIN users u ON u.id=p.user_id
        AND coalesce(json_extract(u.attributes_json,'$.workspaceId'),json_extract(u.attributes_json,'$.workspace_id'),'local')=p.workspace_id
      WHERE p.id=? AND p.proof_hash=? AND p.status IN ('sending','accepted') AND p.receipt_until>?`)
      .get(id, digest(proof), Date.now());
    if (!attempt) throw new NativeMessagingError("A valid device receipt proof is required.", 403);
    const receipt = database.prepare("INSERT OR IGNORE INTO native_push_receipts VALUES(?,?,?)").run(id, event, Date.now());
    if (!receipt.changes) return { recorded: false };
    const first = database.prepare("INSERT OR IGNORE INTO native_push_dispatch_receipts VALUES(?,?,?,?)")
      .run(attempt.workspace_id, attempt.user_id, attempt.dispatch_id, event);
    if (first.changes) writeFact({
      ownerId: String(attempt.owner_id), userId: String(attempt.user_id),
      event: event === "displayed" ? "delivered" : "opened",
      attributes: { ...object(JSON.parse(String(attempt.details_json))), receiptSource: "device", deviceEvent: event },
    });
    return { recorded: true };
  });
}

export async function sendLiveActivity(database: DatabaseSync, workspaceId: string, input: Record<string, unknown>) {
  if (process.env.MESSAGE_DELIVERY_ENABLED !== "true") throw new NativeMessagingError("Live delivery is disabled.", 503);
  const appId = field(input.appId, "app ID"), userId = field(input.userId, "recipient ID");
  const installation = input.installationId === undefined ? undefined : installationId(input.installationId);
  const event = field(input.event, "activity event");
  if (!["start", "update", "end"].includes(event)) throw new NativeMessagingError("Choose start, update, or end.");
  const activityId = event === "start" ? "" : field(input.activityId, "activity ID");
  if (!input.contentState || typeof input.contentState !== "object" || Array.isArray(input.contentState)) {
    throw new NativeMessagingError("Provide a content-state object.");
  }
  const state = object(input.contentState), now = Math.floor(Date.now() / 1000);
  const aps: Record<string, unknown> = { timestamp: now, event, "content-state": state };
  const alert = object(input.alert);
  if (event === "start" || Object.keys(alert).length) aps.alert = { title: field(alert.title, "alert title"), body: field(alert.body, "alert body", 500) };
  if (event === "start") {
    if (!input.attributes || typeof input.attributes !== "object" || Array.isArray(input.attributes)) throw new NativeMessagingError("Provide an activity attributes object.");
    aps["attributes-type"] = field(input.attributesType, "activity attributes type");
    aps.attributes = object(input.attributes);
    if (input.inputPushToken === true) aps["input-push-token"] = 1;
  }
  for (const [fieldName, header, events] of [["staleDate", "stale-date", ["start", "update"]], ["dismissalDate", "dismissal-date", ["end"]]] as const) {
    const value = input[fieldName];
    if (value !== undefined) {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || !(events as readonly string[]).includes(event)) {
        throw new NativeMessagingError(`Provide a Unix timestamp in seconds for ${fieldName} on a supported activity event.`);
      }
      aps[header] = value;
    }
  }
  const priority = input.priority ?? 10;
  if (priority !== 5 && priority !== 10) throw new NativeMessagingError("Activity priority must be 5 or 10.");
  migrate(database);
  const devices = matchingDevices(database, workspaceId, userId, [event === "start" ? "activity-start" : "activity-update"])
    .filter(row => row.app_id === appId && row.activity_id === activityId && (!installation || row.installation_id === installation));
  if (!devices.length) throw new NativeMessagingError("No matching Live Activity push token is registered.", 404);
  const providerIds: string[] = [];
  for (const device of devices) {
    const id = randomUUID();
    const result = await sendApns(pushAppConfig(workspaceId, appId), device.address, { aps }, { activity: true, id, priority })
      .catch(error => {
        if (error instanceof NativeMessagingError) throw error;
        return { error: "APNs could not confirm acceptance.", invalid: false, providerId: undefined };
      });
    if (result.invalid || event === "end" && !result.error) invalidate(database, device);
    if (result.providerId) providerIds.push(result.providerId);
  }
  if (!providerIds.length) throw new NativeMessagingError("APNs did not accept the Live Activity request.", 502);
  return { status: "accepted", delivered: false, providerIds, unconfirmed: devices.length - providerIds.length };
}
