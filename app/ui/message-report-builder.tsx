"use client";

import { useEffect, useState } from "react";
import { engagementChannels, type EngagementRow } from "@/lib/engagement-report-model";
import type { MessageReportSelection } from "@/lib/message-report-model";
import { Card, FormField, Modal, Notice, WorkspacePage, requestJson, styles, type WorkspaceRow } from "./workspace-kit";

type Owner = { id: string; name: string; source: string; tags: string[] };
type Catalog = { owners: Owner[]; saved: WorkspaceRow[]; legacy: WorkspaceRow[];
  schedules: { id: string; name: string; reportId: string; enabled: boolean; nextAt: string | null }[];
  limited: boolean; canEdit: boolean; canSchedule: boolean };
type RunResult = { owners: Pick<Owner, "id"|"name"|"source">[]; total: number; rows: EngagementRow[]; downloadUrl?: string };
const empty: MessageReportSelection = { mode:"manual", source:"all", tags:[], channels:[], channel:"all", ownerIds:[], sentWithin:0, grouping:"message" };
const date = (days = 0) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

export default function MessageReportBuilder({ workspaceId }: { workspaceId: string }) {
  const url = "/api/reports/builder?" + new URLSearchParams({ workspaceId });
  const [catalog, setCatalog] = useState<Catalog>();
  const [config, setConfig] = useState(empty);
  const [name, setName] = useState("");
  const [from, setFrom] = useState(() => date(29));
  const [to, setTo] = useState(() => date());
  const [timeZone, setTimeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [saved, setSaved] = useState<WorkspaceRow>();
  const [legacy, setLegacy] = useState<WorkspaceRow>();
  const [result, setResult] = useState<RunResult>();
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [schedule, setSchedule] = useState(false);
  const [query, setQuery] = useState("");
  const [recipients, setRecipients] = useState("");
  const [frequency, setFrequency] = useState("weekly");
  const [time, setTime] = useState("09:00");
  const [onceAt, setOnceAt] = useState("");
  const [weekdays, setWeekdays] = useState([1]);
  const [monthDay, setMonthDay] = useState(1);
  const [lookbackDays, setLookbackDays] = useState(7);

  useEffect(() => {
    const controller = new AbortController();
    void requestJson<Catalog>(url, { signal: controller.signal }).then(setCatalog, error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [url]);

  function change(patch: Partial<MessageReportSelection>) {
    setResult(undefined);
    setConfig(current => ({ ...current, ...patch }));
  }

  function choose(id: string) {
    const row = catalog?.saved.find(row => row.id === id);
    const old = catalog?.legacy.find(row => row.id === id);
    setSaved(row);
    setLegacy(old);
    setName(row?.name ?? old?.name ?? "");
    setFrom(String(row?.data.from ?? old?.data.from ?? date(29)));
    setTo(String(row?.data.to ?? old?.data.to ?? date()));
    setTimeZone(String(row?.data.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC"));
    setConfig(row ? row.data.config as MessageReportSelection : {
      ...empty,
      ...(old ? { mode: old.data.campaign ? "manual" : "automatic",
        ownerIds: old.data.campaign ? [String(old.data.campaign)] : [],
        channels: engagementChannels.some(channel => channel !== "all" && channel === old.data.channel) ? [String(old.data.channel)] : [],
        grouping: old.data.dimension === "day" ? "day" : "message" } : {}),
    });
    setResult(undefined);
    setNotice("");
  }

  async function perform(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestJson<WorkspaceRow | RunResult>(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, config, name, from, to, timeZone, reportId: saved?.id, expectedUpdatedAt: saved?.updatedAt, ...extra }),
      });
      if (action === "preview" || action === "run") { setResult(response as RunResult); setPage(0); }
      if (action === "save") { setSaved(response as WorkspaceRow); setLegacy(undefined); setNotice("Report saved."); }
      if (action === "schedule" || action === "pause") { setSchedule(false); setNotice(action === "schedule" ? "Report delivery scheduled." : "Schedule paused."); }
      if (["save","schedule","pause"].includes(action)) setCatalog(await requestJson<Catalog>(url));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not complete the request.");
    } finally { setBusy(false); }
  }

  const owners = catalog?.owners.filter(owner => (config.source === "all" || owner.source === config.source)) ?? [];
  const tags = [...new Set(owners.flatMap(owner => owner.tags))].sort();
  const rows = result?.rows.slice(page * 100, (page + 1) * 100);
  const unchanged = saved && JSON.stringify(config) === JSON.stringify(saved.data.config) && from === saved.data.from && to === saved.data.to && timeZone === saved.data.timeZone;
  return <WorkspacePage title="Report Builder" description="Choose message sources, review recorded engagement, and schedule delivery.">
    {error && !schedule && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    {catalog && <Card title="Report settings"><fieldset disabled={busy} className={styles.form} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <FormField label="Saved report"><select value={saved?.id ?? legacy?.id ?? ""} onChange={event => choose(event.target.value)}>
        <option value="">New report</option>
        {catalog.saved.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        {catalog.legacy.map(row => <option key={row.id} value={row.id}>{row.name} (legacy)</option>)}
      </select></FormField>
      {legacy && <Notice>Saving creates a report with the selected sources. The original report stays available in dashboards.</Notice>}
      <div className={styles.grid3}>
        <FormField label="Start date"><input type="date" value={from} onChange={event => {setFrom(event.target.value);setResult(undefined);}}/></FormField>
        <FormField label="End date"><input type="date" value={to} onChange={event => {setTo(event.target.value);setResult(undefined);}}/></FormField>
        <FormField label="Report time zone"><input value={timeZone} onChange={event => {setTimeZone(event.target.value);setResult(undefined);}}/></FormField>
      </div>
      <div className={styles.grid3}>
        <FormField label="Source mode"><select value={config.mode} onChange={event => change({mode:event.target.value as typeof config.mode})}>
          <option value="manual">Add manually</option><option value="automatic" disabled={catalog.limited}>Add automatically</option>
        </select></FormField>
        <FormField label="Message type"><select value={config.source} onChange={event => change({source:event.target.value as typeof config.source,ownerIds:[]})}>
          <option value="all">Campaigns and Canvases</option><option value="campaign">Campaigns</option><option value="canvas">Canvases</option>
        </select></FormField>
        <FormField label="Rows"><select value={config.grouping} onChange={event => change({grouping:event.target.value as typeof config.grouping})}>
          <option value="message">Message and channel</option><option value="day">Message, channel and day</option>
        </select></FormField>
      </div>
      {config.mode === "manual" ? <>
        <FormField label="Find a campaign or Canvas"><input type="search" value={query} onChange={event => setQuery(event.target.value)}/></FormField>
        <div className={styles.tableWrap} style={{maxHeight:220}}>{owners.filter(owner => owner.name.toLowerCase().includes(query.toLowerCase())).map(owner =>
          <label key={owner.id} style={{display:"block"}}><input type="checkbox" checked={config.ownerIds.includes(owner.id)}
            onChange={event => change({ownerIds:event.target.checked ? [...config.ownerIds,owner.id] : config.ownerIds.filter(id=>id!==owner.id)})}/>
            {owner.name} · {owner.source}</label>)}</div>
        <small>{config.ownerIds.length} selected</small>
      </> : <>
        <FormField label="Tags" help="Use Control or Command to select several tags."><select multiple value={config.tags} onChange={event =>
          change({tags:Array.from(event.target.selectedOptions, option => option.value)})}>{tags.map(tag => <option key={tag}>{tag}</option>)}</select></FormField>
        <FormField label="Last sent within (days)" help="Use 0 to match without a last-sent filter."><input type="number" min={0} max={90} value={config.sentWithin}
          onChange={event=>change({sentWithin:Number(event.target.value)})}/></FormField>
      </>}
      <FormField label="Channels"><select multiple value={config.channels} onChange={event =>
        change({channels:Array.from(event.target.selectedOptions, option => option.value)})}>
        {engagementChannels.filter(channel=>channel!=="all").map(channel=><option key={channel}>{channel}</option>)}
      </select></FormField>
      <FormField label="Report name"><input value={name} maxLength={120} onChange={event=>setName(event.target.value)}/></FormField>
      <div className={styles.toolbar}>
        <button type="button" className="secondary" onClick={()=>void perform("preview")}>Preview</button>
        <button type="button" className="primary" onClick={()=>void perform("run")}>Run report</button>
        {catalog.canEdit && <button type="button" className="secondary" disabled={!name.trim()} onClick={()=>void perform("save")}>Save report</button>}
        {catalog.canSchedule && <button type="button" className="secondary" disabled={!unchanged} onClick={()=>setSchedule(true)}>Schedule email</button>}
      </div>
      {busy && <p role="status">Working…</p>}
    </fieldset></Card>}
    {result && <Card title="Report results" actions={result.downloadUrl && <a className="secondary" href={result.downloadUrl}>Download CSV</a>}>
      <p>{result.owners.length} matching sources · {result.total} rows</p>
      {!!result.owners.length && <details><summary>Sources included</summary><ul>{result.owners.map(owner=><li key={owner.id}>{owner.name} · {owner.source}</li>)}</ul></details>}
      {rows?.length ? <div className={styles.tableWrap}><table>
        <thead><tr>{["Name","Date","Channel","Sent","Delivered","Opened","Clicked","Conversions","Failed"].map(column=><th key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={JSON.stringify([row.ownerId,row.channel,row.day])}>
          <td>{row.name}</td><td>{row.day || "—"}</td><td>{row.channel}</td><td>{row.sent}</td><td>{row.delivered}</td>
          <td>{row.opened}</td><td>{row.clicked}</td><td>{row.conversions}</td><td>{row.failed}</td>
        </tr>)}</tbody>
      </table></div> : <p>No engagement results for this selection.</p>}
      {result.rows.length > 100 && <div className={styles.pagination}>
        <button className="secondary" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
        <button className="secondary" disabled={(page+1)*100>=result.rows.length} onClick={()=>setPage(page+1)}>Next</button>
      </div>}
    </Card>}
    {saved && catalog?.schedules.some(row => row.reportId === saved.id) && <Card title="Email schedules">
      <ul>{catalog.schedules.filter(row=>row.reportId===saved.id).map(row=><li key={row.id}>
        {row.name} · {row.nextAt ? new Date(row.nextAt).toLocaleString(undefined,{timeZone}) : row.enabled ? "Queued or completed" : "Paused"}{" "}
        {row.enabled && <button className="secondary small" disabled={busy} onClick={()=>void perform("pause",{scheduleId:row.id})}>Pause</button>}
      </li>)}</ul>
    </Card>}
    {schedule && <Modal title="Schedule report email" onClose={()=>{if(!busy)setSchedule(false);}}>
      <form className={styles.form} onSubmit={event=>{
        event.preventDefault();
        try {
          void perform("schedule",{ schedule:{ recipients:recipients.split(/[\s,]+/).filter(Boolean),frequency,time,
            onceAt:frequency==="once"?onceAt:undefined,weekdays,monthDay,lookbackDays } });
        } catch {setError("Choose a date and time in the report time zone.");}
      }}>
        {error && <Notice error>{error}</Notice>}
        <FormField label="Recipients"><input required value={recipients} onChange={event=>setRecipients(event.target.value)}/></FormField>
        <FormField label="Frequency"><select value={frequency} onChange={event=>setFrequency(event.target.value)}>
          <option value="now">Immediately</option><option value="once">Once</option><option value="daily">Daily</option>
          <option value="weekly">Weekly</option><option value="monthly">Monthly</option>
        </select></FormField>
        {frequency === "once" && <FormField label={`Date and time in ${timeZone}`}><input required type="datetime-local" value={onceAt} onChange={event=>setOnceAt(event.target.value)}/></FormField>}
        {["daily","weekly","monthly"].includes(frequency) && <FormField label={`Send time in ${timeZone}`}><input type="time" required value={time} onChange={event=>setTime(event.target.value)}/></FormField>}
        {frequency === "weekly" && <fieldset><legend>Send on</legend>{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((day,index)=>
          <label key={day}><input type="checkbox" checked={weekdays.includes(index)} onChange={event=>setWeekdays(
            event.target.checked ? [...weekdays,index] : weekdays.filter(value=>value!==index))}/>{day} </label>)}</fieldset>}
        {frequency === "monthly" && <FormField label="Day of month"><input type="number" min={1} max={31} value={monthDay} onChange={event=>setMonthDay(Number(event.target.value))}/></FormField>}
        <FormField label="Completed days to include"><input type="number" min={1} max={90} value={lookbackDays} onChange={event=>setLookbackDays(Number(event.target.value))}/></FormField>
        <div><button type="submit" className="primary" disabled={busy}>{busy ? "Scheduling…" : "Schedule email"}</button></div>
      </form>
    </Modal>}
  </WorkspacePage>;
}
