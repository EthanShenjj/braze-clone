import { engagementCsv, engagementFilter, engagementPeriod, engagementTimeZone, localReportDate } from "@/lib/engagement-report-model";
import { engagementReportPreview } from "@/lib/engagement-report-store";
import { engagementOwners, ReportingError } from "@/lib/reporting-store";
import { authorizeWorkspaceFeature, WorkspaceFeatureError } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const workspaceId = query.get("workspaceId") ?? "local";
    authorizeWorkspaceFeature(request, workspaceId, "reports.read");
    const reportOptions = engagementOwners(workspaceId);
    if (query.get("view") === "options") return Response.json({ owners: reportOptions }, { headers: { "Cache-Control": "private, no-store" } });
    const timeZone = engagementTimeZone(query.get("timeZone") ?? "UTC");
    const now = Date.now();
    const today = localReportDate(now, timeZone);
    const period = engagementPeriod(query.get("from") ?? localReportDate(now - 29 * 86_400_000, timeZone), query.get("to") ?? today, timeZone);
    const filter = engagementFilter({
      source: query.get("source") ?? undefined,
      channel: query.get("channel") ?? undefined,
      grouping: query.get("grouping") ?? undefined,
      ownerIds: query.getAll("ownerId"),
    });
    const allowed = new Set(reportOptions.filter(owner => filter.source === "all" || filter.source === owner.source).map(owner => owner.id));
    if (filter.ownerIds.some(id => !allowed.has(id))) throw new ReportingError("Select messages in this workspace and source.");
    const report = engagementReportPreview(workspaceId, period, filter);
    if (query.get("format") !== "csv") return Response.json({ ...report, filter }, { headers: { "Cache-Control": "private, no-store" } });
    return new Response(engagementCsv(period, report.rows), { headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=engagement-report.csv",
    } });
  } catch (error) {
    const status = error instanceof WorkspaceFeatureError || error instanceof ReportingError ? error.status : 400;
    return Response.json({ error: error instanceof Error ? error.message : "Unable to generate engagement report." }, { status });
  }
}
