"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { fixedWebhookHost, matchesWebhookCredentialHost } from "@/lib/webhook-credential-host";
import { Modal, FormField, Notice, requestJson } from "./workspace-kit";
import {LiquidButton} from "./channel-personalization";
import styles from "./webhook-editor.module.css";
import TagSingleSelect from "./tag-single-select";
import type { TestRequest } from "./message-controls";
import { Languages, Plus, Save, Trash2 } from "lucide-react";
import {
  changeWebhookMethod,
  defaultWebhookVariant,
  normalizeWebhookVariants,
  formatWebhookRequestPreview,
  validateWebhookVariant,
  webhookJsonBody,
  webhookPreviewUser,
  type WebhookHeader,
  type WebhookJsonPair,
  type WebhookVariant,
} from "@/lib/webhook-model";

type CampaignLike = { id?: string; body?: string; config?: Record<string, unknown> };
type TemplateRecord = { id: string; name: string; description: string; data?: { variant?: WebhookVariant } };
import { WebhookCredentialHeaders, type HeaderReference } from "./webhook-credential-fields";

type Credential = { id: string; name: string; status: string; data?: { allowedHost?: string; includeSubdomains?: boolean } };
const languages = ["en", "en-GB", "zh-CN", "zh-TW", "ja", "ko", "de", "es", "fr", "hi", "id", "it", "nl", "pl", "pt", "pt-BR", "th", "tr", "vi"];
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

function credentialMatches(credential: Credential, host: string) {
  return matchesWebhookCredentialHost(host, credential.data?.allowedHost ?? "", credential.data?.includeSubdomains);
}

const builtInTemplates: Array<{ name: string; description: string; variant: Partial<WebhookVariant> }> = [
  { name: "Blank webhook", description: "Start from an empty JSON request.", variant: {} },
  { name: "Braze users/track", description: "Post a personalized custom event to Braze.", variant: { url: "https://rest.iad-01.braze.com/users/track", method: "POST", bodyType: "json", body: '{\n  "events": [{\n    "external_id": "{{${user_id} | default: \'unknown\'}}",\n    "name": "webhook_event",\n    "time": "{{${time} | default: \'2026-01-01T00:00:00Z\'}}"\n  }]\n}', headers: [{ id: "header_1", key: "Content-Type", value: "application/json" }, { id: "header_2", key: "Authorization", value: "Bearer YOUR_REST_API_KEY" }] } },
  { name: "Form-encoded request", description: "Send a URL-encoded body.", variant: { bodyType: "text", body: "user={{${user_id} | default: 'unknown'}}&event=campaign_sent", headers: [{ id: "header_1", key: "Content-Type", value: "application/x-www-form-urlencoded" }] } },
];

function field(label: string, child: ReactNode, help?: string) {
  return <label className="field"><span>{label}</span>{child}{help && <small>{help}</small>}</label>;
}

export default function WebhookEditor({ draft, update, openTest, surface="campaign", ownerId=draft.id, nodeId }: { draft: CampaignLike; update: (patch: { body?: string; config?: Record<string, unknown> }) => void; openTest: (request?: TestRequest) => void; surface?:"canvas"|"campaign"|"template"; ownerId?:string; nodeId?:string }) {
  const variants = useMemo(() => normalizeWebhookVariants(draft), [draft]);
  const [selected, setSelected] = useState(0);
  const [locale, setLocale] = useState("en");
  const [templateOpen, setTemplateOpen] = useState(()=>{const values=(draft.config?.channelValues??{}) as Record<string,unknown>;return values.webhookTemplateSelected!==true&&!values.webhookVariants&&!values.url;});
  const [tab,setTab]=useState("Compose"),[credentials,setCredentials]=useState<Credential[]>([]);
  const [access,setAccess]=useState<{configured:boolean;manage:boolean;permissions:string[]}>();
  const [savedTemplates, setSavedTemplates] = useState<TemplateRecord[]>([]);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [binding, setBinding] = useState<{key:string;hostname:string;credentialId:string|null}>();
  const [pendingCredential, setPendingCredential] = useState<string>();
  const [credentialStatus, setCredentialStatus] = useState("");
  const [credentialError, setCredentialError] = useState("");
  const [savingCredential, setSavingCredential] = useState(false);
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [customPreview, setCustomPreview] = useState(JSON.stringify(webhookPreviewUser, null, 2));
  const [capability, setCapability] = useState<{ enabled: boolean; allowedHosts: string[] } | null>(null);
  const variant = variants[Math.min(selected, variants.length - 1)] ?? variants[0];
  const workspaceId=String(draft.config?.workspaceId??"local"),endpointHost=fixedWebhookHost(variant.url),secureHost=fixedWebhookHost(variant.url,true);
  const permission=surface==="canvas"?"edit_canvases":surface==="template"?"edit_webhook_templates":"edit_campaigns";
  const canSelect=Boolean(access?.manage||access?.permissions.includes(permission));
  const canTest=Boolean(access?.permissions.includes(permission)||access&&!access.configured&&!variant.credentialId);
  const readonly=Boolean(!access?.permissions.includes(permission)&&(access?.configured||variant.credentialId));
  const manageSelection=readonly&&canSelect;
  const scope=new URLSearchParams({workspaceId,surface,ownerId:ownerId??"",...(nodeId?{nodeId}:{}),variantId:variant.id});
  const bindingUrl="/api/webhooks/credential-selection?"+scope;
  const activeBinding=binding?.key===bindingUrl?binding:undefined;
  const credentialHost=manageSelection?activeBinding?.hostname??"":secureHost;
  const selectedCredential=manageSelection?pendingCredential??activeBinding?.credentialId??"":variant.credentialId??"";
  const availableCredentials=credentials.filter(credential=>credentialMatches(credential,manageSelection?credentialHost:endpointHost));
  const credentialChoices=[
    {id:"",label:"No credential"},
    ...availableCredentials.map(row=>({id:row.id,label:row.name})),
    ...(selectedCredential&&!availableCredentials.some(row=>row.id===selectedCredential)?[{id:selectedCredential,label:"Credential unavailable"}]:[]),
  ];

  useEffect(()=>{
    const controller=new AbortController();
    setCredentials([]);
    setAccess(undefined);
    const scope=new URLSearchParams({workspaceId,surface});
    void fetch("/api/webhooks/access?"+scope,{signal:controller.signal}).then(response=>response.json()).then(async result=>{
      if(controller.signal.aborted)return;
      setAccess(result);
      if(!result.manage&&!result.permissions?.includes(permission))return;
      const response=await fetch("/api/resources/webhook-credentials?"+scope,{signal:controller.signal});
      if(!response.ok)return;
      const payload=await response.json();
      if(!controller.signal.aborted)setCredentials((payload.data??[]).filter((credential:Credential)=>credential.status==="Active"));
    }).catch(()=>{});
    return()=>controller.abort();
  },[workspaceId,surface,permission]);
  useEffect(()=>{
    if(!manageSelection||!ownerId)return;
    const controller=new AbortController();
    setPendingCredential(undefined);
    setCredentialStatus("");
    setCredentialError("");
    void requestJson<{hostname:string;credentialId:string|null}>(bindingUrl,{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted)setBinding({...result,key:bindingUrl});})
      .catch(error=>{if(!controller.signal.aborted)setCredentialError(error.message);});
    return()=>controller.abort();
  },[bindingUrl,manageSelection,ownerId]);
  useEffect(() => { void fetch("/api/webhooks/capability").then(response => response.json()).then(setCapability).catch(() => {}); }, []);
  useEffect(() => { void fetch("/api/resources/webhook-templates?"+new URLSearchParams({workspaceId,surface})).then(response => response.json()).then(result => setSavedTemplates(result.data ?? [])).catch(() => {}); }, [workspaceId,surface]);

  const persist = (next: WebhookVariant[], nextSelected = selected) => {
    const values = (draft.config?.channelValues ?? {}) as Record<string, unknown>;
    update({ body: next[0]?.body ?? "", config: { ...draft.config, channelValues: { ...values, webhookTemplateSelected:true,webhookVariants: next, method: next[0]?.method, url: next[0]?.url } } });
    setSelected(Math.max(0, Math.min(nextSelected, next.length - 1)));
  };
  const patchVariant = (patch: Partial<WebhookVariant>) => {
    if (readonly || !access) return;
    const current={...variant,...patch},credential=credentials.find(row=>row.id===current.credentialId);
    const host=fixedWebhookHost(current.url);
    if(patch.url!==undefined&&current.credentialId&&(!host||credential&&!credentialMatches(credential,host)))current.credentialId=undefined;
    persist(variants.map((item,index)=>index===selected?current:item));
  };
  const selectCredential=(id:string)=>{
    setCredentialError("");
    setCredentialStatus("");
    if(manageSelection)setPendingCredential(id);
    else patchVariant({credentialId:id||undefined});
  };
  async function saveCredential() {
    if(!activeBinding||pendingCredential===undefined)return;
    setSavingCredential(true);
    setCredentialError("");
    try {
      const result=await requestJson<{hostname:string;credentialId:string|null}>(bindingUrl,{
        method:"PATCH",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({variantId:variant.id,credentialId:pendingCredential||null,previousCredentialId:activeBinding.credentialId}),
      });
      setBinding({...result,key:bindingUrl});
      setPendingCredential(undefined);
      setCredentialStatus("Credential selection saved.");
    }catch(error){setCredentialError(error instanceof Error?error.message:"Could not save the credential selection.");}
    finally{setSavingCredential(false);}
  }
  const credentialPicker=<div className={styles.credentialControls}>
    <span>Credential (Optional)</span>
    <TagSingleSelect searchable label="Credential" value={selectedCredential} options={credentialChoices}
      disabled={!canSelect||manageSelection&&(!activeBinding||savingCredential)}
      change={selectCredential} emptyLabel="No matching credentials"
      action={access?.manage&&credentialHost?{label:"Add credential",select:()=>setCredentialOpen(true)}:undefined}/>
    {access?.manage&&!credentialHost&&(!manageSelection||activeBinding)&&<small>Use a fixed HTTPS URL to create a credential.</small>}
    {manageSelection&&activeBinding&&<button type="button" className="secondary small"
      disabled={savingCredential||pendingCredential===undefined||pendingCredential===(activeBinding.credentialId??"")}
      onClick={()=>void saveCredential()}>{savingCredential?"Saving…":"Save credential selection"}</button>}
    {manageSelection&&credentialError&&<Notice error>{credentialError}</Notice>}
    {manageSelection&&credentialStatus&&<span role="status">{credentialStatus}</span>}
  </div>;
  const addVariant = () => {
    if(variants.length>=8)return;
    const next = { ...defaultWebhookVariant(variant.body), id: `var_${crypto.randomUUID().slice(0, 8)}`, name: `Variant ${variants.length + 1}`, url: variant.url, headers: variant.headers.map(header => ({ ...header, id: crypto.randomUUID() })) };
    persist([...variants, next], variants.length);
  };
  const removeVariant = () => { if (variants.length > 1) persist(variants.filter((_, index) => index !== selected), Math.max(0, selected - 1)); };
  const patchHeader = (id: string, patch: Partial<WebhookHeader>) => patchVariant({ headers: variant.headers.map(header => header.id === id ? { ...header, ...patch } : header) });
  const addHeader = () => patchVariant({ headers: [...variant.headers, { id: crypto.randomUUID(), key: "", value: "" }] });
  const addAuthorization = (scheme: "Bearer" | "Basic") => {
    const existing = variant.headers.find(header => header.key.toLowerCase() === "authorization");
    if (existing) patchHeader(existing.id, { value: `${scheme} ` });
    else patchVariant({ headers: [...variant.headers, { id: crypto.randomUUID(), key: "Authorization", value: `${scheme} ` }] });
  };
  const applyTemplate = (templateVariant: Partial<WebhookVariant>) => {
    const base = defaultWebhookVariant(templateVariant.body ?? "");
    const normalized = normalizeWebhookVariants({ body: templateVariant.body ?? "", config: { channelValues: { webhookVariants: [{ ...base, ...templateVariant }] } } })[0];
    patchVariant({ ...normalized, id: variant.id, name: variant.name, headers: templateVariant.headers ?? normalized.headers });
    setTemplateOpen(false);
  };
  const saveTemplate = async () => {
    if (!templateName.trim()) return;
    const response = await fetch("/api/resources/webhook-templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: templateName.trim(), description: `Reusable ${variant.method} webhook`, status: "Active", data: { variant,workspaceId } }) });
    if (response.ok) { const saved = await response.json(); setSavedTemplates(current => [saved, ...current]); setTemplateName(""); }
    else setCopyStatus((await response.json()).error??"Could not save the Webhook template.");
  };
  const addLocale = () => setLanguagesOpen(true);
  const setTranslation = (key: string, value: string) => patchVariant({ translations: { ...variant.translations, [locale]: { ...(variant.translations[locale] ?? {}), [key]: value } } });
  const setJsonPairs = (pairs: WebhookJsonPair[]) => patchVariant({ jsonPairs: pairs, body: webhookJsonBody(pairs) });
  const patchJsonPair = (id: string, patch: Partial<WebhookJsonPair>) => setJsonPairs(variant.jsonPairs.map(pair => pair.id === id ? { ...pair, ...patch } : pair));
  const insertBodyToken = (token: string) => {
    if (variant.bodyType === "text") { patchVariant({ body: `${variant.body}${variant.body ? "\n" : ""}${token}` }); return; }
    const last = variant.jsonPairs.at(-1);
    if (last) patchJsonPair(last.id, { value: `${last.value}${last.value ? " " : ""}${token}` });
    else setJsonPairs([{ id: crypto.randomUUID(), key: "message", value: token }]);
  };
  const translationKeys = [...new Set([...variant.url.matchAll(/{%\s*translation\s+([\w.-]+)/g), ...variant.body.matchAll(/{%\s*translation\s+([\w.-]+)/g)].map(match => match[1]))];
  let previewContext: Record<string, unknown> = webhookPreviewUser;
  let previewError = "";
  try {
    const parsed: unknown = JSON.parse(customPreview);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error("Enter a JSON object.");
    previewContext = parsed as Record<string, unknown>;
  } catch { previewError = "Enter a valid JSON object for the preview user."; }
  const issues = validateWebhookVariant(variant, previewContext, locale);
  const requestPreview = formatWebhookRequestPreview(variant, previewContext, locale);
  const testRequest = { variantId: variant.id, locale, customUser: previewContext };
  const copyRequest = async () => {
    try { await navigator.clipboard.writeText(requestPreview); setCopyStatus("Copied request."); }
    catch { setCopyStatus("Clipboard unavailable. Select the request to copy it."); }
  };

  return <div className={`webhook-editor ${styles.editor}`}>
    {readonly && <Notice>Read-only access. Sensitive request values are hidden.</Notice>}
    <div className="webhook-toolbar">
      <div className="webhook-variants"><b>Variants</b>{variants.map((item, index) => <button type="button" key={item.id} className={index === selected ? "selected" : ""} disabled={savingCredential} onClick={() => setSelected(index)}>{item.name}</button>)}<button type="button" aria-label="Add webhook variant" disabled={readonly || !access} onClick={addVariant}><Plus size={14}/></button></div>
      <div className="webhook-template-actions"><button type="button" className="secondary small" disabled={readonly || !access} onClick={() => setTemplateOpen(!templateOpen)}>Choose New Template</button><button type="button" className="secondary small" disabled={readonly || !access || variants.length === 1} onClick={removeVariant}><Trash2 size={13}/> Remove</button></div>
    </div>
    {templateOpen && !readonly && Boolean(access) && <section className="webhook-template-picker"><h3>Webhook templates</h3>{builtInTemplates.map(template => <button type="button" key={template.name} onClick={() => applyTemplate(template.variant)}><b>{template.name}</b><small>{template.description}</small></button>)}{savedTemplates.filter(template => template.data?.variant).map(template => <button type="button" key={template.id} onClick={() => applyTemplate(template.data!.variant!)}><b>{template.name}</b><small>{template.description}</small></button>)}</section>}
    {(!templateOpen || readonly)&&<div className={styles.split}><aside className={styles.preview}><h3>Preview</h3><pre>{requestPreview}</pre><button type="button" className="secondary small" disabled={Boolean(previewError)} onClick={() => void copyRequest()}>Copy request</button>{copyStatus && <p role="status">{copyStatus}</p>}<p>Adding a webhook allows you to send data to third-party systems or your own servers.</p></aside><main><nav className={styles.tabs}>{["Compose","Test"].map(name=><button key={name} aria-pressed={tab===name} onClick={()=>setTab(name)}>{name}</button>)}<button type="button" disabled={readonly || !access} onClick={addLocale}>Manage languages</button></nav>{tab==="Compose"&&manageSelection&&credentialPicker}<fieldset disabled={readonly || !access} className={styles.editorFields}>{tab==="Test"?<section><h3>Preview as custom user</h3><textarea aria-label="Webhook preview user JSON" value={customPreview} onChange={event=>{setCustomPreview(event.target.value);setCopyStatus("");}}/>{previewError&&<p role="alert">{previewError}</p>}<p>{capability?.enabled?"Webhook delivery is available for configured destinations.":"Preview this request before sending. Contact your administrator to enable webhook test delivery."}</p><button type="button" className="primary" disabled={!canTest||Boolean(previewError)} onClick={() => openTest(testRequest)}>Test webhook</button></section>:<><h3>Compose Webhook</h3>
    <div className="form-grid">{field("Variant name", <input value={variant.name} onChange={event => patchVariant({ name: event.target.value })}/>)}{field("HTTP method", <select value={variant.method} onChange={event => patchVariant(changeWebhookMethod(variant, event.target.value as WebhookVariant["method"]))}><option>POST</option><option>GET</option><option>PUT</option><option>DELETE</option></select>)}</div>
    <LiquidButton insert={token=>patchVariant({url:variant.url+token})}/>{field("Webhook URL", <input aria-label="Webhook URL" value={variant.url} onChange={event => patchVariant({ url: event.target.value })} placeholder="https://api.example.com/events"/>, "Supports Liquid and translation tags. Only ports 80 and 443 are accepted.")}
    <div className="webhook-language-row"><Languages size={16}/><b>Languages</b>{variant.locales.map(item => <button type="button" className={locale === item ? "selected" : ""} key={item} onClick={() => setLocale(item)}>{item}</button>)}<button type="button" onClick={addLocale}><Plus size={13}/> Add language</button></div>
    {!manageSelection&&credentialPicker}
    <h3>Request headers</h3><div className="webhook-quick-auth"><span>Quick authentication:</span><button type="button" onClick={() => addAuthorization("Bearer")}>Bearer token</button><button type="button" onClick={() => addAuthorization("Basic")}>Basic</button></div>
    <div className="webhook-headers">{variant.headers.map(header => <div key={header.id}><input aria-label="Header name" value={header.key} onChange={event => patchHeader(header.id, { key: event.target.value })} placeholder="Header name"/><input aria-label={`${header.key || "Header"} value`} type={/authorization|token|secret|api[-_]?key/i.test(header.key) ? "password" : "text"} value={header.value} onChange={event => patchHeader(header.id, { value: event.target.value })} placeholder="Value"/><button type="button" aria-label={`Remove ${header.key || "header"}`} onClick={() => patchVariant({ headers: variant.headers.filter(item => item.id !== header.id) })}><Trash2 size={14}/></button></div>)}<button type="button" className="inline-link" onClick={addHeader}><Plus size={14}/> Add header</button></div>
    <div className="webhook-body-title">
      <h3>Request body</h3>
      <div className="segmented">
        <button type="button" disabled={variant.method === "GET"} className={variant.bodyType === "json" ? "selected" : ""} onClick={() => {
          if (variant.bodyType !== "json") patchVariant({ bodyType: "json", body: webhookJsonBody(variant.jsonPairs) });
        }}>JSON key/value</button>
        <button type="button" disabled={variant.method === "GET"} className={variant.bodyType === "text" ? "selected" : ""} onClick={() => patchVariant({ bodyType: "text" })}>Raw text</button>
      </div>
    </div>
    {variant.method === "GET" ? <p>GET requests omit the request body. Your draft body is saved.</p> : <>
      {variant.bodyType === "json" ? <div className="webhook-json-pairs">
        {variant.jsonPairs.map((pair, index) => <div key={pair.id}>
          <input aria-label="JSON key" value={pair.key} onChange={event => patchJsonPair(pair.id, { key: event.target.value })} placeholder="Key"/>
          <div className={styles.jsonValue}>
            <select aria-label={`Value type for ${pair.key || `pair ${index + 1}`}`} value={pair.kind ?? "string"} onChange={event => patchJsonPair(pair.id, { kind: event.target.value as WebhookJsonPair["kind"] })}>
              <option value="string">Text</option><option value="json">JSON</option>
            </select>
            <textarea aria-label={`${pair.key || "JSON"} value`} value={pair.value} onChange={event => patchJsonPair(pair.id, { value: event.target.value })}
              placeholder={pair.kind === "json" ? 'Number, true, null, array or object' : 'Text value'}/>
          </div>
          <button type="button" aria-label={`Remove ${pair.key || "JSON pair"}`} onClick={() => setJsonPairs(variant.jsonPairs.filter(item => item.id !== pair.id))}><Trash2 size={14}/></button>
        </div>)}
        <button type="button" className="inline-link" onClick={() => setJsonPairs([...variant.jsonPairs, { id: crypto.randomUUID(), key: "", value: "", kind: "string" }])}><Plus size={14}/> Add key/value pair</button>
        <pre>{variant.body || "{}"}</pre>
      </div> : <textarea aria-label="Webhook request body" className="webhook-body" value={variant.body} onChange={event => patchVariant({ body: event.target.value })} placeholder="Raw text, XML, or form-encoded content"/>}
      <div className="webhook-personalization"><span>Insert personalization:</span>{[["First name", "{{${first_name} | default: 'there'}}"], ["Email", "{{${email} | default: 'unknown@example.com'}}"], ["External ID", "{{${user_id} | default: 'unknown'}}"], ["Translation", "{% translation greeting %}Hello{% endtranslation %}"]].map(([label, token]) => <button type="button" key={label} onClick={() => insertBodyToken(token)}>{label}</button>)}</div>
    </>}
    {translationKeys.length > 0 && <section className="webhook-translations"><h3>Translations · {locale}</h3>{translationKeys.map(key => <div key={key}>{field(key, <input value={variant.translations[locale]?.[key] ?? ""} onChange={event => setTranslation(key, event.target.value)} placeholder="Use source text"/>)}</div>)}</section>}
    {issues.length > 0 && <div className="review-issues" role="alert"><b>Complete before launch</b>{issues.map(issue => <p key={issue}>{issue}</p>)}</div>}

    <div className="webhook-footer-actions"><div><input aria-label="Webhook template name" value={templateName} onChange={event => setTemplateName(event.target.value)} placeholder="Template name"/><button type="button" className="secondary small" disabled={Boolean(access?.configured&&!access.manage&&!access.permissions.includes("edit_webhook_templates"))} onClick={() => void saveTemplate()}><Save size={13}/> Save as template</button></div><button type="button" className="primary" disabled={!canTest} onClick={() => openTest(testRequest)}>Test webhook</button></div>
    </>}</fieldset></main></div>}
    {credentialOpen && credentialHost && <CredentialDialog hostname={credentialHost} workspaceId={workspaceId} onClose={() => setCredentialOpen(false)} onCreated={record => {
      setCredentials(current => [...current, record]);
      selectCredential(record.id);
      setCredentialOpen(false);
    }} />}
    {languagesOpen && <WebhookLanguages selected={variant.locales} onClose={() => setLanguagesOpen(false)} onSave={next => {
      patchVariant({locales: next});
      if (!next.includes(locale)) setLocale(next[0]);
      setLanguagesOpen(false);
    }} />}

  </div>;
}

function CredentialDialog({ hostname, workspaceId, onClose, onCreated }: {
  hostname: string; workspaceId: string; onClose: () => void; onCreated: (row: Credential) => void;
}) {
  const [name, setName] = useState("");
  const [scheme, setScheme] = useState("Bearer");
  const [credentialEnv, setCredentialEnv] = useState("");
  const [headerName, setHeaderName] = useState("");
  const [headerReferences,setHeaderReferences]=useState<HeaderReference[]>([{headerName:"",credentialEnv:""}]);
  const [includeSubdomains, setIncludeSubdomains] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function create() {
    setBusy(true);
    setError("");
    try {
      const row = await requestJson<Credential>("/api/resources/webhook-credentials?" + new URLSearchParams({ workspaceId }), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({name: name.trim(), status: "Active", data: {
          workspaceId, allowedHost: hostname, includeSubdomains, scheme,
          ...(scheme==="Headers"?{headerReferences:headerReferences.map(row=>({headerName:row.headerName.trim(),credentialEnv:row.credentialEnv.trim()}))}:{credentialEnv:credentialEnv.trim()}),
          ...(scheme === "Header" ? {headerName: headerName.trim()} : {}),
        }}),
      });
      onCreated(row);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the credential.");
    } finally {
      setBusy(false);
    }
  }
  return <Modal title="Add webhook credential" onClose={onClose} busy={busy}
    dirty={Boolean(name || scheme!=="Bearer" || credentialEnv || headerName || includeSubdomains ||
      headerReferences.length!==1 || headerReferences.some(row=>row.headerName || row.credentialEnv))}>
    <div className={styles.dialogFields}>
      {error && <Notice error>{error}</Notice>}
      <FormField label="Name"><input value={name} onChange={event => setName(event.target.value)} /></FormField>
      <FormField label="Authentication"><select value={scheme} onChange={event => setScheme(event.target.value)}>
        <option value="Bearer">Token authentication (Bearer)</option>
        <option value="Header">Token authentication (custom header)</option>
        <option value="Headers">Token authentication (multiple headers)</option>
        <option value="Basic">Basic authentication</option>
      </select></FormField>
      {scheme==="Headers"?<WebhookCredentialHeaders rows={headerReferences} change={setHeaderReferences}/>:<FormField label="Secret environment variable"><input placeholder="BRAZE_WEBHOOK_SECRET_SERVICE" value={credentialEnv} onChange={event => setCredentialEnv(event.target.value)} /></FormField>}
      {scheme === "Basic" && <small>The server variable contains the username and password separated by a colon.</small>}
      {scheme === "Header" && <FormField label="Header name"><input value={headerName} onChange={event => setHeaderName(event.target.value)} /></FormField>}
      <FormField label="Destination hostname"><input value={hostname} readOnly /></FormField>
      <label><input type="checkbox" checked={includeSubdomains} onChange={event => setIncludeSubdomains(event.target.checked)} /> Include subdomains</label>
      <button type="button" className="primary" disabled={busy || !name.trim() || (scheme==="Headers"?headerReferences.some(row=>!row.headerName.trim()||!row.credentialEnv.trim()):!credentialEnv.trim()) || scheme === "Header" && !headerName.trim()} onClick={() => void create()}>{busy ? "Adding…" : "Add credential"}</button>
    </div>
  </Modal>;
}

function WebhookLanguages({selected, onClose, onSave}: {selected: string[]; onClose: () => void; onSave: (languages: string[]) => void}) {
  const [query, setQuery] = useState("");
  const [next, setNext] = useState(selected);
  const label = (code: string) => { try { return languageNames.of(code) ?? code; } catch { return code; } };
  const options = [...new Set([...languages, ...selected])].filter(code => (label(code) + " " + code).toLowerCase().includes(query.trim().toLowerCase()));
  return <Modal title="Message languages" onClose={onClose}>
    <div className={styles.dialogFields}>
      <FormField label="Find a language"><input type="search" value={query} onChange={event => setQuery(event.target.value)} /></FormField>
      <div className={styles.languageOptions}>{options.map(code => <label key={code}>
        <input type="checkbox" checked={next.includes(code)} onChange={event => setNext(event.target.checked ? [...next, code] : next.filter(item => item !== code))} /> {label(code)} ({code})
      </label>)}{!options.length && <p>No matching languages.</p>}</div>
      <button type="button" className="primary" disabled={!next.length} onClick={() => onSave(next)}>Apply languages</button>
    </div>
  </Modal>;
}
