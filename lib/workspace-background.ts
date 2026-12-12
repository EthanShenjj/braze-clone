import { processDataPlatformWork } from "./data-platform/service";
import { processScheduledReports } from "./engagement-report-store";
import { processTransactionalEmails } from "./transactional-email";

export async function processPriorityMessaging(at: string, limit = 10) {
  try {
    await processTransactionalEmails({ now: Date.parse(at), limit });
    return [];
  } catch {
    return ["transactionalEmail"];
  }
}

export async function processWorkspaceBackground(at: string, limit = 10) {
  const time = new Date(at);
  const jobs = [
    ["dataPlatform", processDataPlatformWork({ at, limit })],
    ["engagementReports", processScheduledReports({ at: time, limit })],
  ] as const;
  const results = await Promise.allSettled(jobs.map(([, work]) => work));
  const failed = results.flatMap((result, index) => result.status === "rejected" ? [jobs[index][0]] : []);
  return { failed };
}
