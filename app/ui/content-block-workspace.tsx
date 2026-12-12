"use client";

import { useEffect, useState } from "react";
import { Grid2X2, List, Plus } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import GrapesEmailEditor from "./email-grapes-editor";
import TagPicker from "./tag-picker";
import { LiquidButton } from "./channel-personalization";
import { Badge, Card, Empty, FormField, Modal, Notice, ResourceTable, WorkspacePage, requestJson, styles, useRows, type WorkspaceRow } from "./workspace-kit";
import ShareMessagePreview from "./share-message-preview";
import css from "./content-block-workspace.module.css";

type Design = { content: string; editor: "html" | "drag"; layout?: Record<string, unknown> };
type Draft = Design & {name: string; description: string; tags: string[]};
type Inclusion = {id: string; name: string; kind: string; href: string};
function design(data: Record<string, unknown>): Design {
  return {content: String(data.content ?? ""), editor: data.editor === "drag" ? "drag" : "html", layout: data.layout as Design["layout"]};
}
const tagsFor = (row: WorkspaceRow) => Array.isArray(row.data.tags) ? row.data.tags.filter((tag): tag is string => typeof tag === "string") : [];
const snippet = (name: string) => `{% renderblock '${name}' %}`;
function previewSource(content: string) {
  return '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">' + content;
}
function Preview({value, title = "Content block preview"}: {value: string; title?: string}) {
  return <iframe title={title} className={css.preview} sandbox="" srcDoc={previewSource(value)} />;
}

export default function ContentBlocksPage({workspaceId = "local", locale = "en", notify}: {
  workspaceId?: string; locale?: Locale; notify: (message: string) => void;
}) {
  const store = useRows("content-blocks", workspaceId);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Draft>();
  const [record, setRecord] = useState<WorkspaceRow>();
  const [preview, setPreview] = useState<WorkspaceRow>();
  const [inclusions, setInclusions] = useState<{title: string; rows?: Inclusion[]; error?: string}>();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [grid, setGrid] = useState(false);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("");
  const [type, setType] = useState("");
  const [designOpen, setDesignOpen] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inclusionUrl = "/api/content-blocks/inclusions?" + new URLSearchParams({workspaceId});
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<{counts: Record<string, number>}>(inclusionUrl, {signal:controller.signal})
      .then(result => {if (!controller.signal.aborted) setCounts(result.counts);}).catch(() => {});
    return () => controller.abort();
  }, [inclusionUrl, store.rows]);
  const open = (row?: WorkspaceRow, editor: Design["editor"] = "html") => {
    const saved = row?.data.draft as Record<string, unknown> | undefined;
    setRecord(row);
    setEditing({name: row?.name ?? "", description: row?.description ?? "", tags: row ? tagsFor(row) : [],
      ...(row ? design(saved ?? row.data) : {editor, content: ""})});
    setCreating(false); setError(""); setShowPreview(false);
  };
  function change(patch: Partial<Draft>) {
    setEditing(current => current ? {...current, ...patch} : current);
  }
  async function save(publish: boolean) {
    if (!editing || busy) return;
    setError(""); setBusy(true);
    try {
      const name = editing.name.trim();
      if (!name || /['"{}]/.test(name)) throw Error("Enter a name without quotes or braces.");
      if (!editing.content.trim()) throw Error("Add content before saving.");
      if (store.rows.some(row => row.id !== record?.id && row.name.toLowerCase() === name.toLowerCase())) throw Error("This content block name is already used.");
      const next = design(editing);
      const data = {...record?.data, workspaceId, tags: editing.tags,
        ...(publish ? {...next, draft: null, publishedAt: new Date().toISOString()} : {draft: next})};
      const row = await store.save({name, description: editing.description, data, status: publish ? "Active" : record?.status ?? "Draft"}, record);
      setRecord(row);
      setEditing(undefined);
      notify(publish ? "Content block published." : "Content block draft saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save the content block.");
    } finally {setBusy(false);}
  }
  async function whereUsed(row: WorkspaceRow) {
    setInclusions({title: row.name});
    try {
      const data = await requestJson<{data: Inclusion[]}>(inclusionUrl + "&id=" + encodeURIComponent(row.id));
      setCounts(current => ({...current, [row.id]: data.data.length}));
      setInclusions(current => current?.title === row.name ? {title: row.name, rows: data.data} : current);
    } catch (cause) {
      setInclusions(current => current?.title === row.name ? {title: row.name, error: cause instanceof Error ? cause.message : "Unable to load inclusions."} : current);
    }
  }
  async function refreshCounts() {
    try {setCounts((await requestJson<{counts: Record<string, number>}>(inclusionUrl)).counts);}
    catch (cause) {setError(cause instanceof Error ? cause.message : "Unable to read inclusions.");}
  }
  const actions = (row: WorkspaceRow) => <>
    <button className="secondary small" onClick={() => setPreview(row)}>Preview</button>
    <button className="secondary small" onClick={() => open(row)}>Edit</button>
    <button className="secondary small" onClick={() => void navigator.clipboard.writeText(snippet(row.name)).then(() => notify("Reference copied.")).catch(() => setError("Clipboard unavailable."))}>Copy reference</button>
    <button className="secondary small" onClick={() => void store.save({name: row.name + " copy", description: row.description, status: "Draft", data: {
      workspaceId, tags: tagsFor(row), draft: design((row.data.draft as Record<string, unknown> | undefined) ?? row.data),
    }}).then(() => notify("Content block duplicated.")).catch(cause => setError(cause.message))}>Duplicate</button>
    {row.status !== "Archived" && <button className="secondary small" onClick={() => void store.save({status: "Archived"}, row).catch(cause => setError(cause.message))}>Archive</button>}
  </>;
  const visible = store.rows.filter(row => (!tag || tagsFor(row).includes(tag)) && (!type || design(row.data.draft as Record<string, unknown> ?? row.data).editor === type) &&
    (!grid || row.name.toLowerCase().includes(query.trim().toLowerCase())));
  if (designOpen && editing) return <GrapesEmailEditor contentBlock locale={locale} variantName="Content block"
    draft={{id: record?.id ?? "content-block-draft", name: editing.name || "Content block", body: editing.content, config: editing.layout}}
    save={async patch => {
      const html = patch.body ?? "";
      const content = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html;
      const styles = [...html.matchAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi)].map(match => match[0]).join("");
      change({content: styles + content, layout: patch.config});
      return true;
    }} onClose={() => setDesignOpen(false)} onOpenTest={() => {setDesignOpen(false);setShowPreview(true);}}
    onSendingSettings={() => setDesignOpen(false)} />;
  return <WorkspacePage title="Content Blocks" description="Create and publish reusable elements for your messages."
    actions={<button className="primary" onClick={() => {setError("");setCreating(true);}}><Plus size={15}/> Create content block</button>}>
    {error && !editing && <Notice error>{error}</Notice>}
    <div className={css.filters}>
      <FormField label="Tags"><select value={tag} onChange={event => setTag(event.target.value)}><option value="">All tags</option>{[...new Set(store.rows.flatMap(tagsFor))].sort().map(value => <option key={value}>{value}</option>)}</select></FormField>
      <FormField label="Editor type"><select value={type} onChange={event => setType(event.target.value)}><option value="">All types</option><option value="html">HTML</option><option value="drag">Drag-and-drop</option></select></FormField>
      <button className="secondary" aria-pressed={!grid} aria-label="List view" onClick={() => setGrid(false)}><List size={16}/></button>
      <button className="secondary" aria-pressed={grid} aria-label="Grid view" onClick={() => setGrid(true)}><Grid2X2 size={16}/></button>
      <button className="secondary" onClick={() => void refreshCounts()}>Refresh inclusion counts</button>
    </div>
    {grid ? <Card><FormField label="Search content blocks"><input type="search" value={query} onChange={event => setQuery(event.target.value)} /></FormField>
      <div className={css.grid}>{visible.map(row => <article key={row.id} className={css.previewCard}>
        <Preview value={String(row.data.content ?? "")} title={row.name + " thumbnail"} />
        <b>{row.name}</b><Badge>{row.status}</Badge><div className={styles.rowActions}>{actions(row)}</div>
      </article>)}</div>{!visible.length && <Empty>{store.loading ? "Loading content blocks…" : "No content blocks match."}</Empty>}</Card> :
      <ResourceTable rows={visible} name="content blocks" loading={store.loading} error={store.error} onOpen={open} actions={actions} columns={[
        {key: "preview", label: "Preview", render: row => <button className="link-button" onClick={() => setPreview(row)}>Open preview</button>},
        {key: "type", label: "Type", render: row => design(row.data.draft as Record<string, unknown> ?? row.data).editor === "drag" ? "Drag-and-drop" : "HTML"},
        {key: "tags", label: "Tags"},
        {key: "inclusions", label: "Inclusion count", render: row => <button className="link-button" onClick={() => void whereUsed(row)}>{counts[row.id] ?? "View inclusions"}</button>},
      ]}/>}
    {creating && <Modal title="Choose an editor" onClose={() => setCreating(false)}><div className={styles.rowActions}>
      <button className="secondary" onClick={() => open()}>HTML & Liquid</button><button className="secondary" onClick={() => open(undefined, "drag")}>Drag-and-drop</button>
    </div></Modal>}
    {editing && <Modal title={record ? "Edit content block" : "Create content block"} dirty onClose={() => {if (!busy) setEditing(undefined);}}>
      <div className={styles.form}>
        {error && <Notice error>{error}</Notice>}
        <FormField label="Name"><input value={editing.name} readOnly={record?.status === "Active"} onChange={event => change({name: event.target.value})}/></FormField>
        <FormField label="Description"><input value={editing.description} onChange={event => change({description: event.target.value})}/></FormField>
        <TagPicker value={editing.tags} onChange={tags => change({tags})} locale={locale} context="assignment" resourceType="content-blocks" workspaceId={workspaceId}/>
        {editing.editor === "drag" ? <button className="secondary" onClick={() => setDesignOpen(true)}>Edit design</button> : <>
          <FormField label="HTML / Liquid"><textarea rows={10} value={editing.content} onChange={event => change({content: event.target.value})}/></FormField>
          <LiquidButton insert={value => change({content: editing.content + value})}/>
        </>}
        <button className="secondary" onClick={() => setShowPreview(!showPreview)}>{showPreview ? "Hide preview" : "Preview draft"}</button>
        {showPreview && <Preview value={editing.content} />}
        <code className={styles.code}>{snippet(editing.name || "block_name")}</code>
        <div className={styles.rowActions}><button className="secondary" disabled={busy} onClick={() => void save(false)}>Save draft</button>
          <button className="primary" disabled={busy} onClick={() => void save(true)}>Launch content block</button></div>
      </div>
    </Modal>}
    {preview && <Modal title={preview.name} onClose={() => setPreview(undefined)}><p>{preview.description}</p>
      <Preview value={String(preview.data.content ?? (preview.data.draft as Design | undefined)?.content ?? "")} />
      <ShareMessagePreview source="content-block" sourceId={preview.id} workspaceId={workspaceId}
        draft={{channel:"content-block",body:String(preview.data.content ?? (preview.data.draft as Design | undefined)?.content ?? "")}}/>
      <button className="secondary" onClick={() => {void whereUsed(preview);setPreview(undefined);}}>View inclusions</button>
    </Modal>}
    {inclusions && <Modal title={`Inclusions for ${inclusions.title}`} onClose={() => setInclusions(undefined)}>
      {inclusions.error ? <Notice error>{inclusions.error}</Notice> : !inclusions.rows ? <p>Loading references…</p> : !inclusions.rows.length ?
        <Empty>No saved content references this block.</Empty> : <ul>{inclusions.rows.map(row => <li key={row.id}><a href={row.href}>{row.name}</a> · {row.kind}</li>)}</ul>}
    </Modal>}
  </WorkspacePage>;
}
