"use client";

// Dedicated workspaces replacing the generic resource placeholder pages, plus
// global chrome (workspace search, notifications, profile, tour). Every control
// here performs real local persistence through /api/resources/[type].

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  Bell, Check, ChevronDown, Copy, Eye, FileCode2, Image as ImageIcon, Plus, Search, Sparkles, Tag, Trash2, X, Zap,
} from "lucide-react";
import { emailTemplates, liquidTokens } from "@/lib/email-editor-model";
import { useUiText } from "./ui-locale";
import { formatDate, formatNumber, translate, type Locale } from "@/lib/i18n";
import styles from "./module-workspaces.module.css";
import TagManagement from "./tag-management";
import TagPicker from "./tag-picker";
import SegmentTagsList from "./segment-tags-list";
import { FilterCatalog } from "./campaign-audience";
import TaggedReceiptFilter from "./tagged-receipt-filter";
import { subscribeTagChanges } from "@/lib/tag-client";
import { hasTaggedReceiptFilters, segmentAudienceSnapshot, type SegmentAudienceFilter } from "@/lib/segment-tag-audience";
import type { AudienceStatistics, CampaignFormCapabilities } from "@/lib/campaign-audience-model";

const className = (...values: (string | false | undefined)[]) => values.filter(Boolean).join(" ");
export const field = (label: string, control: ReactNode) => <label className={styles.field}><span>{label}</span>{control}</label>;

export type ResourceRow = { id: string; name: string; status: string; description: string; updatedAt: string; data: Record<string, unknown> };

export function useResourceList(type: string) {
  const [rows, setRows] = useState<ResourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    const response = await fetch(`/api/resources/${type}`);
    if (response.ok) setRows(((await response.json()).data ?? []) as ResourceRow[]);
    setLoading(false);
  }, [type]);
  useEffect(() => { void reload(); }, [reload]);
  const create = async (payload: { name: string; description?: string; data?: Record<string, unknown>; status?: string }) => {
    const response = await fetch(`/api/resources/${type}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (!response.ok) return null;
    await reload();
    return (await response.json()) as ResourceRow;
  };
  const update = async (id: string, payload: Record<string, unknown>) => {
    const response = await fetch(`/api/resources/${type}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...payload }) });
    if (!response.ok) return null;
    await reload();
    return (await response.json()) as ResourceRow;
  };
  const remove = async (id: string) => {
    const response = await fetch(`/api/resources/${type}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await reload();
    return response.ok;
  };
  return { rows, loading, reload, create, update, remove };
}

function WorkspaceHeading({ title, subtitle, actions }: { title: string; subtitle: string; actions?: ReactNode }) {
  const t = useUiText();
  return <div className="page-heading"><div><div className="title-line"><h1>{t(title)}</h1><span className="access-pill">{t("Limited access")}</span></div><p>{t(subtitle)}</p></div>{actions && <div className="heading-actions">{actions}</div>}</div>;
}

function ResourceCard({ row, onEdit, onDelete }: { row: ResourceRow; onEdit?: () => void; onDelete?: () => void }) {
  return <article className="resource-card"><div className="resource-avatar">{row.name[0]?.toUpperCase()}</div>
    <div style={{ minWidth: 0 }}><b>{row.name}</b><p>{row.description || "No description"}</p>
      <small>{row.status} · {formatDate("en", row.updatedAt, { dateStyle: "medium", timeStyle: "short" })}</small></div>
    <div className={styles.mediaActions}>{onEdit && <button onClick={onEdit}>Edit</button>}{onDelete && <button onClick={onDelete}><Trash2 size={13} /></button>}</div>
  </article>;
}

// --- Segments ---------------------------------------------------------------

export type SegmentFilter = SegmentAudienceFilter;
const segmentFields = [
  { value: "country", label: "Country", options: ["US", "GB", "CN", "SG", "DE"] },
  { value: "lifecycle", label: "Lifecycle", options: ["New Users", "All Users", "Recent Purchasers", "Loyal Customers"] },
  { value: "subscribed", label: "Subscribed", options: ["true", "false"] },
  { value: "email", label: "Email contains", options: [] },
];

export function SegmentBuilderForm({ value, onChange, attributeFields = [], tagCapabilities, tagReceipts=false }: { value: SegmentFilter[]; onChange: (filters: SegmentFilter[]) => void; attributeFields?: Array<{ key: string; values: string[] }>;tagCapabilities?:CampaignFormCapabilities|null;tagReceipts?:boolean }) {
  const setRow = (index: number, patch: Partial<SegmentFilter>) => onChange(value.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <div className={styles.rowGrid}>
    {value.map((row, index) => {
      if(row.field.startsWith("receipt_tag_count:")||row.field.startsWith("receipt_tag_last:"))return <div key={index}><TaggedReceiptFilter rule={{...row,id:`segment-rule-${index}`}} tags={tagCapabilities?.tags??[]} change={patch=>{const {id:_,...filter}=patch;setRow(index,filter);}}/><button type="button" className="secondary small" aria-label="Remove tagged receipt filter" onClick={()=>onChange(value.filter((_,i)=>i!==index))}><X size={14}/>Remove filter</button></div>;
      const meta = segmentFields.find(item => item.value === row.field);
      const attributeMeta = attributeFields.find(item => `attr:${item.key}` === row.field);
      return <div className={styles.builderRow} key={index}>
        <select value={row.field} onChange={event => setRow(index, { field: event.target.value, value: "" })}>
          {segmentFields.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          {attributeFields.length > 0 && <optgroup label="Custom attributes">{attributeFields.map(item => <option key={item.key} value={`attr:${item.key}`}>{item.key}</option>)}</optgroup>}
        </select>
        <select value={row.operator} onChange={event => setRow(index, { operator: event.target.value as SegmentFilter["operator"] })}>
          <option value="equals">equals</option><option value="not_equals">not equal to</option><option value="contains">contains</option>
        </select>
        {meta?.options.length
          ? <select value={row.value} onChange={event => setRow(index, { value: event.target.value })}><option value="">Select…</option>{meta.options.map(option => <option key={option} value={option}>{option}</option>)}</select>
          : attributeMeta
            ? <><input value={row.value} onChange={event => setRow(index, { value: event.target.value })} list={`attr-values-${attributeMeta.key}`} placeholder={attributeMeta.values[0] ?? "Value"} /><datalist id={`attr-values-${attributeMeta.key}`}>{attributeMeta.values.map(option => <option key={option} value={option} />)}</datalist></>
            : <input value={row.value} onChange={event => setRow(index, { value: event.target.value })} placeholder={row.field === "email" ? "user@example.com" : "Value"} />}
        <button type="button" className={styles.iconBtn} aria-label="Remove filter" disabled={value.length === 1} onClick={() => onChange(value.filter((_, i) => i !== index))}><X size={14} /></button>
      </div>;
    })}
    <button type="button" className="secondary small" onClick={() => onChange([...value, { field: "country", operator: "equals", value: "US" }])}><Plus size={14} /> Add filter</button>
    {tagReceipts&&<FilterCatalog segments={[]} events={[]} attributes={[]} capabilities={tagCapabilities??null} tagReceiptsOnly select={field=>onChange([...value,{field,operator:"greater_than",value:field.startsWith("receipt_tag_count:")?"0":""}])}/>}
  </div>;
}

export function estimateFromFilters(filters: SegmentFilter[], users: Array<{ country: string; lifecycle: string; subscribed: boolean; reachable: boolean; email: string; attributes?: Record<string, unknown> }>) {
  const matches = users.filter(user => filters.every(({ field, operator, value }) => {
    if (!value) return true;
    const actual = field.startsWith("attr:") ? String(user.attributes?.[field.slice(5)] ?? "")
      : field === "country" ? user.country : field === "lifecycle" ? user.lifecycle : field === "subscribed" ? String(user.subscribed) : user.email;
    if (operator === "equals") return actual.toLowerCase() === value.toLowerCase();
    if (operator === "not_equals") return actual.toLowerCase() !== value.toLowerCase();
    return actual.toLowerCase().includes(value.toLowerCase());
  }));
  return { matching: matches.length, reachable: matches.filter(user => user.reachable).length, total: users.length };
}

function useSyntheticUsers() {
  const [users, setUsers] = useState<Array<{ country: string; lifecycle: string; subscribed: boolean; reachable: boolean; email: string; id: string; firstName: string; attributes: Record<string, unknown> }>>([]);
  useEffect(() => { void fetch("/api/users?limit=1000").then(r => r.json()).then(d => setUsers(d.data ?? [])).catch(() => {}); }, []);
  return users;
}

export function SegmentsWorkspace({ locale, notify, title = translate("en", "Segments"), type = "segments", subtitle }: { locale: Locale; notify: (m: string) => void; title?: string; type?: string; subtitle?: string }) {
  const searchParams = useSearchParams(), workspaceId = searchParams.get("workspace") || searchParams.get("workspaceId") || "local";
  const { rows: resourceRows, reload, remove } = useResourceList(type);
  const rows = type === "segments" ? resourceRows.filter(row => String(row.data.workspaceId ?? "local") === workspaceId) : resourceRows;
  const users = useSyntheticUsers();
  const attributeFields = useMemo(() => {
    const counts = new Map<string, Map<string, number>>();
    for (const user of users) {
      for (const [key, attrValue] of Object.entries(user.attributes ?? {})) {
        if (attrValue == null || typeof attrValue === "object") continue;
        const valueCounts = counts.get(key) ?? new Map<string, number>();
        valueCounts.set(String(attrValue), (valueCounts.get(String(attrValue)) ?? 0) + 1);
        counts.set(key, valueCounts);
      }
    }
    return [...counts.entries()].map(([key, valueCounts]) => ({ key, values: [...valueCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([value]) => value) }));
  }, [users]);
  const [creating, setCreating] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [filters, setFilters] = useState<SegmentFilter[]>([{ field: "country", operator: "equals", value: "US" }]);
  const [tagCapabilities,setTagCapabilities]=useState<CampaignFormCapabilities|null>(null),[tagRevision,setTagRevision]=useState(0);
  const [remoteEstimate,setRemoteEstimate]=useState<{signature:string;result?:AudienceStatistics;error?:string}>({signature:""});
  const tagged=type==="segments"&&hasTaggedReceiptFilters(filters),snapshot=useMemo(()=>segmentAudienceSnapshot(filters,workspaceId),[filters,workspaceId]),previewSignature=JSON.stringify(snapshot);
  const localEstimate = useMemo(() => estimateFromFilters(filters, users), [filters, users]);
  const previewCurrent=remoteEstimate.signature===previewSignature,estimate=tagged?(previewCurrent?remoteEstimate.result:undefined):localEstimate;
  const previewError=tagged&&previewCurrent?remoteEstimate.error:undefined,previewBusy=tagged&&!estimate&&!previewError;
  useEffect(()=>{
    if(type!=="segments")return;
    const controller=new AbortController();let latest=0;
    const load=()=>{const request=++latest;void fetch(`/api/campaigns/form-capabilities?workspaceId=${encodeURIComponent(workspaceId)}`,{signal:controller.signal,cache:"no-store"}).then(async response=>{if(!response.ok)throw new Error("Could not load tag filters.");return response.json();}).then(result=>{if(request===latest&&!controller.signal.aborted)setTagCapabilities(result);}).catch(()=>{});};
    setTagCapabilities(null);load();const unsubscribe=subscribeTagChanges(detail=>{if(detail.workspaceId===workspaceId){load();setTagRevision(value=>value+1);}});
    return()=>{controller.abort();unsubscribe();};
  },[workspaceId,type]);
  useEffect(()=>{
    if(!creating||!tagged)return;
    const controller=new AbortController();setRemoteEstimate({signature:previewSignature});
    const timer=setTimeout(()=>{void fetch("/api/campaigns/audience-preview",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({campaign:snapshot}),signal:controller.signal}).then(async response=>{const result=await response.json();if(!response.ok)throw new Error(result.error??"Could not calculate the Segment audience.");return result;}).then(result=>{if(!controller.signal.aborted)setRemoteEstimate({signature:previewSignature,result});}).catch(cause=>{if(!controller.signal.aborted)setRemoteEstimate({signature:previewSignature,error:cause instanceof Error?cause.message:"Could not calculate the Segment audience."});});},200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[creating,tagged,previewSignature,snapshot,tagRevision]);
  const reset = () => { setCreating(false); setEditId(null); setName(""); setDescription(""); setTags([]); setSaveError(""); setFilters([{ field: "country", operator: "equals", value: "US" }]); };
  useEffect(() => { setCreating(false); setEditId(null); setName(""); setDescription(""); setTags([]); setSaveError(""); setFilters([{ field: "country", operator: "equals", value: "US" }]); }, [workspaceId, type]);
  const beginEdit = (row: ResourceRow) => { setEditId(row.id); setCreating(true); setName(row.name); setDescription(row.description); setTags(Array.isArray(row.data.tags) ? row.data.tags as string[] : []); setFilters((row.data.filters as SegmentFilter[] | undefined) ?? [{ field: "country", operator: "equals", value: "US" }]); };
  const save = async () => {
    if (!name.trim()) return;
    const payload = { name: name.trim(), description, ...(type === "segments" && !editId ? { status: "Active" } : {}), data: { ...rows.find(row => row.id === editId)?.data, filters, tags, ...(type === "segments" ? { workspaceId } : {}) } };
    setSaving(true); setSaveError("");
    try {
    const response = await fetch(`/api/resources/${type}`, { method: editId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, ...(editId ? { id: editId, expectedUpdatedAt: rows.find(row => row.id === editId)?.updatedAt } : {}) }) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error);
    await reload();
    notify(editId ? "Segment updated." : "Segment created and available in campaign targeting.");
    reset();
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Unable to save Segment."); } finally { setSaving(false); }
  };
  return <section className="page-content module-workspace">
    <WorkspaceHeading title={title} subtitle={subtitle ?? "Find and reach the right audience with segments. Group users based on their behaviors, preferences, or past actions to send messages that truly matter to them."} actions={<button className="primary" onClick={() => { reset(); setCreating(true); }}><Plus size={16} /> {type === "segments" ? "Create Segment" : "Create segment"}</button>} />
    {creating && <div className={styles.card}>
      <div className={styles.cardHead}><h3>{editId ? "Edit segment" : "Create segment"}</h3><button className={styles.iconBtn} onClick={reset} aria-label="Close builder"><X size={15} /></button></div>
      <div className={styles.grid2}>
        {field("Segment name", <input value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Active US purchasers" autoFocus />)}
        {field("Description", <input value={description} onChange={event => setDescription(event.target.value)} placeholder="Who is this segment for?" />)}
      </div>
      {type === "segments" && <TagPicker value={tags} onChange={setTags} locale={locale} context="assignment" resourceType="segments" workspaceId={workspaceId}/>}
      {saveError && <p role="alert">{saveError}</p>}
      <div><h3 style={{ marginBottom: 10 }}>Filters</h3><SegmentBuilderForm value={filters} onChange={setFilters} attributeFields={attributeFields} tagReceipts={type==="segments"} tagCapabilities={tagCapabilities}/></div>
      {previewBusy&&<p role="status">Calculating audience…</p>}{previewError&&<p role="alert">{previewError}</p>}
      <div className={styles.grid3}>
        <div className={styles.stat}><b>{estimate?formatNumber(locale, estimate.matching):"—"}</b><small>Matching users</small></div>
        <div className={styles.stat}><b>{estimate?formatNumber(locale, estimate.reachable):"—"}</b><small>Reachable users</small></div>
        <div className={styles.stat}><b>{estimate?`${estimate.total?Math.round(estimate.matching/estimate.total*100):0}%`:"—"}</b><small>Of workspace</small></div>
      </div>
      <div className={styles.toolbar}><button className="primary" disabled={saving || !name.trim() || previewBusy || Boolean(previewError)} onClick={() => void save()}><Check size={15} /> {editId ? "Save changes" : "Create segment"}</button><button className="secondary" onClick={reset}>Cancel</button></div>
    </div>}
    {type === "segments" ? <SegmentTagsList rows={rows} locale={locale} workspaceId={workspaceId} reload={reload} edit={beginEdit} notify={notify}/> : <div className="resource-cards">
      {rows.length ? rows.map(row => <ResourceCard key={row.id} row={row} onEdit={() => beginEdit(row)} onDelete={() => { void remove(row.id).then(() => notify("Segment archived.")); }} />)
        : !creating && <div className={styles.empty}>No custom segments yet. Create one — it will appear in the campaign targeting dropdown alongside the sample segments.</div>}
    </div>}
  </section>;
}

export function SegmentExtensionsWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  return <SegmentsWorkspace locale={locale} notify={notify} title="Segment Extensions" type="segment-extensions" subtitle="Build a one-time filtered extension of your audience using the same filter engine as Segments." />;
}

export function SuppressionListsWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const { rows, create, remove } = useResourceList("suppression-lists");
  const [entry, setEntry] = useState("");
  const [reason, setReason] = useState("Manual suppression");
  const add = async () => {
    if (!entry.trim()) return;
    await create({ name: entry.trim(), description: reason, data: { kind: entry.includes("@") ? "email" : "domain" } });
    setEntry(""); notify("Entry added to the suppression list.");
  };
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Suppression Lists" subtitle="Blocklist individual emails or whole domains. Suppressed addresses are excluded from simulated sends." />
    <div className={styles.card}>
      <div className={styles.grid3}>
        {field("Email or domain", <input value={entry} onChange={event => setEntry(event.target.value)} placeholder="user@example.com or @spam-domain.com" onKeyDown={event => event.key === "Enter" && void add()} />)}
        {field("Reason", <select value={reason} onChange={event => setReason(event.target.value)}><option>Manual suppression</option><option>Hard bounce</option><option>Spam complaint</option><option>Legal requirement</option></select>)}
        <div style={{ alignSelf: "end" }}><button className="primary" disabled={!entry.trim()} onClick={() => void add()}><Plus size={15} /> Add entry</button></div>
      </div>
    </div>
    <div className={styles.card}>{rows.length ? <table className={styles.table}><thead><tr><th>Entry</th><th>Kind</th><th>Reason</th><th>Added</th><th /></tr></thead><tbody>
      {rows.map(row => <tr key={row.id}><td className={styles.mono}>{row.name}</td><td><span className={className(styles.chip, styles.plain)}>{String(row.data.kind ?? "email")}</span></td><td>{row.description}</td><td>{formatDate(locale, row.updatedAt, { dateStyle: "medium" })}</td><td><button className={styles.iconBtn} aria-label="Remove entry" onClick={() => { void remove(row.id).then(() => notify("Entry removed.")); }}><Trash2 size={13} /></button></td></tr>)}
    </tbody></table> : <div className={styles.empty}>No suppressed addresses. Add an email or domain above.</div>}</div>
  </section>;
}

export function ImportUsersWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const importParams=useSearchParams(),workspaceId=importParams.get("workspace")||importParams.get("workspaceId")||"local";
  const [importError,setImportError]=useState("");
  const { rows, create } = useResourceList("import-users");
  const [csv, setCsv] = useState("id,email,first_name,country\nuser_9001,ada@example.com,Ada,US\nuser_9002,ben@example.com,Ben,GB");
  const [preview, setPreview] = useState<string[][] | null>(null);
  const parsed = useMemo(() => csv.trim().split("\n").map(line => line.split(",").map(cell => cell.trim())), [csv]);
  const showPreview = () => setPreview(parsed);
  const runImport = async () => {
    const [header, ...body] = parsed;
    const rowObjects = body.map(row => Object.fromEntries(header.map((key, i) => [key, row[i] ?? ""])));
    let result: { imported?: number; skipped?: number; userIds?:string[] } = {};
    setImportError("");
    try {
      const response = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: rowObjects }) });
      result=await response.json();if(!response.ok)throw new Error((result as {error?:string}).error??"Import failed.");
    } catch (error) {setImportError(error instanceof Error?error.message:"Import failed.");return;}
    await create({ name: `Import ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })} (${body.length} users)`, description: `Columns: ${header.join(", ")}`, data: { workspaceId, userIds:result.userIds??[], completed:true, header, count: body.length, rows: body, imported: result.imported ?? 0, skipped: result.skipped ?? 0 } });
    setPreview(null);
    notify(result.imported !== undefined ? `Imported ${result.imported} new users (${result.skipped ?? 0} existing IDs skipped) — visible in Search Users and audience estimates.` : `Recorded ${body.length} user rows, but the user store was unavailable.`);
  };
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Import Users" subtitle="Paste or upload a CSV of user rows. The import is recorded in local SQLite with a row-level preview." />
    <div className={styles.card}>
      {importError&&<p role="alert">{importError}</p>}
      {field("CSV content", <textarea value={csv} onChange={event => setCsv(event.target.value)} rows={6} className={styles.mono} />)}
      <div className={styles.toolbar}>
        <label className={styles.uploadBox} style={{ padding: "10px 18px", minHeight: 0 }}>Upload CSV<input type="file" accept=".csv,text/csv" hidden onChange={async event => { const file = event.target.files?.[0]; if (file) setCsv(await file.text()); }} /></label>
        <button className="secondary" onClick={showPreview}>Validate & preview</button>
        <button className="primary" onClick={() => void runImport()}><Zap size={15} /> Run import ({Math.max(0, parsed.length - 1)} rows)</button>
      </div>
      {preview && <table className={styles.table}><thead><tr>{parsed[0].map(cell => <th key={cell}>{cell}</th>)}</tr></thead><tbody>{parsed.slice(1, 6).map((row, index) => <tr key={index}>{row.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody></table>}
    </div>
    <div className={styles.card}>{rows.length ? <table className={styles.table}><thead><tr><th>Import</th><th>Rows</th><th>Recorded</th></tr></thead><tbody>
      {rows.map(row => <tr key={row.id}><td>{row.name}</td><td>{String(row.data.count ?? "—")}</td><td>{formatDate(locale, row.updatedAt, { dateStyle: "medium", timeStyle: "short" })}</td></tr>)}
    </tbody></table> : <div className={styles.empty}>No imports recorded yet.</div>}</div>
  </section>;
}

export function LocationsWorkspace({ locale }: { locale: Locale }) {
  const users = useSyntheticUsers();
  const [query, setQuery] = useState("");
  const byCountry = useMemo(() => {
    const map = new Map<string, { total: number; reachable: number }>();
    for (const user of users) {
      const entry = map.get(user.country) ?? { total: 0, reachable: 0 };
      entry.total += 1; entry.reachable += user.reachable ? 1 : 0;
      map.set(user.country, entry);
    }
    return [...map.entries()].map(([country, counts]) => ({ country, ...counts })).sort((a, b) => b.total - a.total);
  }, [users]);
  const visible = byCountry.filter(row => row.country.toLowerCase().includes(query.toLowerCase()));
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Locations" subtitle="Reachability by country, aggregated from the synthetic user workspace." />
    <div className={styles.card}>
      <div className={styles.toolbar}>{field("Search country", <input value={query} onChange={event => setQuery(event.target.value)} placeholder="US, GB, CN…" />)}</div>
      <table className={styles.table}><thead><tr><th>Country</th><th>Users</th><th>Reachable</th><th>Reachable share</th></tr></thead><tbody>
        {visible.map(row => { const share = row.total ? Math.round(row.reachable / row.total * 100) : 0; return <tr key={row.country}><td><b>{row.country}</b></td><td>{formatNumber(locale, row.total)}</td><td>{formatNumber(locale, row.reachable)}</td><td style={{ minWidth: 180 }}><div className={styles.meter}><i style={{ width: `${share}%` }} /></div><small>{share}%</small></td></tr>; })}
        {!visible.length && <tr><td colSpan={4}>{users.length ? "No countries match this search." : "Loading users…"}</td></tr>}
      </tbody></table>
    </div>
  </section>;
}

// --- Content domain ----------------------------------------------------------

export function MediaLibraryWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const { rows, create, remove } = useResourceList("media");
  const [name, setName] = useState("");
  const upload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 400 * 1024) { notify("Image is larger than 400KB — pick a smaller file for the local demo."); return; }
    const dataUrl = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(file); });
    await create({ name: name.trim() || file.name, description: `${file.type} · ${(file.size / 1024).toFixed(0)}KB`, data: { src: dataUrl, kind: "image" } });
    setName(""); notify("Image uploaded to the media library.");
  };
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Media Library" subtitle="Upload images once and reuse them in the email drag-and-drop editor." actions={<button className="primary" onClick={() => document.getElementById("media-upload-input")?.click()}><Plus size={16} /> Upload image</button>} />
    <input id="media-upload-input" type="file" accept="image/*" hidden onChange={event => void upload(event.target.files)} />
    <div className={styles.card}>
      {field("Display name (optional)", <input value={name} onChange={event => setName(event.target.value)} placeholder="Defaults to the file name" />)}
      <label className={styles.uploadBox} htmlFor="media-upload-input"><ImageIcon size={22} /> Drop or choose an image (PNG/JPG, max 400KB)</label>
      {rows.length ? <div className={styles.mediaGrid}>{rows.map(row => <div className={styles.mediaCard} key={row.id}>
        <div className={styles.mediaThumb}>{typeof row.data.src === "string" ? <img src={row.data.src} alt={row.name} /> : <ImageIcon size={22} />}</div>
        <b>{row.name}</b><small>{row.description}</small>
        <div className={styles.mediaActions}>
          <button onClick={() => { void navigator.clipboard?.writeText(String(row.data.src ?? "")); notify("Image URL copied."); }}><Copy size={12} /> Copy URL</button>
          <button onClick={() => { void remove(row.id).then(() => notify("Image deleted.")); }}><Trash2 size={12} /> Delete</button>
        </div>
      </div>)}</div> : <div className={styles.empty}>The library is empty. Upload an image — it becomes selectable inside the email editor's media picker.</div>}
    </div>
  </section>;
}

export function ContentBlocksWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const { rows, create, remove } = useResourceList("content-blocks");
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const save = async () => {
    if (!name.trim()) return;
    await create({ name: name.trim(), description: "Reusable Liquid block", data: { content } });
    setName(""); setContent(""); notify("Content block saved.");
  };
  const insert = (token: string) => setContent(current => `${current}${current && !/\s$/.test(current) ? " " : ""}${token}`);
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Content Blocks" subtitle="Reusable Liquid snippets referenced by {% renderblock 'name' %} in any message." />
    <div className={styles.card}>
      <div className={styles.grid2}>
        {field("Block name", <input value={name} onChange={event => setName(event.target.value)} placeholder="email_footer" />)}
        <div style={{ alignSelf: "end" }}>
          <div className={styles.toolbar}>{liquidTokens.slice(0, 4).map(token => <button key={token.label} className="secondary small" onClick={() => insert(token.value)}>{token.label}</button>)}</div>
        </div>
      </div>
      {field("Liquid content", <textarea value={content} onChange={event => setContent(event.target.value)} placeholder="<p>Unsubscribe any time. {{${email}}}</p>" />)}
      <div className={styles.toolbar}><button className="primary" disabled={!name.trim()} onClick={() => void save()}><Check size={15} /> Save block</button><span className={styles.spacer} /><small className={styles.mono}>{`{% renderblock '${name || "block_name"}' %}`}</small></div>
    </div>
    <div className="resource-cards">
      {rows.length ? rows.map(row => <ResourceCard key={row.id} row={row} onDelete={() => { void remove(row.id).then(() => notify("Content block deleted.")); }} />)
        : <div className={styles.empty}>No content blocks yet.</div>}
    </div>
  </section>;
}

export function PromotionCodesWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const { rows, create, remove } = useResourceList("promotion-codes");
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("PROMO");
  const [count, setCount] = useState(10);
  const [openId, setOpenId] = useState<string | null>(null);
  const generate = async () => {
    if (!name.trim()) return;
    const codes = Array.from({ length: Math.min(200, Math.max(1, count)) }, () => `${prefix.toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`);
    await create({ name: name.trim(), description: `${codes.length} codes · ${prefix.toUpperCase()}-XXXXXX`, data: { codes } });
    setName(""); notify(`${codes.length} promotion codes generated.`);
  };
  const openRow = rows.find(row => row.id === openId);
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Promotion Codes" subtitle="Generate and track single-use promotion code lists for use with {% promotion_code %}." />
    <div className={styles.card}>
      <div className={styles.grid3}>
        {field("Code list name", <input value={name} onChange={event => setName(event.target.value)} placeholder="September 2026 codes" />)}
        {field("Prefix", <input value={prefix} onChange={event => setPrefix(event.target.value)} />)}
        {field("How many codes", <input type="number" min={1} max={200} value={count} onChange={event => setCount(Number(event.target.value) || 10)} />)}
      </div>
      <div><button className="primary" disabled={!name.trim()} onClick={() => void generate()}><Zap size={15} /> Generate codes</button></div>
    </div>
    <div className={styles.card}>
      {rows.length ? <table className={styles.table}><thead><tr><th>Code list</th><th>Codes</th><th>Created</th><th /></tr></thead><tbody>
        {rows.map(row => <tr key={row.id}>
          <td>{row.name}</td><td><span className={styles.chip}>{Array.isArray(row.data.codes) ? row.data.codes.length : 0}</span></td>
          <td>{formatDate(locale, row.updatedAt, { dateStyle: "medium" })}</td>
          <td style={{ display: "flex", gap: 6 }}><button className="secondary small" onClick={() => setOpenId(openId === row.id ? null : row.id)}><Eye size={13} /> {openId === row.id ? "Hide" : "View"}</button><button className={styles.iconBtn} onClick={() => { void remove(row.id).then(() => notify("Code list deleted.")); }}><Trash2 size={13} /></button></td>
        </tr>)}
      </tbody></table> : <div className={styles.empty}>No code lists yet.</div>}
      {openRow && Array.isArray(openRow.data.codes) && <div className={styles.codeBox}>{(openRow.data.codes as string[]).join("\n")}</div>}
    </div>
  </section>;
}

export function BrandGuidelinesWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const { rows, create, update } = useResourceList("brand-guidelines");
  const existing = rows[0];
  const [font, setFont] = useState<string>(() => String(existing?.data.font ?? "Helvetica, Arial, sans-serif"));
  const [linkColor, setLinkColor] = useState<string>(() => String(existing?.data.linkColor ?? "#6736d8"));
  const [textColor, setTextColor] = useState<string>(() => String(existing?.data.textColor ?? "#4c5058"));
  const [logoUrl, setLogoUrl] = useState<string>(() => String(existing?.data.logoUrl ?? ""));
  useEffect(() => {
    if (!existing) return;
    setFont(String(existing.data.font ?? font)); setLinkColor(String(existing.data.linkColor ?? linkColor)); setTextColor(String(existing.data.textColor ?? textColor)); setLogoUrl(String(existing.data.logoUrl ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing?.id]);
  const save = async () => {
    const data = { font, linkColor, textColor, logoUrl };
    if (existing) await update(existing.id, { data }); else await create({ name: "Workspace brand guidelines", description: "Default typography and colors for new emails", data });
    notify("Brand guidelines saved. New emails default to this style.");
  };
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Brand Guidelines" subtitle="Workspace defaults applied to new emails created in the drag-and-drop editor." />
    <div className={styles.card}>
      <div className={styles.grid2}>
        {field("Default font", <select value={font} onChange={event => setFont(event.target.value)}><option value="Helvetica, Arial, sans-serif">Helvetica</option><option value="Georgia, 'Times New Roman', serif">Georgia</option><option value="'Courier New', monospace">Courier New</option><option value="Tahoma, Verdana, sans-serif">Tahoma</option></select>)}
        {field("Logo URL", <input value={logoUrl} onChange={event => setLogoUrl(event.target.value)} placeholder="https://…" />)}
        {field("Link color", <input type="color" value={linkColor} onChange={event => setLinkColor(event.target.value)} style={{ height: 38 }} />)}
        {field("Text color", <input type="color" value={textColor} onChange={event => setTextColor(event.target.value)} style={{ height: 38 }} />)}
      </div>
      <div><button className="primary" onClick={() => void save()}><Check size={15} /> Save guidelines</button></div>
    </div>
  </section>;
}

// --- Data domain ---------------------------------------------------------------

export function CustomAttributesWorkspace({ locale }: { locale: Locale }) {
  const users = useSyntheticUsers();
  const [query, setQuery] = useState("");
  const schema = useMemo(() => {
    const map = new Map<string, { count: number; types: Set<string>; samples: Set<string> }>();
    for (const user of users) {
      for (const [key, value] of Object.entries(user.attributes ?? {})) {
        if (value == null) continue;
        const entry = map.get(key) ?? { count: 0, types: new Set<string>(), samples: new Set<string>() };
        entry.count += 1;
        entry.types.add(typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string");
        if (entry.samples.size < 4) entry.samples.add(String(value));
        map.set(key, entry);
      }
    }
    return [...map.entries()].map(([key, meta]) => ({ key, coverage: users.length ? Math.round(meta.count / users.length * 100) : 0, type: [...meta.types].join("/"), samples: [...meta.samples].join(", ") })).sort((a, b) => b.coverage - a.coverage);
  }, [users]);
  const visible = schema.filter(row => row.key.toLowerCase().includes(query.toLowerCase()));
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Custom Attributes" subtitle="Live attribute schema aggregated from the synthetic user workspace — these fields are selectable in segment filters." />
    <div className={styles.card}>
      <div className={styles.toolbar}>{field("Search attribute", <input value={query} onChange={event => setQuery(event.target.value)} placeholder="plan, language…" />)}</div>
      <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Attribute</th><th>Type</th><th>Coverage</th><th>Sample values</th></tr></thead><tbody>
        {visible.map(row => <tr key={row.key}><td><b>{row.key}</b></td><td><span className={className(styles.chip, styles.plain)}>{row.type}</span></td><td>{row.coverage}%</td><td className={styles.mono}>{row.samples}</td></tr>)}
        {!visible.length && <tr><td colSpan={4}>{users.length ? "No attributes match." : "Loading users…"}</td></tr>}
      </tbody></table></div>
    </div>
  </section>;
}

export function CustomEventsWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const [events, setEvents] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(false);
  const loadEvents = () => {
    setLoading(true);
    void fetch("/api/activity").then(r => r.json()).then(d => { setEvents(d.data ?? []); }).catch(() => notify("Unable to load the event stream.")).finally(() => setLoading(false));
  };
  useEffect(loadEvents, []);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const event of events) map.set(String(event.event_type), (map.get(String(event.event_type)) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [events]);
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Custom Events" subtitle="Event distribution recorded by local campaign and Canvas executions." actions={<button className="primary" disabled={loading} onClick={loadEvents}><Zap size={15} /> {loading ? "Refreshing…" : "Refresh"}</button>} />
    <div className={styles.card}>
      <div className={styles.grid3}>{counts.map(([type, count]) => <div className={styles.stat} key={type}><b>{formatNumber(locale, count)}</b><small>{type}</small></div>)}</div>
      <table className={styles.table}><thead><tr><th>Event</th><th>Campaign</th><th>User</th><th>Time</th></tr></thead><tbody>
        {events.slice(0, 12).map((event, index) => <tr key={String(event.id ?? index)}><td><span className={styles.chip}>{String(event.event_type)}</span></td><td>{String(event.campaign_name ?? "—")}</td><td className={styles.mono}>{String(event.user_id)}</td><td>{formatDate(locale, String(event.created_at), { dateStyle: "short", timeStyle: "short" })}</td></tr>)}
      </tbody></table>
    </div>
  </section>;
}

// --- Analytics domain ----------------------------------------------------------

const reportMetrics = ["Delivered", "Opened", "Clicked", "Suppressed", "Unreachable"] as const;
type ReportMetric = (typeof reportMetrics)[number];
type Overview = { delivered: number; opened: number; clicked: number; suppressed: number; unreachable: number; series: { date: string; delivered: number }[] };
type ActivityEvent = { id: string; event_type: string; channel: string; campaign_name: string; user_id: string; created_at: string };

export function QueryBuilderWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const [eventType, setEventType] = useState("all");
  const [channel, setChannel] = useState("all");
  const [campaign, setCampaign] = useState("");
  const [limit, setLimit] = useState(50);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ActivityEvent[] | null>(null);
  const { rows, create } = useResourceList("query-builder");
  const [queryName, setQueryName] = useState("");
  const run = async () => {
    setRunning(true);
    try {
      const response = await fetch("/api/activity?limit=10000");
      const payload = await response.json();
      const events = (payload.data ?? []) as ActivityEvent[];
      setResult(events.filter(event => (eventType === "all" || event.event_type === eventType) && (channel === "all" || event.channel === channel) && (!campaign || (event.campaign_name ?? "").toLowerCase().includes(campaign.toLowerCase()))).slice(0, limit));
    } finally { setRunning(false); }
  };
  const saveQuery = async () => {
    if (!queryName.trim()) return;
    await create({ name: queryName.trim(), description: `${eventType} · ${channel}${campaign ? ` · contains "${campaign}"` : ""}`, data: { eventType, channel, campaign, limit } });
    setQueryName(""); notify("Query saved.");
  };
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="Query Builder" subtitle="Filter the local message event stream without writing SQL. Saved queries can be re-run." />
    <div className={styles.card}>
      <div className={styles.grid2}>
        {field("Event type", <select value={eventType} onChange={event => setEventType(event.target.value)}><option value="all">All events</option><option value="delivered">Delivered</option><option value="opened">Opened</option><option value="clicked">Clicked</option><option value="failed">Failed</option><option value="test">Test</option><option value="suppressed">Suppressed</option></select>)}
        {field("Channel", <select value={channel} onChange={event => setChannel(event.target.value)}><option value="all">All channels</option><option value="email">Email</option><option value="push">Push</option><option value="iam">In-app message</option><option value="webhook">Webhook</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option></select>)}
        {field("Campaign contains", <input value={campaign} onChange={event => setCampaign(event.target.value)} placeholder="e.g. Newsletter" />)}
        {field("Row limit", <input type="number" min={10} max={500} value={limit} onChange={event => setLimit(Number(event.target.value) || 50)} />)}
      </div>
      <div className={styles.toolbar}>
        <button className="primary" onClick={() => void run()} disabled={running}>{running ? "Running…" : "Run query"}</button>
        <button className="secondary" disabled={!queryName.trim()} onClick={() => void saveQuery()}>Save query</button>
        {field("Query name", <input value={queryName} onChange={event => setQueryName(event.target.value)} placeholder="Name this query" />)}
      </div>
      {result && <table className={styles.table}><thead><tr><th>Event</th><th>Campaign</th><th>Channel</th><th>User</th><th>Time</th></tr></thead><tbody>
        {result.map(event => <tr key={event.id}><td><span className={styles.chip}>{event.event_type}</span></td><td>{event.campaign_name}</td><td>{event.channel}</td><td className={styles.mono}>{event.user_id}</td><td>{formatDate(locale, event.created_at, { dateStyle: "short", timeStyle: "short" })}</td></tr>)}
        {!result.length && <tr><td colSpan={5}>No events match this query.</td></tr>}
      </tbody></table>}
    </div>
    {rows.length ? <div className={styles.card}><h3>Saved queries</h3><table className={styles.table}><tbody>{rows.map(row => <tr key={row.id}><td>{row.name}</td><td>{row.description}</td><td><button className="secondary small" onClick={() => { setEventType(String(row.data.eventType ?? "all")); setChannel(String(row.data.channel ?? "all")); setCampaign(String(row.data.campaign ?? "")); setLimit(Number(row.data.limit ?? 50)); notify("Query loaded — press Run."); }}>Load</button></td></tr>)}</tbody></table></div> : null}
  </section>;
}

// --- Settings domain -----------------------------------------------------------

const algorithms = { restKey: () => `rest_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`, sdkKey: () => `sdk_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}` };

export function ApisIdentifiersWorkspace({ locale, notify }: { locale: Locale; notify: (m: string) => void }) {
  const { rows, create, update } = useResourceList("apis-and-identifiers");
  const record = rows[0];
  const restKey = String(record?.data.restKey ?? "");
  const sdkKey = String(record?.data.sdkKey ?? "");
  const generate = async () => {
    const data = { restKey: algorithms.restKey(), sdkKey: algorithms.sdkKey() };
    if (record) await update(record.id, { data }); else await create({ name: "Workspace API identifiers", description: "REST and SDK keys for the local demo", data });
    notify("API keys generated. Copy them from this page.");
  };
  const copy = (value: string, label: string) => { void navigator.clipboard?.writeText(value); notify(`${label} copied.`); };
  return <section className="page-content module-workspace">
    <WorkspaceHeading title="APIs and Identifiers" subtitle="Generate the credentials external integrations would use when calling this workspace." actions={<button className="primary" onClick={() => void generate()}><Zap size={15} /> {restKey ? "Regenerate keys" : "Generate keys"}</button>} />
    <div className={styles.card}>
      <h3>REST API key</h3>
      {restKey ? <div className={styles.toolbar}><code className={styles.mono}>{restKey}</code><button className="secondary small" onClick={() => copy(restKey, "REST key")}><Copy size={13} /> Copy</button></div> : <div className={styles.empty}>No REST key yet. Generate one to enable simulated API calls.</div>}
      <h3 style={{ marginTop: 12 }}>SDK endpoint & key</h3>
      {sdkKey ? <div className={styles.toolbar}><code className={styles.mono}>{typeof window !== "undefined" ? window.location.origin : ""}/api/sdk&nbsp;·&nbsp;{sdkKey}</code><button className="secondary small" onClick={() => copy(`${window.location.origin}/api/sdk ${sdkKey}`, "SDK identifier")}><Copy size={13} /> Copy</button></div> : <div className={styles.empty}>No SDK identifier yet.</div>}
    </div>
    <div className={styles.card}><h3>Rate limits</h3><p>Dashboard simulation caps deliveries at 250,000 per run — same ceiling as a Braze sandbox workspace.</p></div>
  </section>;
}

export { default as FrequencyCappingWorkspace } from "./frequency-capping-workspace";

export function TagManagementWorkspace(props: { locale: Locale; notify: (message: string) => void }) {
  return <TagManagement {...props}/>;
}

// --- Global chrome -------------------------------------------------------------

type SearchItem = { label: string; kind: string; open: () => void };

export function WorkspaceSearch({ locale, open, onClose, openPage, openCampaign }: { locale: Locale; open: boolean; onClose: () => void; openPage: (key: string) => void; openCampaign: (id: string, name: string) => void }) {
  const [query, setQuery] = useState("");
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (open) { setQuery(""); setCursor(0); requestAnimationFrame(() => inputRef.current?.focus()); void fetch("/api/campaigns?limit=1000&status=All&sort=edited").then(r => r.json()).then(d => setCampaigns(d.data ?? [])); } }, [open]);
  const pageItems: SearchItem[] = useMemo(() => [
    { label: "Campaigns", kind: "Page", open: () => openPage("campaigns") },
    { label: "Canvas", kind: "Page", open: () => openPage("canvas") },
    { label: "Segments", kind: "Page", open: () => openPage("segments") },
    { label: "Catalogs", kind: "Page", open: () => openPage("catalogs") },
    { label: "Search Users", kind: "Page", open: () => openPage("search-users") },
    { label: "Message Activity Log", kind: "Page", open: () => openPage("message-activity-log") },
    { label: "Global Control Group", kind: "Page", open: () => openPage("global-control-group") },
    { label: "Report Builder", kind: "Page", open: () => openPage("report-builder") },
  ], [openPage]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pages = pageItems.filter(item => !q || item.label.toLowerCase().includes(q));
    const matches = campaigns.filter(campaign => campaign.name.toLowerCase().includes(q)).slice(0, 6).map(campaign => ({ label: campaign.name, kind: "Campaign", open: () => openCampaign(campaign.id, campaign.name) }));
    return [...matches, ...pages].slice(0, 10);
  }, [query, campaigns, pageItems, openCampaign]);
  if (!open) return null;
  return <div className={styles.searchOverlay} onMouseDown={onClose}>
    <div className={styles.searchPanel} onMouseDown={event => event.stopPropagation()}>
      <div className={styles.searchInput}><Search size={17} /><input ref={inputRef} value={query} onChange={event => { setQuery(event.target.value); setCursor(0); }} onKeyDown={event => {
        if (event.key === "Escape") onClose();
        if (event.key === "ArrowDown") setCursor(c => Math.min(results.length - 1, c + 1));
        if (event.key === "ArrowUp") setCursor(c => Math.max(0, c - 1));
        if (event.key === "Enter") { results[cursor]?.open(); onClose(); }
      }} placeholder={translate(locale, "Search workspace")} /></div>
      <div className={styles.searchResults}>
        {results.map((item, index) => <button key={`${item.kind}-${item.label}`} className={index === cursor ? styles.active : ""} onMouseEnter={() => setCursor(index)} onClick={() => { item.open(); onClose(); }}>{item.label}<span className={styles.kind}>{item.kind}</span></button>)}
        {!results.length && <div style={{ padding: 18, color: "#827d8c", fontSize: 13 }}>No matches.</div>}
      </div>
    </div>
  </div>;
}

export function NotificationsMenu({ locale, open, onClose, openPage }: { locale: Locale; open: boolean; onClose: () => void; openPage: (key: string) => void }) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [lastReadAt, setLastReadAt] = useState<string>("");
  useEffect(() => { setLastReadAt(window.localStorage.getItem("braze:notifications-read") ?? ""); }, []);
  useEffect(() => { if (open) void fetch("/api/activity").then(r => r.json()).then(d => setEvents((d.data ?? []).slice(0, 8))).catch(() => {}); }, [open]);
  if (!open) return null;
  const markAllRead = () => {
    const newest = events[0]?.created_at ? String(events[0].created_at) : new Date().toISOString();
    window.localStorage.setItem("braze:notifications-read", newest);
    setLastReadAt(newest);
  };
  return <div className={styles.menu} role="dialog" aria-label={translate(locale,"Notifications")}>
    <b style={{ padding: "4px 10px", fontSize: 12 }}>{translate(locale,"Recent activity")}</b>
    {events.length ? events.map(event => {
      const unread = !lastReadAt || String(event.created_at) > lastReadAt;
      return <div className={styles.notifItem} key={event.id} style={unread ? { background: "#f3effb" } : undefined}>
        <b>{event.event_type} · {event.channel}{unread ? " ●" : ""}</b><small>{event.campaign_name} · {event.user_id}</small>
      </div>;
    })
      : <div className={styles.notifItem}><small>No recorded activity yet.</small></div>}
    <button onClick={() => { openPage("message-activity-log"); onClose(); }}>View all activity <span className={styles.menuMeta}>→</span></button>
    <button onClick={markAllRead}><Bell size={14} /> Mark all as read</button>
  </div>;
}

export function ProfileMenu({ locale, open, onClose, notify, openPage }: { locale: Locale; open: boolean; onClose: () => void; notify: (m: string) => void; openPage: (key: string) => void }) {
  if (!open) return null;
  return <div className={styles.menu} role="dialog" aria-label={translate(locale,"Account menu")}>
    <b style={{ padding: "6px 10px" }}>Demo – Thinkingai</b>
    <button onClick={() => { openPage("user-management"); onClose(); }}>{translate(locale,"Account settings")}</button>
    <button onClick={() => { openPage("user-management"); onClose(); }}>{translate(locale,"User management")}</button>
    <button onClick={() => { notify("Signed out of the local demo session."); onClose(); }}>{translate(locale,"Sign out")}</button>
  </div>;
}

const tourSteps = [
  { title: "Create a campaign", body: "Use Create campaign to pick from 13 channels. Email opens the full drag-and-drop builder with rows, rich text and Liquid." },
  { title: "Simulate delivery", body: "Launch writes real message events to local SQLite. Preview and Test records a test event, and reports read the same data." },
  { title: "Explore the audience", body: "Segments, Search Users and the Global Control Group all operate on 1,000 synthetic users with live reachability." },
];

export function TourModal({ open, onClose, locale }: { open: boolean; onClose: () => void; locale: Locale }) {
  const [step, setStep] = useState(0);
  if (!open) return null;
  const current = tourSteps[step];
  return <div className={styles.modalLayer} onMouseDown={onClose}>
    <div className={styles.tourCard} onMouseDown={event => event.stopPropagation()}>
      <div className={styles.tourDots}>{tourSteps.map((_, index) => <i key={index} className={index === step ? styles.on : ""} />)}</div>
      <h3 style={{ margin: 0 }}>{current.title}</h3>
      <p style={{ margin: 0, color: "#6b6f78", fontSize: 13.5, lineHeight: 1.6 }}>{current.body}</p>
      <div className={styles.toolbar}>
        <button className="secondary" disabled={step === 0} onClick={() => setStep(step - 1)}>{translate(locale, "Back")}</button>
        <span className={styles.spacer} />
        {step < tourSteps.length - 1
          ? <button className="primary" onClick={() => setStep(step + 1)}>{translate(locale, "Next")}</button>
          : <button className="primary" onClick={onClose}><Sparkles size={14} /> Start exploring</button>}
      </div>
    </div>
  </div>;
}
