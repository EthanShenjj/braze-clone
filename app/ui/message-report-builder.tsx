"use client";

import { useUiText } from "./ui-locale";
import { useEffect, useState } from "react";
import { engagementChannels, engagementMetricNames, localReportDate } from "@/lib/engagement-report-model";
import { automaticReportChannels, defaultMessageMetrics, manualReportChannels, messageCanvasViews, messageMetricCategories,
  reportChannelNames, type BuilderReportRow,type MessageCanvasView,type MessageMetric,type MessageReportSelection } from "@/lib/message-report-model";
import { CanvasSegmentPicker } from "./canvas-segment-picker";
import TagSingleSelect from "./tag-single-select";
import { Card, FormField, Modal, Notice, WorkspacePage, requestJson, styles, type WorkspaceRow } from "./workspace-kit";

type Owner = { id: string; name: string; source: string; tags: string[]; channels: string[]; lastSent: string|null };
type Catalog = { owners: Owner[]; segments:{id:string;name:string}[]; saved: WorkspaceRow[]; legacy: WorkspaceRow[];
  schedules: { id: string; name: string; reportId: string; enabled: boolean; nextAt: string | null }[];
  limited: boolean; canEdit: boolean; canSchedule: boolean };
type RunResult = { owners: Pick<Owner, "id"|"name"|"source">[]; total: number; rows: BuilderReportRow[]; metrics:MessageMetric[]; views?:Record<MessageCanvasView,BuilderReportRow[]>; downloadUrl?: string };
const empty: MessageReportSelection = { mode:"manual", source:"all", tags:[], channels:[], channel:"all", ownerIds:[], sentWithin:0, grouping:"message", dimension:"message", drilldown:"none", segmentIds:[], metrics:defaultMessageMetrics };
const viewNames:Record<MessageCanvasView,string>={canvas:"Canvas",variant:"Variants",step:"Steps",message:"Messages"};
const channelChoices = (channels:string[])=>channels.map(id=>({id,name:reportChannelNames[id]??id}));
const date = (days = 0) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

export default function MessageReportBuilder({ workspaceId }: { workspaceId: string }) {
  const t=useUiText();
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
  const [candidateTags,setCandidateTags]=useState<string[]>([]);
  const [candidateChannels,setCandidateChannels]=useState<string[]>([]);
  const [sentAfter,setSentAfter]=useState("");
  const [sentBefore,setSentBefore]=useState("");
  const [view,setView]=useState<MessageCanvasView|"">("");
  const [metricOpen,setMetricOpen]=useState(false);
  const [dragMetric,setDragMetric]=useState<MessageMetric>();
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
    setQuery("");setCandidateTags([]);setCandidateChannels([]);setSentAfter("");setSentBefore("");
    const stored=row?.data.config as Partial<MessageReportSelection>|undefined;
    setConfig(stored ? {...empty,...stored,drilldown:stored.drilldown??(stored.grouping==="day"?"date":"none")} : {
      ...empty,
      ...(old ? { mode: old.data.campaign ? "manual" : "automatic",
        ownerIds: old.data.campaign ? [String(old.data.campaign)] : [],
        channels: engagementChannels.some(channel => channel !== "all" && channel === old.data.channel) ? [String(old.data.channel)] : [],
        grouping: old.data.dimension === "day" ? "day" : "message", drilldown:old.data.dimension==="day"?"date":"none" } : {}),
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
        body: JSON.stringify({ action, config, name, from, to, timeZone, reportId: saved?.id, legacyId: legacy?.id, expectedUpdatedAt: saved?.updatedAt, ...extra }),
      });
      if (action === "preview" || action === "run") { setResult(response as RunResult); setPage(0); setView(""); }
      if (action === "save") { setSaved(response as WorkspaceRow); setLegacy(undefined); setNotice("Report saved."); }
      if (action === "schedule" || action === "pause") { setSchedule(false); setNotice(action === "schedule" ? "Report delivery scheduled." : "Schedule paused."); }
      if (["save","schedule","pause"].includes(action)) setCatalog(await requestJson<Catalog>(url));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not complete the request.");
    } finally { setBusy(false); }
  }

  const owners = catalog?.owners.filter(owner => config.source === "all" || owner.source === config.source) ?? [];
  const tags = [...new Set(owners.flatMap(owner => owner.tags))].sort().map(tag=>({id:tag,name:tag}));
  const currentRows=result&&(view?result.views?.[view]??result.rows:result.rows);
  const rows=currentRows?.slice(page*100,(page+1)*100);
  const same = (value:unknown,stored:unknown)=>JSON.stringify(value)===JSON.stringify(stored);
  const stored=saved?.data.config as Partial<MessageReportSelection>|undefined;
  const unchanged = stored && same(config,{...empty,...stored,drilldown:stored.drilldown??(stored.grouping==="day"?"date":"none")}) &&
    from === saved?.data.from && to === saved.data.to && timeZone === saved.data.timeZone;
  const candidateDay=(at:string|null)=>{
    if(!at)return "";
    try{return localReportDate(Date.parse(at),timeZone);}catch{return at.slice(0,10);}
  };
  const candidates=owners.filter(owner=>{
    const sent=candidateDay(owner.lastSent);
    return (config.ownerIds.includes(owner.id)||owner.channels.some(channel=>manualReportChannels.includes(channel))) &&
      owner.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
      (!candidateTags.length||candidateTags.some(tag=>owner.tags.includes(tag))) &&
      (!candidateChannels.length||candidateChannels.some(channel=>owner.channels.includes(channel))) &&
      (!sentAfter||sent>=sentAfter)&&(!sentBefore||Boolean(sent)&&sent<=sentBefore);
  });
  const supported=config.mode==="automatic"?automaticReportChannels:manualReportChannels;
  const choices=channelChoices([...new Set([...supported,...config.channels])]);
  const dimensionOptions=[
    {id:"message",label:"Messages by channel"},{id:"owner",label:config.source==="campaign"?"Campaigns":config.source==="canvas"?"Canvases":"Campaigns and Canvases"},
    ...(!catalog?.limited?[{id:"channel",label:"Channels"}]:[]),{id:"tag",label:"Tags"},
    ...(catalog?.segments.length?[{id:"segment",label:"Segments"}]:[]),
  ];
  const breakdownOptions=[
    {id:"none",label:"No drilldown"},{id:"date",label:"Date"},
    ...(config.dimension!=="channel"&&config.dimension!=="message"?[{id:"channel",label:"Channels"}]:[]),
    {id:"variant",label:"Variants"},
    ...(config.dimension!=="segment"&&catalog?.segments.length?[{id:"segment",label:"Segment"}]:[]),
  ];
  const showSegments=config.dimension==="segment"||config.drilldown==="segment";
  function moveMetric(metric:MessageMetric, toIndex:number) {
    const fromIndex=config.metrics.indexOf(metric);
    if(fromIndex<0||toIndex<0||toIndex>=config.metrics.length||fromIndex===toIndex)return;
    const next=config.metrics.filter(value=>value!==metric);
    next.splice(toIndex,0,metric);
    change({metrics:next});
  }
  return <WorkspacePage title="Report Builder" description="Choose message sources, review recorded engagement, and schedule delivery.">
    {error && !schedule && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    {catalog && <Card title="Report settings"><fieldset disabled={busy} className={styles.form} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <TagSingleSelect label="Saved report" searchable value={saved?.id??legacy?.id??""} change={choose} options={[
        {id:"",label:t("New report")},...catalog.saved.map(row=>({id:row.id,label:row.name})),
        ...catalog.legacy.map(row=>({id:row.id,label:row.name+" (legacy)"})),
      ]}/>
      {legacy && <Notice>Saving creates a report with the selected sources. The original report stays available in dashboards.</Notice>}
      <div className={styles.grid3}>
        <FormField label="Start date"><input type="date" value={from} onChange={event => {setFrom(event.target.value);setResult(undefined);}}/></FormField>
        <FormField label="End date"><input type="date" value={to} onChange={event => {setTo(event.target.value);setResult(undefined);}}/></FormField>
        <FormField label="Report time zone"><input value={timeZone} onChange={event => {setTimeZone(event.target.value);setResult(undefined);}}/></FormField>
      </div>
      <div className={styles.grid3}>
        <FormField label="Source mode"><select value={config.mode} onChange={event => {
          const mode=event.target.value as typeof config.mode;
          const supported=mode==="automatic"?automaticReportChannels:manualReportChannels;
          change({mode,channels:config.channels.filter(channel=>supported.some(value=>value===channel))});
        }}>
          <option value="manual">{t("Add manually")}</option><option value="automatic" disabled={catalog.limited}>{t("Add automatically")}</option>
        </select></FormField>
        <FormField label="Message type"><select value={config.source} onChange={event => change({source:event.target.value as typeof config.source,ownerIds:[]})}>
          <option value="all">{t("Campaigns and Canvases")}</option><option value="campaign">{t("Campaigns")}</option><option value="canvas">{t("Canvases")}</option>
        </select></FormField>
        <FormField label="Rows"><select value={config.dimension} onChange={event => {
          const dimension=event.target.value as typeof config.dimension;
          change({dimension,...(dimension===config.drilldown||dimension==="message"&&config.drilldown==="channel"?{drilldown:"none",grouping:"message"}:{})});
        }}>{dimensionOptions.map(option=><option key={option.id} value={option.id}>{t(option.label)}</option>)}</select></FormField>
        <FormField label="Add drilldown"><select value={config.drilldown} onChange={event=>{
          const drilldown=event.target.value as typeof config.drilldown;
          change({drilldown,grouping:drilldown==="date"?"day":"message"});
        }}>{breakdownOptions.map(option=><option key={option.id} value={option.id}>{t(option.label)}</option>)}</select></FormField>
      </div>
      {showSegments&&<><CanvasSegmentPicker label="Report segments" selected={config.segmentIds} segments={catalog.segments}
        onChange={segmentIds=>change({segmentIds})}/>
        <small>Segment totals use current membership. A person in two selected segments contributes to both.</small></>}
      {config.mode === "manual" ? <>
        <FormField label="Find a campaign or Canvas"><input type="search" value={query} onChange={event => setQuery(event.target.value)}/></FormField>
        <div className={styles.grid}>
          <CanvasSegmentPicker label="Filter by tag" itemLabel="tag" placeholder="Search tags…" selected={candidateTags} segments={tags} onChange={setCandidateTags}/>
          <CanvasSegmentPicker label="Filter by channel" itemLabel="channel" placeholder="Search channels…" selected={candidateChannels}
            segments={channelChoices(manualReportChannels)} onChange={setCandidateChannels}/>
          <FormField label="Last sent from"><input type="date" max={sentBefore||undefined} value={sentAfter} onChange={event=>setSentAfter(event.target.value)}/></FormField>
          <FormField label="Last sent through"><input type="date" min={sentAfter||undefined} value={sentBefore} onChange={event=>setSentBefore(event.target.value)}/></FormField>
        </div>
        <div className={styles.tableWrap} style={{maxHeight:220}}>{candidates.map(owner =>
          <label key={owner.id} style={{display:"block"}}><input type="checkbox" checked={config.ownerIds.includes(owner.id)}
            onChange={event => change({ownerIds:event.target.checked ? [...config.ownerIds,owner.id] : config.ownerIds.filter(id=>id!==owner.id)})}/>
            {owner.name} · {owner.source}</label>)}</div>
        {!candidates.length&&<p>{t("No messages match the filters.")}</p>}
        <small>{config.ownerIds.length} selected · {candidates.length} matches</small>
      </> : <>
        <CanvasSegmentPicker label="Tags" itemLabel="tag" placeholder="Search tags…" selected={config.tags} segments={tags}
          onChange={tags=>change({tags})}/>
        <FormField label="Last sent within (days)" help="Use 0 to match without a last-sent filter."><input type="number" min={0} max={90} value={config.sentWithin}
          onChange={event=>change({sentWithin:Number(event.target.value)})}/></FormField>
      </>}
      <CanvasSegmentPicker label={config.mode==="automatic"?"Channels":"Report channels"} itemLabel="channel" placeholder="Search channels…"
        selected={config.channels} segments={choices} onChange={channels=>change({channels})}/>
      {config.channels.some(channel=>!supported.some(value=>value===channel))&&<Notice>This saved report includes a legacy channel.</Notice>}
      <div><button type="button" className="secondary" onClick={()=>setMetricOpen(true)}>{t("Customize metrics")}</button></div>
      <FormField label="Report name"><input value={name} maxLength={120} onChange={event=>setName(event.target.value)}/></FormField>
      <div className={styles.toolbar}>
        <button type="button" className="secondary" onClick={()=>void perform("preview")}>{t("Preview")}</button>
        <button type="button" className="primary" onClick={()=>void perform("run")}>{t("Run report")}</button>
        {catalog.canEdit && <button type="button" className="secondary" disabled={!name.trim()} onClick={()=>void perform("save")}>{t("Save report")}</button>}
        {catalog.canSchedule && <button type="button" className="secondary" disabled={!unchanged} onClick={()=>setSchedule(true)}>{t("Schedule email")}</button>}
      </div>
      {busy && <p role="status">Working…</p>}
    </fieldset></Card>}
    {result && <Card title="Report results" actions={result.downloadUrl && <a className="secondary" href={result.downloadUrl+(view?"?view="+view:"")}>Download CSV</a>}>
      {result.views&&<FormField label="Canvas View"><select value={view} onChange={event=>{setView(event.target.value as typeof view);setPage(0);}}>
        <option value="">Report rows</option>
        {messageCanvasViews.map(value=><option key={value} value={value}>{t(viewNames[value])}</option>)}
      </select></FormField>}
      <p>{result.owners.length} matching sources · {view?currentRows?.length:result.total} rows</p>
      {!!result.owners.length && <details><summary>{t("Sources included")}</summary><ul>{result.owners.map(owner=><li key={owner.id}>{owner.name} · {owner.source}</li>)}</ul></details>}
      {rows?.length ? <div className={styles.tableWrap}><table>
        <thead><tr>{["Name","Drilldown","Date","Channel",...result.metrics.map(metric=>engagementMetricNames[metric])].map(column=><th key={column}>{t(column)}</th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={row.id}>
          <td>{row.name}</td><td>{row.detail||"—"}</td><td>{row.day||"—"}</td><td>{reportChannelNames[row.channel]??(row.channel||"—")}</td>
          {result.metrics.map(metric=><td key={metric}>{row[metric].toLocaleString()}</td>)}
        </tr>)}</tbody>
      </table></div> : <p>{t("No engagement results for this selection.")}</p>}
      {(currentRows?.length??0) > 100 && <div className={styles.pagination}>
        <button className="secondary" disabled={!page} onClick={()=>setPage(page-1)}>{t("Previous")}</button>
        <button className="secondary" disabled={(page+1)*100>=(currentRows?.length??0)} onClick={()=>setPage(page+1)}>{t("Next")}</button>
      </div>}
    </Card>}
    {saved && catalog?.schedules.some(row => row.reportId === saved.id) && <Card title="Email schedules">
      <ul>{catalog.schedules.filter(row=>row.reportId===saved.id).map(row=><li key={row.id}>
        {row.name} · {row.nextAt ? new Date(row.nextAt).toLocaleString(undefined,{timeZone}) : row.enabled ? "Queued or completed" : "Paused"}{" "}
        {row.enabled && <button className="secondary small" disabled={busy} onClick={()=>void perform("pause",{scheduleId:row.id})}>{t("Pause")}</button>}
      </li>)}</ul>
    </Card>}
    {metricOpen&&<Modal title="Customize metrics" onClose={()=>setMetricOpen(false)}>
      <div className={styles.form}>
        <div className={styles.grid}>
          {Object.entries(messageMetricCategories).map(([group,metrics])=><fieldset key={group}><legend>{t(group)}</legend>
            {metrics.map(metric=><label key={metric} style={{display:"block"}}>
              <input type="checkbox" checked={config.metrics.includes(metric)} disabled={config.metrics.length===1&&config.metrics.includes(metric)}
                onChange={event=>change({metrics:event.target.checked?[...config.metrics,metric]:config.metrics.filter(value=>value!==metric)})}/>
              {" "}{t(engagementMetricNames[metric])}
            </label>)}
          </fieldset>)}
        </div>
        <ol className={styles.metricOrder} aria-label={t("Selected metrics in display order")}>
          {config.metrics.map((metric,index)=><li key={metric} draggable onDragStart={event=>{event.dataTransfer.setData("text/plain",metric);setDragMetric(metric);}}
            onDragEnd={()=>setDragMetric(undefined)} onDragOver={event=>{if(dragMetric)event.preventDefault();}}
            onDrop={event=>{event.preventDefault();if(dragMetric)moveMetric(dragMetric,index);setDragMetric(undefined);}}>
            <span>{t(engagementMetricNames[metric])}</span>
            <button type="button" className="secondary small" disabled={index===0} aria-label={t("Move {metric} up").replace("{metric}",t(engagementMetricNames[metric]))} onClick={()=>moveMetric(metric,index-1)}>↑</button>{" "}
            <button type="button" className="secondary small" disabled={index===config.metrics.length-1} aria-label={t("Move {metric} down").replace("{metric}",t(engagementMetricNames[metric]))} onClick={()=>moveMetric(metric,index+1)}>↓</button>
          </li>)}
        </ol>
        <div className={styles.formFooter}><button type="button" className="primary" onClick={()=>setMetricOpen(false)}>{t("Done")}</button></div>
      </div>
    </Modal>}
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
          <option value="now">{t("Immediately")}</option><option value="once">{t("Once")}</option><option value="daily">{t("Daily")}</option>
          <option value="weekly">{t("Weekly")}</option><option value="monthly">{t("Monthly")}</option>
        </select></FormField>
        {frequency === "once" && <FormField label={`Date and time in ${timeZone}`}><input required type="datetime-local" value={onceAt} onChange={event=>setOnceAt(event.target.value)}/></FormField>}
        {["daily","weekly","monthly"].includes(frequency) && <FormField label={`Send time in ${timeZone}`}><input type="time" required value={time} onChange={event=>setTime(event.target.value)}/></FormField>}
        {frequency === "weekly" && <fieldset><legend>{t("Send on")}</legend>{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((day,index)=>
          <label key={day}><input type="checkbox" checked={weekdays.includes(index)} onChange={event=>setWeekdays(
            event.target.checked ? [...weekdays,index] : weekdays.filter(value=>value!==index))}/>{t(day)} </label>)}</fieldset>}
        {frequency === "monthly" && <FormField label="Day of month"><input type="number" min={1} max={31} value={monthDay} onChange={event=>setMonthDay(Number(event.target.value))}/></FormField>}
        <FormField label="Completed days to include"><input type="number" min={1} max={90} value={lookbackDays} onChange={event=>setLookbackDays(Number(event.target.value))}/></FormField>
        <div><button type="submit" className="primary" disabled={busy}>{t(busy ? "Scheduling…" : "Schedule email")}</button></div>
      </form>
    </Modal>}
  </WorkspacePage>;
}
