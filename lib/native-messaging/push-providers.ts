import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes } from "node:crypto";
import { connect } from "node:http2";
import { field, jwt, NativeMessagingError, object } from "./core.ts";

export type Platform = "apns" | "fcm" | "web";
export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
export type ProviderResult = { providerId?: string; invalid?: boolean; error?: string };

const appleAuthCache = new Map<string, { value: string; expires: number }>();
const googleAuthCache = new Map<string, { value: string; expires: number }>();

export function sendApns(
  config: Record<string, unknown>, token: string, body: object,
  options: { activity?: boolean; silent?: boolean; expiry?: number; priority?: 5 | 10; collapseId?: string; id?: string },
): Promise<ProviderResult> {
  const teamId = field(config.teamId, "APNs Team ID");
  const keyId = field(config.keyId, "APNs Key ID");
  const privateKey = fieldWithoutLineRestriction(config.privateKey, "APNs signing key");
  const bundleId = field(config.bundleId, "APNs Bundle ID");
  const now = Date.now();
  const cacheKey = `${teamId}:${keyId}:${privateKey}`;
  let cached = appleAuthCache.get(cacheKey);
  if (!cached || cached.expires <= now) {
    cached = { value: jwt({ alg: "ES256", kid: keyId }, { iss: teamId, iat: Math.floor(now / 1000) }, privateKey), expires: now + 45 * 60_000 };
    appleAuthCache.set(cacheKey, cached);
  }
  const bytes = Buffer.from(JSON.stringify(body));
  if (bytes.length > 4096) throw new NativeMessagingError("The APNs payload exceeds 4 KB.");
  const pushType = options.activity ? "liveactivity" : options.silent ? "background" : "alert";
  const host = config.environment === "sandbox" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  return new Promise((resolve, reject) => {
    const session = connect(`https://${host}`);
    session.once("error", reject);
    session.setTimeout(20_000, () => session.destroy(new Error("APNs request timed out.")));
    const stream = session.request({
      ":method": "POST", ":path": `/3/device/${token}`,
      "authorization": `bearer ${cached.value}`,
      "apns-topic": options.activity ? `${bundleId}.push-type.liveactivity` : bundleId,
      "apns-push-type": pushType, "apns-priority": options.priority ?? (options.silent ? 5 : 10),
      "apns-expiration": options.expiry ?? 0,
      ...(options.id ? { "apns-id": options.id } : {}),
      ...(options.collapseId && Buffer.byteLength(options.collapseId) <= 64 ? { "apns-collapse-id": options.collapseId } : {}),
      "content-type": "application/json", "content-length": bytes.length,
    });
    let status = 0, providerId: string | undefined, response = "";
    stream.on("response", headers => {
      status = Number(headers[":status"]);
      providerId = typeof headers["apns-id"] === "string" ? headers["apns-id"] : undefined;
    });
    stream.setEncoding("utf8");
    stream.on("data", part => { if (response.length < 4096) response += part; });
    stream.once("error", error => { session.destroy(); reject(error); });
    stream.once("end", () => {
      session.close();
      if (status === 200 && (providerId || options.id)) return resolve({ providerId: providerId ?? options.id });
      let reason: unknown;
      try { reason = object(JSON.parse(response)).reason; } catch {}
      resolve({ invalid: status === 410 || reason === "BadDeviceToken" || reason === "DeviceTokenNotForTopic", error: `APNs rejected the request (HTTP ${status}).` });
    });
    stream.end(bytes);
  });
}

function fieldWithoutLineRestriction(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim() || value.length > 20_000) throw new NativeMessagingError(`Configure a valid ${label}.`, 503);
  return value.trim();
}

async function fcmBearer(serviceAccount: Record<string, unknown>) {
  const issuer = field(serviceAccount.client_email, "FCM service account email");
  const privateKey = fieldWithoutLineRestriction(serviceAccount.private_key, "FCM service account key");
  const cacheKey = `${issuer}:${privateKey}`;
  const now = Date.now(), cached = googleAuthCache.get(cacheKey);
  if (cached && cached.expires > now) return cached.value;
  const endpoint = "https://oauth2.googleapis.com/token";
  const iat = Math.floor(now / 1000);
  const assertion = jwt({ alg: "RS256", typ: "JWT" }, {
    iss: issuer, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: endpoint, iat, exp: iat + 3600,
  }, privateKey);
  const response = await fetch(endpoint, {
    method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(20_000), redirect: "error",
  });
  const data = object(await response.json().catch(() => ({})));
  if (!response.ok || typeof data.access_token !== "string") throw new NativeMessagingError("FCM service account authorization failed.", 503);
  googleAuthCache.set(cacheKey, { value: data.access_token, expires: now + Math.max(1, Math.min(3600, Number(data.expires_in) || 60) - 60) * 1000 });
  return data.access_token;
}

export async function sendFcm(config: Record<string, unknown>, token: string, data: Record<string, string>, ttl: number, priority: string): Promise<ProviderResult> {
  const serviceAccount = object(config.serviceAccount);
  const project = field(config.projectId ?? serviceAccount.project_id, "FCM project ID");
  const accessToken = await fcmBearer(serviceAccount);
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(project)}/messages:send`, {
    method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { token, data, android: { ttl: `${ttl}s`, priority } } }),
    signal: AbortSignal.timeout(20_000), redirect: "error",
  });
  const payload = object(await response.json().catch(() => ({})));
  if (response.ok && typeof payload.name === "string") return { providerId: payload.name };
  const error = object(payload.error);
  const details = Array.isArray(error.details) ? error.details.map(object) : [];
  const fcm = details.find(value => value["@type"] === "type.googleapis.com/google.firebase.fcm.v1.FcmError");
  return { invalid: fcm?.errorCode === "UNREGISTERED", error: `FCM rejected the request (HTTP ${response.status}).` };
}

export function webSubscription(value: unknown): Subscription {
  const input = object(value), keys = object(input.keys);
  let endpoint: URL;
  try { endpoint = new URL(field(input.endpoint, "push endpoint", 2048)); }
  catch { throw new NativeMessagingError("Provide a valid push endpoint."); }
  // The SDK accepts only known browser push services. Fetch follows no redirects.
  const hostname = endpoint.hostname;
  const permitted = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(hostname) ||
    /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(hostname);
  if (endpoint.protocol !== "https:" || endpoint.port || endpoint.username || endpoint.password || endpoint.hash || !permitted || endpoint.pathname === "/") {
    throw new NativeMessagingError("Choose an HTTPS endpoint from a supported browser push service.");
  }
  const p256dh = field(keys.p256dh, "browser public key"), auth = field(keys.auth, "browser auth secret");
  const publicBytes = Buffer.from(p256dh, "base64url"), authBytes = Buffer.from(auth, "base64url");
  if (publicBytes.length !== 65 || publicBytes[0] !== 4 || authBytes.length !== 16 ||
      publicBytes.toString("base64url") !== p256dh || authBytes.toString("base64url") !== auth) {
    throw new NativeMessagingError("Provide valid browser subscription keys.");
  }
  try {
    const verifier = createECDH("prime256v1");
    verifier.generateKeys();
    verifier.computeSecret(publicBytes);
  } catch { throw new NativeMessagingError("Provide a valid browser public key."); }
  return { endpoint: endpoint.href, keys: { p256dh, auth } };
}

export function encryptWebPush(data: object, subscription: Subscription, salt = randomBytes(16), sender = createECDH("prime256v1")) {
  let senderKey: Buffer;
  try { senderKey = sender.getPublicKey(); }
  catch { senderKey = sender.generateKeys(); }
  const receiver = Buffer.from(subscription.keys.p256dh, "base64url");
  const auth = Buffer.from(subscription.keys.auth, "base64url");
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), receiver, senderKey]);
  const ikm = Buffer.from(hkdfSync("sha256", sender.computeSecret(receiver), auth, info, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const content = Buffer.concat([Buffer.from(JSON.stringify(data)), Buffer.from([2])]);
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096, 0);
  header[4] = senderKey.length;
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([salt, header, senderKey, cipher.update(content), cipher.final(), cipher.getAuthTag()]);
  if (body.length > 4096) throw new NativeMessagingError("The encrypted Web Push payload exceeds 4 KB.");
  return body;
}

export async function sendWeb(config: Record<string, unknown>, subscription: Subscription, data: object, ttl: number): Promise<ProviderResult> {
  const publicKey = field(config.publicKey, "VAPID public key");
  const subject = field(config.subject, "VAPID contact");
  if (!/^(?:mailto:|https:\/\/).+/.test(subject)) throw new NativeMessagingError("Configure an HTTPS or mailto VAPID contact.", 503);
  const raw = Buffer.from(publicKey, "base64url"), d = field(config.privateKey, "VAPID private key");
  if (raw.length !== 65 || raw[0] !== 4 || Buffer.from(d, "base64url").length !== 32) throw new NativeMessagingError("Configure valid VAPID keys.", 503);
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url"), d } });
  const endpoint = new URL(subscription.endpoint);
  const token = jwt({ typ: "JWT", alg: "ES256" }, { aud: endpoint.origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }, key);
  const body = encryptWebPush(data, subscription);
  const response = await fetch(endpoint.href, {
    method: "POST", headers: { Authorization: `vapid t=${token}, k=${publicKey}`, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl) },
    body: new Uint8Array(body), signal: AbortSignal.timeout(20_000), redirect: "error",
  });
  if (response.ok) return { providerId: response.headers.get("location") ?? undefined };
  return { invalid: response.status === 404 || response.status === 410, error: `Web Push rejected the request (HTTP ${response.status}).` };
}
