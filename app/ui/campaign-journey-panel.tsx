"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import type { CampaignReportOptions } from "@/lib/reporting-model";
import type { CampaignJourneyResult } from "@/lib/reporting-store";
import { WorkspaceFeatureSignIn } from "./workspace-feature-sign-in";
import { FormField, requestJson, styles as workspaceStyles } from "./workspace-kit";
import { reportText } from "./report-text";
import styles from "./campaign-analytics.module.css";

type JourneyProps = {
  campaignId: string;
  workspaceId: string;
  range: Pick<CampaignReportOptions, "from" | "to">;
  kind: CampaignReportOptions["kind"];
  revision: number;
  locale?: Locale;
};

export function CampaignJourneyPanel(props: JourneyProps) {
  const title = props.kind === "funnel" ? "Funnel Report" : "Retention Report";
  return <section className={styles.card}>
    <h2>{reportText(props.locale ?? "en", title)}</h2>
    <WorkspaceFeatureSignIn workspaceId={props.workspaceId} requiredScope="reports.read">
      <CampaignJourneyForm {...props}/>
    </WorkspaceFeatureSignIn>
  </section>;
}

function CampaignJourneyForm({ campaignId, workspaceId, range, kind, revision, locale = "en" }: JourneyProps) {
  const initial = { steps: kind === "funnel" ? "session_start\npurchase" : "session_start", observationDays: 7, grouping: "variant", retention: "rolling" };
  const [draft, setDraft] = useState(initial);
  const [filters, setFilters] = useState(initial);
  const [state, setState] = useState<{ url: string; report?: CampaignJourneyResult; error?: string }>();
  const t = (value: string) => reportText(locale, value);
  const query = new URLSearchParams({ kind, workspaceId, ...range, grouping: filters.grouping, retention: filters.retention, observationDays: String(filters.observationDays) });
  for (const step of filters.steps.split("\n").map(item => item.trim()).filter(Boolean)) query.append(kind === "funnel" ? "step" : "event", step);
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/analytics/journey?${query}`;
  useEffect(() => {
    const controller = new AbortController();
    setState(undefined);
    void requestJson<CampaignJourneyResult>(url, { signal: controller.signal })
      .then(report => { if (!controller.signal.aborted) setState({ url, report }); })
      .catch(error => { if (!controller.signal.aborted) setState({ url, error: error.message }); });
    return () => controller.abort();
  }, [url, revision]);
  const active = state?.url === url ? state : undefined;
  const report = active?.report;

  return <>
    <p className={styles.note}>{t(kind === "funnel"
      ? "Users enter at their first production send or holdout assignment in the selected UTC dates. Events must follow the listed order within a complete observation window."
      : "UTC dates select the entry cohorts. A user counts once per cohort and interval. Each denominator includes users who completed that interval.")}</p>
    <form className={styles.journeyFilters} onSubmit={event => { event.preventDefault(); setFilters(draft); }}>
      {kind === "funnel" ? <>
        <FormField label={t("Ordered events")} help={t("Enter one tracked event name per line.")}>
          <textarea rows={3} required value={draft.steps} onChange={event => setDraft({ ...draft, steps: event.target.value })}/>
        </FormField>
        <FormField label={t("Observation window (days)")}>
          <input type="number" min="1" max="30" required value={draft.observationDays || ""} onChange={event => setDraft({ ...draft, observationDays: event.target.valueAsNumber })}/>
        </FormField>
      </> : <>
        <FormField label={t("Retention event")}>
          <input required maxLength={120} value={draft.steps} onChange={event => setDraft({ ...draft, steps: event.target.value })}/>
        </FormField>
        <FormField label={t("Retention type")}>
          <select value={draft.retention} onChange={event => setDraft({ ...draft, retention: event.target.value })}>
            <option value="rolling">{t("Rolling retention")}</option>
            <option value="range">{t("Range retention")}</option>
          </select>
        </FormField>
      </>}
      <FormField label={t("Group by")}>
        <select value={draft.grouping} onChange={event => setDraft({ ...draft, grouping: event.target.value })}>
          <option value="variant">{t("Variant and holdout")}</option>
          <option value="variant-day">{t("Variant, holdout and day")}</option>
        </select>
      </FormField>
      <button className={styles.secondary} type="submit">{t("Run report")}</button>
      {report && <a className={workspaceStyles.actions} href={url + "&format=csv"}><Download size={16}/>{t("Export CSV")}</a>}
    </form>
    {!active && <p role="status">{t("Loading report…")}</p>}
    {active?.error && <p role="alert" className={styles.error}>{active.error}</p>}
    {report && <>
      {report.rows.length ? <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr>
            {report.options.grouping === "variant-day" && <th scope="col">{t("Cohort date (UTC)")}</th>}
            <th scope="col">{t("Cohort")}</th><th scope="col">{t("Users entered")}</th>
            {report.columns.map(column => <th scope="col" key={column}>{column}</th>)}
          </tr></thead>
          <tbody>{report.rows.map(row => <tr key={JSON.stringify([row.cohort, row.date])}>
            {row.date && <td>{row.date}</td>}
            <th scope="row">{row.cohort.startsWith("variant:") ? report.cohortNames[row.cohort] : t(report.cohortNames[row.cohort] ?? row.cohort)}</th>
            <td>{row.entered.toLocaleString(locale)}</td>
            {row.cells.map((cell, index) => <td key={report.columns[index]}>
              {cell.rate === null ? "—" : `${(cell.rate / 100).toLocaleString(locale, { style: "percent", maximumFractionDigits: 1 })}`}
              <small>{cell.completed.toLocaleString(locale)} / {cell.eligible.toLocaleString(locale)}</small>
            </td>)}
          </tr>)}</tbody>
        </table>
      </div> : <p role="status">{t("No production campaign entries in this date range.")}</p>}
      <p className={styles.note}>
        {t("Completed users / eligible users")} · {t("As of")} {new Date(report.asOf).toLocaleString(locale)}
      </p>
    </>}
  </>;
}
