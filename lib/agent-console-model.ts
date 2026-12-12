export const consoleAgentTypes = ["canvas-step-agents", "data-agents", "catalog-agents"];

export function agentTeamIds(data: Record<string, unknown> = {}) {
  return Array.isArray(data?.teamIds) ? data.teamIds.filter((team): team is string => typeof team === "string") : [];
}

export function redactAgentSample(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactAgentSample);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key, /email|phone|address|name|token|secret|password|credential|user.?id|authorization/i.test(key)
        ? "[redacted]" : redactAgentSample(item),
    ]));
  }
  return typeof value === "string" ? value
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[email]")
    .replace(/\bBearer\s+[^\s"',]+/gi, "[credential]")
    .replace(/\+?\d[\d .()-]{7,}\d/g, "[number]") : value;
}
