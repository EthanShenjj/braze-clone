import { getResource } from "@/lib/braze-store";
import { engagementCsv, type EngagementRow, type engagementPeriod } from "@/lib/engagement-report-model";
import { messageBuilderCsv, messageCanvasViews, type BuilderReportRow, type MessageMetric } from "@/lib/message-report-model";
import { messageReportOwners, messageReportSegments } from "@/lib/message-report-store";
import { dashboardAccess, savedWorkspaceAccess } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const missing = () => new Response("The report is unavailable or has expired.", { status: 404, headers: { "Cache-Control": "no-store" } });
  const snapshot = getResource((await params).id);
  if (snapshot?.type !== "message-report-snapshots" || Number(snapshot.data.expiresAt) <= Date.now()) return missing();
  const workspaceId = String(snapshot.data.workspaceId);
  const access = snapshot.data.public === true ? savedWorkspaceAccess(String(snapshot.data.issuer), workspaceId)
    : dashboardAccess(request, workspaceId);
  if (snapshot.data.public === true && (typeof snapshot.data.token !== "string" ||
    new URL(request.url).searchParams.get("token") !== snapshot.data.token || !access.has("reports.schedule"))) return missing();
  if (!access.has("reports.read") || access.limited && (snapshot.data.mode !== "manual" || snapshot.data.dimension==="channel")) return missing();
  const visible = new Set(messageReportOwners(workspaceId, access).map(row => row.id));
  const owners = snapshot.data.owners as { id: string }[];
  if (!owners.every(owner => visible.has(owner.id))) return missing();
  const scope=new Set(messageReportSegments(workspaceId,access).map(segment=>segment.id));
  if(Array.isArray(snapshot.data.segmentIds)&&snapshot.data.segmentIds.some(id=>!scope.has(id)))return missing();
  const period=snapshot.data.period as ReturnType<typeof engagementPeriod>;
  const views=snapshot.data.views as Record<string,BuilderReportRow[]>|undefined;
  const query=new URL(request.url).searchParams.get("view");
  if(query&&(!messageCanvasViews.some(value=>value===query)||!views?.[query]))return missing();
  const rows=query?views![query]:snapshot.data.rows as EngagementRow[];
  const csv=Array.isArray(snapshot.data.metrics)?messageBuilderCsv(period,rows as BuilderReportRow[],snapshot.data.metrics as MessageMetric[]):
    engagementCsv(period,rows);
  return new Response(csv, {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="message-report.csv"' },
  });
}
