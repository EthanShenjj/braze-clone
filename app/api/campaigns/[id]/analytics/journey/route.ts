import { campaignReportOptions, reportCsv } from "@/lib/reporting-model";
import { loadCampaignJourney, ReportingError } from "@/lib/reporting-store";
import { authorizeWorkspaceFeature, WorkspaceFeatureError } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const query = new URL(request.url).searchParams;
    const workspaceId = query.get("workspaceId") ?? "local";
    authorizeWorkspaceFeature(request, workspaceId, "reports.read");
    const { id } = await context.params;
    const result = loadCampaignJourney(id, workspaceId, campaignReportOptions(query));
    if (query.get("format") !== "csv") return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
    const content = reportCsv(
      ["Campaign ID", "Report", "Cohort ID", "Cohort", "Cohort date (UTC)", "From (UTC)", "To (UTC)", "As of (UTC)", "Observation days", "Retention event", "Step or interval", "Entered", "Eligible", "Completed", "Rate percent"],
      result.rows.flatMap(row => row.cells.map((cell, index) => [
        id, result.options.kind === "funnel" ? "Funnel" : result.options.retention + " retention", row.cohort, result.cohortNames[row.cohort], row.date, result.options.from, result.options.to, result.asOf,
        result.options.kind === "funnel" ? result.options.observationDays : "", result.options.kind === "retention" ? result.options.steps[0] : "", result.columns[index], row.entered, cell.eligible, cell.completed, cell.rate,
      ])),
    );
    return new Response(content, { headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="campaign-${result.options.kind}.csv"`,
    } });
  } catch (error) {
    const status = error instanceof WorkspaceFeatureError || error instanceof ReportingError ? error.status : 400;
    return Response.json({ error: error instanceof Error ? error.message : "Unable to generate report." }, { status });
  }
}
