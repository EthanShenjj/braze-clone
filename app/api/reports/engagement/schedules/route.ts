import { createEngagementSchedule, listEngagementSchedules, setEngagementScheduleEnabled } from "@/lib/engagement-report-store";
import { engagementOwners, ReportingError } from "@/lib/reporting-store";
import { authorizeWorkspaceFeature, WorkspaceFeatureError } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

function scheduleWorkspace(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "local";
  authorizeWorkspaceFeature(request, workspaceId, "reports.schedule");
  return workspaceId;
}

function scheduleError(error: unknown) {
  const status = error instanceof WorkspaceFeatureError || error instanceof ReportingError ? error.status : 400;
  return Response.json({ error: error instanceof Error ? error.message : "Unable to manage report schedules." }, { status });
}

export function GET(request: Request) {
  try {
    const workspaceId = scheduleWorkspace(request);
    const result = listEngagementSchedules(workspaceId);
    return Response.json({ ...result, owners: engagementOwners(workspaceId) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return scheduleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const workspaceId = scheduleWorkspace(request);
    const input = await request.json();
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new ReportingError("Enter report schedule settings.");
    return Response.json(createEngagementSchedule(workspaceId, input), { status: 201 });
  } catch (error) {
    return scheduleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const workspaceId = scheduleWorkspace(request);
    const input = await request.json();
    if (typeof input?.id !== "string" || typeof input?.enabled !== "boolean") throw new ReportingError("Choose a schedule and an enabled status.");
    return Response.json(setEngagementScheduleEnabled(workspaceId, input.id, input.enabled));
  } catch (error) {
    return scheduleError(error);
  }
}
