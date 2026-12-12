"use client";

import { useEffect, useState } from "react";
import { Download, Plus, RefreshCw } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import {
  engagementChannels, engagementMetricNames, type EngagementFilter, type EngagementScheduleInput,
} from "@/lib/engagement-report-model";
import type { engagementReportPreview, EngagementScheduleList } from "@/lib/engagement-report-store";
import type { EngagementOwner } from "@/lib/reporting-store";
import { WorkspaceFeatureSignIn } from "./workspace-feature-sign-in";
import { Badge, Card, Empty, FormField, Modal, Notice, Tabs, WorkspacePage, requestJson, styles } from "./workspace-kit";
import { reportText } from "./report-text";
import reportStyles from "./engagement-report-panel.module.css";

const baseFilter: EngagementFilter = { source: "all", ownerIds: [], channel: "all", grouping: "message" };
const initialFilters = () => ({
  ...baseFilter, timeZone: "UTC",
  from: new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10),
  to: new Date().toISOString().slice(0, 10),
});
const initialSchedule = (): EngagementScheduleInput => ({
  ...baseFilter, name: "", recipients: [], timeZone: "UTC", frequency: "weekly", time: "09:00",
  weekdays: [1], monthDay: 1, lookbackDays: 7,
});
type Localize = (value: string) => string;
type Preview = ReturnType<typeof engagementReportPreview>;
type ScheduleData = EngagementScheduleList & { owners: EngagementOwner[] };

function ReportFilters({ value, owners, set, t }: {
  value: EngagementFilter;
  owners: EngagementOwner[];
  set: (patch: Partial<EngagementFilter>) => void;
  t: Localize;
}) {
  const choices = owners.filter(owner => value.source === "all" || owner.source === value.source);
  return <>
    <FormField label={t("Source")}>
      <select value={value.source} onChange={event => set({ source: event.target.value as EngagementFilter["source"], ownerIds: [] })}>
        <option value="all">{t("Campaigns and Canvases")}</option>
        <option value="campaign">{t("Campaigns")}</option>
        <option value="canvas">{t("Canvases")}</option>
      </select>
    </FormField>
    <details className={reportStyles.messageSelection}>
      <summary>{value.ownerIds.length ? `${t("Selected messages")} (${value.ownerIds.length})` : t("All messages")}</summary>
      <div className={reportStyles.messageList}>
        {choices.length ? choices.map(owner => <label key={owner.id}>
          <input type="checkbox" checked={value.ownerIds.includes(owner.id)} onChange={event => set({
            ownerIds: event.target.checked ? [...value.ownerIds, owner.id] : value.ownerIds.filter(id => id !== owner.id),
          })}/>
          <span>{owner.name} <small>{t(owner.source === "campaign" ? "Campaign" : "Canvas")}</small></span>
        </label>) : <span>{t("No messages in this source.")}</span>}
      </div>
    </details>
    <FormField label={t("Channel")}>
      <select value={value.channel} onChange={event => set({ channel: event.target.value as EngagementFilter["channel"] })}>
        {engagementChannels.map(channel => <option key={channel} value={channel}>{channel === "all" ? t("All channels") : channel === "kakao" ? "KakaoTalk" : channel}</option>)}
      </select>
    </FormField>
    <FormField label={t("Group by")}>
      <select value={value.grouping} onChange={event => set({ grouping: event.target.value as EngagementFilter["grouping"] })}>
        <option value="message">{t("Message")}</option>
        <option value="day">{t("Message and day")}</option>
      </select>
    </FormField>
  </>;
}

function ReportPreview({ endpoint, t, locale }: { endpoint: string; t: Localize; locale: Locale }) {
  const [draft, setDraft] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);
  const [owners, setOwners] = useState<EngagementOwner[]>([]);
  const [preview, setPreview] = useState<{ url: string; report?: Preview; error?: string }>();
  const [optionError, setOptionError] = useState("");
  const query = new URLSearchParams({
    source: applied.source, grouping: applied.grouping, channel: applied.channel,
    from: applied.from, to: applied.to, timeZone: applied.timeZone,
  });
  for (const owner of applied.ownerIds) query.append("ownerId", owner);
  const url = endpoint + "&" + query;
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<{ owners: EngagementOwner[] }>(endpoint + "&view=options", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setOwners(data.owners); })
      .catch(error => { if (!controller.signal.aborted) setOptionError(error.message); });
    return () => controller.abort();
  }, [endpoint]);
  useEffect(() => {
    const controller = new AbortController();
    setPreview(undefined);
    void requestJson<Preview>(url, { signal: controller.signal })
      .then(report => { if (!controller.signal.aborted) setPreview({ url, report }); })
      .catch(error => { if (!controller.signal.aborted) setPreview({ url, error: error.message }); });
    return () => controller.abort();
  }, [url]);
  const active = preview?.url === url ? preview : undefined;
  const report = active?.report;
  const metrics = Object.keys(engagementMetricNames) as (keyof typeof engagementMetricNames)[];

  return <>
    <Card>
      {optionError && <Notice error>{optionError}</Notice>}
      <form className={styles.toolbar} onSubmit={event => { event.preventDefault(); setApplied(draft); }}>
        <FormField label={t("Start date")}><input type="date" value={draft.from} max={draft.to} required onChange={event => setDraft({ ...draft, from: event.target.value })}/></FormField>
        <FormField label={t("End date")}><input type="date" value={draft.to} min={draft.from} required onChange={event => setDraft({ ...draft, to: event.target.value })}/></FormField>
        <FormField label={t("Time zone")}><input maxLength={64} value={draft.timeZone} required onChange={event => setDraft({ ...draft, timeZone: event.target.value })}/></FormField>
        <ReportFilters value={draft} owners={owners} set={patch => setDraft({ ...draft, ...patch })} t={t}/>
        <button type="submit" className="primary">{t("Run report")}</button>
      </form>
    </Card>
    <Card title={t("Engagement breakdown")} actions={report && <a className={reportStyles.exportLink} href={url + "&format=csv"}><Download size={15}/>{t("Export CSV")}</a>}>
      {active?.error && <Notice error>{active.error}</Notice>}
      {!active && <Empty>{t("Loading report…")}</Empty>}
      {report && <>
        <p className={styles.subtle}>{report.period.from} – {report.period.to} · {report.period.timeZone}</p>
        {report.rows.length ? <div className={styles.tableWrap}>
          <table>
            <thead><tr>
              {applied.grouping === "day" && <th scope="col">{t("Date")}</th>}
              <th scope="col">{t("Source")}</th><th scope="col">{t("Message")}</th><th scope="col">{t("Channel")}</th>
              {metrics.map(metric => <th scope="col" key={metric}>{t(engagementMetricNames[metric])}</th>)}
            </tr></thead>
            <tbody>{report.rows.map(row => <tr key={JSON.stringify([row.source, row.ownerId, row.channel, row.day])}>
              {applied.grouping === "day" && <td>{row.day}</td>}
              <td>{t(row.source)}</td><th scope="row">{row.name}</th><td>{row.channel}</td>
              {metrics.map(metric => <td key={metric}>{row[metric].toLocaleString(locale)}</td>)}
            </tr>)}</tbody>
          </table>
        </div> : <Empty>{t("No production engagement in this date range.")}</Empty>}
      </>}
    </Card>
  </>;
}

function ScheduleForm({ onClose, onSchedule, owners, t, locale }: {
  onClose: () => void;
  onSchedule: (config: EngagementScheduleInput) => Promise<void>;
  owners: EngagementOwner[];
  t: Localize;
  locale: Locale;
}) {
  const [draft, setDraft] = useState(initialSchedule);
  const [emails, setEmails] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const weekday = (day: number) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + day)));
  return <Modal title={t("Schedule report")} onClose={onClose}>
    <form className={styles.form} onSubmit={event => {
      event.preventDefault();
      setBusy(true);
      setError("");
      void onSchedule({ ...draft, recipients: emails.split(/[\s,;]+/).filter(Boolean) })
        .catch(failure => setError(failure.message)).finally(() => setBusy(false));
    }}>
      {error && <Notice error>{error}</Notice>}
      <FormField label={t("Report name")}><input value={draft.name} required maxLength={120} onChange={event => setDraft({ ...draft, name: event.target.value })}/></FormField>
      <FormField label={t("Email recipients")} help={t("Separate addresses with commas or new lines.")}>
        <textarea value={emails} required rows={2} onChange={event => setEmails(event.target.value)}/>
      </FormField>
      <div className={reportStyles.scheduleFields}>
        <FormField label={t("Frequency")}>
          <select value={draft.frequency} onChange={event => setDraft({ ...draft, frequency: event.target.value as EngagementScheduleInput["frequency"] })}>
            {(["daily", "weekly", "monthly"] as const).map(frequency => <option key={frequency} value={frequency}>{t(frequency)}</option>)}
          </select>
        </FormField>
        <FormField label={t("Local send time")}><input type="time" value={draft.time} required onChange={event => setDraft({ ...draft, time: event.target.value })}/></FormField>
        <FormField label={t("Time zone")}><input value={draft.timeZone} maxLength={64} required onChange={event => setDraft({ ...draft, timeZone: event.target.value })}/></FormField>
        <FormField label={t("Previous full days")}><input type="number" min={1} max={90} value={draft.lookbackDays || ""} required onChange={event => setDraft({ ...draft, lookbackDays: event.target.valueAsNumber })}/></FormField>
      </div>
      {draft.frequency === "weekly" && <fieldset className={reportStyles.weekdays}><legend>{t("Days of the week")}</legend>
        {[0, 1, 2, 3, 4, 5, 6].map(day => <label key={day}>
          <input type="checkbox" checked={draft.weekdays.includes(day)}
            onChange={event => setDraft({ ...draft, weekdays: event.target.checked ? [...draft.weekdays, day] : draft.weekdays.filter(value => value !== day) })}/>
          {weekday(day)}
        </label>)}
      </fieldset>}
      {draft.frequency === "monthly" && <FormField label={t("Day of the month")} help={t("Shorter months use the last day.")}>
        <input type="number" min={1} max={31} value={draft.monthDay || ""} required onChange={event => setDraft({ ...draft, monthDay: event.target.valueAsNumber })}/>
      </FormField>}
      <div className={reportStyles.scheduleFields}>
        <ReportFilters value={draft} owners={owners} set={patch => setDraft({ ...draft, ...patch })} t={t}/>
      </div>
      <p className={styles.subtle}>{t("Each scheduled email includes a CSV of recorded engagement for the selected messages.")}</p>
      <button type="submit" className="primary" disabled={busy || (draft.frequency === "weekly" && !draft.weekdays.length)}>{t(busy ? "Saving…" : "Create schedule")}</button>
    </form>
  </Modal>;
}

function ScheduleReports({ endpoint, t, locale, notify }: { endpoint: string; t: Localize; locale: Locale; notify: (message: string) => void }) {
  const [data, setData] = useState<ScheduleData>();
  const [error, setError] = useState("");
  const [modal, setModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = async (signal?: AbortSignal) => {
    const list = await requestJson<ScheduleData>(endpoint, { signal });
    if (!signal?.aborted) setData(list);
  };
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<ScheduleData>(endpoint, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [endpoint]);

  const send = async (method: "POST" | "PATCH", payload: object) => {
    await requestJson(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    await reload().catch(failure => setError(failure.message));
  };
  const displayAt = (date: string, timeZone?: string) => new Date(date).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone });
  const schedules = data?.schedules ?? [];
  return <>
    {error && <Notice error>{error}</Notice>}
    {data && !data.senderConfigured && <Notice>{t("Configure the report email sender before scheduled delivery.")}</Notice>}
    <Card title={t("Report schedules")} actions={<div className={styles.actions}>
      <button className="secondary" type="button" onClick={() => { setError(""); void reload().catch(failure => setError(failure.message)); }}><RefreshCw size={15}/>{t("Refresh")}</button>
      <button className="primary" type="button" disabled={!data} onClick={() => setModal(true)}><Plus size={15}/>{t("Schedule report")}</button>
    </div>}>
      {schedules.length ? <div className={styles.tableWrap}><table>
        <thead><tr><th scope="col">{t("Report name")}</th><th scope="col">{t("Frequency")}</th><th scope="col">{t("Email recipients")}</th>
          <th scope="col">{t("Next send")}</th><th scope="col">{t("Status")}</th><th scope="col">{t("Actions")}</th></tr></thead>
        <tbody>{schedules.map(schedule => <tr key={schedule.id}>
          <th scope="row">{schedule.config.name}</th><td>{t(schedule.config.frequency)} · {schedule.config.time} · {schedule.config.timeZone}</td>
          <td>{schedule.config.recipients.join(", ")}</td><td>{schedule.nextAt ? displayAt(schedule.nextAt, schedule.config.timeZone) : "—"}</td>
          <td><Badge>{t(schedule.enabled ? "Active" : "Paused")}</Badge></td><td>
            <button type="button" className="secondary" disabled={busy} onClick={() => {
              setBusy(true);
              setError("");
              void send("PATCH", { id: schedule.id, enabled: !schedule.enabled })
                .catch(failure => setError(failure.message)).finally(() => setBusy(false));
            }}>{t(schedule.enabled ? "Pause" : "Resume")}</button>
          </td>
        </tr>)}</tbody>
      </table></div> : <Empty>{t(data ? "No report schedules yet." : "Loading report…")}</Empty>}
    </Card>
    <Card title={t("Delivery history")}>
      {data?.runs.length ? <div className={styles.tableWrap}><table>
        <thead><tr><th scope="col">{t("Report name")}</th><th scope="col">{t("Scheduled for")}</th>
          <th scope="col">{t("Status")}</th><th scope="col">{t("Attempts")}</th></tr></thead>
        <tbody>{data.runs.map(run => <tr key={run.id}>
          <th scope="row">{schedules.find(schedule => schedule.id === run.scheduleId)?.config.name ?? run.scheduleId}</th>
          <td>{displayAt(run.scheduledAt)}</td>
          <td><Badge>{t(run.status)}</Badge>{run.detail && <p>{t(run.detail)}</p>}
            {run.status === "retry" && <p>{t("Next attempt")} · {displayAt(run.nextAttemptAt)}</p>}
          </td>
          <td><details><summary>{run.attemptCount.toLocaleString(locale)}</summary><ul className={reportStyles.attempts}>
            {run.attempts.map(attempt => <li key={attempt.attempt}>
              {displayAt(attempt.startedAt)} · {t(attempt.status)}
              {attempt.providerId && <small>{t("Provider ID")} {attempt.providerId}</small>}
              {attempt.detail && <small>{t(attempt.detail)}</small>}
            </li>)}
          </ul></details></td>
        </tr>)}</tbody>
      </table></div> : <Empty>{t(data ? "No report deliveries yet." : "Loading report…")}</Empty>}
    </Card>
    {modal && <ScheduleForm owners={data?.owners ?? []} t={t} locale={locale} onClose={() => setModal(false)} onSchedule={async config => {
      await send("POST", config);
      setModal(false);
      notify(t("Report schedule created."));
    }}/>}
  </>;
}

export function EngagementReportPanel({ workspaceId, locale, notify }: { workspaceId: string; locale: Locale; notify: (message: string) => void }) {
  const t = (value: string) => reportText(locale, value);
  const [schedules, setSchedules] = useState(false);
  const query = "?" + new URLSearchParams({ workspaceId });
  return <WorkspacePage title={t("Engagement Reports")} description={t("Review recorded campaign and Canvas engagement, download CSVs or schedule email reports.")}>
    <Tabs values={[t("Report preview"), t("Scheduled emails")]} value={t(schedules ? "Scheduled emails" : "Report preview")} onChange={tab => setSchedules(tab === t("Scheduled emails"))}/>
    <WorkspaceFeatureSignIn key={schedules ? "schedule" : "preview"} workspaceId={workspaceId} requiredScope={schedules ? "reports.schedule" : "reports.read"}>
      {schedules
        ? <ScheduleReports endpoint={"/api/reports/engagement/schedules" + query} t={t} locale={locale} notify={notify}/>
        : <ReportPreview endpoint={"/api/reports/engagement" + query} t={t} locale={locale}/>}
    </WorkspaceFeatureSignIn>
  </WorkspacePage>;
}
