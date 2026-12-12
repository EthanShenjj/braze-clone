import { createHash, createHmac, createPrivateKey, randomUUID, sign, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type MessageScope = { workspaceId: string; appId: string; userId: string };
export type DispatchContext = { database: DatabaseSync; userId: string; dispatchId: string; writeFact?: WriteFact };
export type ChannelFact = { ownerId: string; userId: string; event: string; attributes: Record<string, unknown> };
export type WriteFact = (fact: ChannelFact) => void;

export class NativeMessagingError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function field(value: unknown, label: string, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\r\n\0]/.test(value)) {
    throw new NativeMessagingError(`Provide a valid ${label}.`);
  }
  return value.trim();
}

export function envObject(name: string) {
  const input = process.env[name];
  if (!input) return {};
  try {
    const value: unknown = JSON.parse(input);
    if (value && typeof value === "object" && !Array.isArray(value)) return object(value);
  } catch {}
  throw new NativeMessagingError(`Configure ${name} as a JSON object.`, 503);
}

export function property(value: unknown, key: string) {
  const properties = object(value);
  return Object.hasOwn(properties, key) ? properties[key] : undefined;
}

export function digest(value: string) { return createHash("sha256").update(value).digest("hex"); }

export function safeEqual(left: string, right: string) {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function jwt(
  header: Record<string, unknown>, claims: Record<string, unknown>, privateKey: string | ReturnType<typeof createPrivateKey>,
) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${encode(header)}.${encode(claims)}`;
  const key = typeof privateKey === "string" ? createPrivateKey(privateKey.replaceAll("\\n", "\n")) : privateKey;
  const signer = header.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" as const } : key;
  return `${body}.${sign("sha256", Buffer.from(body), signer).toString("base64url")}`;
}

export function atomic<T>(database: DatabaseSync, work: () => T): T {
  const name = `native_${randomUUID().replaceAll("-", "")}`;
  database.exec(`SAVEPOINT ${name}`);
  try {
    const result = work();
    database.exec(`RELEASE ${name}`);
    return result;
  } catch (error) {
    database.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
    throw error;
  }
}

export function assertDeviceProof(request: Request, scope: MessageScope, installationId: string) {
  const secret = process.env.SDK_AUTH_SECRET;
  if (!secret) throw new NativeMessagingError("SDK authentication is unavailable.", 503);
  const scopeString = JSON.stringify(["device-v1", scope.workspaceId, scope.appId, scope.userId, installationId]);
  const expected = createHmac("sha256", secret).update(scopeString).digest("hex");
  if (!request.headers.has("x-sdk-signature") || !safeEqual(expected, request.headers.get("x-sdk-device-proof") ?? "")) {
    throw new NativeMessagingError("A valid installation authentication proof is required.", 401);
  }
}
