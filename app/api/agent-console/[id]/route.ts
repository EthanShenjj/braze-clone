import { agentTeamIds, consoleAgentTypes, redactAgentSample } from "@/lib/agent-console-model";
import { createResource, getResource, listResources, updateResource } from "@/lib/braze-store";
import { dashboardAccess, workspaceOptimizationPaused } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

async function resolve(request: Request, context: Context) {
  const id = (await context.params).id;
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "local";
  const access = dashboardAccess(request, workspaceId);
  const denied = access.deny(request.method === "POST" ? "messaging.manage" : "messaging.view");
  if (denied) return denied;
  const agent = getResource(id);
  if (!agent || !consoleAgentTypes.includes(agent.type) || String(agent.data.workspaceId ?? "local") !== workspaceId ||
      !access.visible(agentTeamIds(agent.data))) return json({ error: "Agent not found." }, 404);
  return { agent, workspaceId, access };
}

export async function GET(request: Request, context: Context) {
  const result = await resolve(request, context);
  if (result instanceof Response) return result;
  const { agent, workspaceId, access } = result;
  const records = (type: string) => listResources(type).filter(row =>
    row.data.agentId === agent.id && row.data.workspaceId === workspaceId &&
    access.visible(agentTeamIds(type === "agent-versions" ? row.data.snapshot as Record<string, unknown> : row.data))).slice(0, 50);
  return json({ agent, versions: records("agent-versions"), runs: records("agent-runs"), canEdit: access.has("messaging.manage") });
}

export async function POST(request: Request, context: Context) {
  const result = await resolve(request, context);
  if (result instanceof Response) return result;
  const { agent, workspaceId, access } = result;
  if (workspaceOptimizationPaused(workspaceId)) return json({error:"Agent tests and version restoration are paused in this workspace."},503);
  const input = await request.json().catch(() => null);
  if (!input || agent.updatedAt !== input.expectedUpdatedAt) return json({ error: "This agent changed. Reload and try again." }, 409);
  const version = typeof input.versionId === "string" ? getResource(input.versionId) : null;
  if (input.versionId && (!version || version.type !== "agent-versions" || version.data.agentId !== agent.id ||
      version.data.workspaceId !== workspaceId || !access.visible(agentTeamIds(version.data.snapshot as Record<string, unknown>)))) return json({ error: "Version not found." }, 404);
  const configuration = (version?.data.snapshot ?? agent.data) as Record<string, unknown>;
  if (input.action === "restore" && version) {
    try {
      return json(updateResource(agent.id, { name: version.name, description: String(version.data.description ?? ""),
        status: "Draft", data: { ...configuration, teamIds: agentTeamIds(agent.data) } }, agent.updatedAt));
    } catch { return json({ error: "This version could not be restored. Reload and try again." }, 409); }
  }

  if (input.action !== "test" || !["sample", "provider"].includes(input.mode) ||
      !input.sample || typeof input.sample !== "object" || Array.isArray(input.sample) || JSON.stringify(input.sample).length > 12000)
    return json({ error: "Enter a sample JSON object under 12,000 characters." }, 400);
  const started = Date.now();
  let output: unknown;
  let error = "";
  try {
    if (input.mode === "sample") {
      output = configuration.fallbackOutput ?? { preview: true, fields: configuration.outputFields ?? [], sample: input.sample };
    } else {
      const address = process.env.WORKSPACE_AI_ENDPOINT ?? "";
      const key = process.env.WORKSPACE_AI_API_KEY;
      const endpoint = URL.canParse(address) ? new URL(address) : null;
      if (!key || endpoint?.protocol !== "https:") throw new Error("Configure the workspace AI service before running a provider test.");
      const response = await fetch(endpoint, {
        method: "POST", redirect: "error",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: process.env.WORKSPACE_AI_MODEL, messages: [
          { role: "system", content: String(configuration.instructions ?? configuration.objective ?? "") },
          { role: "user", content: JSON.stringify(input.sample) },
        ] }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
      });
      if (!response.ok) throw new Error("The configured AI service returned an error.");
      const value = await response.json();
      output = value?.choices?.[0]?.message?.content ?? value?.output ?? value;
      if (JSON.stringify(output).length > 24000) throw new Error("The provider output exceeds the preview limit.");
      if (agent.type === "catalog-agents" && Array.isArray(configuration.outputFields)) {
        if (typeof output === "string") {
          try { output = JSON.parse(output); } catch { throw new Error("The catalog test must return a JSON object."); }
        }
        const fields = configuration.outputFields as string[];
        if (!output || typeof output !== "object" || Array.isArray(output) || fields.some(key => !Object.hasOwn(output as object, key)))
          throw new Error("The provider output is missing configured catalog fields.");
      }
    }
  } catch (cause) {
    error = cause instanceof Error && !request.signal.aborted ? cause.message : "The test was interrupted.";
  }
  const saved = createResource({ type: "agent-runs", name: agent.name, status: error ? "Failed" : "Completed", data: {
    workspaceId, agentId: agent.id, teamIds: agentTeamIds(agent.data), versionId: version?.id ?? agent.data.agentVersionId ?? null,
    source: input.mode === "sample" ? "Sample preview" : "Provider test", durationMs: Date.now() - started,
    input: redactAgentSample(input.sample), output: error ? null : redactAgentSample(output), error: error ? redactAgentSample(error) : null,
  } });
  return json(saved);
}
