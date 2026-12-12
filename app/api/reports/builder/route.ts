import { createResource, getResource, listResources, updateResource } from "@/lib/braze-store";
import { engagementLocalInstant, engagementPeriod, engagementTimeZone } from "@/lib/engagement-report-model";
import { createEngagementSchedule, listEngagementSchedules, setEngagementScheduleEnabled } from "@/lib/engagement-report-store";
import { messageReportSelection } from "@/lib/message-report-model";
import { buildMessageReport, messageReportOwners, selectReportOwners } from "@/lib/message-report-store";
import { ReportingError } from "@/lib/reporting-store";
import { dashboardAccess, workspaceOptimizationPaused } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export function GET(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "local";
  const access = dashboardAccess(request, workspaceId);
  const denied = access.deny("reports.read");
  if (denied) return denied;
  const owners = messageReportOwners(workspaceId, access);
  const visible = new Set(owners.map(owner => owner.id));
  const saved = listResources("message-report-definitions").filter(row => {
    if (row.data.workspaceId !== workspaceId) return false;
    if (!access.limited) return true;
    const config = row.data.config as ReturnType<typeof messageReportSelection>;
    return config?.mode === "manual" && config.ownerIds.every(id => visible.has(id));
  });
  const legacy = access.limited ? [] : listResources("report-builder").filter(row =>
    (row.data.workspaceId ?? "local") === workspaceId && (row.data.page ?? "report-builder") === "report-builder");
  const schedules = access.has("reports.schedule") ? listEngagementSchedules(workspaceId, access.identity).schedules.map(row => ({
    id: row.id, name: row.config.name, reportId: row.config.builder?.reportId, enabled: row.enabled, nextAt: row.nextAt,
  })) : [];
  return json({ owners, saved, legacy, schedules, limited: access.limited, canEdit: access.has("reports.edit"),
    canSchedule: access.has("reports.schedule") });
}

export async function POST(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "local";
  const access = dashboardAccess(request, workspaceId);
  const denied = access.deny("reports.read");
  if (denied) return denied;
  try {
    const input = await request.json();
    if (input.action === "pause") {
      const denied = access.deny("reports.schedule");
      if (denied) return denied;
      setEngagementScheduleEnabled(workspaceId, String(input.scheduleId), false, new Date(), access.identity);
      return json({ paused: true });
    }

    if (workspaceOptimizationPaused(workspaceId)) return json({error:"Report Builder changes and runs are paused in this workspace."},503);
    const existing = typeof input.reportId === "string" ? getResource(input.reportId) : null;
    if (input.reportId && (existing?.type !== "message-report-definitions" || existing.data.workspaceId !== workspaceId))
      return json({ error: "Saved report not found." }, 404);
    const config = messageReportSelection(input.action === "schedule" ? existing?.data.config as Record<string, unknown> ?? {} : input.config ?? {});
    const timeZone = engagementTimeZone(input.timeZone ?? existing?.data.timeZone ?? "UTC");
    const period = engagementPeriod(String(input.from ?? existing?.data.from ?? ""), String(input.to ?? existing?.data.to ?? ""), timeZone);
    if (existing && access.limited) selectReportOwners(workspaceId,
      messageReportSelection(existing.data.config as Record<string, unknown>), access, period.before);
    if (input.action === "preview" || input.action === "run") {
      const result = buildMessageReport(workspaceId, config, period, access);
      if (input.action === "preview") return json({ ...result, total: result.rows.length, rows: result.rows.slice(0, 50) });
      if (JSON.stringify(result).length > 5_000_000) throw new ReportingError("Narrow the date range or source selection.", 413);
      const snapshot = createResource({ type: "message-report-snapshots", name: existing?.name ?? "Message report", data: {
        ...result, workspaceId, mode:config.mode, reportId: existing?.id ?? null, revision: existing?.updatedAt ?? null, expiresAt: Date.now() + 3600000,
      } });
      return json({ ...result, total: result.rows.length, downloadUrl: "/api/reports/builder/download/" + snapshot.id });
    }

    if (input.action === "save") {
      const denied = access.deny("reports.edit");
      if (denied) return denied;
      selectReportOwners(workspaceId, config, access, period.before);
      if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 120)
        throw new ReportingError("Enter a report name of up to 120 characters.");
      if (existing && existing.updatedAt !== input.expectedUpdatedAt) return json({ error: "This report changed. Reload and try again." }, 409);
      const payload = { name: input.name.trim(), status: "Saved", data: { workspaceId, config, timeZone, from: period.from, to: period.to } };
      return json(existing ? updateResource(existing.id, payload, existing.updatedAt) : createResource({ type: "message-report-definitions", ...payload }));
    }

    if (input.action === "schedule") {
      const denied = access.deny("reports.schedule");
      if (denied) return denied;
      if (!existing || existing.updatedAt !== input.expectedUpdatedAt) return json({ error: "Save the report configuration before scheduling." }, 409);
      const schedule = input.schedule;
      if (!schedule || typeof schedule !== "object") throw new ReportingError("Enter a schedule.");
      selectReportOwners(workspaceId, config, access, period.before);
      const now = new Date();
      const onceAt = schedule.frequency === "now" ? now.toISOString() : schedule.frequency === "once" ? engagementLocalInstant(String(schedule.onceAt ?? ""),timeZone).toISOString() : undefined;
      if (schedule.frequency === "once" && (typeof onceAt !== "string" || Date.parse(onceAt) <= now.getTime() ||
        !Number.isFinite(Date.parse(onceAt)))) throw new ReportingError("Choose a future date and time.");
      const scheduled = createEngagementSchedule(workspaceId, { ...schedule, ...config,
        frequency: onceAt ? "daily" : schedule.frequency, name: existing.name, timeZone }, now, {
          reportId: existing.id, revision: existing.updatedAt, config, identity: access.identity,
          ...(onceAt ? { onceAt: new Date(onceAt).toISOString() } : {}),
        });
      return json({ id: scheduled.id, nextAt: scheduled.nextAt }, 201);
    }
    return json({ error: "Choose a report action." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Could not complete the report request." },
      error instanceof ReportingError ? error.status : 400);
  }
}
