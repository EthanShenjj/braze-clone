"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Copy, Eye, Plus, Send, X } from "lucide-react";
import { moduleDefaults, objectValue, validateModule, workspaceModules, type ModuleField } from "@/lib/workspace-modules";
import { Badge, Card, Empty, FormField, Modal, Notice, ResourceTable, Tabs, WorkspacePage, downloadJson, postAction, requestJson, styles, useRows, type WorkspaceRow } from "./workspace-kit";
import { useUiText } from "./ui-locale";
import { confirmDiscard, useUnsavedChanges } from "./workspace-unsaved";
import { publishedLandingData, type LandingQuestion } from "@/lib/landing-page-model";
import { consoleAgentTypes } from "@/lib/agent-console-model";
import { AgentOutputFields } from "./agent-output-fields";
import AgentInspection from "./agent-inspection";
import LandingPageForm from "./landing-page-form";
import { UserEventRecorder } from "./data-workspaces";

type ModuleProps = { page: string; workspaceId?: string; notify: (message: string) => void };
export default function ModuleManager({ page, workspaceId = "local", notify }: ModuleProps) {
  const t = useUiText();
  const config = workspaceModules[page];
  const scoped = [...consoleAgentTypes, "approval-workflow", "feature-flags", "landing-pages", "surveys", "banners", "banner-placements", "cloud-data-ingestion", "currents", "data-sharing"].includes(page);
  const store = useRows(page, scoped ? workspaceId : undefined);
  const [inspecting,setInspecting]=useState<WorkspaceRow>();
  const [editing, setEditing] = useState<WorkspaceRow | "new" | null>(null); const [duplicate, setDuplicate] = useState<WorkspaceRow | null>(null);
  const [actionResult, setActionResult] = useState<unknown>(); const [actionTitle, setActionTitle] = useState(""); const [actionError, setActionError] = useState(""); const [busy, setBusy] = useState("");
  const [history, setHistory] = useState(false); const [surveySource, setSurveySource] = useState("Landing Pages"); const [tab, setTab] = useState(page === "technology-partners" ? "Partner Directory" : "Manage");
  const [provider, setProvider] = useState("");
  const surveyLibrary = useSurveyLibrary(page === "surveys" ? workspaceId : undefined);
  const [responseFilter, setResponseFilter] = useState<{ surveyId: string; ownerId?: string; stepId?: string } | null>(null);
  if (!config) return <Notice error>This workspace is not configured.</Notice>;
  const action = async (row: WorkspaceRow, operation: string) => {
    setBusy(row.id); setActionError("");
    try {
      if (operation === "archive") { await store.save({ status: config.statuses?.includes("Archived") ? "Archived" : config.statuses?.includes("Paused") ? "Paused" : config.statuses?.[0], data: { ...row.data, ...(page === "feature-flags" ? { enabled: false } : {}) } }, row); notify(`${config.singular} updated.`); }
      else if (operation === "toggle") {
        const enabled = row.data.enabled !== true;
        await store.save({ status: enabled ? "Active" : "Inactive", data: { ...row.data, enabled } }, row);
        notify(enabled ? "Feature flag enabled." : "Feature flag disabled.");
      } else {
        const module = ["canvas-step-agents", "data-agents", "catalog-agents", "ai-decisioning"].includes(page) ? "agents" : page;
        const result = await postAction(module, { action: operation, id: row.id, expectedUpdatedAt: row.updatedAt, ...(scoped ? { workspaceId } : {}), ...(module === "agents" ? { prompt: String(row.data.objective) } : {}) });
        await store.reload();
        if (operation === "publish") notify("Landing page published.");
        else if (operation === "export") { downloadJson(row.name, result); notify("Export downloaded and recorded in Exports Log."); }
        else { setActionTitle(`${row.name} · ${operation}`); setActionResult(result); }
      }
    } catch (e) { setActionError(e instanceof Error ? e.message : "Action failed."); } finally { setBusy(""); }
  };
  const showSurveyResponses = (surveyId: string, ownerId?: string, stepId?: string) => {
    setResponseFilter({ surveyId, ownerId, stepId });
    setHistory(true);
    void surveyLibrary.reload();
  };
  const rowActions = (row: WorkspaceRow) => <>
    <button className="secondary small" disabled={Boolean(busy)} onClick={() => setEditing(row)}>{t("Edit")}</button>
    {page === "surveys" && <button className="secondary small" onClick={() => showSurveyResponses(row.id)}>View responses</button>}
    {page === "feature-flags" && row.status !== "Archived" && <button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "toggle")}>{row.data.enabled ? "Disable" : "Enable"}</button>}
    {page === "landing-pages" && <><button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "publish")}>{t("Publish")}</button>{row.status === "Published" && typeof publishedLandingData(row)?.slug === "string" && <a href={`/pages/${encodeURIComponent(String(publishedLandingData(row)?.slug))}`} target="_blank" rel="noreferrer">View page</a>}</>}
    {page === "cloud-data-ingestion" && <><button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "validate")}>{t("Validate")}</button><button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "sync")}>Sync now</button></>}
    {page === "data-transformation" && <><button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "preview")}>Test</button><button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "apply")}>Apply payload</button></>}
    {page === "technology-partners" && <button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "check")}>Check configuration</button>}
    {["currents", "data-sharing"].includes(page) && <button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "export")}>Export events</button>}
    {consoleAgentTypes.includes(page) && <button className="secondary small" onClick={() => setInspecting(row)}>{t("Test and history")}</button>}
    {page === "ai-decisioning" && <button className="secondary small" disabled={Boolean(busy)} onClick={() => void action(row, "run")}>{t("Run agent")}</button>}
    <button className="secondary small" aria-label={`Duplicate ${row.name}`} onClick={() => { setDuplicate(row); setEditing("new"); }}><Copy size={13}/></button>
    {config.statuses && <button className="secondary small" disabled={Boolean(busy) || ["Archived", "Paused"].includes(row.status)} onClick={() => void action(row, "archive")}>{config.statuses.includes("Archived") ? "Archive" : "Pause"}</button>}
  </>;
  return <WorkspacePage title={config.title} description={config.description} actions={<>{["cloud-data-ingestion", "data-transformation", "surveys"].includes(page) && <button className="secondary" onClick={() => { setResponseFilter(null); if (!history && page === "surveys") void surveyLibrary.reload(); setHistory(!history); }}>{history ? "Back to list" : page === "surveys" ? "Responses" : "Sync history"}</button>}{!config.singleton && <button className="primary" onClick={() => { setDuplicate(null); setEditing("new"); }}><Plus size={15}/> {t(page === "user-management" ? "Add new user" : `Create ${config.singular}`)}</button>}</>}>
    {actionError && <Notice error>{actionError}</Notice>}
    {page === "surveys" && !history && <Tabs values={["Landing Pages", "Campaigns", "Canvas"]} value={surveySource} onChange={setSurveySource}/>}
    {page === "technology-partners" && <Tabs values={["Partner Directory", "Integrations"]} value={tab} onChange={setTab}/>}
    {page === "technology-partners" && tab === "Partner Directory" ? <PartnerDirectory onConfigure={name => { setProvider(name); setEditing("new"); }}/>
      : page === "surveys" && (history || surveySource !== "Landing Pages") ? <SurveyLibrary data={surveyLibrary.data} loading={surveyLibrary.loading} error={surveyLibrary.error} responses={history} source={surveySource} workspaceId={workspaceId} responseFilter={responseFilter} clearResponseFilter={() => setResponseFilter(null)} showSurveyResponses={showSurveyResponses}/>
      : history ? <ModuleRunHistory page={page} workspaceId={scoped ? workspaceId : undefined}/>
      : config.singleton ? store.loading ? <Empty>Loading settings…</Empty> : store.error ? <Notice error>{store.error}</Notice> : <Card><ModuleEditor key={store.rows[0]?.updatedAt ?? "initial"} page={page} workspaceId={workspaceId} existing={store.rows[0]} save={store.save} onClose={() => {}} onSaved={() => notify(`${config.title} saved.`)} embedded/></Card>
      : <ResourceTable name={config.title.toLowerCase()} rows={store.rows} columns={config.columns.map(key => ({ key, ...(page === "surveys" && key === "responses" ? { render: (row: WorkspaceRow) => surveyLibrary.data.landingResponses[row.id] ?? 0 } : {}), label: config.fields.find(f => f.key === key)?.label ?? ({ lastSync: "Last sync", publishedAt: "Published at", responses: "Responses", lastRun: "Last run", apiIdentifier: "API identifier", lastExport: "Last export" } as Record<string, string>)[key] ?? key }))} loading={store.loading} error={store.error} onReload={() => { void store.reload(); if (page === "surveys") void surveyLibrary.reload(); }} onOpen={setEditing} actions={rowActions}/>}
    {page === "feature-flags" && <FlagEligibility workspaceId={workspaceId}/>}
    {page === "products" && <UserEventRecorder product/>}
    {page === "push-settings" && <CredentialStatus/>}
    {page === "technology-partners" && <Notice>Credentials are read from the configured server environment. Configuration checks report credential availability; delivery must be verified with the selected provider.</Notice>}
    {page === "cloud-data-ingestion" && <Notice>Use this section to sync pasted source rows. Configure scheduled warehouse runs in Snowflake integrations.</Notice>}
    {page === "user-management" && <Notice>These dashboard user and permission records are stored in this workspace. Sign-in and invitations require an identity provider; saving a user does not send an invitation email.</Notice>}
    {editing && <Modal title={`${editing === "new" ? "Create" : "Edit"} ${config.singular}`} onClose={() => { setEditing(null); setProvider(""); }}><ModuleEditor page={page} workspaceId={workspaceId} existing={editing === "new" ? undefined : editing} duplicate={duplicate ?? undefined} initialProvider={provider} save={store.save} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setProvider(""); notify(`${config.singular} saved.`); }}/></Modal>}
    {inspecting && <Modal title={inspecting.name} onClose={() => setInspecting(undefined)}>
      <AgentInspection agent={inspecting} workspaceId={workspaceId} onChange={() => void store.reload()}/>
    </Modal>}
    {actionResult !== undefined && <Modal title={actionTitle} onClose={() => setActionResult(undefined)}><pre className={styles.code}>{JSON.stringify(actionResult, null, 2)}</pre><button className="secondary" onClick={() => downloadJson(actionTitle, actionResult)}>Download result</button></Modal>}
  </WorkspacePage>;
}

function ModuleEditor({ page, workspaceId, existing, duplicate, initialProvider, save, onSaved, onClose, embedded = false }: { page: string; workspaceId: string; existing?: WorkspaceRow; duplicate?: WorkspaceRow; initialProvider?: string; save: (payload: Partial<WorkspaceRow>, existing?: WorkspaceRow) => Promise<WorkspaceRow>; onSaved: () => void; onClose: () => void; embedded?: boolean }) {
  const config = workspaceModules[page]; const source = existing ?? duplicate;
  const options = useRows(page === "landing-pages" ? "surveys" : page === "banners" ? "banner-placements" : null, workspaceId);
  const [name, setName] = useState(existing?.name ?? (duplicate ? `${duplicate.name} copy` : config.singleton ? config.title : ""));
  const [description, setDescription] = useState(source?.description ?? ""); const [status, setStatus] = useState(duplicate && page === "landing-pages" ? "Draft" : source?.status ?? config.statuses?.[0] ?? "Active");
  const initial = { ...moduleDefaults(page), ...source?.data, ...(initialProvider ? { provider: initialProvider } : {}) };
  const [data, setData] = useState<Record<string, unknown>>(() => Object.fromEntries(Object.entries(initial).map(([key, v]) => [key, config.fields.find(f => f.key === key)?.kind === "json" ? JSON.stringify(v, null, 2) : v])));
  const baseline = JSON.stringify({ name, description, status, data });
  const [savedBaseline] = useState(baseline); const dirty = JSON.stringify({ name, description, status, data }) !== savedBaseline;
  useUnsavedChanges(dirty);
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false); const [tab, setTab] = useState("Configure");
  const patch = (key: string, value: unknown) => setData(current => ({ ...current, [key]: value }));
  const submit = async () => {
    setError(""); setSaving(true);
    try {
      const parsed: Record<string, unknown> = { ...source?.data, ...data };
      for (const f of config.fields) if (f.kind === "json") { try { parsed[f.key] = JSON.parse(String(data[f.key] || "null")); } catch { throw new Error(`${f.label} must be valid JSON.`); } }
      if(page==="canvas-step-agents" && (!Array.isArray(parsed.allowedActions) || parsed.allowedActions.some(v=>typeof v!=="string" || !v.trim()))) throw new Error("Enter a JSON array of action names.");
      if (page === "banner-placements") parsed.placementName = parsed.placementId;
      if (page === "app-settings" && !parsed.apiIdentifier) parsed.apiIdentifier = crypto.randomUUID();
      if (page === "landing-pages" && !existing) { delete parsed.published; delete parsed.publishedAt; }
      const payload = { name: name.trim(), description, status: page === "feature-flags" ? parsed.enabled ? "Active" : status === "Archived" ? "Archived" : "Inactive" : status, data: parsed };
      validateModule(page, payload, existing);
      await save(payload, existing); onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save."); } finally { setSaving(false); }
  };
  const custom = new Set(page==="canvas-step-agents"?["allowedActions","fallbackOutput"]:page === "feature-flags" ? ["rules", "properties"] : page === "surveys" ? ["questions"] : page === "landing-pages" ? ["surveyId"] : page === "banners" ? ["placement"] : []);
  const preview = tab === "Preview";
  const selectedSurvey = page === "landing-pages" ? options.rows.find(row => row.id === data.surveyId) : undefined;
  return <>
    {["landing-pages", "banners"].includes(page) && <Tabs values={["Configure", "Preview"]} value={tab} onChange={setTab}/>}
    {preview && (page === "landing-pages" ? <Card title={String(data.title || "Landing page preview")}>
      <LandingPreviewContent html={String(data.html ?? "")}/>
      <LandingPageForm key={String(data.surveyId ?? "")} collectEmail={Boolean(data.collectEmail)} buttonLabel={String(data.buttonLabel || "Submit")} questions={(selectedSurvey?.data.questions ?? []) as LandingQuestion[]} previewMessage={String(data.successMessage || selectedSurvey?.data.successMessage || "Thank you.")}/>
    </Card> : <BannerPreview data={data}/>)}
    <form className={styles.form} onSubmit={e => { e.preventDefault(); void submit(); }}>
      {error && <Notice error>{error}</Notice>}
      <div hidden={preview}><div className={styles.form}>
      {!config.singleton && <div className={styles.grid}><FormField label="Name *"><input autoFocus required maxLength={200} value={name} onChange={e => setName(e.target.value)}/></FormField>{config.statuses && <FormField label="Status"><select value={status} onChange={e => setStatus(e.target.value)}>{config.statuses.filter(s => page !== "landing-pages" || s !== "Published" || existing?.status === "Published").map(s => <option key={s}>{s}</option>)}</select></FormField>}</div>}
      {!config.singleton && <FormField label="Description"><input value={description} onChange={e => setDescription(e.target.value)}/></FormField>}
      <div className={styles.grid}>{config.fields.filter(f => !custom.has(f.key)).map(f => <div key={f.key} className={["textarea", "json"].includes(f.kind ?? "") ? styles.full : ""}><ModuleInput field={f} value={data[f.key]} disabled={Boolean(existing && f.immutable)} onChange={v => patch(f.key, v)}/></div>)}</div>
      {page==="canvas-step-agents" && <AgentOutputFields data={data} patch={patch}/>}
      {page === "feature-flags" && <><FeatureRules value={String(data.rules ?? "[]")} onChange={v => patch("rules", v)}/><ModuleInput field={config.fields.find(f => f.key === "properties")!} value={data.properties} onChange={v => patch("properties", v)}/></>}
      {page === "surveys" && <QuestionBuilder value={String(data.questions ?? "[]")} onChange={v => patch("questions", v)}/>}
      {page === "landing-pages" && <FormField label="Survey (optional)"><select value={String(data.surveyId ?? "")} onChange={event => patch("surveyId", event.target.value)}><option value="">No survey</option>{options.rows.filter(row => row.status === "Active" || row.id === data.surveyId).map(row => <option key={row.id} value={row.id}>{row.name}{row.status !== "Active" ? ` (${row.status})` : ""}</option>)}{Boolean(data.surveyId) && !selectedSurvey && <option value={String(data.surveyId)}>Unavailable survey</option>}</select></FormField>}
      {page === "banners" && <><ModuleInput field={config.fields.find(field => field.key === "placement")!} value={data.placement} onChange={value => patch("placement", value)}/>{options.rows.some(row => row.status === "Active") && <FormField label="Registered placements"><select value={String(data.placement ?? "")} onChange={event => patch("placement", event.target.value)}><option value="">Choose a registered placement</option>{options.rows.filter(row => row.status === "Active").map(row => <option key={row.id} value={String(row.data.placementId)}>{row.name}</option>)}</select></FormField>}</>}
      {options.error && <Notice error>{options.error}</Notice>}
      </div></div>
    <footer className={styles.formFooter}>{!embedded && <button type="button" className="secondary" onClick={() => { if (!dirty || confirmDiscard()) onClose(); }}>Cancel</button>}{preview ? <button key="configure" type="button" className="secondary" onClick={event => { event.preventDefault(); setTab("Configure"); }}>Back to configure</button> : <button key="save" type="submit" className="primary" disabled={saving}>{saving ? "Saving…" : embedded ? "Save changes" : existing ? "Save changes" : `Create ${config.singular}`}</button>}</footer>
  </form></>;
}
function ModuleInput({ field, value, onChange, disabled }: { field: ModuleField; value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  const { label, key, kind, help, required, min, max } = field;
  if (kind === "boolean") return <div className={styles.field}><span>{label}</span><label className={styles.checkRow}><input aria-label={label} type="checkbox" checked={Boolean(value)} onChange={e => onChange(e.target.checked)}/>{value ? "Enabled" : "Disabled"}</label>{help && <small>{help}</small>}</div>;
  return <FormField label={`${label}${required ? " *" : ""}`} help={help}>{kind === "select" ? <select aria-label={label} value={String(value ?? "")} onChange={e => onChange(e.target.value)}>{field.options?.map(o => <option key={o}>{o}</option>)}</select> : kind === "json" || kind === "textarea" ? <textarea aria-label={label} className={kind === "json" ? styles.code : ""} rows={kind === "json" ? 6 : 5} value={String(value ?? "")} onChange={e => onChange(e.target.value)} required={required}/> : <input aria-label={label} disabled={disabled} required={required} min={min} max={max} type={kind === "number" ? "number" : kind === "email" ? "email" : kind === "url" ? "url" : "text"} value={String(value ?? "")} onChange={e => onChange(kind === "number" ? e.target.value === "" ? "" : Number(e.target.value) : e.target.value)}/>}</FormField>;
}
type FeatureRule = { id: string; rollout: number; filters: Array<{ field: string; operator: string; value: string }> };
function FeatureRules({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  let rules: FeatureRule[] = []; try { rules = JSON.parse(value); } catch {}
  const set = (next: FeatureRule[]) => onChange(JSON.stringify(next));
  const patch = (index: number, patch: Partial<FeatureRule>) => set(rules.map((r, i) => i === index ? { ...r, ...patch } : r));
  const move = (i: number, delta: number) => { const next = [...rules]; [next[i], next[i + delta]] = [next[i + delta], next[i]]; set(next); };
  return <Card title="Rollout rules" actions={<button type="button" className="secondary" onClick={() => set([...rules, { id: `rule_${crypto.randomUUID().slice(0, 8)}`, rollout: 0, filters: [{ field: "country", operator: "equals", value: "US" }] }])}><Plus size={14}/> Add rule</button>}><div className={styles.form}>{rules.map((rule, i) => <div className={styles.rule} key={rule.id}><div className={styles.ruleHeader}><span>Rule {i + 1}</span><div className={styles.buttonRow}><button type="button" className="secondary small" aria-label={`Move rule ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={13}/></button><button type="button" className="secondary small" aria-label={`Move rule ${i + 1} down`} disabled={i === rules.length - 1} onClick={() => move(i, 1)}><ArrowDown size={13}/></button><button type="button" className="secondary small" aria-label={`Remove rule ${i + 1}`} onClick={() => set(rules.filter((_, j) => i !== j))}><X size={14}/></button></div></div>{rule.filters.map((f, fi) => <div className={styles.grid3} key={fi}><FormField label="User field"><select value={f.field} onChange={e => patch(i, { filters: rule.filters.map((r, index) => fi === index ? { ...r, field: e.target.value } : r) })}><option value="country">Country</option><option value="lifecycle">Lifecycle</option><option value="language">Language</option></select></FormField><FormField label="Operator"><select value={f.operator} onChange={e => patch(i, { filters: rule.filters.map((r, index) => fi === index ? { ...r, operator: e.target.value } : r) })}><option value="equals">equals</option><option value="not_equals">does not equal</option><option value="contains">contains</option></select></FormField><FormField label="Value"><input value={f.value} onChange={e => patch(i, { filters: rule.filters.map((r, index) => fi === index ? { ...r, value: e.target.value } : r) })}/></FormField><button type="button" className="secondary small" aria-label={`Remove filter ${fi + 1} from rule ${i + 1}`} onClick={() => patch(i, { filters: rule.filters.filter((_, index) => index !== fi) })}><X size={14}/> Remove filter</button></div>)}{rule.filters.length === 0 && <p className={styles.subtle}>This rule applies to all users who reach it.</p>}<FormField label="Rollout traffic (%)"><input type="number" min={0} max={100} value={rule.rollout} onChange={e => patch(i, { rollout: Number(e.target.value) })}/></FormField><button type="button" className="secondary small" onClick={() => patch(i, { filters: [...rule.filters, { field: "country", operator: "equals", value: "" }] })}>Add filter</button></div>)}{!rules.length && <p className={styles.subtle}>No audience rules. The Everyone else rollout applies to all users.</p>}</div></Card>;
}
type Question = LandingQuestion;
function QuestionBuilder({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  let questions: Question[] = []; try { questions = JSON.parse(value); } catch {}
  const set = (next: Question[]) => onChange(JSON.stringify(next));
  const patch = (i: number, updates: Partial<Question>) => set(questions.map((q, index) => i === index ? { ...q, ...updates } : q));
  return <Card title="Survey questions" actions={<button type="button" className="secondary" onClick={() => set([...questions, { id: `question_${crypto.randomUUID().slice(0, 8)}`, label: "", type: "text", required: true }])}><Plus size={14}/> Add question</button>}><div className={styles.form}>{questions.map((q, i) => <div className={styles.question} key={i}><div className={styles.statusLine}><b>Question {i + 1}</b><button type="button" className="icon-button" aria-label={`Remove question ${i + 1}`} onClick={() => set(questions.filter((_, index) => i !== index))}><X size={15}/></button></div><div className={styles.grid}><FormField label="Question"><input required value={q.label} onChange={e => patch(i, { label: e.target.value })}/></FormField><FormField label="Answer type"><select value={q.type} onChange={e => patch(i, { type: e.target.value, options: ["Option 1", "Option 2"] })}><option value="text">Short text</option><option value="rating">Rating (1–5)</option><option value="single_choice">Single choice</option><option value="multiple_choice">Multiple choice</option></select></FormField></div><FormField label="Attribute ID"><input value={q.id} onChange={e => patch(i, { id: e.target.value })}/></FormField>{q.type.includes("choice") && <FormField label="Options (one per line)"><textarea value={(q.options ?? []).join("\n")} onChange={e => patch(i, { options: e.target.value.split("\n") })}/></FormField>}<label className={styles.checkRow}><input type="checkbox" checked={q.required} onChange={e => patch(i, { required: e.target.checked })}/>Required</label></div>)}</div></Card>;
}
function FlagEligibility({ workspaceId }: { workspaceId: string }) {
  const [users, setUsers] = useState<Array<{ id: string; email: string }>>([]); const [user, setUser] = useState(""); const [result, setResult] = useState<Array<{ id: string; name: string; enabled: boolean; matchedRule: string; rollout: number }>>([]); const [error, setError] = useState("");
  useEffect(() => { void requestJson<{ data: typeof users }>(`/api/users?${new URLSearchParams({ workspaceId, limit: "1000" })}`).then(r => setUsers(r.data)).catch(e => setError(e.message)); }, []);
  return <Card title="Check user eligibility"><div className={styles.toolbar}><select aria-label="Preview user" value={user} onChange={e => setUser(e.target.value)}><option value="">Select a user</option>{users.map(u => <option key={u.id} value={u.id}>{u.email} ({u.id})</option>)}</select><button className="secondary" disabled={!user} onClick={() => { setError(""); void requestJson<{ data: typeof result }>(`/api/workspace/flag-evaluation?${new URLSearchParams({ userId: user, workspaceId })}`).then(r => setResult(r.data)).catch(e => setError(e.message)); }}><Eye size={15}/> Evaluate</button></div>{error && <Notice error>{error}</Notice>}{result.map(r => <div className={styles.checkRow} key={r.id}><strong>{r.name}</strong><Badge>{r.enabled ? "Enabled" : "Disabled"}</Badge><span>{r.matchedRule} · {r.rollout}% rollout</span></div>)}</Card>;
}
function CredentialStatus() {
  const [data, setData] = useState<Record<string, boolean>>({});
  useEffect(() => { void requestJson<{ credentials: typeof data }>("/api/workspace/diagnostics").then(r => setData(r.credentials)); }, []);
  return <Card title="Server credentials"><div className={styles.grid3}>{[["apns", "APNs"], ["fcm", "FCM"], ["webPush", "Web Push"]].map(([key, title]) => <div className={styles.metric} key={key}><span>{title}</span><Badge>{data[key] ? "Credential available" : "Credential missing"}</Badge></div>)}</div><p className={styles.subtle}>Set APNS_KEY, FCM_SERVICE_ACCOUNT or WEB_PUSH_PRIVATE_KEY on the server. Availability does not confirm delivery.</p></Card>;
}
function BannerPreview({ data }: { data: Record<string, unknown> }) {
  const [dismissed, setDismissed] = useState(false);
  return <Card title="Banner preview">
    <p><Badge>{String(data.placement || "No placement selected")}</Badge></p>
    {dismissed ? <button className="secondary" type="button" onClick={() => setDismissed(false)}>Reset preview</button> : <div className={styles.bannerPreview}>
      {typeof data.imageUrl === "string" && /^https?:\/\//i.test(data.imageUrl) && <img src={data.imageUrl} alt=""/>}
      <div><strong>{String(data.title || "Banner title")}</strong><p>{String(data.body || "Banner message")}</p>{typeof data.url === "string" && /^https?:\/\//i.test(data.url) && <a href={data.url} target="_blank" rel="noreferrer">Open banner link</a>}</div>
      <button className="icon-button" aria-label="Dismiss banner preview" type="button" onClick={() => setDismissed(true)}><X size={18}/></button>
    </div>}
  </Card>;
}

function LandingPreviewContent({ html }: { html: string }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void postAction<{ html: string }>("landing-pages", { action: "preview", html })
      .then(response => { if (active) setPreview(response.html); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [html]);
  if (error) return <Notice error>{error}</Notice>;
  if (preview === null) return <Empty>Preparing page preview…</Empty>;
  return <iframe title="Landing page preview" className={styles.preview} sandbox="" srcDoc={preview}/>;
}

type SurveyData = { entries: WorkspaceRow[]; responses: WorkspaceRow[]; landingResponses: Record<string, number> };
type SurveyFilter = { surveyId: string; ownerId?: string; stepId?: string };

function useSurveyLibrary(workspaceId?: string) {
  const [data, setData] = useState<SurveyData>({ entries: [], responses: [], landingResponses: {} });
  const [loading, setLoading] = useState(Boolean(workspaceId));
  const [error, setError] = useState("");
  const reload = async (signal?: AbortSignal) => {
    if (!workspaceId) return;
    setLoading(true); setError("");
    try {
      const result = await requestJson<SurveyData>(`/api/workspace/survey-library?${new URLSearchParams({ workspaceId })}`, { signal });
      if (!signal?.aborted) setData(result);
    } catch (error) {
      if (!signal?.aborted) setError(error instanceof Error ? error.message : "Unable to load surveys.");
    } finally { if (!signal?.aborted) setLoading(false); }
  };
  useEffect(() => { const controller = new AbortController(); void reload(controller.signal); return () => controller.abort(); }, [workspaceId]);
  return { data, loading, error, reload };
}

function SurveyLibrary({ data, loading, error, source, responses, workspaceId, responseFilter, clearResponseFilter, showSurveyResponses }: {
  data: SurveyData; loading: boolean; error: string; source: string; responses: boolean; workspaceId: string;
  responseFilter: SurveyFilter | null; clearResponseFilter: () => void;
  showSurveyResponses: (surveyId: string, ownerId?: string, stepId?: string) => void;
}) {
  const [filter, setFilter] = useState("All sources");
  const [selected, setSelected] = useState<WorkspaceRow | null>(null);
  const rows = responses ? data.responses.filter(({ data }) => {
    if (responseFilter) return data.surveyId === responseFilter.surveyId && (responseFilter.ownerId === undefined || (data.canvasId ?? data.campaignId) === responseFilter.ownerId) && (responseFilter.stepId === undefined || data.stepId === responseFilter.stepId);
    return filter === "All sources" || data.source === filter;
  }) : data.entries.filter(row => row.data.source === (source === "Campaigns" ? "Campaign" : "Canvas"));
  const owner = selected?.data.ownerId ?? selected?.data.canvasId ?? selected?.data.campaignId;
  const path = selected?.data.source === "Canvas" ? "canvas" : "campaigns";
  const answer = selected?.data.answers ?? selected?.data.score;
  const labels = objectValue(selected?.data.questionLabels);
  const showAnswers = Array.isArray(answer) ? answer.map(String).join(", ") : typeof answer === "number" ? String(answer) : undefined;

  return <>
    {responses && <div className={styles.toolbar}>
      {responseFilter ? <button type="button" className="secondary" onClick={clearResponseFilter}>Show all surveys</button> : <select aria-label="Survey source" value={filter} onChange={event => setFilter(event.target.value)}>{["All sources", "Landing Page", "Campaign", "Canvas"].map(label => <option key={label}>{label}</option>)}</select>}
    </div>}
    <ResourceTable rows={rows} columns={responses ? [{ key: "source", label: "Source" }, { key: "userId", label: "User" }] : [{ key: "responses", label: "Responses" }]} name={responses ? "responses" : "surveys"} loading={loading} error={error} onOpen={setSelected} actions={responses ? undefined : row => <button className="secondary small" onClick={() => showSurveyResponses(String(row.data.surveyId), String(row.data.ownerId), typeof row.data.stepId === "string" ? row.data.stepId : undefined)}>View responses</button>}/>
    {selected && <Modal title={selected.name} onClose={() => setSelected(null)}>
      {!responses && <p>{selected.description}</p>}
      {responses && (showAnswers !== undefined ? <p>{showAnswers}</p> : <dl className={styles.eventDetails}>{Object.entries(objectValue(answer)).map(([id, value]) => <div key={id}><dt>{String(labels[id] ?? id)}</dt><dd>{Array.isArray(value) ? value.join(", ") : String(value ?? "—")}</dd></div>)}</dl>)}
      {typeof owner === "string" && <a href={`/engagement/${path}/${encodeURIComponent(owner)}?${new URLSearchParams({ workspace: workspaceId })}`}>Open {selected.data.source === "Canvas" ? "Canvas" : "campaign"}</a>}
      {typeof selected.data.pageSlug === "string" && <a href={`/pages/${encodeURIComponent(selected.data.pageSlug)}`} target="_blank" rel="noreferrer">View published page</a>}
    </Modal>}
  </>;
}

function ModuleRunHistory({ page, workspaceId }: { page: string; workspaceId?: string }) {
  const { rows, loading, error } = useRows(page === "data-transformation" ? "transformation-runs" : "ingestion-runs", workspaceId);
  const [selected, setSelected] = useState<WorkspaceRow | null>(null);
  return <><ResourceTable rows={rows} columns={[{ key: "integrationId", label: "Source", render: row => String(row.data.integrationId ?? row.data.transformationId ?? "—") }]} name="runs" loading={loading} error={error} onOpen={setSelected}/>{selected && <Modal title={selected.name} onClose={() => setSelected(null)}><pre className={styles.code}>{JSON.stringify(selected.data, null, 2)}</pre></Modal>}</>;
}
function PartnerDirectory({ onConfigure }: { onConfigure: (name: string) => void }) {
  const [q, setQ] = useState(""); const [category, setCategory] = useState("All");
  const partners = [{ name: "AWS SES", category: "Email delivery", description: "Region-based email delivery with IAM credentials." }, { name: "SendGrid", category: "Email delivery", description: "Send email with a scoped API key and a verified sender." }, { name: "Infobip", category: "Email delivery", description: "Email API with an account-specific Base URL." }, { name: "Snowflake", category: "Data and analytics", description: "Warehouse ingestion and event data sharing." }, { name: "Segment", category: "Data and analytics", description: "Customer event ingestion and Currents exports." }, { name: "Amplitude", category: "Data and analytics", description: "Product analytics and event data exports." }, { name: "Mixpanel", category: "Data and analytics", description: "Product analytics and event data exports." }, { name: "Google Ads", category: "Audience sync", description: "Audience synchronization configuration." }];
  return <><div className={styles.toolbar}><input className={styles.input} style={{ maxWidth: 400 }} aria-label="Search partners" placeholder="Search partners" value={q} onChange={e => setQ(e.target.value)}/><select aria-label="Partner category" value={category} onChange={e => setCategory(e.target.value)}><option>All</option><option>Email delivery</option><option>Data and analytics</option><option>Audience sync</option></select></div><div className={styles.grid3}>{partners.filter(p => p.name.toLowerCase().includes(q.toLowerCase()) && (category === "All" || p.category === category)).map(p => <article className={styles.linkCard} key={p.name}><Badge>{p.category}</Badge><div className={styles.provider}>{p.name}</div><p>{p.description}</p><button className="secondary" onClick={() => onConfigure(p.name)}>Configure</button></article>)}</div></>;
}
