import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, createPublicKey, generateKeyPairSync, hkdfSync, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http2 from "node:http2";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { sendApns, webSubscription } from "../lib/native-messaging/push-providers.ts";
import { nativePushCapabilities, receivePushReceipt, sendLiveActivity, updatePushDevice } from "../lib/native-push.ts";
import { metaWhatsAppPayload, nativeWhatsAppStatus, receiveMetaWebhook } from "../lib/native-whatsapp.ts";
import { assertDeviceProof } from "../lib/native-messaging/core.ts";

const work = mkdtempSync(join(tmpdir(), "braze-native-channels-"));
process.env.BRAZE_DATABASE_PATH = join(work, "test.sqlite");
await import("../scripts/register-runtime.mjs");
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  return next(specifier, context);
} });
const { dispatchPreparedMessage } = await import("../lib/message-delivery.ts");
const store = await import("../lib/braze-store.ts");
const tx = await import("../lib/transactional-email.ts");
const { POST: sdkPushDevice } = await import("../app/api/sdk/push-devices/route.ts");
const { POST: sdkPushReceipt } = await import("../app/api/sdk/push-receipts/route.ts");
test.after(() => rmSync(work, { recursive: true, force: true }));

const android = { platform: "Android", packageId: "test.native" };
const safari = { platform: "Web", packageId: "https://example.test" };
const apple = { platform: "iOS", packageId: "test.ios" };
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE resources(id TEXT,type TEXT,status TEXT,data_json TEXT);
           CREATE TABLE users(id TEXT,attributes_json TEXT);
           INSERT INTO users VALUES ('a','{}'),('b','{}'),('other','{"workspaceId":"foreign"}');`);
  for (const [id, record] of [["android", android], ["web", safari], ["ios", apple]]) {
    db.prepare("INSERT INTO resources VALUES(?,'app-settings','Active',?)").run(id, JSON.stringify(record));
  }
  return db;
}
const set = (test, name, value) => {
  const prior = process.env[name];
  process.env[name] = typeof value === "string" ? value : JSON.stringify(value);
  test.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
};
const token = "fixture_android_push_token_1234";
const scope = { workspaceId: "local", appId: "android", userId: "a" };
const draft = { id: "campaign-fixture", channel: "push", config: {} };

test("installation proofs bind app, workspace, recipient, and installation", t => {
  set(t, "SDK_AUTH_SECRET", "device-fixture-secret");
  const proof = createHmac("sha256", process.env.SDK_AUTH_SECRET).update(JSON.stringify(["device-v1", "local", "android", "a", "device-1"])).digest("hex");
  const request = new Request("https://example.test", { headers: { "X-SDK-Signature": "checked-by-SDK", "X-SDK-Device-Proof": proof } });
  assert.doesNotThrow(() => assertDeviceProof(request, scope, "device-1"));
  for (const change of [{ appId: "ios" }, { workspaceId: "foreign" }, { userId: "b" }]) {
    assert.throws(() => assertDeviceProof(request, { ...scope, ...change }, "device-1"), { status: 401 });
  }
  assert.throws(() => assertDeviceProof(request, scope, "device-2"), { status: 401 });
});

test("SDK registration requires an authenticated app and a profile in that workspace", async t => {
  set(t, "SDK_AUTH_SECRET", "device-sdk-fixture-secret");
  const workspace = "sdk-native-fixture";
  const app = store.createResource({ type: "app-settings", name: "Native fixture", status: "Active", data: {
    workspaceId: workspace, platform: "Android", packageId: "test.fixture", apiIdentifier: "app-fixture-key", sdkAuthentication: "Optional",
  } });
  store.applyProfileRows([{ external_id: "native-sdk-owner", email: "device-owner@example.test" }], workspace);
  store.applyProfileRows([{ external_id: "native-sdk-foreign", email: "device-intruder@example.test" }], "sdk-foreign");
  set(t, "BRAZE_NATIVE_PUSH_APPS", { [workspace]: { [app.id]: { provider: "fcm" } } });
  const sign = value => createHmac("sha256", process.env.SDK_AUTH_SECRET).update(value).digest("hex");
  function request(userId, extraHeaders, action) {
    return new Request("https://example.test/api/sdk/push-devices", {
      method: "POST", headers: { "X-App-Identifier": app.data.apiIdentifier, ...extraHeaders },
      body: JSON.stringify({ external_id: userId, kind: "fcm", installationId: "test-device", token, action }),
    });
  }
  const headers = userId => ({
    "X-SDK-Signature": sign(userId),
    "X-SDK-Device-Proof": sign(JSON.stringify(["device-v1", workspace, app.id, userId, "test-device"])),
  });
  assert.equal((await sdkPushDevice(request("native-sdk-owner", {}, "register"))).status, 401);
  assert.equal((await sdkPushDevice(request("native-sdk-foreign", headers("native-sdk-foreign"), "register"))).status, 403);
  assert.equal((await sdkPushDevice(request("native-sdk-owner", headers("native-sdk-owner"), "register"))).status, 200);
  assert.deepEqual(await (await sdkPushDevice(request("native-sdk-owner", headers("native-sdk-owner"), "unregister"))).json(), { registered: false, removed: true });
});

test("FCM signs OAuth assertions, scopes devices, records genuine receipts once, and removes unregistered tokens", async t => {
  const db = fixture();
  t.after(() => db.close());
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  set(t, "BRAZE_NATIVE_PUSH_APPS", { local: { android: { provider: "fcm", serviceAccount: {
    project_id: "fixture-project", client_email: "service@fixture.invalid", private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
  } } } });
  set(t, "MESSAGE_DELIVERY_ENABLED", "true");
  assert.deepEqual(nativePushCapabilities("local"), { apns: false, fcm: true, webPush: false });
  assert.deepEqual(nativePushCapabilities("foreign"), { apns: false, fcm: false, webPush: false });
  const registration = { installationId: "a-native", kind: "fcm", token };
  assert.equal(updatePushDevice(db, scope, android, registration).registered, true);
  assert.throws(() => updatePushDevice(db, { ...scope, userId: "b" }, android, registration), { status: 409 });
  assert.equal(updatePushDevice(db, { ...scope, userId: "b" }, android, { ...registration, action: "unregister" }).removed, false);
  let receipt, dropToken = false, sendCount = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const assertion = options.body.get("assertion"), [header, body, signature] = assertion.split(".");
      assert.equal(JSON.parse(Buffer.from(body, "base64url")).aud, url);
      assert.equal(verify("sha256", Buffer.from(`${header}.${body}`), publicKey, Buffer.from(signature, "base64url")), true);
      return Response.json({ access_token: "fcm-fixture-oauth", expires_in: 3600 });
    }
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/fixture-project/messages:send");
    assert.equal(options.headers.Authorization, "Bearer fcm-fixture-oauth");
    const { message } = JSON.parse(options.body);
    assert.equal(message.token, token);
    assert.equal(message.data.title, "FCM fixture title");
    assert.equal(message.android.ttl, "60s");
    sendCount++;
    receipt = message.data;
    return dropToken
      ? Response.json({ error: { details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }] } }, { status: 404 })
      : Response.json({ name: "projects/fixture-project/messages/native-1" });
  });
  const payload = { platforms: [{ platform: "Android", title: "FCM fixture title", body: "Hello fixture" }], settings: { ttl: 60 } };
  const send = (dispatchId, userId) => dispatchPreparedMessage(draft, userId, payload, false, { database: db, dispatchId, userId });
  const result = await send("delivery-1", "a");
  assert.equal(result.status, "accepted");
  assert.equal(result.delivered, false);
  await send("delivery-1", "a");
  assert.equal(sendCount, 1);
  await assert.rejects(send("delivery-2", "b"), { status: 422 });
  const facts = [];
  assert.throws(() => receivePushReceipt(db, { ...receipt, receiptProof: "fake", event: "displayed" }, v => facts.push(v)), { status: 403 });
  for (const event of ["opened", "displayed", "displayed"]) receivePushReceipt(db, { ...receipt, event }, v => facts.push(v));
  assert.deepEqual(facts.map(fact => fact.event), ["opened", "delivered"]);
  assert.equal(facts[0].attributes.dispatchId, "delivery-1");
  assert.equal(facts[1].attributes.receiptSource, "device");
  dropToken = true;
  await assert.rejects(send("delivery-3", "a"), { status: 502 });
  await assert.rejects(send("delivery-4", "a"), { status: 422 });
  assert.equal(sendCount, 2);
});

test("campaign launch persists provider acceptance and the SDK route records delivery later", async t => {
  const workspaceId = "native-campaign-fixture", userId = "native-campaign-user", ownerId = "cmp_native_fixture";
  const app = store.createResource({ type: "app-settings", name: "Campaign fixture", status: "Active", data: { workspaceId, ...android } });
  store.applyProfileRows([{ external_id: userId, email: "campaign-user@example.test" }], workspaceId);
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" });
  set(t, "BRAZE_NATIVE_PUSH_APPS", { [workspaceId]: { [app.id]: { provider: "fcm", serviceAccount: {
    project_id: "campaign-fixture", client_email: "campaign-fixture@example.test", private_key: key,
  } } } });
  set(t, "MESSAGE_DELIVERY_ENABLED", "true");
  const db = store.predictiveDatabase();
  updatePushDevice(db, { workspaceId, appId: app.id, userId }, app.data, { installationId: "campaign-fixture", kind: "fcm", token });
  store.upsertCampaign({
    id: ownerId, channel: "push", name: "Native fixture", subject: "Testing APNs and FCM", body: "Receipt fixture",
    config: { workspaceId, controlGroup: 0, channelValues: { platforms: ["Android"], appIds: [app.id] } },
  });
  let receipt;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "campaign-oauth", expires_in: 3600 });
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/campaign-fixture/messages:send");
    receipt = JSON.parse(options.body).message.data;
    return Response.json({ name: "campaign-accepted" });
  });
  const launch = await store.launchCampaign(ownerId, undefined, undefined, userId);
  assert.equal(launch.run.delivered, 0);
  assert.equal(launch.run.accepted, 1);
  const events = () => db.prepare("SELECT event_type FROM message_events WHERE campaign_id=? AND user_id=? ORDER BY rowid").all(ownerId, userId).map(row => row.event_type);
  assert.deepEqual(events(), ["accepted"]);
  const request = () => new Request("https://example.test/api/sdk/push-receipts", {
    method: "POST", body: JSON.stringify({ receiptId: receipt.receiptId, receiptProof: receipt.receiptProof, event: "displayed" }),
  });
  assert.equal((await (await sdkPushReceipt(request())).json()).recorded, true);
  assert.equal((await (await sdkPushReceipt(request())).json()).recorded, false);
  assert.deepEqual(events(), ["accepted", "delivered"]);
});

test("APNs sends HTTP/2 token auth and start, update and end each target a scoped ActivityKit registration", async t => {
  const db = fixture();
  t.after(() => db.close());
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = { provider: "apns", teamId: "TEAM123", keyId: "KEY123", privateKey: pair.privateKey.export({ format: "pem", type: "pkcs8" }), bundleId: "test.ios", environment: "sandbox" };
  set(t, "BRAZE_NATIVE_PUSH_APPS", { local: { ios: config } });
  set(t, "MESSAGE_DELIVERY_ENABLED", "true");
  const captured = [];
  t.mock.method(http2, "connect", url => {
    assert.equal(url, "https://api.sandbox.push.apple.com");
    const session = new EventEmitter();
    session.setTimeout = () => session;
    session.close = () => session;
    session.request = headers => {
      const stream = new EventEmitter();
      stream.setEncoding = () => stream;
      stream.end = body => {
        captured.push({ headers, body: JSON.parse(body.toString()) });
        queueMicrotask(() => {
          stream.emit("response", { ":status": 200, "apns-id": headers["apns-id"] });
          stream.emit("end");
        });
      };
      return stream;
    };
    return session;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const own = { ...scope, appId: "ios" };
  updatePushDevice(db, own, apple, { kind: "activity-start", installationId: "iOS-device", token: "ab".repeat(32) });
  updatePushDevice(db, own, apple, { kind: "activity-update", installationId: "iOS-device", token: "cd".repeat(32), activityId: "activity-1" });
  const activity = { appId: "ios", userId: "a", contentState: { progress: 2 }, installationId: "iOS-device" };
  const start = await sendLiveActivity(db, "local", { ...activity, event: "start", alert: { title: "Order", body: "Processing" }, attributesType: "OrderAttributes", attributes: { order: "fixture" } });
  assert.equal(start.delivered, false);
  const update = { ...activity, activityId: "activity-1" };
  await sendLiveActivity(db, "local", { ...update, event: "update" });
  await sendLiveActivity(db, "local", { ...update, event: "end" });
  await assert.rejects(sendLiveActivity(db, "local", { ...update, event: "update" }), { status: 404 });
  await assert.rejects(sendLiveActivity(db, "foreign", { ...activity, event: "start", alert: { title: "Order", body: "Processing" }, attributesType: "OrderAttributes", attributes: {} }), { status: 404 });
  assert.deepEqual(captured.map(row => row.body.aps.event), ["start", "update", "end"]);
  assert(captured.every(row => row.headers["apns-topic"] === "test.ios.push-type.liveactivity" && row.headers["apns-push-type"] === "liveactivity"));
  assert.equal(captured[0].headers[":path"], "/3/device/" + "ab".repeat(32));
  const [header, body, signature] = captured[0].headers.authorization.slice(7).split(".");
  assert.equal(JSON.parse(Buffer.from(header, "base64url")).kid, "KEY123");
  assert.equal(verify("sha256", Buffer.from(`${header}.${body}`), { key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
  await sendApns(config, "ef".repeat(32), { aps: { "content-available": 1 } }, { id: "fixture", silent: true });
  assert.equal(captured[3].headers["apns-topic"], "test.ios");
  assert.equal(captured[3].headers["apns-priority"], 5);
});

test("VAPID push sends RFC 8291 ciphertext and excludes arbitrary subscription targets", async t => {
  const db = fixture();
  t.after(() => db.close());
  const receiver = createECDH("prime256v1"), vapid = createECDH("prime256v1");
  receiver.generateKeys(); vapid.generateKeys();
  const auth = Buffer.alloc(16, 9), pub = vapid.getPublicKey();
  const rawPrivate = vapid.getPrivateKey(), privateKey = Buffer.concat([Buffer.alloc(32 - rawPrivate.length), rawPrivate]);
  const web = { endpoint: "https://fcm.googleapis.com/fcm/send/web-fixture", keys: { p256dh: receiver.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  const fake = { ...web, endpoint: "https://fcm.googleapis.com.evil.invalid/fixture" };
  assert.throws(() => webSubscription(fake), /supported browser/);
  set(t, "BRAZE_NATIVE_PUSH_APPS", { local: { web: { provider: "web", publicKey: pub.toString("base64url"), privateKey: privateKey.toString("base64url"), subject: "mailto:fixture@example.test" } } });
  set(t, "MESSAGE_DELIVERY_ENABLED", "true");
  updatePushDevice(db, { ...scope, appId: "web" }, safari, { installationId: "web-fixture", kind: "web", subscription: web });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, web.endpoint);
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["Content-Encoding"], "aes128gcm");
    const token = /vapid t=([^,]+)/.exec(options.headers.Authorization)[1];
    const [header, body, signature] = token.split(".");
    const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") } });
    assert.equal(JSON.parse(Buffer.from(body, "base64url")).aud, "https://fcm.googleapis.com");
    assert.equal(verify("sha256", Buffer.from(`${header}.${body}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
    const bytes = Buffer.from(options.body), salt = bytes.subarray(0, 16), sender = bytes.subarray(21, 21 + bytes[20]);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), receiver.getPublicKey(), sender]);
    const ikm = hkdfSync("sha256", receiver.computeSecret(sender), auth, info, 32);
    const cek = hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
    const decipher = createDecipheriv("aes-128-gcm", Buffer.from(cek), Buffer.from(nonce));
    decipher.setAuthTag(bytes.subarray(-16));
    const plain = Buffer.concat([decipher.update(bytes.subarray(21 + bytes[20], -16)), decipher.final()]);
    const message = JSON.parse(plain.subarray(0, -1));
    assert.equal(plain.at(-1), 2);
    assert.equal(message.title, "Web fixture");
    assert.match(message.receiptProof, /^[a-zA-Z0-9_-]+$/);
    return new Response(null, { status: 201 });
  });
  assert.equal((await dispatchPreparedMessage(draft, "a", { platforms: [{ platform: "Web", title: "Web fixture" }] }, false, {
    database: db, dispatchId: "browser-1", userId: "a",
  })).delivered, false);
});

test("service worker waits for notification display and records an open only on interaction", async () => {
  const handlers = new Map(), events = [], data = { title: "Test", destination: "/inbox", receiptId: "test-id", receiptProof: "fixture" };
  const self = {
    addEventListener: (event, callback) => handlers.set(event, callback),
    registration: { showNotification: async () => { events.push("notification-shown"); } },
    clients: { openWindow: async href => { events.push(href); } },
    location: { origin: "https://example.test" },
  };
  runInNewContext(readFileSync(new URL("../public/native-push-sw.js", import.meta.url), "utf8"), {
    self, URL, fetch: async (url, request) => {
      assert.equal(url, "/api/sdk/push-receipts");
      const receipt = JSON.parse(request.body);
      assert.equal(receipt.receiptProof, data.receiptProof);
      events.push(receipt.event);
    },
  });
  function fire(name, event) {
    let task;
    handlers.get(name)({ ...event, waitUntil: value => { task = value; } });
    return task;
  }
  await fire("push", { data: { json: () => data } });
  assert.deepEqual(events, ["notification-shown", "displayed"]);
  await fire("notificationclick", { notification: { data, close: () => { events.push("closed"); } } });
  assert.deepEqual(events, ["notification-shown", "displayed", "closed", "opened", "https://example.test/inbox"]);
  self.registration.showNotification = async () => { throw new Error("Notifications disabled"); };
  await assert.rejects(fire("push", { data: { json: () => data } }), /Notifications disabled/);
  assert.equal(events.filter(event => event === "displayed").length, 1);
});

test("Meta sends a matched sender template and tracks signed, early and reordered statuses by message ID", async t => {
  const db = fixture();
  t.after(() => db.close());
  set(t, "MESSAGE_DELIVERY_ENABLED", "true");
  set(t, "BRAZE_WHATSAPP_APP_SECRET", "meta-fixture-secret");
  set(t, "BRAZE_WHATSAPP_SENDERS", { local: { groupA: { phoneNumberId: "123456", apiVersion: "v25.0", accessToken: "fixture-meta-token", templates: { order: {
    name: "order_update", language: "en_US", bodyParameters: ["1"], urlButtons: [{ index: 0, variable: "1" }],
  } } } } });
  const campaign = { id: "demo-wa", channel: "whatsapp", config: {} };
  const facts = [], record = fact => facts.push(fact);
  const callback = (status, timestamp, opaque, signature, phone = "123456") => {
    const raw = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
      metadata: { phone_number_id: phone }, statuses: [{ id: "wamid.fixture", status, timestamp, biz_opaque_callback_data: opaque }],
    } }] }] }));
    const mac = "sha256=" + createHmac("sha256", process.env.BRAZE_WHATSAPP_APP_SECRET).update(raw).digest("hex");
    return receiveMetaWebhook(db, signature ?? mac, raw, record);
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://graph.facebook.com/v25.0/123456/messages");
    assert.equal(options.headers.Authorization, "Bearer fixture-meta-token");
    const payload = JSON.parse(options.body);
    assert.equal(payload.to, "12025550123");
    assert.deepEqual(payload.template.components, [
      { type: "body", parameters: [{ type: "text", text: "A17" }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "A17" }] },
    ]);
    callback("read", "1796000003");
    return Response.json({ messages: [{ id: "wamid.fixture" }] });
  });
  const message = { mode: "template", templateId: "order", templateVariables: { 1: "A17" }, subscriptionGroupId: "groupA" };
  const result = await dispatchPreparedMessage(campaign, "+12025550123", message, false, { database: db, userId: "a", dispatchId: "whatsapp-job", writeFact: record });
  assert.equal(result.delivered, false);
  assert.equal(nativeWhatsAppStatus(db, "local", result.providerId).status, "read");
  assert.throws(() => callback("delivered", "1796000002", null, "sha256=invalid"), { status: 401 });
  assert.equal(callback("delivered", "1796000002", null, undefined, "999999").recorded, 0);
  assert.equal(callback("delivered", "1796000002").recorded, 1);
  assert.equal(callback("delivered", "1796000002").recorded, 0);
  callback("failed", "1796000001");
  callback("sent", "1796000000");
  assert.equal(nativeWhatsAppStatus(db, "local", result.providerId).status, "read");
  assert.deepEqual(facts.map(fact => fact.event), ["read", "delivered"]);
  assert.throws(() => nativeWhatsAppStatus(db, "foreign", result.providerId), { status: 404 });
  await assert.rejects(dispatchPreparedMessage(campaign, "+12025550123", { ...message, subscriptionGroupId: "foreign-group" }, false, { database: db, userId: "a", dispatchId: "other-job" }), /Meta sender/);
  assert.equal(metaWhatsAppPayload({ mode: "response", layout: "text", message: "Hello" }, {}).text.body, "Hello");
});

test("transactional email requires template approval, queues idempotently, verifies Resend status and suppresses bounces", async t => {
  const db = store.predictiveDatabase();
  const webhookKey = Buffer.alloc(32, 2);
  const smtp = { apiKey: "resend-fixture-token", senders: ["Alerts <alert@example.test>"], webhookSecret: "whsec_" + webhookKey.toString("base64") };
  set(t, "BRAZE_TRANSACTIONAL_EMAIL", { transactional: smtp });
  set(t, "MESSAGE_DELIVERY_ENABLED", "true");
  const workspace = "transactional";
  const input = { templateId: "order-ready", email: "recipient@example.test", variables: { ORDER: "A17" } };
  assert.throws(() => tx.queueTransactionalEmail(db, workspace, "1", input), { status: 409 });
  tx.saveTransactionalTemplate(db, workspace, { id: input.templateId, approved: true, providerTemplateId: "resend-template-fixture", sender: smtp.senders[0], variables: ["ORDER"] });
  const job = tx.queueTransactionalEmail(db, workspace, "1", input);
  assert.equal(job.status, "queued");
  assert.equal(tx.queueTransactionalEmail(db, workspace, "1", input).id, job.id);
  assert.throws(() => tx.queueTransactionalEmail(db, workspace, "1", { ...input, variables: { ORDER: "A18" } }), { status: 409 });
  assert.throws(() => tx.transactionalEmailStatus(db, "another-workspace", job.id), { status: 404 });
  const webhook = (type, webhookId, timestamp = Math.floor(Date.now() / 1000), valid = true) => {
    const raw = Buffer.from(JSON.stringify({ type: `email.${type}`, created_at: new Date().toISOString(), data: { email_id: "email-id-fixture" } }));
    const sig = createHmac("sha256", webhookKey).update(`${webhookId}.${timestamp}.`).update(raw).digest("base64");
    return tx.receiveResendWebhook(db, workspace, new Headers({ "svix-id": webhookId, "svix-timestamp": timestamp, "svix-signature": `v1,${valid ? sig : "invalid"}` }), raw);
  };
  let first = true;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(options.headers["Idempotency-Key"], `transactional/${job.id}`);
    assert.deepEqual(JSON.parse(options.body), { from: smtp.senders[0], to: [input.email], template: { id: "resend-template-fixture", variables: input.variables } });
    if (first) { first = false; return Response.json({}, { status: 429 }); }
    return Response.json({ id: "email-id-fixture" });
  });
  assert.equal(await tx.processTransactionalEmails(), 1);
  assert.equal(tx.transactionalEmailStatus(db, workspace, job.id).status, "queued");
  assert.equal(await tx.processTransactionalEmails({ now: Date.now() + 25_000 }), 1);
  assert.equal(tx.transactionalEmailStatus(db, workspace, job.id).status, "accepted");
  assert.throws(() => webhook("bounced", "bad-sig", undefined, false), { status: 401 });
  assert.throws(() => webhook("bounced", "stale", 1), { status: 401 });
  assert.equal(webhook("bounced", "webhook-fixture-1").recorded, true);
  assert.equal(webhook("bounced", "webhook-fixture-1").recorded, false);
  assert.equal(webhook("sent", "late-sent").recorded, true);
  assert.equal(tx.transactionalEmailStatus(db, workspace, job.id).status, "bounced");
  assert.equal(tx.queueTransactionalEmail(db, workspace, "2", input).status, "suppressed");
  assert.equal(await tx.processTransactionalEmails(), 0);
});
