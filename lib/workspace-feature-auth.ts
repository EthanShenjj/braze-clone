import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const workspaceFeatureScopes = [
  "messaging.send", "messaging.manage", "data.read", "data.write", "data.pii", "reports.read", "reports.schedule", "reports.edit", "reports.delete", "data.export", "data.custom_pii", "messaging.view", "messaging.approve",
] as const;
export type WorkspaceFeatureScope = (typeof workspaceFeatureScopes)[number];

const cookieName = "braze_workspace_features";
const sessionSeconds = 3600;
type Grant = { name?:string; teams?:Record<string,string[]>; tokenHash: string; workspaces: Record<string, WorkspaceFeatureScope[]> };

export class WorkspaceFeatureError extends Error {
  constructor(message: string, public status = 403) {
    super(message);
  }
}

function sameValue(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function grantByHash(hash: string): Grant | undefined {
  try {
    const grants: unknown = JSON.parse(process.env.BRAZE_WORKSPACE_FEATURE_ACCESS ?? "[]");
    if (!Array.isArray(grants)) return;
    return grants.find(grant => typeof grant?.tokenHash === "string" && /^[a-f0-9]{64}$/.test(grant.tokenHash)
      && sameValue(hash, grant.tokenHash) && grant.workspaces && typeof grant.workspaces === "object");
  } catch {
    return;
  }
}

function grantForToken(token: string) {
  if (/^[A-Za-z0-9_-]{32,256}$/.test(token)) return grantByHash(createHash("sha256").update(token).digest("hex"));
}

function sessionSignature(value: string) {
  const secret = process.env.BRAZE_WORKSPACE_SESSION_SECRET;
  if (secret && secret.length >= 32) return createHmac("sha256", secret).update(value).digest("hex");
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("sec-fetch-site") === "cross-site") return false;
  const base = process.env.BRAZE_PUBLIC_URL ?? request.url;
  try { return origin === new URL(base).origin; } catch { return false; }
}

function featureGrant(request: Request) {
  const header = request.headers.get("authorization");
  if (header) return grantForToken(/^Bearer ([^ ]+)$/i.exec(header)?.[1] ?? "");
  if (!["GET", "HEAD"].includes(request.method) && !isSameOrigin(request)) return;
  const cookie = request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(cookieName + "="));
  const parts = /^([a-f0-9]{64})\.(\d{1,12})\.([a-f0-9]{64})$/.exec(cookie?.slice(cookieName.length + 1) ?? "");
  if (!parts || Number(parts[2]) <= Math.floor(Date.now() / 1000)) return;
  const expected = sessionSignature(parts[1] + "." + parts[2]);
  if (expected && sameValue(expected, parts[3])) return grantByHash(parts[1]);
}

export function workspaceFeatureAccess(request: Request, workspaceId: string) {
  const grant = featureGrant(request);
  const scopes = grant && Object.hasOwn(grant.workspaces, workspaceId) ? grant.workspaces[workspaceId] : undefined;
  return { signedIn: Boolean(grant), scopes: Array.isArray(scopes) ? workspaceFeatureScopes.filter(scope => scopes.includes(scope)) : [] };
}

export function authorizeWorkspaceFeature(request: Request, workspaceId: string, scope: WorkspaceFeatureScope): void {
  if (!workspaceId || !workspaceFeatureAccess(request, workspaceId).scopes.includes(scope)) {
    throw new WorkspaceFeatureError(`Permission ${scope} is required for this workspace.`);
  }
}

export function workspaceFeatureSession(request: Request, token?: string) {
  if (!isSameOrigin(request)) throw new WorkspaceFeatureError("Sign in from this dashboard.");
  const secure = new URL(process.env.BRAZE_PUBLIC_URL ?? request.url).protocol === "https:" ? "; Secure" : "";
  const attributes = "; Path=/; HttpOnly; SameSite=Strict" + secure;
  if (token === undefined) return cookieName + "=; Max-Age=0" + attributes;
  const grant = grantForToken(token);
  if (!grant) throw new WorkspaceFeatureError("The workspace access token is invalid.", 401);
  const value = grant.tokenHash + "." + (Math.floor(Date.now() / 1000) + sessionSeconds);
  const signature = sessionSignature(value);
  if (!signature) throw new WorkspaceFeatureError("Dashboard workspace sessions are unconfigured.", 503);
  return cookieName + "=" + value + "." + signature + "; Max-Age=" + sessionSeconds + attributes;
}

// Existing demo routes stay available without an access registry. An empty or
// malformed configured registry always denies access, including old sessions.
export function workspaceOptimizationPaused(workspaceId: string) {
 return (process.env.BRAZE_OPTIMIZATION_PAUSED_WORKSPACES??"").split(",")
  .some(value=>value.trim()===workspaceId && workspaceId.length>0);
}

export function savedWorkspaceAccess(identity: string, workspace: string) {
 const demo=identity==="demo"&&process.env.BRAZE_WORKSPACE_FEATURE_ACCESS===undefined;
 const grant=!demo&&/^[a-f0-9]{64}$/.test(identity)?grantByHash(identity):undefined;
 const scopes=grant&&Object.hasOwn(grant.workspaces,workspace)?grant.workspaces[workspace]:[];
 const limited=grant?.teams!==undefined;
 const teams=limited&&Array.isArray(grant?.teams?.[workspace])?grant!.teams![workspace]:[];
 return {
  limited,
  has:(scope:WorkspaceFeatureScope)=>Boolean(workspace)&&(demo||Array.isArray(scopes)&&scopes.includes(scope)),
  visible:(ids:string[])=>!limited||ids.length>0&&ids.every(id=>teams.includes(id)),
 };
}

export function dashboardAccess(request:Request,workspace:string){
 const demo=process.env.BRAZE_WORKSPACE_FEATURE_ACCESS===undefined;
 const grant=featureGrant(request);
 const {scopes}=workspaceFeatureAccess(request,workspace);
 const limited=grant?.teams!==undefined;
 const teams=limited&&Array.isArray(grant?.teams?.[workspace])?grant!.teams![workspace]:[];
 const has=(scope:WorkspaceFeatureScope)=>Boolean(workspace)&&(demo||scopes.includes(scope));
 function visible(ids:string[]){
  return !limited||ids.length>0&&ids.every(id=>teams.includes(id));
 }
 return {has,visible,limited,identity:grant?.tokenHash??(demo?"demo":""),reviewer:typeof grant?.name==="string"&&grant.name.trim()?grant.name.trim():demo?"Local reviewer":"Workspace reviewer",deny:(scope:WorkspaceFeatureScope)=>has(scope)?null:Response.json({error:'Insufficient workspace access.'},{status:grant?403:401})};
}
