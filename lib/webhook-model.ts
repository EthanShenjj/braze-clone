import { renderBrazeLiquid } from "./email-liquid.ts";

export type WebhookMethod = "POST" | "GET" | "PUT" | "DELETE";
export type WebhookBodyType = "json" | "text";
export type WebhookHeader = { id: string; key: string; value: string };
export type WebhookJsonPair = { id: string; key: string; value: string; kind?: "string" | "json" };
export type WebhookVariant = {
  id: string;
  name: string;
  credentialId?:string;
  url: string;
  method: WebhookMethod;
  bodyType: WebhookBodyType;
  body: string;
  savedBody?: string;
  jsonPairs: WebhookJsonPair[];
  headers: WebhookHeader[];
  locales: string[];
  translations: Record<string, Record<string, string>>;
};

type WebhookCampaignLike = { body?: string; config?: Record<string, unknown> };

export const webhookPreviewUser = {
  user_id: "user_1024",
  external_id: "user_1024",
  email: "user1024@example.test",
  first_name: "Customer 1024",
  language: "en",
  country: "US",
};

function headerId(index: number) { return `header_${index + 1}`; }

export function defaultWebhookVariant(body = ""): WebhookVariant {
  return {
    id: "var_1",
    name: "Variant 1",
    url: "",
    method: "POST",
    bodyType: "json",
    body,
    jsonPairs: jsonPairsFromBody(body),
    headers: [{ id: headerId(0), key: "Content-Type", value: "application/json" }],
    locales: ["en"],
    translations: {},
  };
}

export function normalizeWebhookVariants(campaign: WebhookCampaignLike): WebhookVariant[] {
  const values = (campaign.config?.channelValues ?? {}) as Record<string, unknown>;
  const stored = values.webhookVariants;
  if (Array.isArray(stored) && stored.length) {
    return stored.map((value, index) => normalizeVariant(value as Partial<WebhookVariant>, index, campaign.body ?? ""));
  }
  const legacyHeaders = typeof values.headers === "string"
    ? String(values.headers).split("\n").map((line, index) => {
        const split = line.indexOf(":");
        return { id: headerId(index), key: split < 0 ? line.trim() : line.slice(0, split).trim(), value: split < 0 ? "" : line.slice(split + 1).trim() };
      }).filter(header => header.key)
    : undefined;
  return [normalizeVariant({
    id: "var_1",
    name: "Variant 1",
    url: typeof values.url === "string" ? values.url : "",
    method: isMethod(values.method) ? values.method : "POST",
    body: campaign.body ?? "",
    headers: legacyHeaders,
  }, 0, campaign.body ?? "")];
}

function normalizeVariant(value: Partial<WebhookVariant>, index: number, fallbackBody: string): WebhookVariant {
  const fallback = defaultWebhookVariant(fallbackBody);
  const body = value.body ?? fallback.body;
  const bodyPairs = jsonPairsFromBody(value.savedBody ?? body);
  return {
    id: value.id || `var_${index + 1}`,
    name: value.name || `Variant ${index + 1}`,
    credentialId:typeof value.credentialId==="string"?value.credentialId:undefined,
    url: value.url ?? "",
    method: isMethod(value.method) ? value.method : "POST",
    bodyType: value.bodyType === "text" ? "text" : "json",
    body,
    savedBody: typeof value.savedBody === "string" ? value.savedBody : undefined,
    jsonPairs: Array.isArray(value.jsonPairs) ? value.jsonPairs.map((pair, pairIndex) => ({
      id: pair.id || `pair_${pairIndex + 1}`, key: pair.key ?? "", value: pair.value ?? "",
      kind: pair.kind ?? bodyPairs.find(parsed => parsed.key === pair.key && parsed.value === pair.value)?.kind ?? legacyPairKind(pair.value ?? ""),
    })) : bodyPairs,
    headers: Array.isArray(value.headers) && value.headers.length
      ? value.headers.map((header, headerIndex) => ({ id: header.id || headerId(headerIndex), key: header.key ?? "", value: header.value ?? "" }))
      : fallback.headers,
    locales: Array.isArray(value.locales) && value.locales.length ? value.locales : ["en"],
    translations: value.translations && typeof value.translations === "object" ? value.translations : {},
  };
}

function jsonPairsFromBody(body: string): WebhookJsonPair[] {
  if (!body.trim()) return [];
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    return Object.entries(parsed).map(([key, value], index) => typeof value === "string"
      ? { id: `pair_${index + 1}`, key, value, kind: "string" }
      : { id: `pair_${index + 1}`, key, value: JSON.stringify(value), kind: "json" });
  } catch { return []; }
}

function legacyPairKind(value: string): "string" | "json" {
  if (/^[\[{]/.test(value.trim())) {
    try { JSON.parse(value); return "json"; } catch {}
  }
  return "string";
}

export function webhookJsonBody(pairs: WebhookJsonPair[]) {
  const output = Object.fromEntries(pairs.filter(pair => pair.key.trim()).map(pair => {
    const raw = pair.value.trim();
    if ((pair.kind ?? legacyPairKind(raw)) === "json") {
      try { return [pair.key, JSON.parse(raw)]; } catch {}
    }
    return [pair.key, pair.value];
  }));
  return JSON.stringify(output, null, 2);
}

export function changeWebhookMethod(variant: WebhookVariant, method: WebhookMethod): Partial<WebhookVariant> {
  if (method === variant.method) return {};
  if (method === "GET") return { method, body: "", savedBody: variant.body };
  if (variant.method !== "GET") return { method };
  const body = variant.savedBody ?? (variant.body || (variant.bodyType === "json" && variant.jsonPairs.length ? webhookJsonBody(variant.jsonPairs) : ""));
  return { method, body, savedBody: undefined };
}

function isMethod(value: unknown): value is WebhookMethod {
  return value === "POST" || value === "GET" || value === "PUT" || value === "DELETE";
}

export function webhookRenderLocale(context: Record<string, unknown>) {
  const language = typeof context.language === "string" ? context.language.trim() : "";
  return language || "en";
}

export function renderWebhookText(input: string, context: Record<string, unknown>, locale = "en", translations: Record<string, Record<string, string>> = {}) {
  const language = locale.toLowerCase().replaceAll("_","-");
  const available = new Map(Object.entries(translations).map(([key,value])=>[key.toLowerCase().replaceAll("_","-"),value]));
  const localized = input.replace(/{%\s*translation\s+([\w.-]+)\s*%}([\s\S]*?){%\s*endtranslation\s*%}/g,
    (_match, key: string, fallback: string) => available.get(language)?.[key] ?? available.get(language.split("-")[0])?.[key] ?? fallback);
  if (!localized.includes("{{") && !localized.includes("{%")) return localized;
  const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const canvasContext = { ...object(context.canvas_entry_properties), ...object(context.canvas_context), ...object(context.context) };
  return renderBrazeLiquid(localized, context, { context: canvasContext });
}

export function renderWebhookBody(variant: WebhookVariant, context: Record<string, unknown>, locale = "en") {
  if (variant.method === "GET") return "";
  const render = (value: string) => renderWebhookText(value, context, locale, variant.translations);
  if (variant.bodyType !== "json" || !variant.body.trim()) return render(variant.body);
  let authored: unknown;
  try { authored = JSON.parse(variant.body); }
  catch { return render(variant.body); }
  const personalize = (value: unknown): unknown => {
    if (typeof value === "string") return render(value);
    if (Array.isArray(value)) return value.map(personalize);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [render(key), personalize(child)]));
    return value;
  };
  return JSON.stringify(personalize(authored), null, 2);
}

export function validateWebhookVariant(variant: WebhookVariant, context: Record<string, unknown> = webhookPreviewUser, locale = "en"): string[] {
  const issues: string[] = [];
  if (!variant.url.trim()) issues.push(`${variant.name}: Enter a webhook URL.`);
  const missingDefaults = [...`${variant.url}\n${variant.body}\n${variant.headers.map(header => header.value).join("\n")}`.matchAll(/{{\s*((?:custom_attribute\.)?\$\{[^}]+\})[\s\S]*?}}/g)]
    .filter(match => !match[0].includes("default"));
  if (missingDefaults.length) issues.push(`${variant.name}: Add a default value to every personalized Liquid variable.`);
  try {
    const renderedUrl = renderWebhookText(variant.url, context, locale, variant.translations);
    const parsed = new URL(renderedUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) issues.push(`${variant.name}: Webhook URL must use HTTP or HTTPS.`);
    if (parsed.username || parsed.password) issues.push(`${variant.name}: Put credentials in an Authorization header, not in the URL.`);
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    if (port !== "80" && port !== "443") issues.push(`${variant.name}: Webhook URL must use port 80 or 443.`);
  } catch { if (variant.url.trim()) issues.push(`${variant.name}: Enter a valid webhook URL.`); }
  const seen = new Set<string>();
  for (const header of variant.headers) {
    const key = header.key.trim();
    if (!key) { issues.push(`${variant.name}: Header names cannot be empty.`); continue; }
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)) issues.push(`${variant.name}: Header “${key}” is invalid.`);
    if (seen.has(key.toLowerCase())) issues.push(`${variant.name}: Header “${key}” is duplicated.`);
    seen.add(key.toLowerCase());
    try {
      if (/[\r\n]/.test(renderWebhookText(header.value, context, locale, variant.translations))) issues.push(`${variant.name}: Header “${key}” contains an invalid line break.`);
    } catch { issues.push(`${variant.name}: Header “${key}” contains invalid Liquid.`); }
  }
  if (variant.method === "GET" && variant.body.trim()) issues.push(`${variant.name}: GET webhooks cannot include a request body.`);
  if (variant.bodyType === "json" && variant.method !== "GET") {
    for (const { key, kind, value } of variant.jsonPairs) {
      if (!key.trim() || kind !== "json") continue;
      try { JSON.parse(value); }
      catch { issues.push(`${variant.name}: “${key}” needs a valid JSON value.`); }
    }
    if (variant.body.trim()) {
      try { JSON.parse(renderWebhookBody(variant, context, locale)); }
      catch { issues.push(`${variant.name}: Request body must be valid JSON after personalization.`); }
    }
  } else if (variant.method !== "GET") {
    try { renderWebhookBody(variant, context, locale); }
    catch { issues.push(`${variant.name}: Request body contains invalid Liquid.`); }
  }
  return [...new Set(issues)];
}

export function redactHeaders(headers: WebhookHeader[]) {
  return headers.map(header => ({ ...header, value: /authorization|token|secret|api[-_]?key/i.test(header.key) ? "••••••••" : header.value }));
}

export function formatWebhookRequestPreview(variant: WebhookVariant, context: Record<string, unknown>, locale: string) {
  const render = (value: string) => renderWebhookText(value, context, locale, variant.translations);
  try {
    const headers = redactHeaders(variant.headers.filter(header => header.key.trim())).map(header => `${header.key}: ${render(header.value)}`);
    const body = renderWebhookBody(variant, context, locale);
    return [`${variant.method} ${render(variant.url) || "[missing URL]"}`, ...headers].join("\n") + (body ? `\n\n${body}` : "");
  } catch { return "The request preview could not render the configured Liquid."; }
}
