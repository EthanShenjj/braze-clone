import { createHash, timingSafeEqual } from "node:crypto";

export const webhookSessionCookie = "braze_webhook_session";
export const webhookPermissions = ["manage_app_group","edit_canvases","edit_campaigns","edit_webhook_templates"] as const;
type Permission = typeof webhookPermissions[number];
type Surface = "canvas" | "campaign" | "template";
const editorPermission: Record<Surface,Permission> = {canvas:"edit_canvases",campaign:"edit_campaigns",template:"edit_webhook_templates"};
const hidden = "Hidden";

type Principal = { tokenHash:string; workspaces:Record<string,Permission[]> };
const configured = () => process.env.BRAZE_WEBHOOK_ACCESS !== undefined;
const object = (value:unknown):Record<string,unknown> => value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : {};

export function webhookPrincipal(token:string):Principal|undefined {
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) return;
  const digest = createHash("sha256").update(token).digest();
  try {
    const entries:unknown = JSON.parse(process.env.BRAZE_WEBHOOK_ACCESS ?? "[]");
    if (!Array.isArray(entries)) return;
    return entries.find(entry => typeof entry?.tokenHash === "string" && /^[a-f0-9]{64}$/i.test(entry.tokenHash) &&
      timingSafeEqual(digest,Buffer.from(entry.tokenHash,"hex")));
  } catch { return; }
}

export function webhookRequestToken(request:Request):string {
  const header = request.headers.get("authorization");
  if (header) return /^Bearer ([^ ]+)$/i.exec(header)?.[1] ?? "";
  return request.headers.get("cookie")?.split(";").map(part=>part.trim()).find(part=>part.startsWith(webhookSessionCookie+"="))?.slice(webhookSessionCookie.length+1) ?? "";
}

export function isWebhookDashboardRequest(request:Request):boolean {
  const origin=request.headers.get("origin");
  if(!origin)return false;
  const site=request.headers.get("sec-fetch-site");
  if(site)return site==="same-origin";
  return origin===new URL(request.url).origin;
}

export function webhookAccess(request:Request, workspaceId:string) {
  // Cookies are for same-origin dashboard requests. Bearer tokens are also accepted for API clients.
  const sameOrigin = !request.headers.has("origin") || isWebhookDashboardRequest(request);
  const principal = sameOrigin || request.headers.has("authorization") ? webhookPrincipal(webhookRequestToken(request)) : undefined;
  const grant = object(principal?.workspaces)[workspaceId];
  const permissions = new Set(Array.isArray(grant) ? grant : []);
  const manage = permissions.has("manage_app_group");
  return {
    configured:configured(),
    signedIn:!!principal,
    manage,
    permissions:webhookPermissions.filter(permission=>permissions.has(permission)),
    select:(surface:Surface) => manage || permissions.has(editorPermission[surface]),
    test:(surface:Surface) => permissions.has(editorPermission[surface]),
  };
}

const isWebhookVariant = (row:Record<string,unknown>) => typeof row.url==="string" &&
  (typeof row.method==="string" || Array.isArray(row.headers) || typeof row.bodyType==="string");
export function hasWebhookConfiguration(value:unknown):boolean {
  if (Array.isArray(value)) return value.some(hasWebhookConfiguration);
  const row = object(value);
  return row.channel==="webhook" || isWebhookVariant(row) || Array.isArray(row.webhookVariants) ||
    Object.values(row).some(hasWebhookConfiguration);
}
export function webhookCredentialIds(value:unknown):string[] {
  if (Array.isArray(value)) return value.flatMap(webhookCredentialIds);
  const row = object(value);
  return [...(typeof row.credentialId==="string"&&row.credentialId?[row.credentialId]:[]),...Object.values(row).flatMap(webhookCredentialIds)];
}

export function webhookPermissionError(request:Request, workspaceId:string, surface:Surface, value:unknown, action:"edit"|"test"="edit") {
  const access=webhookAccess(request,workspaceId);
  const usesCredentials=webhookCredentialIds(value).length>0;
  if (!usesCredentials&&(!access.configured||(!hasWebhookConfiguration(value)&&surface!=="template"))) return;
  if (action==="test"?access.test(surface):access.select(surface)) return;
  return Response.json({error:action==="test"?"The workspace’s edit permission for this Webhook is required to send a test.":"You do not have permission to use Webhook credentials in this workspace."},{status:403});
}

const secretKey = /authorization|token|secret|password|api[-_ ]?key|credential/i;
function redactJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactJson);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, secretKey.test(key) ? hidden : redactJson(item)]));
}
function redactedBody(value: unknown) {
  if (typeof value !== "string" || !value) return value;
  try { return JSON.stringify(redactJson(JSON.parse(value)), null, 2); }
  catch { return hidden; }
}
const hideText = (value:unknown) => typeof value==="string"&&value ? hidden : value;
function maskedWebhookUrl(value:unknown):unknown {
  if (typeof value!=="string"||!value) return value;
  const origin = /^https?:\/\/([a-z0-9.-]+)(?::\d+)?(?=[/?#]|$)/i.exec(value);
  if (!origin) return hidden;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || /(?:slack\.com|discord(?:app)?\.com|office\.com|webhook\.office\.com|powerautomate\.com|zapier\.com|logic\.azure\.com|teams\.microsoft\.com)$/i.test(url.hostname) ||
      /[{}%]|(?:secret|token|api[-_]?key|credential|password)/i.test(url.pathname)) return origin[0]+"/Hidden";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (secretKey.test(key)) url.searchParams.set(key, hidden);
    return url.toString();
  } catch { return hidden; }
}

/** A viewer can see that a credential is selected and inspect non-sensitive message metadata. */
export function webhookViewerData<T>(value:T, forceWebhook=false):T {
  if (Array.isArray(value)) return value.map(item=>webhookViewerData(item,forceWebhook)) as T;
  if (!value || typeof value!=="object") return value;
  const row=object(value),variant=isWebhookVariant(row),underWebhook=forceWebhook||row.channel==="webhook"||variant;
  return Object.fromEntries(Object.entries(row).map(([key,item])=>{
    if (key==="credentialId"||key==="credentialEnv") return [key,hideText(item)];
    if (underWebhook) {
      if (key==="url"||key==="requestUrl") return [key,maskedWebhookUrl(item)];
      if (["body","message","savedBody","requestBody"].includes(key)) return [key,redactedBody(item)];
      if (key==="responseBody") return [key,hideText(item)];
      if (key==="translations") return [key,{}];
      if (["headers","requestHeaders","responseHeaders","jsonPairs"].includes(key)&&Array.isArray(item)) {
        return [key,item.map(entry=>{
          const pair=object(entry);
          return {...pair,value:secretKey.test(String(pair.key??pair.name??""))?hideText(pair.value):key==="jsonPairs"&&pair.kind==="json"?redactedBody(pair.value):pair.value};
        })];
      }
    }
    const childIsWebhook=key==="webhook"||key==="webhookVariants"||underWebhook&&["data","variant","config","channelValues"].includes(key);
    return [key,webhookViewerData(item,childIsWebhook)];
  })) as T;
}

export function webhookSurfaceView<T>(request:Request, workspaceId:string,surface:Surface,value:T,forceWebhook=false):T {
  const access=webhookAccess(request,workspaceId);
  return access.test(surface)||!access.configured&&!webhookCredentialIds(value).length ? value : webhookViewerData(value,forceWebhook);
}

export function withoutWebhookCredentialIds<T>(value:T):T {
  if(Array.isArray(value))return value.map(withoutWebhookCredentialIds) as T;
  if(!value||typeof value!=="object")return value;
  return Object.fromEntries(Object.entries(value).filter(([key])=>key!=="credentialId").map(([key,item])=>[key,withoutWebhookCredentialIds(item)])) as T;
}
