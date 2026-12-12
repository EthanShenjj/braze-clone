import { getResource } from "@/lib/braze-store";
import { engagementCsv, type EngagementRow, type engagementPeriod } from "@/lib/engagement-report-model";
import { messageReportOwners } from "@/lib/message-report-store";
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
  if (!access.has("reports.read") || access.limited && snapshot.data.mode !== "manual") return missing();
  const visible = new Set(messageReportOwners(workspaceId, access).map(row => row.id));
  const owners = snapshot.data.owners as { id: string }[];
  if (!owners.every(owner => visible.has(owner.id))) return missing();
  return new Response(engagementCsv(snapshot.data.period as ReturnType<typeof engagementPeriod>, snapshot.data.rows as EngagementRow[]), {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="message-report.csv"' },
  });
}
