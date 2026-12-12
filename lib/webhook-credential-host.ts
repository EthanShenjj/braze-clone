export function fixedWebhookHost(source: string, httpsOnly = false) {
  try {
    const url = new URL(source.trim());
    const authority = source.trim().match(/^https?:\/\/([^/?#]+)/i)?.[1] ?? "";
    if (!authority || /[{}%\\]/.test(authority) || url.username || url.password) return "";
    if (url.protocol !== "https:" && (httpsOnly || url.protocol !== "http:")) return "";
    return url.hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function matchesWebhookCredentialHost(host: string, allowedHost: string, includeSubdomains = false) {
  return Boolean(host && allowedHost && (host === allowedHost ||
    includeSubdomains && host.endsWith("." + allowedHost)));
}
