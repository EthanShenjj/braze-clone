import { authorizeWorkspaceFeature, workspaceFeatureAccess, workspaceOptimizationPaused, WorkspaceFeatureError } from "@/lib/workspace-feature-auth";
import { asObject, DataPlatformError, platformConfig, platformKind, workspaceKey, type DataPlatformConfig } from "@/lib/data-platform/model";
import { configFromRequest, getQueryResults, platformSnapshot, previewExtensionMembership, queryCsv, queuePlatformAction, replayPlatformBatch, runWarehouseQuery, savePlatform, testPlatformConnection } from "@/lib/data-platform/service";

export const runtime = "nodejs";
type Context = { params: Promise<{ kind: string }> };
const headers = { "Cache-Control": "no-store" };

function json(value: unknown, status = 200) { return Response.json(value, { status, headers }); }
function failure(error: unknown) {
  if (error instanceof DataPlatformError || error instanceof WorkspaceFeatureError) return json({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return json({ error: "Enter valid JSON." }, 400);
  return json({ error: "The data workspace operation could not be completed." }, 500);
}

function piiConfig(config: DataPlatformConfig) { return config.kind === "query" && config.pii; }

export async function GET(request: Request, context: Context) {
  try {
    const kind = platformKind((await context.params).kind);
    const params = new URL(request.url).searchParams;
    const workspace = workspaceKey(params.get("workspaceId"));
    authorizeWorkspaceFeature(request, workspace, "data.read");
    const { scopes } = workspaceFeatureAccess(request, workspace);
    const pii = scopes.includes("data.pii");
    if (kind === "query" && params.has("runId")) {
      const { run, result } = getQueryResults(workspace, params.get("runId")!, pii);
      if (params.get("format") === "csv") {
        return new Response(queryCsv(result), { headers: {
          ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="warehouse-${run.id}.csv"`,
        } });
      }
      return json({ run, result });
    }
    return json({ ...platformSnapshot(workspace, kind, pii), canWrite: scopes.includes("data.write"), canUsePii: pii });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const kind = platformKind((await context.params).kind);
    const text = await request.text();
    if (text.length > 40000) throw new DataPlatformError("The configuration exceeds the request limit.", 413);
    const input = asObject(JSON.parse(text));
    const workspace = workspaceKey(input.workspaceId);
    authorizeWorkspaceFeature(request, workspace, "data.read");
    if (kind === "extension" && input.action === "preview") {
      authorizeWorkspaceFeature(request, workspace, "data.write");
      if (workspaceOptimizationPaused(workspace)) return json({error:"SQL membership preview is paused in this workspace."},503);
      return json({ membership: await previewExtensionMembership(workspace, input) });
    }
    if (input.action === "test" || kind === "query" && ["preview", "execute"].includes(String(input.action))) {
      const { config, job } = configFromRequest(workspace, kind, input);
      if (piiConfig(config)) authorizeWorkspaceFeature(request, workspace, "data.pii");
      if (kind === "extension" && input.action === "preview") {
      authorizeWorkspaceFeature(request, workspace, "data.write");
      if (workspaceOptimizationPaused(workspace)) return json({error:"SQL membership preview is paused in this workspace."},503);
      return json({ membership: await previewExtensionMembership(workspace, input) });
    }
    if (input.action === "test") return json(await testPlatformConnection(workspace, config));
      if (config.kind === "query") return json(await runWarehouseQuery(workspace, config, input.action === "preview", job));
    }
    authorizeWorkspaceFeature(request, workspace, "data.write");
    if (kind === "currents" || kind === "sharing" && input.action !== "revoke") {
      authorizeWorkspaceFeature(request, workspace, "data.pii");
    }
    if (input.action === "save") {
      const config = platformConfig(kind, input.config);
      if (piiConfig(config) || input.id && kind === "query" && piiConfig(configFromRequest(workspace, kind, input).config)) {
        authorizeWorkspaceFeature(request, workspace, "data.pii");
      }
      return json(savePlatform(workspace, config, input), 200);
    }
    if (kind === "currents" && input.action === "replay") return json(await replayPlatformBatch(workspace, input));
    return json(queuePlatformAction(workspace, kind, input), 202);
  } catch (error) { return failure(error); }
}
