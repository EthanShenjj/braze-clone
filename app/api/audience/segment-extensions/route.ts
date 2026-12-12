import { segmentExtensionAction, segmentExtensionsSnapshot } from "@/lib/braze-store";

import { dashboardAccess } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export function GET(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "local";
  const denied = dashboardAccess(request, workspaceId).deny("data.read");
  if (denied) return denied;
  return Response.json(segmentExtensionsSnapshot(workspaceId),
    { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const input = await request.json();
    if (typeof input?.workspaceId !== "string" || !input.workspaceId.trim()) throw new Error("Choose a workspace.");
    const denied = dashboardAccess(request, input.workspaceId).deny(input.action === "preview" ? "data.read" : "data.write");
    if (denied) return denied;
    return Response.json(segmentExtensionAction(input.workspaceId,input));
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error && error.status === 409 ? 409 : 400;
    return Response.json({ error: error instanceof Error ? error.message : "Unable to update the Segment Extension." }, { status });
  }
}
