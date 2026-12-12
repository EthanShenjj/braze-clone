"use client";
import RecommendationInserter from "./recommendation-inserter";

// Row-based email editors replicating the Braze builder: drag-and-drop rows and
// blocks, per-kind properties, rich text, languages, link management, template
// gallery and an all-channel preview/test modal.

import { applyGmailPromotion, localizedEmailField, normalizeGmailPromotion } from "@/lib/email-fidelity-model";
import { emailPreferenceCampaignDefaults, type EmailPreferences } from "@/lib/email-preferences";
import { GmailPromotionFields, GmailPromotionCode } from "./email-gmail-promotion";
import sendingStyles from "./braze-sending.module.css";
import sourceStyles from "./email-source.module.css";
import { EmailSourceTools,EmailAttachments,InboxVision,type EmailAttachment } from "./email-source-tools";
import { campaignVariants, variantDraft } from "@/lib/campaign-shared";
import { messageAssistScope } from "@/lib/campaign-shared";
import type { AssistContext } from "./canvas-ai-assist";
import ShareMessagePreview from "./share-message-preview";
import { NativeMessagePreview } from "./message-controls";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type ReactNode } from "react";
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, Check, ChevronLeft, Code2, Copy, Eraser, Eye, Facebook, FileCode2,
  Film, GripVertical, Image as ImageIcon, Instagram, Italic, LayoutDashboard, LayoutGrid, Linkedin, Link2,
  List as ListIcon, ListOrdered, Mail, Menu as MenuIcon, Minus, Moon, Monitor, MousePointerClick, Music2, Plus, Redo2, RotateCcw,
  MessageSquare, PanelTop, Rows3, Share2, Smartphone, Sparkles, Square, Strikethrough, Grid2X2 as DividerIcon, Trash2, Type, Twitter,
  Underline, Undo2, Upload, X, Youtube,
} from "lucide-react";
import { workspaceContentBlockHtml } from "@/lib/email-liquid";
import styles from "./email-dnd.module.css";
import GrapesEmailEditor from "./email-grapes-editor";
import EmailContentNavigation from "./email-content-navigation";
import {
  blockText, defaultBlock, defaultStyle, downloadHtmlFile, emailFontFamilies, emailLocales, emailTemplates, escapeHtml,
  extractLinks, liquidIssues, liquidTokens, makeCell, makeRow, newId, normalizeRows, normalizeStyle,
  resolveLiquidPreview, rowsToPlainText, type EmailBlock, type EmailBlockKind, type EmailEditorLocale, type EmailLink,
  type EmailRow, type EmailStyle, type MenuItem, type PreviewUser, type SocialItem, type WorkspaceLiquid,
} from "@/lib/email-editor-model";
import { customWhatsAppTemplates, normalizeWhatsAppVariants } from "@/lib/whatsapp-model";
import { WhatsAppPreview } from "./whatsapp-editor";
import { translate, type Locale } from "@/lib/i18n";

export type EmailCampaignLike = { id: string; name: string; subject?: string; body?: string; channel?: string; config?: Record<string, unknown> };
export type SavePatch = { subject?: string; body?: string; config?: Record<string, unknown> };
type EditorMode = "operator" | "drag" | "html" | "plain" | "template";

const className = (...values: (string | false | undefined)[]) => values.filter(Boolean).join(" ");

type VariantConfig = { id: string; name: string; subject?: string; body?: string; editorMode?: string; rows?: unknown; sending?: Record<string, unknown> };

// Fetches saved Content Blocks and Promotion Code lists so Liquid previews render real workspace data.
function useWorkspaceLiquid() {
  const [maps, setMaps] = useState<WorkspaceLiquid & { emailPreferences?: EmailPreferences }>({});
  useEffect(() => {
    void Promise.all([
      fetch("/api/resources/content-blocks").then(r => r.json()).catch(() => ({ data: [] })),
      fetch("/api/email-preferences").then(r => r.json()).catch(() => ({ data: null })),
      fetch("/api/resources/promotion-codes").then(r => r.json()).catch(() => ({ data: [] })),
    ]).then(([blocks, preferences, codes]) => {
      const contentBlocks: Record<string, string> = {};
      for (const row of ((blocks.data ?? []) as Array<{ name: string; data?: { content?: unknown; width?: unknown } }>)) contentBlocks[row.name] = workspaceContentBlockHtml(String(row.data?.content ?? ""), row.data?.width);
      const promotionCodes: Record<string, string[]> = {};
      for (const row of ((codes.data ?? []) as Array<{ name: string; data?: { codes?: unknown } }>)) {
        if (Array.isArray(row.data?.codes)) promotionCodes[row.name] = (row.data.codes as unknown[]).map(code => String(code)).filter(Boolean);
      }
      setMaps({ contentBlocks, promotionCodes, emailPreferences: preferences.data ?? undefined, footer: preferences.data?.pages?.footer?.enabled ? preferences.data.pages.footer.html : "" });
    });
  }, []);
  return maps;
}

type CatalogSummary = {
  id: string;
  name: string;
  data?: { fields?: string[]; fieldTypes?: Record<string, string> };
};
type CatalogSelection = NonNullable<WorkspaceLiquid["catalogSelections"]>[string][number] & { catalogId?: string };
type CatalogWorkspaceState = {
  catalogs: CatalogSummary[];
  itemsByCatalog: Record<string, NonNullable<WorkspaceLiquid["catalogItems"]>[string]>;
  selectionsByCatalog: Record<string, CatalogSelection[]>;
  workspace: WorkspaceLiquid;
  loading: boolean;
  error: string;
};

// Loads the real catalog schema, items, and selections used by the composer and previews.
function useCatalogWorkspace(): CatalogWorkspaceState {
  const [state, setState] = useState<Omit<CatalogWorkspaceState, "workspace">>({ catalogs: [], itemsByCatalog: {}, selectionsByCatalog: {}, loading: true, error: "" });
  useEffect(() => {
    void fetch("/api/catalogs").then(r => r.ok ? r.json() : Promise.reject(new Error("catalogs"))).then(async catalogs => {
      const rows = (catalogs.data ?? []) as CatalogSummary[];
      const entries = await Promise.all(rows.map(async catalog => {
        const [itemsResponse, selectionsResponse] = await Promise.all([
          fetch(`/api/catalogs/${encodeURIComponent(catalog.id)}/items`).then(r => r.ok ? r.json() : Promise.reject(new Error("items"))),
          fetch(`/api/catalogs/${encodeURIComponent(catalog.id)}/selections`).then(r => r.ok ? r.json() : Promise.reject(new Error("selections"))),
        ]);
        return {
          catalog,
          items: (itemsResponse.data ?? []) as NonNullable<WorkspaceLiquid["catalogItems"]>[string],
          selections: (selectionsResponse.data ?? []) as CatalogSelection[],
        };
      }));
      setState({
        catalogs: rows,
        itemsByCatalog: Object.fromEntries(entries.map(entry => [entry.catalog.id, entry.items])),
        selectionsByCatalog: Object.fromEntries(entries.map(entry => [entry.catalog.id, entry.selections])),
        loading: false,
        error: "",
      });
    }).catch(() => setState(current => ({ ...current, loading: false, error: "Catalog data could not be loaded. Try reopening personalization." })));
  }, []);
  const catalogItems = Object.fromEntries(state.catalogs.map(catalog => [catalog.name.toLowerCase(), state.itemsByCatalog[catalog.id] ?? []]));
  const catalogSelections = Object.fromEntries(state.catalogs.map(catalog => [catalog.name.toLowerCase(), state.selectionsByCatalog[catalog.id] ?? []]));
  return { ...state, workspace: { catalogItems, catalogSelections } };
}

export function emailVariantList(draft: EmailCampaignLike): VariantConfig[] {
  const stored = draft.config?.variants;
  return Array.isArray(stored) && stored.length ? stored as VariantConfig[] : [{ id: "var_1", name: "Variant 1" }];
}

function variantRows(draft: EmailCampaignLike, variantIndex = 0): EmailRow[] {
  const variants = emailVariantList(draft);
  const current = variants[variantIndex] ?? variants[0];
  return normalizeRows(current?.rows ?? draft.config?.emailRows, current?.rows ? undefined : draft.config?.emailBlocks);
}

function variantBody(draft: EmailCampaignLike) {
  const first = emailVariantList(draft)[0];
  return draft.body ?? first?.body ?? "";
}

// --- Generic editor chrome --------------------------------------------------

function useAutoSave(save: () => Promise<boolean>, deps: unknown[]) {
  const [state, setState] = useState<"saved" | "saving" | "unsaved">("saved");
  const saveRef = useRef(save);
  saveRef.current = save;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setState("unsaved");
    const timer = window.setTimeout(async () => { setState("saving"); if (await saveRef.current()) setState("saved"); }, 1400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

function saveStateLabel(state: "saved" | "saving" | "unsaved") {
  return state === "saving" ? "Saving…" : state === "unsaved" ? "Unsaved changes" : "All changes saved";
}

// --- Rich text --------------------------------------------------------------

function RichText({ html, editable, onCommit, style, className: css, onFocus, blockId }: { html: string; editable: boolean; onCommit: (html: string) => void; style?: CSSProperties; className?: string; onFocus?: () => void; blockId?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const committed = useRef(html);
  useEffect(() => {
    const el = ref.current;
    if (el && el.innerHTML !== html && document.activeElement !== el) { el.innerHTML = html; committed.current = html; }
  }, [html]);
  return <div
    ref={ref}
    className={css}
    data-email-block-id={blockId}
    style={style}
    contentEditable={editable}
    suppressContentEditableWarning
    onFocus={onFocus}
    onBlur={event => {
      const next = event.currentTarget.innerHTML;
      if (next !== committed.current) { committed.current = next; onCommit(next); }
    }}
  />;
}

// --- Personalization menu ---------------------------------------------------

export function PersonalizationMenu({ title, onInsert }: { title: string; onInsert: (token: string) => void }) {
  const categories = useMemo(() => {
    const map = new Map<string, typeof liquidTokens>();
    for (const token of liquidTokens) map.set(token.category, [...(map.get(token.category) ?? []), token]);
    return [...map.entries()];
  }, []);
  return <div role="dialog" aria-label={title}>
    <b>{title}</b>
    {categories.map(([category, tokens]) => <div className={styles.tokenGroup} key={category}>
      <b>{category}</b>
      {tokens.map(token => <button type="button" key={token.label} title={token.help} onClick={() => onInsert(token.value)}>
        {token.label}<code>{token.value}</code>
      </button>)}
    </div>)}
  </div>;
}

const personalizationTypes = [
  ["Catalog Items", "Catalog"],
  ["Item Recommendation", "Recommendations"],
  ["Default Attributes", "User profile"],
  ["Custom Attributes", "Custom attributes"],
  ["Campaign", "Campaign"],
  ["Content Blocks", "Content blocks"],
  ["Promotion Codes", "Promotion codes"],
  ["Connected Content", "Connected Content"],
  ["Liquid Helpers", "Liquid helpers"],
] as const;

function CatalogPersonalizationPanel({ data, onInsert, onClose }: { data: CatalogWorkspaceState; onInsert: (snippet: string) => void; onClose: () => void }) {
  const [type, setType] = useState<(typeof personalizationTypes)[number][0]>("Catalog Items");
  const [catalogId, setCatalogId] = useState("");
  const [method, setMethod] = useState<"items" | "selection">("items");
  const [itemIds, setItemIds] = useState<string[]>([]);
  const [selectionName, setSelectionName] = useState("");
  const [fields, setFields] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");
  const catalog = data.catalogs.find(candidate => candidate.id === catalogId);
  const items = data.itemsByCatalog[catalogId] ?? [];
  const selections = data.selectionsByCatalog[catalogId] ?? [];
  const availableFields = useMemo(() => {
    const inferred = items.flatMap(item => Object.keys(item.fields ?? {}));
    return [...new Set(["id", ...(catalog?.data?.fields ?? []), ...inferred])];
  }, [catalog?.data?.fields, items]);
  const category = personalizationTypes.find(entry => entry[0] === type)?.[1] ?? "User profile";
  const fallbackTokens = liquidTokens.filter(token => token.category === category);
  const resetCatalog = (nextId: string) => { setCatalogId(nextId); setItemIds([]); setSelectionName(""); setFields([]); setFeedback(""); };
  const selectItem = (id: string) => setItemIds(current => current.includes(id) ? current.filter(value => value !== id) : current.length < 3 ? [...current, id] : current);
  const selectField = (field: string) => setFields(current => current.includes(field) ? current.filter(value => value !== field) : [...current, field]);
  const tag = catalog
    ? method === "items"
      ? `{% catalog_items ${catalog.name}${itemIds.length ? ` ${itemIds.join(" ")}` : ""} %}`
      : `{% catalog_selection_items ${catalog.name}${selectionName ? ` ${selectionName}` : ""} %}`
    : "{% catalog_items %}";
  const selectedSelection = selections.find(selection => selection.name === selectionName);
  const count = method === "items" ? itemIds.length : Math.max(0, Number(selectedSelection?.resultLimit ?? 0));
  const fieldExpression = (index: number, field: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(field)
    ? `{{ items[${index}].${field} }}`
    : `{{ items[${index}]['${field.replaceAll("'", "\\'")}'] }}`;
  const output = fields.length && (itemIds.length || selectionName)
    ? Array.from({ length: count }, (_, index) => fields.map(field => fieldExpression(index, field)).join(" ")).join("\n")
    : "";
  const snippet = output ? `${tag}\n${output}` : tag;
  const complete = Boolean(catalog && fields.length && (method === "items" ? itemIds.length : selectionName));
  const copySnippet = async () => {
    try { await navigator.clipboard.writeText(snippet); setFeedback("Copied"); }
    catch { setFeedback("Copy failed"); }
  };

  return <div className={styles.personalizationPanel} role="dialog" aria-label="Add Personalization">
    <div className={styles.personalizationHead}><h2>Add Personalization</h2><button type="button" onClick={onClose} aria-label="Close personalization"><X size={22} /></button></div>
    <div className={styles.personalizationForm}>
      <label>Personalization type
        <select aria-label="Personalization type" autoFocus value={type} onChange={event => { setType(event.target.value as typeof type); setFeedback(""); }}>
          {personalizationTypes.map(([label]) => <option key={label}>{label}</option>)}
        </select>
      </label>
      {type === "Item Recommendation" ? <RecommendationInserter onInsert={onInsert}/> : type === "Catalog Items" ? <>
        <label>Catalog name
          <select className={!catalogId ? styles.placeholderSelect : undefined} aria-label="Catalog name" value={catalogId} disabled={data.loading} onChange={event => resetCatalog(event.target.value)}>
            <option value="">{data.loading ? "Loading catalogs…" : "Select a Catalog"}</option>
            {data.catalogs.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
          </select>
        </label>
        {data.error && <p className={styles.personalizationError}>{data.error}</p>}
        {!data.loading && !data.error && !data.catalogs.length && <p className={styles.personalizationEmpty}>No catalogs are available. Create a catalog before adding catalog personalization.</p>}
        {catalog && <>
          <label>Item selection method
            <select aria-label="Item selection method" value={method} onChange={event => { setMethod(event.target.value as typeof method); setItemIds([]); setSelectionName(""); setFeedback(""); }}>
              <option value="items">Choose catalog items</option><option value="selection">Use a selection</option>
            </select>
          </label>
          {method === "items" ? <fieldset className={styles.optionFieldset}><legend>Catalog items <span>{itemIds.length}/3 selected</span></legend>
            <div className={styles.checkList}>
              {items.map(item => <label key={item.id} className={itemIds.includes(item.id) ? styles.checkedOption : ""}><input type="checkbox" checked={itemIds.includes(item.id)} disabled={!itemIds.includes(item.id) && itemIds.length === 3} onChange={() => selectItem(item.id)} /><span><b>{item.id}</b><small>{item.name}</small></span></label>)}
              {!items.length && <p>No items are available in this catalog.</p>}
            </div>
          </fieldset> : <label>Selection
            <select className={!selectionName ? styles.placeholderSelect : undefined} aria-label="Catalog selection" value={selectionName} onChange={event => { setSelectionName(event.target.value); setFeedback(""); }}>
              <option value="">Select a Selection</option>{selections.map(selection => <option key={selection.name}>{selection.name}</option>)}
            </select>
            {!selections.length && <small className={styles.fieldHint}>This catalog has no selections.</small>}
          </label>}
          <fieldset className={styles.optionFieldset}><legend>Information to display <span>{fields.length} selected</span></legend>
            <div className={styles.fieldGrid}>{availableFields.map(field => <label key={field} className={fields.includes(field) ? styles.checkedOption : ""}><input type="checkbox" checked={fields.includes(field)} onChange={() => selectField(field)} /><span>{field}</span></label>)}</div>
          </fieldset>
        </>}
        <label className={styles.snippetLabel}>Liquid Snippet
          <span className={styles.snippetField}><code>{snippet}</code><button type="button" aria-label="Copy Liquid snippet" onClick={() => void copySnippet()}>{feedback === "Copied" ? <Check size={19} /> : <Copy size={19} />}</button></span>
        </label>
        {feedback && <span className={feedback === "Copy failed" ? styles.personalizationError : styles.copyFeedback} role="status">{feedback}</span>}
        {complete && <button type="button" className={styles.insertSnippet} onClick={() => { onInsert(snippet); setFeedback("Inserted"); }}>Insert Liquid Snippet</button>}
      </> : <div className={styles.legacyTokens}>
        <p>Select a value to insert it into the current content block.</p>
        {fallbackTokens.map(token => <button type="button" key={token.label} onClick={() => onInsert(token.value)}><b>{token.label}</b><code>{token.value}</code></button>)}
      </div>}
    </div>
  </div>;
}

// --- Export -----------------------------------------------------------------

function alignValue(align?: string) { return align === "center" ? "center" : align === "right" ? "right" : "left"; }
function blockPadding(block: EmailBlock) { return block.style?.contentPadding ?? (["Title", "Paragraph", "List"].includes(block.kind) ? 10 : 0); }

function blockToHtml(block: EmailBlock, locale: EmailEditorLocale, style: EmailStyle) {
  const text = blockText(block, locale);
  const s = block.style ?? {};
  const align = alignValue(s.align);
  const font = s.fontFamily ?? style.fontFamily;
  const linkColor = style.linkColor;
  switch (block.kind) {
    case "Title": return `<h1 style="margin:0 0 16px;text-align:${align};font-family:${font};font-size:${s.fontSize ?? 34}px;line-height:${s.lineHeight ?? 1.2};letter-spacing:${s.letterSpacing ?? 0}px;color:${s.color ?? "#2e3c47"}">${text}</h1>`;
    case "Paragraph": return `<p style="margin:0 0 15px;text-align:${align};font-family:${font};font-size:${s.fontSize ?? 15}px;line-height:${s.lineHeight ?? 1.5};letter-spacing:${s.letterSpacing ?? 0}px;color:${s.color ?? style.textColor}">${text}</p>`;
    case "List": {
      const items = text.split("\n").filter(Boolean).map(item => `<li style="margin:0 0 6px">${escapeHtml(item)}</li>`).join("");
      const tag = block.ordered ? "ol" : "ul";
      return `<${tag} style="margin:0 0 16px;padding-left:24px;text-align:${align};font-family:${font};font-size:${s.fontSize ?? 15}px;color:${s.color ?? style.textColor}">${items}</${tag}>`;
    }
    case "Button": return `<div style="text-align:${align};margin:0 0 16px"><a href="${escapeHtml(block.href ?? "#")}"${s.target ? ' target="_blank"' : ""} style="display:inline-block;padding:${s.padding ?? 12}px 22px;border-radius:${s.radius ?? 4}px;background:${s.bgColor ?? "#6136cc"};color:${s.color ?? "#fff"};font-family:${font};font-size:${s.fontSize ?? 14}px;font-weight:700;text-decoration:none">${text}</a></div>`;
    case "Divider": return `<hr style="margin:${s.padding ?? 20}px 0;border:0;border-top:${s.thickness ?? 1}px solid ${s.color ?? "#dcd9e0"}"/>`;
    case "Spacer": return `<div style="height:${s.height ?? 44}px"></div>`;
    case "Image": return `<div style="text-align:${align};margin:0 0 16px"><img src="${escapeHtml(block.src ?? "")}" alt="${escapeHtml(block.alt ?? "")}" style="width:${block.width ?? 100}%;max-width:100%;border-radius:${s.radius ?? 0}px"/>${block.href ? `<a href="${escapeHtml(block.href)}" style="display:block;margin-top:6px;color:${linkColor}">${escapeHtml(block.href)}</a>` : ""}</div>`;
    case "Video": return `<div style="margin:0 0 16px;text-align:center"><a href="${escapeHtml(block.href ?? "#")}"><img src="${escapeHtml(block.src ?? "")}" alt="${escapeHtml(block.alt ?? "Video")}" style="max-width:100%"/></a></div>`;
    case "Social": {
      const items = (block.items ?? []) as SocialItem[];
      return `<div style="text-align:${align};margin:0 0 16px">${items.map(item => `<a href="${escapeHtml(item.href)}" style="display:inline-block;margin:0 8px;color:${linkColor};text-decoration:none">${item.network}</a>`).join("")}</div>`;
    }
    case "Menu": {
      const items = (block.items ?? []) as MenuItem[];
      return `<div style="text-align:${align};margin:0 0 16px">${items.map(item => `<a href="${escapeHtml(item.href)}" style="margin:0 12px;color:${linkColor};text-decoration:none;font-weight:600">${escapeHtml(item.label)}</a>`).join("")}</div>`;
    }
    case "HTML": return text;
  }
}

function rowsToExportHtml(rows: EmailRow[], style: EmailStyle, locale: EmailEditorLocale) {
  const body = rows.map(row => `<tr><td style="padding:${row.padding ?? 10}px;${row.bg ? `background:${row.bg};` : ""}"><table role="presentation" width="100%" style="border-collapse:collapse"><tr>${row.cells.map(cell => `<td width="${cell.width}%" style="vertical-align:top;padding:0 8px">${cell.blocks.map(block => `<div class="${block.style?.hideOn === "desktop" ? "hide-desktop" : block.style?.hideOn === "mobile" ? "hide-mobile" : ""}" style="padding:${blockPadding(block)}px">${blockToHtml(block, locale, style)}</div>`).join("")}</td>`).join("")}</tr></table></td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width"/><style>.hide-desktop{display:none!important}@media(max-width:600px){.hide-desktop{display:block!important}.hide-mobile{display:none!important}}</style></head><body style="margin:0;background:${style.canvasBg};color:${style.textColor}"><div style="max-width:${style.contentWidth}px;margin:0 auto;background:${style.contentBg};font-family:${style.fontFamily}"><table role="presentation" width="100%" style="border-collapse:collapse">${body}</table></div></body></html>`;
}

// --- Canvas block rendering -------------------------------------------------

const socialIcons = { Facebook, X: Twitter, Instagram, LinkedIn: Linkedin, YouTube: Youtube, TikTok: Music2 } as const;

function CanvasBlockBody({ block, locale, style }: { block: EmailBlock; locale: EmailEditorLocale; style: EmailStyle }) {
  const s = block.style ?? {};
  const align = alignValue(s.align);
  const common: CSSProperties = { textAlign: align, fontFamily: s.fontFamily ?? style.fontFamily, color: s.color ?? style.textColor, letterSpacing: s.letterSpacing ?? 0 };
  const linkStyle = { color: style.linkColor } as CSSProperties;
  switch (block.kind) {
    case "Title": return <RichText html={blockText(block, locale)} editable={false} onCommit={() => {}} style={{ ...common, fontSize: s.fontSize ?? 34, fontWeight: 700, lineHeight: s.lineHeight ?? 1.2, margin: "0 0 16px", ["--link-color" as string]: s.linkColor ?? style.linkColor }} />;
    case "Paragraph": return <RichText html={blockText(block, locale)} editable={false} onCommit={() => {}} style={{ ...common, fontSize: s.fontSize ?? 15, lineHeight: s.lineHeight ?? 1.5, margin: "0 0 15px", ["--link-color" as string]: s.linkColor ?? style.linkColor }} />;
    case "List": {
      const items = blockText(block, locale).split("\n").filter(Boolean).map((item, index) => <li key={index} style={{ margin: "0 0 6px" }}>{item}</li>);
      return block.ordered
        ? <ol style={{ ...common, margin: "0 0 16px", paddingLeft: 24, fontSize: s.fontSize ?? 15, textAlign: align }}>{items}</ol>
        : <ul style={{ ...common, margin: "0 0 16px", paddingLeft: 24, fontSize: s.fontSize ?? 15, textAlign: align }}>{items}</ul>;
    }
    case "Button": return <div style={{ textAlign: align, margin: "0 0 16px" }}><span className={styles.buttonBlock} style={{ padding: `${s.padding ?? 12}px 22px`, borderRadius: s.radius ?? 4, background: s.bgColor ?? "#6136cc", color: s.color ?? "#ffffff", fontSize: s.fontSize ?? 14 }}>{blockText(block, locale)}</span></div>;
    case "Divider": return <hr style={{ margin: `${s.padding ?? 20}px 0`, border: 0, borderTop: `${s.thickness ?? 1}px solid ${s.color ?? "#dcd9e0"}` }} />;
    case "Spacer": return <div style={{ height: s.height ?? 44, background: "#f5f3f855", display: "grid", placeItems: "center", color: "#b3aec2", fontSize: 11 }}>Spacer · {s.height ?? 44}px</div>;
    case "Image": return <div style={{ textAlign: align, margin: "0 0 16px" }}>{block.src
      ? <img src={block.src} alt={block.alt ?? ""} style={{ width: `${block.width ?? 100}%`, maxWidth: "100%", borderRadius: s.radius ?? 0 }} />
      : <div style={{ display: "grid", placeItems: "center", gap: 8, minHeight: 120, border: "1px dashed #bbb6c4", borderRadius: 6, color: "#8d8698" }}><ImageIcon size={26} /><span>Add an image URL</span></div>}
      {block.href && <a href={block.href} style={{ ...linkStyle, display: "block", marginTop: 6, fontSize: 12, wordBreak: "break-all" }}>{block.href}</a>}
    </div>;
    case "Video": return <div style={{ margin: "0 0 16px", textAlign: "center" }}><img src={block.src} alt={block.alt ?? "Video"} style={{ maxWidth: "100%", borderRadius: 6 }} /></div>;
    case "Social": return <div className={styles.socialRow} style={{ justifyContent: align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start", margin: "0 0 16px" }}>
      {((block.items ?? []) as SocialItem[]).map((item, index) => {
        const Icon = socialIcons[item.network] ?? Share2;
        return <a key={`${item.network}-${index}`} href={item.href} title={item.href} style={{ color: style.linkColor }}><Icon size={22} /></a>;
      })}
    </div>;
    case "Menu": return <nav className={styles.menuRow} style={{ justifyContent: align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start", margin: "0 0 16px" }}>
      {((block.items ?? []) as MenuItem[]).map((item, index) => <a key={`${item.label}-${index}`} href={item.href}>{item.label}</a>)}
    </nav>;
    case "HTML": return <div className={styles.htmlBlock}><pre>{block.text}</pre></div>;
  }
}

// --- Drag & drop editor -----------------------------------------------------

type DragPayload =
  | { type: "new"; kind: EmailBlockKind }
  | { type: "block"; rowId: string; cellId: string; blockId: string }
  | { type: "row"; rowId: string };

type Selection = { rowId: string; cellId?: string; blockId?: string } | null;

const blockCatalog: { section: string; kinds: EmailBlockKind[] }[] = [
  { section: "BASIC BLOCKS", kinds: ["Title", "Paragraph", "List", "Button", "Divider", "Spacer"] },
  { section: "MEDIA", kinds: ["Image", "Video", "Social"] },
  { section: "ADVANCED", kinds: ["HTML", "Menu"] },
];

const kindIcons: Record<EmailBlockKind, typeof Type> = {
  Title: Type, Paragraph: FileCode2, List: ListIcon, Button: MousePointerClick, Divider: DividerIcon, Spacer: Square,
  Image: ImageIcon, Video: Film, Social: Share2, HTML: Code2, Menu: MenuIcon,
};

const mediaLibrary = [
  "https://placehold.co/600x320/e9e4f4/5632a6?text=Campaign+hero",
  "https://placehold.co/600x320/dff0e6/2f6b43?text=New+arrivals",
  "https://placehold.co/600x320/fdeaea/9a3b42?text=Last+chance",
  "https://placehold.co/600x200/e4ecfa/2b5aa6?text=Banner",
];

export function BrazeEmailDndEditor({ locale, draft, variantName, save, onClose, onSendingSettings, onOpenTest }: {
  locale: Locale;
  draft: EmailCampaignLike;
  variantName: string;
  save: (patch: SavePatch) => Promise<boolean>;
  onClose: () => void;
  onSendingSettings: () => void;
  onOpenTest: () => void;
}) {
  const [subject, setSubject] = useState(draft.subject ?? "");
  const [rows, setRows] = useState<EmailRow[]>(() => variantRows(draft));
  const [style, setStyle] = useState<EmailStyle>(() => normalizeStyle(draft.config?.emailStyle));
  const hasSavedStyle = Boolean(draft.config?.emailStyle);
  useEffect(() => {
    if (hasSavedStyle) return;
    void fetch("/api/resources/brand-guidelines").then(r => r.json()).then(d => {
      const record = (d.data ?? [])[0] as { data?: Record<string, unknown> } | undefined;
      if (!record?.data) return;
      setStyle(current => ({
        ...current,
        fontFamily: typeof record.data!.font === "string" ? record.data!.font : current.fontFamily,
        linkColor: typeof record.data!.linkColor === "string" ? record.data!.linkColor : current.linkColor,
        textColor: typeof record.data!.textColor === "string" ? record.data!.textColor : current.textColor,
      }));
    }).catch(() => {});
  }, [hasSavedStyle]);
  const [selection, setSelection] = useState<Selection>(null);
  const [rightTab, setRightTab] = useState<"content" | "rows" | "settings">("content");
  const [leftMode, setLeftMode] = useState<"content" | "links" | "personalization" | "languages">("content");
  const [editingLocale, setEditingLocale] = useState<EmailEditorLocale>("en");
  const [desktop, setDesktop] = useState(true);
  const [richFocus, setRichFocus] = useState(false);
  const [linkDialog, setLinkDialog] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");
  const [operatorOpen, setOperatorOpen] = useState(false);
  const workspaceResources = useWorkspaceLiquid();
  const catalogData = useCatalogWorkspace();
  const liquidWorkspace = { ...workspaceResources, ...catalogData.workspace };

  const dragRef = useRef<DragPayload | null>(null);
  const richRangeRef = useRef<{ blockId: string; range: Range } | null>(null);
  const [dropHint, setDropHint] = useState<string | null>(null);
  const past = useRef<{ rows: EmailRow[]; style: EmailStyle }[]>([]);
  const future = useRef<{ rows: EmailRow[]; style: EmailStyle }[]>([]);
  const [historyTick, setHistoryTick] = useState(0);

  const selectedBlock = useMemo(() => {
    for (const row of rows) for (const cell of row.cells) for (const block of cell.blocks) if (selection?.blockId === block.id) return { row, cell, block };
    return null;
  }, [rows, selection]);
  const selectedRow = useMemo(() => rows.find(row => row.id === selection?.rowId && !selection?.blockId), [rows, selection]);

  const snapshot = () => { past.current = [...past.current.slice(-49), { rows, style }]; future.current = []; setHistoryTick(t => t + 1); };
  const commitRows = (next: EmailRow[]) => { snapshot(); setRows(next); };
  const commitStyle = (next: EmailStyle) => { snapshot(); setStyle(next); };
  const undo = () => {
    const previous = past.current.pop();
    if (!previous) return;
    future.current = [...future.current, { rows, style }];
    setRows(previous.rows); setStyle(previous.style);
    setSelection(null); setHistoryTick(t => t + 1);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    past.current = [...past.current, { rows, style }];
    setRows(next.rows); setStyle(next.style);
    setSelection(null); setHistoryTick(t => t + 1);
  };
  const resetToSaved = () => {
    snapshot();
    setRows(variantRows(draft));
    setStyle(normalizeStyle(draft.config?.emailStyle));
    setSelection(null);
  };
  useEffect(() => { void historyTick; }, [historyTick]);
  useEffect(() => {
    const rememberRange = () => {
      const selectionValue = window.getSelection();
      if (!selectionValue?.rangeCount) return;
      const node = selectionValue.anchorNode;
      const element = (node instanceof HTMLElement ? node : node?.parentElement)?.closest<HTMLElement>("[data-email-block-id]");
      const blockId = element?.dataset.emailBlockId;
      if (blockId) richRangeRef.current = { blockId, range: selectionValue.getRangeAt(0).cloneRange() };
    };
    document.addEventListener("selectionchange", rememberRange);
    return () => document.removeEventListener("selectionchange", rememberRange);
  }, []);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable='true']")) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateBlock = (blockId: string, patch: Partial<EmailBlock>) => setRows(current => current.map(row => ({
    ...row,
    cells: row.cells.map(cell => ({ ...cell, blocks: cell.blocks.map(block => block.id === blockId ? { ...block, ...patch } : block) })),
  })));
  const updateBlockStyle = (blockId: string, patch: Partial<EmailBlock["style"]>) => setRows(current => current.map(row => ({
    ...row,
    cells: row.cells.map(cell => ({ ...cell, blocks: cell.blocks.map(block => block.id === blockId ? { ...block, style: { ...block.style, ...patch } } : block) })),
  })));
  const updateBlockText = (blockId: string, text: string) => {
    if (editingLocale === "en") updateBlock(blockId, { text });
    else setRows(current => current.map(row => ({
      ...row,
      cells: row.cells.map(cell => ({ ...cell, blocks: cell.blocks.map(block => block.id === blockId ? { ...block, translations: { ...(block.translations ?? {}), [editingLocale]: text } } : block) })),
    })));
  };

  const addBlockToCell = (rowId: string, cellId: string, kind: EmailBlockKind) => {
    const block = defaultBlock(kind);
    commitRows(rows.map(row => row.id !== rowId ? row : { ...row, cells: row.cells.map(cell => cell.id !== cellId ? cell : { ...cell, blocks: [...cell.blocks, block] }) }));
    setSelection({ rowId, cellId, blockId: block.id });
  };
  const addBlockRow = (kind: EmailBlockKind) => { const row = makeRow(1, [defaultBlock(kind)]); commitRows([...rows, row]); setSelection({ rowId: row.id, cellId: row.cells[0].id, blockId: row.cells[0].blocks[0].id }); };
  const removeBlock = (blockId: string) => {
    commitRows(rows.map(row => ({ ...row, cells: row.cells.map(cell => ({ ...cell, blocks: cell.blocks.filter(block => block.id !== blockId) })) })).filter(row => row.cells.some(cell => cell.blocks.length)));
    setSelection(null);
  };
  const duplicateBlock = (blockId: string) => {
    commitRows(rows.map(row => ({ ...row, cells: row.cells.map(cell => {
      const index = cell.blocks.findIndex(block => block.id === blockId);
      if (index < 0) return cell;
      const copy = { ...cell.blocks[index], id: newId("block") };
      return { ...cell, blocks: [...cell.blocks.slice(0, index + 1), copy, ...cell.blocks.slice(index + 1)] };
    }) })));
  };
  const moveBlock = (blockId: string, direction: -1 | 1) => {
    const next = rows.map(row => ({ ...row, cells: row.cells.map(cell => ({ ...cell, blocks: [...cell.blocks] })) }));
    for (const row of next) for (const cell of row.cells) {
      const index = cell.blocks.findIndex(block => block.id === blockId);
      if (index < 0) continue;
      const target = index + direction;
      if (target < 0 || target >= cell.blocks.length) continue;
      [cell.blocks[index], cell.blocks[target]] = [cell.blocks[target], cell.blocks[index]];
      commitRows(next);
      return;
    }
  };
  const removeCell = (rowId: string, cellId: string) => {
    commitRows(rows.map(row => row.id !== rowId ? row : { ...row, cells: row.cells.filter(cell => cell.id !== cellId) }).filter(row => row.cells.length));
    setSelection(null);
  };
  const addColumn = (rowId: string) => {
    commitRows(rows.map(row => {
      if (row.id !== rowId || row.cells.length >= 4) return row;
      const cells = [...row.cells, makeCell(0)];
      const even = Math.floor(100 / cells.length);
      cells.forEach((cell, index) => { cell.width = index === cells.length - 1 ? 100 - even * (cells.length - 1) : even; });
      return { ...row, cells };
    }));
  };
  const setCellWidth = (rowId: string, cellId: string, width: number) => {
    commitRows(rows.map(row => row.id !== rowId ? row : { ...row, cells: row.cells.map(cell => cell.id === cellId ? { ...cell, width: Math.min(100, Math.max(5, width)) } : cell) }));
  };
  const addRow = (columns: number) => { const row = makeRow(columns); commitRows([...rows, row]); setSelection({ rowId: row.id }); };

  // Drag & drop ---------------------------------------------------------------
  const readPayload = (event: ReactDragEvent): DragPayload | null => {
    const kind = event.dataTransfer.getData("application/x-braze-new");
    if (kind) return { type: "new", kind: kind as EmailBlockKind };
    if (dragRef.current) return dragRef.current;
    return null;
  };
  const detachBlock = (payload: Exclude<DragPayload, { type: "new" } | { type: "row" }>, source: EmailRow[]) =>
    source.map(row => row.id !== payload.rowId ? row : { ...row, cells: row.cells.map(cell => cell.id !== payload.cellId ? cell : { ...cell, blocks: cell.blocks.filter(block => block.id !== payload.blockId) }) });

  const dropBlockIntoCell = (rowId: string, cellId: string, payload: DragPayload, beforeBlockId?: string) => {
    if (payload.type === "new") { addBlockToCell(rowId, cellId, payload.kind); return; }
    if (payload.type !== "block") return;
    if (payload.blockId === beforeBlockId) return;
    const moved = rows.flatMap(row => row.cells).flatMap(cell => cell.blocks).find(block => block.id === payload.blockId);
    if (!moved) return;
    let next = detachBlock(payload, rows);
    next = next.map(row => {
      if (row.id !== rowId) return row;
      const cells = row.cells.map(cell => {
        if (cell.id !== cellId) return cell;
        const blocks = [...cell.blocks];
        const index = beforeBlockId ? blocks.findIndex(block => block.id === beforeBlockId) : -1;
        if (index >= 0) blocks.splice(index, 0, moved); else blocks.push(moved);
        return { ...cell, blocks };
      });
      return { ...row, cells };
    }).filter(row => row.cells.some(cell => cell.blocks.length || row.id === rowId));
    snapshot(); setRows(next);
    setSelection({ rowId, cellId, blockId: moved.id });
  };

  const dropRow = (payload: DragPayload, beforeRowId: string | null) => {
    if (payload.type !== "row") return;
    const fromIndex = rows.findIndex(row => row.id === payload.rowId);
    if (fromIndex < 0) return;
    const next = [...rows];
    const [moved] = next.splice(fromIndex, 1);
    const targetIndex = beforeRowId ? next.findIndex(row => row.id === beforeRowId) : next.length;
    next.splice(targetIndex < 0 ? next.length : targetIndex, 0, moved);
    if (next.some((row, index) => row.id !== rows[index]?.id)) { snapshot(); setRows(next); }
  };

  const onCellDrop = (rowId: string, cellId: string) => (event: ReactDragEvent) => {
    event.preventDefault(); event.stopPropagation();
    const payload = readPayload(event);
    setDropHint(null);
    if (payload) dropBlockIntoCell(rowId, cellId, payload);
  };

  const persist = () => save({
    subject,
    body: rowsToPlainText(rows, editingLocale),
    config: { ...draft.config, emailEditorMode: "drag", emailRows: rows, emailStyle: style, emailBlocks: [] },
  });
  const autoSaveState = useAutoSave(persist, [rows, style, subject]);
  const saveAndClose = async () => { if (await persist()) onClose(); };
  const saveAndSending = async () => { if (await persist()) onSendingSettings(); };

  const download = () => downloadHtmlFile("email.html", rowsToExportHtml(rows, style, editingLocale));

  const links: EmailLink[] = useMemo(() => extractLinks(rows), [rows]);
  const updateLink = (link: EmailLink, href: string) => {
    const [blockId, rest] = [link.key.split(":")[0], link.key.split(":").slice(1).join(":")];
    if (!rest) { updateBlock(blockId, { href }); return; }
    if (rest.startsWith("a:")) {
      const previous = link.href;
      updateBlock(blockId, { text: (rows.flatMap(row => row.cells).flatMap(cell => cell.blocks).find(block => block.id === blockId)?.text ?? "").replace(`href="${previous}"`, `href="${href}"`) });
      return;
    }
    const index = Number(rest);
    setRows(current => current.map(row => ({ ...row, cells: row.cells.map(cell => ({ ...cell, blocks: cell.blocks.map(block => {
      if (block.id !== blockId || !block.items) return block;
      const items = block.items.map((item, i) => i === index ? { ...item, href } : item);
      return { ...block, items };
    }) })) })));
  };

  const linksCount = links.length;
  const localeInfo = emailLocales.find(item => item.code === editingLocale);
  const translatedCount = rows.flatMap(row => row.cells).flatMap(cell => cell.blocks).filter(block => editingLocale !== "en" && block.translations?.[editingLocale]).length;

  const insertPersonalization = (snippet: string) => {
    const lines = snippet.split("\n");
    const storedHtml = lines.map(escapeHtml).join("<br>");
    const remembered = richRangeRef.current;
    const editor = remembered ? [...document.querySelectorAll<HTMLElement>("[data-email-block-id]")].find(element => element.dataset.emailBlockId === remembered.blockId) : undefined;
    if (remembered && editor?.isContentEditable && selectedBlock?.block.id === remembered.blockId && editor.contains(remembered.range.commonAncestorContainer)) {
      snapshot();
      const range = remembered.range;
      range.deleteContents();
      const fragment = document.createDocumentFragment();
      let finalNode: Node | null = null;
      lines.forEach((line, index) => {
        if (index) fragment.append(document.createElement("br"));
        finalNode = document.createTextNode(line);
        fragment.append(finalNode);
      });
      range.insertNode(fragment);
      if (finalNode) { range.setStartAfter(finalNode); range.collapse(true); }
      const browserSelection = window.getSelection();
      browserSelection?.removeAllRanges(); browserSelection?.addRange(range);
      richRangeRef.current = { blockId: remembered.blockId, range: range.cloneRange() };
      updateBlockText(remembered.blockId, editor.innerHTML);
      return;
    }
    if (selectedBlock) {
      snapshot();
      const current = blockText(selectedBlock.block, editingLocale);
      updateBlockText(selectedBlock.block.id, `${current}${current ? "<br>" : ""}${storedHtml}`);
      return;
    }
    const block = { ...defaultBlock("Paragraph"), text: storedHtml };
    const next = rows.length ? [...rows] : [makeRow(1)];
    next[next.length - 1] = { ...next[next.length - 1], cells: next[next.length - 1].cells.map((cell, index) => index === next[next.length - 1].cells.length - 1 ? { ...cell, blocks: [...cell.blocks, block] } : cell) };
    commitRows(next);
    setSelection({ rowId: next[next.length - 1].id, cellId: next[next.length - 1].cells.at(-1)?.id, blockId: block.id });
  };

  const execute = (command: string, value?: string) => { document.execCommand(command, false, value); };
  const applyLink = () => { if (linkUrl && linkUrl !== "https://") execute("createLink", linkUrl); setLinkDialog(false); };

  const renderRow = (row: EmailRow, rowIndex: number) => <div key={row.id} className={className(styles.rowShell, selection?.rowId === row.id && !selection?.blockId && styles.rowSelected)}>
    <div className={styles.rowTools}>
      <button draggable aria-label="Drag row" onDragStart={event => { dragRef.current = { type: "row", rowId: row.id }; event.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { dragRef.current = null; setDropHint(null); }}><GripVertical size={13} /></button>
      <button aria-label="Move row up" disabled={rowIndex === 0} onClick={() => { const next = [...rows]; [next[rowIndex - 1], next[rowIndex]] = [next[rowIndex], next[rowIndex - 1]]; commitRows(next); }}><ArrowUp size={13} /></button>
      <button aria-label="Move row down" disabled={rowIndex === rows.length - 1} onClick={() => { const next = [...rows]; [next[rowIndex + 1], next[rowIndex]] = [next[rowIndex], next[rowIndex + 1]]; commitRows(next); }}><ArrowDown size={13} /></button>
      <button aria-label="Duplicate row" onClick={() => { const copy: EmailRow = { id: newId("row"), bg: row.bg, padding: row.padding, cells: row.cells.map(cell => ({ ...cell, id: newId("cell"), blocks: cell.blocks.map(block => ({ ...block, id: newId("block") })) })) }; commitRows([...rows.slice(0, rowIndex + 1), copy, ...rows.slice(rowIndex + 1)]); }}><Copy size={13} /></button>
      <button aria-label="Delete row" onClick={() => { commitRows(rows.filter(item => item.id !== row.id)); setSelection(null); }}><Trash2 size={13} /></button>
    </div>
    <div
      className={className(styles.rowDropLine, dropHint === `above:${row.id}` && styles.active)}
      onDragOver={event => { if (dragRef.current?.type === "row") { event.preventDefault(); setDropHint(`above:${row.id}`); } }}
      onDrop={event => { event.preventDefault(); const payload = dragRef.current; setDropHint(null); if (payload) dropRow(payload, row.id); }}
    />
    <div className={styles.rowInner} style={{ background: row.bg, padding: row.padding }} onClick={() => setSelection({ rowId: row.id })}>
      <div style={{ display: "flex", width: "100%" }}>
        {row.cells.map(cell => <div
          key={cell.id}
          className={className(styles.cell, dropHint === `cell:${cell.id}` && styles.cellDrop)}
          style={{ width: `${cell.width}%` }}
          onDragOver={event => { if (dragRef.current?.type !== "row") { event.preventDefault(); event.stopPropagation(); setDropHint(`cell:${cell.id}`); } }}
          onDrop={onCellDrop(row.id, cell.id)}
        >
          {cell.blocks.length === 0 && <div className={styles.cellEmpty}>Drag a block here</div>}
          {cell.blocks.map(block => <div
            key={block.id}
            className={className(styles.blockShell, selection?.blockId === block.id && styles.blockSelected)}
            style={{
              padding: blockPadding(block),
              display: block.style?.hideOn === (desktop ? "desktop" : "mobile") ? "none" : undefined,
            }}
          >
            <div className={styles.blockTools}>
              <button className={styles.drag} draggable aria-label="Drag block" onDragStart={event => { dragRef.current = { type: "block", rowId: row.id, cellId: cell.id, blockId: block.id }; event.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { dragRef.current = null; setDropHint(null); }}><GripVertical size={12} /></button>
              <button aria-label="Move block up" onClick={() => moveBlock(block.id, -1)}><ArrowUp size={12} /></button>
              <button aria-label="Move block down" onClick={() => moveBlock(block.id, 1)}><ArrowDown size={12} /></button>
              <button aria-label="Duplicate block" onClick={() => duplicateBlock(block.id)}><Copy size={12} /></button>
              <button aria-label="Delete block" onClick={() => removeBlock(block.id)}><Trash2 size={12} /></button>
            </div>
            <div
              className={styles.blockWrap}
              onClick={event => { event.stopPropagation(); setSelection({ rowId: row.id, cellId: cell.id, blockId: block.id }); }}
              onDragOver={event => { if (dragRef.current?.type === "block" || dragRef.current?.type === "new") { event.preventDefault(); event.stopPropagation(); setDropHint(`block:${block.id}`); } }}
              onDrop={event => { event.preventDefault(); event.stopPropagation(); const payload = dragRef.current; setDropHint(null); if (payload) dropBlockIntoCell(row.id, cell.id, payload, block.id); }}
            >
              <div className={styles.blockBody}>
                {["Title", "Paragraph", "List"].includes(block.kind)
                  ? <RichText
                      className={styles.richText}
                      html={selection?.blockId === block.id ? blockText(block, editingLocale) : resolveLiquidPreview(blockText(block, editingLocale), undefined, editingLocale, liquidWorkspace)}
                      editable={selection?.blockId === block.id}
                      blockId={block.id}
                      onCommit={next => updateBlockText(block.id, next)}
                      onFocus={() => setRichFocus(true)}
                      style={{
                        ...block.kind === "Title"
                          ? { fontSize: block.style?.fontSize ?? 34, fontWeight: 700, lineHeight: block.style?.lineHeight ?? 1.2, margin: "0 0 16px", textAlign: alignValue(block.style?.align), letterSpacing: block.style?.letterSpacing ?? 0 }
                          : block.kind === "List"
                            ? { fontSize: block.style?.fontSize ?? 15, textAlign: alignValue(block.style?.align), letterSpacing: block.style?.letterSpacing ?? 0 }
                            : { fontSize: block.style?.fontSize ?? 15, lineHeight: block.style?.lineHeight ?? 1.5, margin: "0 0 15px", textAlign: alignValue(block.style?.align), letterSpacing: block.style?.letterSpacing ?? 0 },
                        fontFamily: block.style?.fontFamily ?? style.fontFamily,
                        color: block.style?.color ?? style.textColor,
                        ["--link-color" as string]: block.style?.linkColor ?? style.linkColor,
                      }}
                    />
                  : <CanvasBlockBody block={block} locale={editingLocale} style={style} />}
              </div>
            </div>
          </div>)}
          <button className={styles.cellAdd} title={translate(locale, "Add content block")} onClick={event => { event.stopPropagation(); addBlockToCell(row.id, cell.id, "Paragraph"); }}><Plus size={14} /></button>
        </div>)}
      </div>
    </div>
    <div
      className={className(styles.rowDropLine, dropHint === `below:${row.id}` && styles.active)}
      onDragOver={event => { if (dragRef.current?.type === "row") { event.preventDefault(); setDropHint(`below:${row.id}`); } }}
      onDrop={event => { event.preventDefault(); const payload = dragRef.current; setDropHint(null); if (payload) dropRow(payload, rows[rowIndex + 1]?.id ?? null); }}
    />
  </div>;

  return <section className={className(styles.page, leftMode === "personalization" && styles.personalizationPage)} aria-label={translate(locale, "Braze drag-and-drop email editor")}>
    <header className={styles.header}>
      <button className={styles.headerButton} onClick={() => void saveAndClose()}><ChevronLeft size={15} /> {translate(locale, "Back to campaign")}</button>
      <div className={styles.headerTitle}><b>{draft.name}</b><small>{variantName}</small></div>
      <span className={styles.saveState}>{saveStateLabel(autoSaveState)}</span>
      <button className={styles.headerButton} onClick={undo} disabled={!past.current.length} title={translate(locale, "Undo")}><Undo2 size={14} /></button>
      <button className={styles.headerButton} onClick={redo} disabled={!future.current.length} title={translate(locale, "Redo")}><Redo2 size={14} /></button>
      <button className={styles.headerButton} onClick={onOpenTest}><Eye size={14} /> {translate(locale, "Preview and test")}</button>
      <button className={styles.headerButton} aria-label="BrazeAI Operator" onClick={() => setOperatorOpen(!operatorOpen)}><Sparkles size={15} /></button>
    </header>
    <nav className={styles.iconRail} aria-label={translate(locale, "Email editor sections")}>
      <button title={translate(locale, "Sending settings")} onClick={() => void saveAndSending()}><Mail size={21} /></button>
      <button className={styles.iconActive} title={translate(locale, "Content")}><FileCode2 size={21} /></button>
      <button title={translate(locale, "Preview & Test")} onClick={onOpenTest}><Eye size={21} /></button>
    </nav>
    <aside className={styles.leftRail}>
      {leftMode === "personalization"
        ? <CatalogPersonalizationPanel data={catalogData} onInsert={insertPersonalization} onClose={() => setLeftMode("content")} />
        : <>
          <EmailContentNavigation assistScope={messageAssistScope(draft)} locale={locale} active={leftMode} onNavigate={setLeftMode} onClose={()=>void saveAndClose()} onInsert={text=>{const row=makeRow(1,[{...defaultBlock("Paragraph"),text}]);commitRows([...rows,row]);}}
            linksPanel={<div className={styles.leftPanel}><b>{translate(locale, "Link Management")}</b>
            {links.length ? links.map(link => <div className={styles.linkRow} key={link.key}>
              <span className={styles.linkKind}>{link.kind}</span>
              <label>{link.label || "Link"}</label>
              <input value={link.href} onChange={event => updateLink(link, event.target.value)} placeholder="https://"/>
            </div>) : <p>No links yet. Add a button, image link, or in-text link.</p>}
          </div>}
            languagesPanel={<div className={styles.leftPanel}>
            <b>{translate(locale, "Languages")}</b>
            {emailLocales.map(item => <button type="button" key={item.code} className={className(styles.localeRow, editingLocale === item.code && styles.localeActive)} onClick={() => setEditingLocale(item.code)}>
              <span>{item.label}</span><span className={className(styles.dot, (item.code === "en" || rows.flatMap(row => row.cells).flatMap(cell => cell.blocks).some(block => block.translations?.[item.code])) && styles.done)} />
            </button>)}
            <p className={styles.localeHint}>{editingLocale === "en" ? "English is the default locale." : `Editing ${localeInfo?.label}. Content falls back to English when no translation exists. ${translatedCount} block(s) translated.`}</p>
          </div>}
          />
        </>}
    </aside>
    <main className={styles.canvasArea}>
      <div className={styles.deviceModes}>
        <button className={desktop ? styles.deviceActive : ""} title="Desktop" onClick={() => setDesktop(true)}><Monitor size={15} /></button>
        <button className={!desktop ? styles.deviceActive : ""} title="Mobile" onClick={() => setDesktop(false)}><Smartphone size={15} /></button>
      </div>
      {richFocus && selectedBlock && ["Title", "Paragraph", "List"].includes(selectedBlock.block.kind) && <div className={styles.textToolbar}>
        <select title="Font family" aria-label="Font family" value={selectedBlock.block.style?.fontFamily ?? style.fontFamily} onChange={event => updateBlockStyle(selectedBlock.block.id, { fontFamily: event.target.value })}>{emailFontFamilies.map(font => <option key={font} value={font}>{font.split(",")[0].replaceAll("'", "")}</option>)}</select>
        <select title="Font size" aria-label="Font size" value={selectedBlock.block.style?.fontSize ?? (selectedBlock.block.kind === "Title" ? 34 : 15)} onChange={event => updateBlockStyle(selectedBlock.block.id, { fontSize: Number(event.target.value) })}>{[10, 12, 14, 15, 16, 18, 20, 22, 24, 28, 34, 40, 48, 56, 64].map(value => <option key={value}>{value}</option>)}</select>
        <span className={styles.sep} />
        <button title="Bold" onMouseDown={event => event.preventDefault()} onClick={() => execute("bold")}><Bold size={14} /></button>
        <button title="Italic" onMouseDown={event => event.preventDefault()} onClick={() => execute("italic")}><Italic size={14} /></button>
        <button title="Underline" onMouseDown={event => event.preventDefault()} onClick={() => execute("underline")}><Underline size={14} /></button>
        <button title="Strikethrough" onMouseDown={event => event.preventDefault()} onClick={() => execute("strikeThrough")}><Strikethrough size={14} /></button>
        <span className={styles.sep} />
        <button title="Insert link" onMouseDown={event => event.preventDefault()} onClick={() => setLinkDialog(!linkDialog)}><Link2 size={14} /></button>
        <button title="Unlink" onMouseDown={event => event.preventDefault()} onClick={() => execute("unlink")}><Eraser size={14} /></button>
        <span className={styles.sep} />
        <button title="Ordered list" onMouseDown={event => event.preventDefault()} onClick={() => selectedBlock && updateBlock(selectedBlock.block.id, { ordered: !selectedBlock.block.ordered })}><ListOrdered size={14} /></button>
        <button title="Align left" onMouseDown={event => event.preventDefault()} onClick={() => selectedBlock && updateBlockStyle(selectedBlock.block.id, { align: "left" })}><AlignLeft size={14} /></button>
        <button title="Align center" onMouseDown={event => event.preventDefault()} onClick={() => selectedBlock && updateBlockStyle(selectedBlock.block.id, { align: "center" })}><AlignCenter size={14} /></button>
        <button title="Align right" onMouseDown={event => event.preventDefault()} onClick={() => selectedBlock && updateBlockStyle(selectedBlock.block.id, { align: "right" })}><AlignRight size={14} /></button>
        {linkDialog && <span className={styles.sep} />}
        {linkDialog && <input autoFocus style={{ height: 26, border: "1px solid #d9d5df", borderRadius: 4, padding: "0 8px", fontSize: 12 }} value={linkUrl} onChange={event => setLinkUrl(event.target.value)} onKeyDown={event => event.key === "Enter" && applyLink()} />}
        {linkDialog && <button onMouseDown={event => event.preventDefault()} onClick={applyLink}>Apply</button>}
      </div>}
      <div
        className={styles.emailCanvas}
        style={{ ["--canvas-width" as string]: desktop ? `${style.contentWidth}px` : "360px", width: "calc(100% - 32px)", background: style.contentBg, maxWidth: desktop ? style.contentWidth : 360, fontFamily: style.fontFamily, color: style.textColor, position: "relative" }}
        onDragOver={event => { if (dragRef.current?.type === "row" || dragRef.current?.type === "new") event.preventDefault(); }}
        onDrop={event => {
          event.preventDefault();
          const payload = dragRef.current;
          setDropHint(null);
          if (!payload) return;
          if (payload.type === "new") addBlockRow(payload.kind);
          if (payload.type === "row") dropRow(payload, null);
        }}
      >
        {rows.length ? rows.map(renderRow) : <div className={styles.dropZone}>{translate(locale, "Drag content here to build your email")}</div>}
        {operatorOpen && <div className={styles.leftPanel} style={{ position: "absolute", right: 12, top: 12, width: 260, boxShadow: "0 8px 24px #2b213d26", zIndex: 9 }}>
          <b>{translate(locale, "Create with Operator")}</b>
          <p>Generate a section of copy for this email.</p>
          <button onClick={() => { const row = makeRow(1, [{ ...defaultBlock("Title"), text: "Your September offer is here" }, { ...defaultBlock("Paragraph"), text: "Hi {{${first_name} | default: 'there'}}, use code SEPTEMBER20 for 20% off this month's featured collection." }]); commitRows([...rows, row]); setOperatorOpen(false); }}>Generate offer copy</button>
          <button onClick={() => { const row = makeRow(1, [{ ...defaultBlock("Paragraph"), text: "You are receiving this email because you subscribed to updates." }]); commitRows([...rows, row]); setOperatorOpen(false); }}>Generate footer copy</button>
          <button onClick={() => setOperatorOpen(false)}>Close</button>
        </div>}
      </div>
      {leftMode === "personalization" && <div className={styles.canvasHistory}>
        <button type="button" title="Reset to last saved" onClick={resetToSaved}><RotateCcw size={16}/></button>
        <span>
          <button type="button" title={translate(locale, "Undo")} aria-label={translate(locale, "Undo")} disabled={!past.current.length} onClick={undo}><Undo2 size={16}/></button>
          <button type="button" title={translate(locale, "Redo")} aria-label={translate(locale, "Redo")} disabled={!future.current.length} onClick={redo}><Redo2 size={16}/></button>
        </span>
      </div>}
    </main>
    <aside className={styles.rightPanel}>
      <div className={styles.rightTabs}>{(["content", "rows", "settings"] as const).map(name => {
        const Icon = name === "content" ? LayoutGrid : name === "rows" ? Rows3 : PanelTop;
        return <button key={name} className={className(rightTab === name && styles.rightActive)} onClick={() => { setSelection(null); setRightTab(name); }}><Icon size={18}/><span>{translate(locale, name.toUpperCase())}</span></button>;
      })}</div>
      {selectedBlock ? <BlockProperties
        key={selectedBlock.block.id}
        locale={locale}
        block={selectedBlock.block}
        style={style}
        onPatch={patch => updateBlock(selectedBlock.block.id, patch)}
        onPatchStyle={patch => updateBlockStyle(selectedBlock.block.id, patch)}
        onDelete={() => removeBlock(selectedBlock.block.id)}
        onDuplicate={() => duplicateBlock(selectedBlock.block.id)}
        onClose={() => setSelection(null)}
      /> : selectedRow ? <RowProperties
        row={selectedRow}
        onPatch={patch => commitRows(rows.map(item => item.id === selectedRow.id ? { ...item, ...patch } : item))}
        onSetCellWidth={(cellId, width) => setCellWidth(selectedRow.id, cellId, width)}
        onAddColumn={() => addColumn(selectedRow.id)}
        onRemoveCell={cellId => removeCell(selectedRow.id, cellId)}
        onClose={() => setSelection(null)}
      /> : rightTab === "content" ? <div className={styles.catalogPane}>
        {blockCatalog.map(section => <div key={section.section}>
          <h3>{translate(locale, section.section)}</h3>
          <div className={styles.blockCatalog}>{section.kinds.map(kind => { const Icon = kindIcons[kind]; return <button draggable key={kind} onDragStart={event => { dragRef.current = { type: "new", kind }; event.dataTransfer.setData("application/x-braze-new", kind); }} onDragEnd={() => { dragRef.current = null; }} onClick={() => addBlockRow(kind)}><Icon size={27} /><span>{translate(locale, kind.toUpperCase())}</span></button>; })}</div>
        </div>)}
      </div> : rightTab === "rows" ? <div className={styles.catalogPane}>
        <h3>{translate(locale, "ROWS")}</h3>
        <p>Drag a layout into your email, then drop blocks into its columns.</p>
        <div className={styles.rowCatalog}>{[1, 2, 3, 4].map(columns => <button key={columns} onClick={() => addRow(columns)}>{columns} column{columns > 1 ? "s" : ""}<span>{Array.from({ length: columns }, (_, index) => <i key={index} />)}</span></button>)}</div>
      </div> : <div className={styles.catalogPane}>
        <h3>{translate(locale, "SETTINGS")}</h3>
        <label className={styles.settingField}>Canvas background<input type="color" value={style.canvasBg} onChange={event => setStyle({ ...style, canvasBg: event.target.value })} /></label>
        <label className={styles.settingField}>Content area background<input type="color" value={style.contentBg} onChange={event => setStyle({ ...style, contentBg: event.target.value })} /></label>
        <label className={styles.settingField}>Global font family<select value={style.fontFamily} onChange={event => setStyle({ ...style, fontFamily: event.target.value })}>{emailFontFamilies.map(font => <option key={font} value={font}>{font.split(",")[0].replaceAll("'", "")}</option>)}</select></label>
        <label className={styles.settingField}>Link color<input type="color" value={style.linkColor} onChange={event => setStyle({ ...style, linkColor: event.target.value })} /></label>
        <label className={styles.settingField}>Text color<input type="color" value={style.textColor} onChange={event => setStyle({ ...style, textColor: event.target.value })} /></label>
        <label className={styles.settingField}>Content width <input type="number" min="320" max="800" value={style.contentWidth} onChange={event => setStyle({ ...style, contentWidth: Math.min(800, Math.max(320, Number(event.target.value) || 600)) })} /></label>
      </div>}
    </aside>
    <footer className={styles.footer}>
      <button className={styles.download} onClick={download}>{translate(locale, "Download file")}</button>
      <button className={styles.done} onClick={() => void saveAndClose()}>{translate(locale, "Done")}</button>
    </footer>
  </section>;
}

// --- Property panels ---------------------------------------------------------

function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className={styles.propertyRow}><span>{label}</span>{children}</div>;
}

function Stepper({ value, onChange, min = 0, max = 200, suffix }: { value: number; onChange: (value: number) => void; min?: number; max?: number; suffix?: string }) {
  return <span className={styles.stepper}>
    <button type="button" onClick={() => onChange(Math.max(min, value - 1))}><Minus size={12} /></button>
    <span>{value}{suffix}</span>
    <button type="button" onClick={() => onChange(Math.min(max, value + 1))}><Plus size={12} /></button>
  </span>;
}

function ColorControl({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <span className={styles.colorControl}>
    <input type="color" value={value} onChange={event => onChange(event.target.value)} />
    <code>{value}</code>
  </span>;
}

function AlignPicker({ value, onChange }: { value: "left" | "center" | "right" | undefined; onChange: (value: "left" | "center" | "right") => void }) {
  return <span className={styles.alignButtons}>
    {(["left", "center", "right"] as const).map(align => <button key={align} type="button" className={value === align ? styles.alignActive : ""} onClick={() => onChange(align)}>{align === "left" ? <AlignLeft size={14} /> : align === "center" ? <AlignCenter size={14} /> : <AlignRight size={14} />}</button>)}
  </span>;
}

function BlockProperties({ locale, block, style, onPatch, onPatchStyle, onDelete, onDuplicate, onClose }: {
  locale: Locale; block: EmailBlock; style: EmailStyle;
  onPatch: (patch: Partial<EmailBlock>) => void;
  onPatchStyle: (patch: Partial<EmailBlock["style"]>) => void;
  onDelete: () => void; onDuplicate: () => void; onClose: () => void;
}) {
  const s = block.style ?? {};
  const socialItems = ((block.items ?? []) as SocialItem[]).slice();
  const menuItems = ((block.items ?? []) as MenuItem[]).slice();
  const [mediaOpen, setMediaOpen] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [library, setLibrary] = useState<Array<{ id: string; name: string; src: string }>>([]);
  useEffect(() => {
    if (!mediaOpen) return;
    void fetch("/api/resources/media").then(r => r.json()).then(d => setLibrary(((d.data ?? []) as Array<{ id: string; name: string; data: { src?: unknown } }>).map(row => ({ id: row.id, name: row.name, src: String(row.data.src ?? "") })).filter(item => item.src))).catch(() => {});
  }, [mediaOpen]);
  const uploadImage = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => onPatch({ src: String(reader.result) });
    reader.readAsDataURL(file);
  };
  const isText = block.kind === "Title" || block.kind === "Paragraph" || block.kind === "List";
  return <div className={styles.properties}>
    <div className={styles.propertyHead}><b>{isText ? "TEXT PROPERTIES" : `${block.kind.toUpperCase()} PROPERTIES`}</b>
      <button title="Comments" aria-label="Comments" className={commentOpen ? styles.propertyActionActive : undefined} onClick={() => setCommentOpen(value => !value)}><MessageSquare size={16} /></button>
      <button title="Delete" onClick={onDelete}><Trash2 size={15} /></button>
      <button title="Duplicate" onClick={onDuplicate}><Copy size={15} /></button>
      <button title="Close" onClick={onClose}><X size={16} /></button>
    </div>
    {commentOpen && <div className={styles.commentComposer}><textarea aria-label="Block comment" value={comment} onChange={event => setComment(event.target.value)} placeholder="Add a comment about this block"/><button type="button" disabled={!comment.trim()} onClick={() => setCommentOpen(false)}>Add comment</button></div>}
    {(block.kind === "Button" || block.kind === "Image" || block.kind === "Video" || block.kind === "Menu") && <PropertyRow label="Link URL">
      <input type="url" value={block.href ?? ""} onChange={event => onPatch({ href: event.target.value })} placeholder="https://" />
    </PropertyRow>}
    {(block.kind === "Button" || block.kind === "Image") && <div className={styles.toggleRow}><span>Open in new window</span><input type="checkbox" checked={Boolean(s.target)} onChange={event => onPatchStyle({ target: event.target.checked })} /></div>}
    {block.kind === "Button" && <>
      <div className={styles.propertyColumn}><span>Button text</span><input type="text" value={blockText(block, "en")} onChange={event => onPatch({ text: event.target.value })} /></div>
      <PropertyRow label="Background color"><input type="color" value={s.bgColor ?? "#6136cc"} onChange={event => onPatchStyle({ bgColor: event.target.value })} /></PropertyRow>
      <PropertyRow label="Text color"><input type="color" value={s.color ?? "#ffffff"} onChange={event => onPatchStyle({ color: event.target.value })} /></PropertyRow>
      <PropertyRow label="Border radius"><Stepper value={s.radius ?? 4} max={40} onChange={value => onPatchStyle({ radius: value })} /></PropertyRow>
      <PropertyRow label="Padding"><Stepper value={s.padding ?? 12} max={40} onChange={value => onPatchStyle({ padding: value })} /></PropertyRow>
      <PropertyRow label="Font size"><Stepper value={s.fontSize ?? 14} min={10} max={28} onChange={value => onPatchStyle({ fontSize: value })} /></PropertyRow>
      <PropertyRow label="Align"><AlignPicker value={s.align} onChange={align => onPatchStyle({ align })} /></PropertyRow>
    </>}
    {block.kind === "Image" && <>
      <div className={styles.propertyColumn}><span>Image URL</span><input type="text" value={block.src ?? ""} onChange={event => onPatch({ src: event.target.value })} placeholder="https://" /></div>
      <div className={styles.propertyColumn}>
        <button type="button" className={styles.addItemButton} onClick={() => setMediaOpen(!mediaOpen)}><ImageIcon size={13} /> Add from media library</button>
        <label className={styles.mediaPicker} style={{ display: mediaOpen ? undefined : "none" }}>
          {library.map(item => <button type="button" key={item.id} onClick={() => { onPatch({ src: item.src }); setMediaOpen(false); }}><ImageIcon size={13} /> {item.name}</button>)}
          {mediaLibrary.map(src => <button type="button" key={src} onClick={() => { onPatch({ src }); setMediaOpen(false); }}><ImageIcon size={13} /> {src.split("text=")[1]?.replaceAll("+", " ") ?? "Media"}</button>)}
          <label className={styles.upload}><Upload size={13} /> Upload image<input type="file" accept="image/*" hidden onChange={event => uploadImage(event.target.files)} /></label>
        </label>
      </div>
      <div className={styles.propertyColumn}><span>Alt text</span><input type="text" value={block.alt ?? ""} onChange={event => onPatch({ alt: event.target.value })} /></div>
      <PropertyRow label="Width %"><Stepper value={block.width ?? 100} min={10} max={100} suffix="%" onChange={value => onPatch({ width: value })} /></PropertyRow>
      <PropertyRow label="Border radius"><Stepper value={s.radius ?? 0} max={40} onChange={value => onPatchStyle({ radius: value })} /></PropertyRow>
      <PropertyRow label="Align"><AlignPicker value={s.align} onChange={align => onPatchStyle({ align })} /></PropertyRow>
    </>}
    {block.kind === "Video" && <>
      <div className={styles.propertyColumn}><span>Video thumbnail URL</span><input type="text" value={block.src ?? ""} onChange={event => onPatch({ src: event.target.value })} /></div>
      <div className={styles.propertyColumn}><span>Video link</span><input type="url" value={block.href ?? ""} onChange={event => onPatch({ href: event.target.value })} /></div>
      <div className={styles.propertyColumn}><span>Alt text</span><input type="text" value={block.alt ?? ""} onChange={event => onPatch({ alt: event.target.value })} /></div>
    </>}
    {block.kind === "Divider" && <>
      <PropertyRow label="Color"><input type="color" value={s.color ?? "#dcd9e0"} onChange={event => onPatchStyle({ color: event.target.value })} /></PropertyRow>
      <PropertyRow label="Thickness"><Stepper value={s.thickness ?? 1} min={1} max={12} onChange={value => onPatchStyle({ thickness: value })} /></PropertyRow>
      <PropertyRow label="Padding"><Stepper value={s.padding ?? 20} max={60} onChange={value => onPatchStyle({ padding: value })} /></PropertyRow>
    </>}
    {block.kind === "Spacer" && <PropertyRow label="Height"><Stepper value={s.height ?? 44} min={8} max={160} suffix="px" onChange={value => onPatchStyle({ height: value })} /></PropertyRow>}
    {block.kind === "List" && <>
      <div className={styles.toggleRow}><span>Ordered list</span><input type="checkbox" checked={Boolean(block.ordered)} onChange={event => onPatch({ ordered: event.target.checked })} /></div>
      <PropertyRow label="Font size"><Stepper value={s.fontSize ?? 15} min={10} max={28} onChange={value => onPatchStyle({ fontSize: value })} /></PropertyRow>
      <PropertyRow label="Text color"><input type="color" value={s.color ?? style.textColor} onChange={event => onPatchStyle({ color: event.target.value })} /></PropertyRow>
      <PropertyRow label="Align"><AlignPicker value={s.align} onChange={align => onPatchStyle({ align })} /></PropertyRow>
      <div className={styles.propertyColumn}><span>Items (one per line)</span><textarea value={blockText(block, "en")} onChange={event => onPatch({ text: event.target.value })} /></div>
    </>}
    {block.kind === "Social" && <div className={styles.propertyColumn}><span>Social links</span>
      {socialItems.map((item, index) => <div className={styles.itemEditorRow} key={`${item.network}-${index}`}>
        <select value={item.network} onChange={event => { socialItems[index] = { ...item, network: event.target.value as SocialItem["network"] }; onPatch({ items: socialItems }); }}>
          {(["Facebook", "X", "Instagram", "LinkedIn", "YouTube", "TikTok"] as const).map(network => <option key={network}>{network}</option>)}
        </select>
        <input type="url" value={item.href} onChange={event => { socialItems[index] = { ...item, href: event.target.value }; onPatch({ items: socialItems }); }} />
        <button title="Remove" onClick={() => onPatch({ items: socialItems.filter((_, i) => i !== index) })}><X size={13} /></button>
      </div>)}
      <button type="button" className={styles.addItemButton} onClick={() => onPatch({ items: [...socialItems, { network: "Facebook", href: "https://" }] })}><Plus size={12} /> Add social link</button>
    </div>}
    {block.kind === "Menu" && <div className={styles.propertyColumn}><span>Menu items</span>
      {menuItems.map((item, index) => <div className={styles.itemEditorRow} key={index}>
        <input type="text" value={item.label} onChange={event => { menuItems[index] = { ...item, label: event.target.value }; onPatch({ items: menuItems }); }} />
        <input type="url" value={item.href} onChange={event => { menuItems[index] = { ...item, href: event.target.value }; onPatch({ items: menuItems }); }} />
        <button title="Remove" onClick={() => onPatch({ items: menuItems.filter((_, i) => i !== index) })}><X size={13} /></button>
      </div>)}
      <button type="button" className={styles.addItemButton} onClick={() => onPatch({ items: [...menuItems, { label: "New item", href: "https://" }] })}><Plus size={12} /> Add menu item</button>
      <PropertyRow label="Align"><AlignPicker value={s.align} onChange={align => onPatchStyle({ align })} /></PropertyRow>
    </div>}
    {block.kind === "HTML" && <div className={styles.propertyColumn}><span>Custom HTML</span><textarea value={block.text} onChange={event => onPatch({ text: event.target.value })} style={{ fontFamily: "monospace" }} /></div>}
    {(block.kind === "Title" || block.kind === "Paragraph") && <>
      {block.kind === "Title" && <PropertyRow label="Heading">
        <select value={String(s.fontSize ?? 34)} onChange={event => onPatchStyle({ fontSize: Number(event.target.value) })}>
          <option value="34">H1 · 34px</option><option value="28">H2 · 28px</option><option value="22">H3 · 22px</option>
        </select>
      </PropertyRow>}
      <PropertyRow label="Text color"><ColorControl value={s.color ?? (block.kind === "Title" ? "#2e3c47" : style.textColor)} onChange={color => onPatchStyle({ color })} /></PropertyRow>
      <PropertyRow label="Link color"><ColorControl value={s.linkColor ?? style.linkColor} onChange={linkColor => onPatchStyle({ linkColor })} /></PropertyRow>
      <PropertyRow label="Line height"><select value={String(s.lineHeight ?? (block.kind === "Title" ? 1.2 : 1.5))} onChange={event => onPatchStyle({ lineHeight: Number(event.target.value) })}>{[1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2].map(value => <option key={value} value={value}>{value.toFixed(1)}</option>)}</select></PropertyRow>
      <PropertyRow label="Letter spacing"><Stepper value={s.letterSpacing ?? 0} min={-5} max={20} onChange={letterSpacing => onPatchStyle({ letterSpacing })} /></PropertyRow>
      <div className={styles.propertySection}>BLOCK OPTIONS</div>
      <div className={styles.paddingHead}><b>Padding</b><label><span>More options</span><input type="checkbox" aria-label="More padding options" disabled /></label></div>
      <PropertyRow label="All sides"><Stepper value={s.contentPadding ?? 10} min={0} max={60} onChange={contentPadding => onPatchStyle({ contentPadding })} /></PropertyRow>
      <div className={styles.hideRow}><span>Hide on</span><div className={styles.hidePicker}>
        <button type="button" className={(s.hideOn ?? "none") === "none" ? styles.hideActive : undefined} onClick={() => onPatchStyle({ hideOn: "none" })}>OFF</button>
        <button type="button" aria-label="Hide on desktop" className={s.hideOn === "desktop" ? styles.hideActive : undefined} onClick={() => onPatchStyle({ hideOn: "desktop" })}><Monitor size={15}/></button>
        <button type="button" aria-label="Hide on mobile" className={s.hideOn === "mobile" ? styles.hideActive : undefined} onClick={() => onPatchStyle({ hideOn: "mobile" })}><Smartphone size={15}/></button>
      </div></div>
    </>}
  </div>;
}

function RowProperties({ row, onPatch, onSetCellWidth, onAddColumn, onRemoveCell, onClose }: {
  row: EmailRow;
  onPatch: (patch: Partial<EmailRow>) => void;
  onSetCellWidth: (cellId: string, width: number) => void;
  onAddColumn: () => void;
  onRemoveCell: (cellId: string) => void;
  onClose: () => void;
}) {
  return <div className={styles.properties}>
    <div className={styles.propertyHead}><b>ROW PROPERTIES</b><button title="Close" onClick={onClose}><X size={16} /></button></div>
    <PropertyRow label="Row background"><input type="color" value={row.bg ?? "#ffffff"} onChange={event => onPatch({ bg: event.target.value })} /></PropertyRow>
    <PropertyRow label="Padding"><Stepper value={row.padding ?? 10} max={60} suffix="px" onChange={padding => onPatch({ padding })} /></PropertyRow>
    <div className={styles.propertyColumn}><span>Columns ({row.cells.length})</span>
      <button type="button" className={styles.addItemButton} disabled={row.cells.length >= 4} onClick={onAddColumn}><Plus size={12} /> Add column</button>
      {row.cells.map(cell => <div className={styles.cellWidths} key={cell.id}>
        <label>Column width
          <input type="number" min={5} max={100} value={cell.width} onChange={event => onSetCellWidth(cell.id, Number(event.target.value) || cell.width)} />
          <span>{cell.width}%</span>
          {row.cells.length > 1 && <button type="button" onClick={() => onRemoveCell(cell.id)} title="Remove column"><Trash2 size={12} /></button>}
        </label>
      </div>)}
    </div>
  </div>;
}

// --- Template gallery ---------------------------------------------------------

type GalleryTemplate = (typeof emailTemplates)[number];

export function EmailTemplateGallery({ locale, onApply, onClose }: { locale: Locale; onApply: (template: GalleryTemplate) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [workspaceTemplates, setWorkspaceTemplates] = useState<GalleryTemplate[]>([]);
  const [editorFilter, setEditorFilter] = useState<"All" | "Drag-and-Drop Editor" | "HTML Editor" | "Plain-text Editor">("All");
  const [selectedId, setSelectedId] = useState(emailTemplates[0]?.id ?? "");
  useEffect(() => {
    void fetch("/api/resources/email-templates").then(r => r.json()).then(d => setWorkspaceTemplates(((d.data ?? []) as Array<{ id: string; name: string; status: string; description: string; data: Record<string, unknown> }>).filter(row => row.status !== "Archived").map(row => {
      const config = row.data.config && typeof row.data.config === "object" ? row.data.config as Record<string, unknown> : row.data;
      const mode = String(row.data.emailEditorMode ?? config.emailEditorMode ?? "html");
      return { id: row.id, name: `${row.name} (workspace)`, editor: mode === "drag" ? "Drag-and-Drop Editor" as const : mode === "plain" ? "Plain-text Editor" as const : "HTML Editor" as const, category: String(row.data.category ?? "Workspace"), subject: String(row.data.subject ?? ""), preheader: "", description: row.description || "Saved in Templates", config, ...(mode === "plain" ? { plain: String(row.data.body ?? "") } : { html: String(row.data.body ?? "") }), ...(Array.isArray(config.emailRows) ? { rows: config.emailRows as EmailRow[] } : {}) };
    }))).catch(() => {});
  }, []);
  const templates = [...workspaceTemplates, ...emailTemplates];
  const filtered = templates.filter(template =>
    (editorFilter === "All" || template.editor === editorFilter) &&
    `${template.name} ${template.category} ${template.subject}`.toLowerCase().includes(query.toLowerCase()));
  const selected = filtered.find(template => template.id === selectedId) ?? filtered[0];
  return <div className={styles.galleryOverlay} onMouseDown={onClose}>
    <div className={styles.gallery} onMouseDown={event => event.stopPropagation()}>
      <div className={styles.galleryHead}>
        <h2>{translate(locale, "Choose a template")}</h2>
        <button className={styles.testModalClose} style={{ position: "static" }} onClick={onClose} aria-label={translate(locale, "Close")}><X size={17} /></button>
      </div>
      <div className={styles.galleryFilters}>
        <span className={styles.search}><Eye size={14} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={translate(locale, "Search")} aria-label={translate(locale, "Search")} /></span>
        {(["All", "Drag-and-Drop Editor", "HTML Editor", "Plain-text Editor"] as const).map(filter => <button key={filter} className={className(styles.chip, editorFilter === filter && styles.chipActive)} onClick={() => setEditorFilter(filter)}>{filter.replace(" Editor", "")}</button>)}
      </div>
      <div className={styles.galleryBody}>
        <div className={styles.galleryList}>
          <div className={styles.galleryGrid}>
            {filtered.map(template => <button key={template.id} className={className(styles.galleryCard, selected?.id === template.id && styles.cardActive)} onClick={() => setSelectedId(template.id)}>
              <span className={styles.editorTag}>{template.editor.replace(" Editor", "")}</span>
              <b>{template.name}</b>
              <small>{template.category} · {template.subject}</small>
              <small>{template.description}</small>
            </button>)}
            {!filtered.length && <p className={styles.catalogPane}>No templates match this search.</p>}
          </div>
        </div>
        <div className={styles.galleryPreview}>
          {selected && <>
            <h3>{selected.name}</h3>
            <p className={styles.meta}>{selected.editor} · {selected.category}</p>
            <div className={styles.previewFrame}>
              <p className={styles.pTitle}>{selected.subject}</p>
              {selected.preheader && <p className={styles.pText}>{selected.preheader}</p>}
              {selected.rows && selected.rows.map(row => row.cells.map(cell => cell.blocks.map(block => {
                const rendered = <CanvasBlockBody key={block.id} block={block} locale="en" style={defaultStyle()} />;
                return <div key={block.id}>{rendered}</div>;
              })))}
              {selected.html && <pre>{selected.html.slice(0, 700)}{selected.html.length > 700 ? "…" : ""}</pre>}
              {selected.plain && <pre>{selected.plain}</pre>}
            </div>
          </>}
        </div>
      </div>
      <div className={styles.galleryFooter}>
        <button className={styles.cancel} onClick={onClose}>{translate(locale, "Cancel")}</button>
        <button className={styles.apply} disabled={!selected} onClick={() => selected && onApply(selected)}>{translate(locale, "Apply template")}</button>
      </div>
    </div>
  </div>;
}

// --- Preview & test modal ------------------------------------------------------

export function TestModal({ locale, draft, variantIndex = 0, initialRecipient, initialVariantId, initialCustomUser, initialLocale, close }: { locale: Locale; draft: EmailCampaignLike; variantIndex?: number; initialRecipient?:string; initialVariantId?:string; initialCustomUser?:Record<string, unknown>; initialLocale?: string; close: () => void }) {
  const workspaceId = String(draft.config?.workspaceId ?? "local");
  const catalogData = useCatalogWorkspace();
  const workspace = { ...useWorkspaceLiquid(), ...catalogData.workspace };
  const [mode, setMode] = useState<"random" | "existing" | "custom">(initialCustomUser ? "custom" : "existing");
  const [recipient, setRecipient] = useState(initialRecipient ?? (draft.channel === "sms" || draft.channel === "whatsapp" ? "" : draft.channel === "email" ? "" : "user_1"));
  const [customUser, setCustomUser] = useState(initialCustomUser ? JSON.stringify(initialCustomUser, null, 2) : '{\n  "user_id": "custom_1",\n  "email": "custom@example.com",\n  "first_name": "Custom",\n  "language": "en"\n}');
  const [previewUser, setPreviewUser] = useState<PreviewUser>({ first_name: "Sofia", last_name: "Chen", email: "sofia@example.com", language: "en", country: "US", ...initialCustomUser });
  const [previewLookup, setPreviewLookup] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [randomPreviewId, setRandomPreviewId] = useState("");
  const [variantId, setVariantId] = useState(initialVariantId ?? String(draft.config?.previewVariantId ?? campaignVariants({...draft,channel:draft.channel??"email"})[variantIndex]?.id ?? ""));
  const [testLocale, setTestLocale] = useState(initialLocale ?? "en");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [dark, setDark] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [delivery,setDelivery]=useState<{configured:boolean;enabled:boolean;provider:string}|null>(null);
  useEffect(()=>{const c=new AbortController();fetch("/api/messages/capability",{signal:c.signal}).then(r=>r.json()).then(p=>setDelivery((p.channels??[]).find((v:{channel:string})=>v.channel===(draft.channel??"email"))??null)).catch(()=>{});return()=>c.abort();},[draft.channel]);

  const variants = emailVariantList(draft);
  const isEmail = draft.channel === "email";
  const isWhatsapp = draft.channel === "whatsapp";
  const current = variants.find(v=>v.id===variantId) ?? variants[variantIndex] ?? variants[0];
  const selectedIndex=Math.max(0,campaignVariants({...draft,channel:draft.channel??"email"}).findIndex(v=>v.id===variantId));
  const selectedEmailDraft=variantDraft({...draft,channel:draft.channel??"email"},selectedIndex);
  const rows = isEmail && selectedEmailDraft.config?.emailEditorEngine !== "grapesjs-mjml" ? variantRows(selectedEmailDraft, selectedIndex) : [];
  const htmlBody = isEmail && selectedEmailDraft.config?.emailEditorMode!=="plain" && !rows.length ? selectedEmailDraft.body ?? "" : "";
  const plainBody = isEmail && selectedEmailDraft.config?.emailEditorMode==="plain" ? selectedEmailDraft.body ?? "" : "";
  const configuredSending = (current?.sending ?? selectedEmailDraft.config?.emailSending ?? {}) as Record<string, unknown>;
  const workspaceSending = workspace.emailPreferences ? emailPreferenceCampaignDefaults(workspace.emailPreferences).emailSending : undefined;
  const selectedSender = workspace.emailPreferences?.sending.senders.find(sender => `${sender.localPart}@${sender.domain}`.toLowerCase() === String(configuredSending.fromAddress ?? "").toLowerCase());
  const sendingInfo: Record<string, unknown> = { ...workspaceSending, ...(selectedSender ? { fromName: selectedSender.displayName } : {}), ...configuredSending };
  const localeAliases: Record<string, string> = { zh: "zh-CN", "zh-cn": "zh-CN", zh_cn: "zh-CN", en_us: "en" };
  const normalizedTestLocale = localeAliases[testLocale.toLowerCase()] ?? testLocale;
  const previewLocale = (emailLocales.some(item => item.code === normalizedTestLocale) ? normalizedTestLocale : "en") as EmailEditorLocale;
  const previewLanguage = testLocale.trim() || "en";
  const previewAttributes = { ...previewUser, language: previewLanguage, attributes: { ...(previewUser.attributes as Record<string, unknown> ?? {}), language: previewLanguage } };
  const subjectLine = localizedEmailField(current?.subject ?? selectedEmailDraft.subject ?? "", sendingInfo.subjectTranslations, previewLanguage);
  const preheader = localizedEmailField(String(sendingInfo.preheader ?? ""), sendingInfo.preheaderTranslations, previewLanguage);
  const whatsappVariants = isWhatsapp ? normalizeWhatsAppVariants(draft as never) : [];
  const whatsappTemplates = isWhatsapp ? customWhatsAppTemplates(draft) : [];
  const whatsappVariant = whatsappVariants.find(item => item.id === (variantId || current?.id)) ?? whatsappVariants[0];

  const applyPreviewUser = (user: Record<string, unknown>) => setPreviewUser({
    ...user,
    first_name: String(user.first_name ?? user.firstName ?? "there"),
    last_name: String(user.last_name ?? user.lastName ?? ""),
    email: String(user.email ?? ""),
    language: String(user.language ?? testLocale),
    country: String(user.country ?? ""),
  });

  const parseCustomUser = () => {
    const value: unknown = JSON.parse(customUser);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Enter a JSON object.");
    return value as Record<string, unknown>;
  };

  const loadExisting = async () => {
    const query = recipient.trim();
    if (!query) return;
    setPreviewLookup(""); setPreviewBusy(true);
    try {
      const response = await fetch(`/api/users?${new URLSearchParams({ q: query, limit: "20", workspaceId })}`);
      if (!response.ok) throw new Error("Unable to load preview user.");
      const { data } = await response.json();
      const user = (data as Array<Record<string, unknown>>).find(item => item.id === query || String(item.email ?? "").toLowerCase() === query.toLowerCase());
      if (!user) throw new Error("No user matches that email or external ID.");
      applyPreviewUser({ ...((user.attributes ?? {}) as Record<string, unknown>), ...user, user_id: user.id });
      setPreviewLookup(`Previewing as ${user.email || user.id}.`);
    } catch (error) {
      setPreviewLookup(error instanceof Error ? error.message : "Unable to load preview user.");
    } finally { setPreviewBusy(false); }
  };

  const pickRandom = async () => {
    setPreviewBusy(true); setPreviewLookup("");
    try {
      const response = await fetch(`/api/users?${new URLSearchParams({ limit: "100", workspaceId })}`);
      if (!response.ok) throw new Error("Unable to load preview users.");
      const { data } = await response.json();
      const available = (data as Array<{ id: string; email?: string; firstName?: string; attributes?: Record<string, unknown>; reachable: boolean }>).filter(item => item.reachable);
      const candidates = available.filter(item => item.id !== randomPreviewId);
      const user = candidates[Math.floor(Math.random() * candidates.length)] ?? available[0];
      if (!user) throw new Error("There are no reachable users in this workspace.");
      applyPreviewUser({ ...user.attributes, ...user, user_id: user.id });
      setRandomPreviewId(user.id);
      if (!isEmail && draft.channel !== "sms") setRecipient(user.email || user.id);
      setPreviewLookup(`Previewing as ${user.email || user.id}.`);
    } catch (error) {
      setPreviewLookup(error instanceof Error ? error.message : "Unable to load preview users.");
    } finally { setPreviewBusy(false); }
  };

  const send = async () => {
    setState("sending"); setError(""); setResult(null);
    try {
      let parsedCustom: Record<string, unknown> | undefined;
      if (mode === "custom") {
        try { parsedCustom = parseCustomUser(); }
        catch { throw new Error("Custom user attributes must be a valid JSON object."); }
        applyPreviewUser(parsedCustom);
      }
      const response = await fetch(`/api/campaigns/${draft.id}/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipient, mode, previewUserId: mode === "random" ? randomPreviewId : undefined, customUser: parsedCustom, variantId: variantId || current?.id, locale: previewLanguage, snapshot: draft }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(payload.error ?? "The test request failed."));
      setResult(payload);
      setState("sent");
    } catch (error) {
      setError(error instanceof Error ? error.message : "The test request failed.");
      setState("error");
    }
  };

  const testUsesPhone = draft.channel === "sms" || draft.channel === "kakao";
  const webhook = result?.webhook as { delivered?: boolean; attempts?: Array<{ statusCode?: number | null; outcome?: string; responseBody?: string; error?: string; durationMs?: number }>; url?: string; method?: string } | undefined;
  const attempt = webhook?.attempts?.at(-1);

  const frameStyle = { maxWidth: device === "mobile" ? 340 : 600, width: "100%", margin: "0 auto" } as CSSProperties;
  const savedStyle = { ...defaultStyle(), ...((selectedEmailDraft.config?.emailStyle ?? {}) as Record<string, never>) };
  const rowsHtml = resolveLiquidPreview(`<table role="presentation" width="100%" style="border-collapse:collapse">${rows.map(row => `<tr><td style="padding:${row.padding ?? 10}px;${row.bg ? `background:${row.bg};` : ""}"><table role="presentation" width="100%" style="border-collapse:collapse"><tr>${row.cells.map(cell => `<td width="${cell.width}%" style="vertical-align:top;padding:0 8px">${cell.blocks.map(block => block.style?.hideOn === device ? "" : `<div style="padding:${blockPadding(block)}px">${blockToHtml(block, previewLocale, savedStyle)}</div>`).join("")}</td>`).join("")}</tr></table></td></tr>`).join("")}</table>`, previewAttributes, previewLocale, workspace);
  const channelValuesPreview = (draft.config?.channelValues ?? {}) as Record<string, unknown>;
  const messageSubject = current?.subject ?? selectedEmailDraft.subject ?? "";
  const messageBody = current?.body ?? draft.body ?? "";
  const channelPreviews: Array<[string, ReactNode]> = [
    ["push", <div key="push" style={{ border: "1px solid #d9d5df", borderRadius: 18, padding: 16, background: dark ? "#1d1d27" : "#f6f5f9" }}><b>{messageSubject || "Title"}</b><p style={{ margin: "6px 0 8px" }}>{messageBody || "Your message will appear here."}</p><small>{String(channelValuesPreview.summaryAndroid ?? "now")}</small></div>],
    ["iam", <div key="iam" style={{ border: "1px solid #d9d5df", borderRadius: 10, padding: 16, textAlign: "center" }}><b>{messageSubject || "Message title"}</b><p style={{ margin: "8px 0 12px" }}>{messageBody || "Message body"}</p><button type="button" style={{ padding: "9px 18px", border: 0, borderRadius: 5, background: "#008294", color: "#fff", fontWeight: 700 }}>{String(channelValuesPreview.buttonText ?? "Shop now")}</button></div>],
    ["content", <div key="content" style={{ border: "1px solid #d9d5df", borderRadius: 8, padding: 14 }}><small>{String(channelValuesPreview.category ?? "Promotions")}</small><b style={{ display: "block" }}>{messageSubject || "Card title"}</b><p style={{ margin: "6px 0 0" }}>{messageBody || "Card description"}</p>{Boolean(channelValuesPreview.pinned) && <small>Pinned to top</small>}</div>],
    ["banner", <div key="banner" style={{ borderRadius: 8, padding: 14, background: dark ? "#2a2438" : "#efeaf7", display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}><div><b>{messageSubject || "Banner title"}</b><p style={{ margin: "4px 0 0", fontSize: 13 }}>{messageBody || "Banner message"}</p></div><button type="button" style={{ padding: "8px 14px", border: 0, borderRadius: 5, background: "#008294", color: "#fff" }}>{String(channelValuesPreview.buttonLabel ?? "Learn more")}</button></div>],
    ["sms", <div key="sms" style={{ border: "1px solid #d9d5df", borderRadius: 12, padding: 12, background: dark ? "#1d1d27" : "#e7f5ee" }}><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{messageBody || "Write your message"}{channelValuesPreview.appendStop !== false ? "\n\nTxt STOP to end" : ""}</p><small style={{ textAlign: "right", display: "block" }}>{String(channelValuesPreview.sendingNumber ?? "+1 415 555 0100")}</small></div>],
    ["line", <div key="line" style={{ border: "1px solid #d9d5df", borderRadius: 12, padding: 12, background: dark ? "#1d1d27" : "#e7f5ee" }}><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{messageBody || "Write a LINE message"}</p></div>],
  ];
  const channelPreview = channelPreviews.find(([channel]) => channel === draft.channel);
  const multichannelChannels = Array.isArray(channelValuesPreview.channels) ? channelValuesPreview.channels as string[] : [];
  const multichannelContent = (channelValuesPreview.channelContent ?? {}) as Record<string, string>;

  return <div className={styles.modalBackdrop} onMouseDown={close}>
    <section role="dialog" aria-modal="true" aria-label="Preview and test" className={styles.testModal} onMouseDown={event => event.stopPropagation()}>
      <button className={styles.testModalClose} onClick={close} aria-label={translate(locale, "Close")}><X size={17} /></button>
      <div className={styles.testBody}>
        <h2>{translate(locale, "Preview and test")}</h2>
        <p>{draft.channel === "webhook" ? "Send a real request through the protected webhook delivery service and inspect the endpoint response." : isWhatsapp ? "Simulate a WhatsApp test delivery in the local activity log. No Meta API or device is contacted." : isEmail ? delivery?.configured&&delivery.enabled?`Preview with user data or send a test through ${delivery.provider}.`:"Preview with user data and prepare a test message. Live email delivery is unavailable in this workspace." : "Preview with sample user data, then write a test delivery event to the local activity log."}</p>
        <div className={styles.testGrid}>
          <label className={styles.testField}>{translate(locale, "Preview as")}
            <select value={mode} onChange={event => { setMode(event.target.value as typeof mode); setPreviewLookup(""); setResult(null); setState("idle"); if (event.target.value === "random") { setRandomPreviewId(""); if (draft.channel !== "sms") setRecipient(""); } }}>
              <option value="random">Random user</option>
              <option value="existing">Existing user</option>
              <option value="custom">Custom user</option>
            </select>
          </label>
          {mode === "existing" && <label className={styles.testField}>{isEmail ? "Email or external user ID" : testUsesPhone ? "Test phone number (E.164)" : "External user ID"}
            <input value={recipient} onChange={event => { setRecipient(event.target.value); setPreviewLookup(""); }} />
          </label>}
          {isEmail && mode === "existing" && <button type="button" className={styles.sendButton} style={{ alignSelf: "end" }} disabled={!recipient.trim() || previewBusy} onClick={() => void loadExisting()}>{previewBusy ? "Loading…" : "Load preview user"}</button>}
          {mode === "random" && <button type="button" className={styles.sendButton} style={{ alignSelf: "end" }} disabled={previewBusy} onClick={() => void pickRandom()}>Load random user</button>}
          {mode === "random" && isEmail && <label className={styles.testField}>Test email address
            <input type="email" value={recipient} onChange={event => setRecipient(event.target.value)} placeholder="tester@example.com"/>
          </label>}
          {mode === "random" && testUsesPhone && <label className={styles.testField}>Test phone number (E.164)<input type="tel" value={recipient} onChange={event => setRecipient(event.target.value)}/></label>}
          {mode === "custom" && (isEmail || isWhatsapp || testUsesPhone) && <label className={styles.testField}>Test recipient
            <input value={recipient} onChange={event => setRecipient(event.target.value)}/>
          </label>}
          {mode === "custom" && <label className={styles.testField}>Custom user attributes
            <textarea value={customUser} onChange={event => setCustomUser(event.target.value)} aria-label="Custom user attributes" />
          </label>}
          {(campaignVariants({...draft,channel:draft.channel??"email"}).length > 1) && <label className={styles.testField}>Variant
            <select value={variantId || current?.id} onChange={event => setVariantId(event.target.value)}>
              {campaignVariants({...draft,channel:draft.channel??"email"}).map(v=><option value={v.id} key={v.id}>{v.name}</option>)}
            </select>
          </label>}
          <label className={styles.testField}>Locale<input value={testLocale} onChange={event => setTestLocale(event.target.value)} /></label>
        </div>
        {mode === "custom" && <button type="button" className={styles.sendButton} style={{ marginBottom: 14 }} onClick={() => { try { applyPreviewUser(parseCustomUser()); setPreviewLookup("Previewing as a custom user."); } catch { setPreviewLookup("Enter a valid JSON object for preview attributes."); } }}>Apply custom user to preview</button>}
        {previewLookup && <p role="status">{previewLookup}</p>}
        {isEmail && <>
          <div className={styles.deviceToggle}>
            <button className={device === "desktop" ? styles.deviceActive : ""} onClick={() => setDevice("desktop")}><Monitor size={13} /> Desktop</button>
            <button className={device === "mobile" ? styles.deviceActive : ""} onClick={() => setDevice("mobile")}><Smartphone size={13} /> Mobile</button>
            <button className={dark ? styles.deviceActive : ""} onClick={() => setDark(!dark)}><Moon size={13} /> Dark mode</button>
          </div>
          <div className={styles.emailTestEnvelope} style={frameStyle}>
            <p className={styles.tFrom}>From: {resolveLiquidPreview([sendingInfo?.fromName, sendingInfo?.fromAddress ? `<${sendingInfo.fromAddress}>` : ""].filter(Boolean).join(" "), previewAttributes, previewLocale, workspace) || "Sender not configured"}</p>
            <p className={styles.tSubject}>{resolveLiquidPreview(subjectLine, previewAttributes, previewLocale, workspace)}</p>
            {preheader && <p className={styles.tPreheader}>{resolveLiquidPreview(preheader, previewAttributes, previewLocale, workspace)}</p>}
          </div>
          {rows.length
            ? <iframe title="Email preview" sandbox="" className={className(styles.emailTestFrame, device === "mobile" && styles.mobile, dark && styles.darkMode)} style={frameStyle} srcDoc={rowsHtml} />
            : htmlBody
              ? <iframe title="Email preview" sandbox="" className={className(styles.emailTestFrame, device === "mobile" && styles.mobile, dark && styles.darkMode)} style={frameStyle} srcDoc={resolveLiquidPreview(htmlBody, previewAttributes, previewLocale, workspace)} />
              : <div className={className(styles.emailTestFrame, device === "mobile" && styles.mobile, dark && styles.darkMode)} style={frameStyle}>
                  <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{resolveLiquidPreview(plainBody, previewAttributes, previewLocale, workspace)}</pre>
                </div>}
        </>}
        {draft.channel === "webhook" && <div className={styles.emailTestEnvelope}><NativeMessagePreview draft={selectedEmailDraft} profile={previewAttributes} language={previewLanguage}/></div>}
        {isWhatsapp && whatsappVariant && <div style={frameStyle}><WhatsAppPreview key={whatsappVariant.id} variant={whatsappVariant} templates={whatsappTemplates} profile={previewAttributes}/></div>}
        {channelPreview && <div className={className(styles.emailTestFrame, dark && styles.darkMode)} style={frameStyle}><NativeMessagePreview draft={variantDraft({...draft,channel:draft.channel??"email"},Math.max(0,campaignVariants({...draft,channel:draft.channel??"email"}).findIndex(v=>v.id===variantId)))} profile={{...previewUser,colorScheme:dark?"dark":"light"}} language={testLocale}/></div>}
        {draft.channel === "multichannel" && <div className={className(styles.emailTestFrame, dark && styles.darkMode)} style={frameStyle}>
          <p className={styles.tSubject}>{subjectLine}</p>
          {(multichannelChannels.length ? multichannelChannels : ["Email", "Push notification"]).map(channel => <div key={channel} style={{ border: "1px solid #d9d5df", borderRadius: 8, padding: 10, marginBottom: 8 }}><small>{channel}</small><p style={{ margin: "4px 0 0", fontSize: 13 }}>{multichannelContent[channel] || messageBody || `Write the ${channel.toLowerCase()} message`}</p></div>)}
        </div>}
        {draft.id&&["email","push"].includes(draft.channel??"")&&<ShareMessagePreview source="campaign" workspaceId={workspaceId} sourceId={draft.id}
          draft={{...selectedEmailDraft,body:isEmail?(htmlBody||selectedEmailDraft.body||plainBody):selectedEmailDraft.body}}
          language={previewLanguage} plain={isEmail&&selectedEmailDraft.config?.emailEditorMode==="plain"}/>}
        <div style={{ marginTop: 16 }}>
          <button className={styles.sendButton} disabled={state === "sending" || previewBusy || mode === "random" && (!randomPreviewId || isEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.trim())) || (mode === "random" || isEmail || isWhatsapp || draft.channel === "sms") && !recipient.trim()} onClick={() => void send()}>{state === "sending" ? "Sending…" : isWhatsapp ? "Record simulated test" : isEmail ? delivery?.configured&&delivery.enabled?"Send test":"Prepare test" : "Send test"}</button>
        </div>
        {state === "sent" && !webhook && <div className={styles.testSuccess}><Eye size={16} /><span>{String((result?.capability as {status?:string;mode?:string})?.status??"prepared")==="delivered"?"Delivery confirmed":(result?.capability as {mode?:string})?.mode==="provider"?"Accepted by provider":"Test message prepared"} for {String(result?.recipient ?? recipient)}. {String((result?.capability as {reason?:string})?.reason??"")}</span></div>}
        {state === "sent" && isEmail && result?.message !== undefined && <details><summary>Compiled test message</summary><pre style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(result.message, null, 2)}</pre><button className={styles.sendButton} onClick={() => { const artifact = result.message as { mime?: string }; const blob = new Blob([artifact.mime ?? JSON.stringify(result.message, null, 2)], { type: artifact.mime ? "message/rfc822" : "application/json" }); const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = artifact.mime ? "compiled-email-test.eml" : "compiled-email-test.json"; anchor.click(); URL.revokeObjectURL(url); }}>Download test message</button></details>}
        {state === "sent" && webhook && <div className={className(webhook.delivered ? styles.testSuccess : styles.testError, styles.webhookResult)}>
          <b>{attempt?.statusCode ? `${attempt.statusCode} ${attempt.outcome}` : attempt?.outcome ?? "failed"}</b>
          <span>{webhook.method} {webhook.url}</span>
          <small>{attempt?.durationMs ?? 0} ms</small>
          {attempt?.responseBody && <pre>{attempt.responseBody}</pre>}
          {attempt?.error && <pre>{attempt.error}</pre>}
        </div>}
        {state === "error" && <p className={styles.testError}>{error || "The test request failed."}</p>}
      </div>
    </section>
  </div>;
}

// --- Shared message editor (html / plain / template / operator) -----------------

export function EmailMessageEditor({ locale, mode, variantName, draft, save, onClose, onSendingSettings, onModeChange, onOpenTest, assistContext }: {
  assistContext?: AssistContext;
  locale: Locale;
  mode: EditorMode;
  variantName: string;
  draft: EmailCampaignLike;
  save: (patch: SavePatch) => Promise<boolean>;
  onClose: () => void;
  onSendingSettings: () => void;
  onModeChange: (mode: EditorMode) => void;
  onOpenTest: () => void;
}) {
  if (mode === "drag") return <GrapesEmailEditor assistContext={assistContext} locale={locale} draft={draft} variantName={variantName} save={save} onClose={onClose} onSendingSettings={onSendingSettings} onOpenTest={onOpenTest} />;
  return <GeneralEmailEditor assistContext={assistContext} locale={locale} mode={mode} variantName={variantName} draft={draft} save={save} onClose={onClose} onSendingSettings={onSendingSettings} onModeChange={onModeChange} onOpenTest={onOpenTest} />;
}

function GeneralEmailEditor({ locale, mode, variantName, draft, save, onClose, onSendingSettings, onModeChange, onOpenTest, assistContext }: {
  assistContext?: AssistContext;
  locale: Locale; mode: Exclude<EditorMode, "drag">; variantName: string; draft: EmailCampaignLike;
  save: (patch: SavePatch) => Promise<boolean>; onClose: () => void; onSendingSettings: () => void;
  onModeChange: (mode: EditorMode) => void; onOpenTest: () => void;
}) {
  const sending = (draft.config?.emailSending ?? {}) as Record<string, unknown>;
  const catalogData = useCatalogWorkspace();
  const workspace = { ...useWorkspaceLiquid(), ...catalogData.workspace };
  const [subject, setSubject] = useState(draft.subject ?? "");
  const [preheader, setPreheader] = useState(typeof sending.preheader === "string" ? sending.preheader : "");
  const [body, setBody] = useState(variantBody(draft));
  const [plain,setPlain]=useState(String(draft.config?.emailPlainText??"")),[plainCustomized,setPlainCustomized]=useState(draft.config?.emailPlainTextCustomized===true),[amp,setAmp]=useState(String(draft.config?.emailAmp??"")),[attachments,setAttachments]=useState<EmailAttachment[]>((draft.config?.emailAttachments??[]) as EmailAttachment[]),[operatorError,setOperatorError]=useState(""),[operatorBusy,setOperatorBusy]=useState(false);

  const [personalizationOpen, setPersonalizationOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(mode === "template");
  const [operatorPrompt, setOperatorPrompt] = useState("Create a warm welcome email with a first-purchase offer.");
  const codeRef = useRef<HTMLTextAreaElement | null>(null);
  const [contentSection,setContentSection] = useState("Design and Build");
  const [expandContent,setExpandContent] = useState(true);
  const [inlineCss,setInlineCss] = useState(draft.config?.emailCssInlining !== false);
  const [promotion,setPromotion] = useState(() => normalizeGmailPromotion(draft.config?.emailGmailPromotion));
  const labels: Record<EditorMode, string> = { operator: "Create with Operator", drag: "Drag-and-drop editor", html: "HTML code editor", plain: "Plain-text editor", template: "Templates" };

  const insertAtCursor = (token: string) => {
    const el = codeRef.current;
    if (!el) { setBody(value => value + token); return; }
    const start = el.selectionStart ?? body.length;
    const next = `${body.slice(0, start)}${token}${body.slice(el.selectionEnd ?? start)}`;
    setBody(next);
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = start + token.length; });
  };

  const persist = () => save({ subject, body, config: { ...draft.config, emailEditorMode: mode, emailGmailPromotion:promotion,emailCssInlining:inlineCss, emailPlainText:plain,emailPlainTextCustomized:plainCustomized,emailAmp:amp,emailAttachments:attachments,emailSending: { ...sending, preheader } } });
  const autoSaveState = useAutoSave(persist, [subject, preheader, body, plain,plainCustomized,amp,attachments,promotion,inlineCss]);
  const saveAndClose = async () => { if (await persist()) onClose(); };
  const saveAndSending = async () => { if (await persist()) onSendingSettings(); };
  const issues = mode === "html" ? liquidIssues(body) : [];

  const applyTemplate = (template: (typeof emailTemplates)[number]) => {
    if (template.rows) {
      void save({ subject: template.subject, body: rowsToPlainText(template.rows), config: { ...draft.config, emailEditorMode: "drag", emailEditorEngine: "grapesjs-mjml", emailRows: template.rows, emailStyle: normalizeStyle(draft.config?.emailStyle), emailSending: { ...sending, preheader: template.preheader } } });
      onModeChange("drag");
    } else if (template.html) {
      void save({ subject: template.subject, body: template.html, config: { ...draft.config, emailEditorMode: "html", emailSending: { ...sending, preheader: template.preheader } } });
      onModeChange("html");
    } else if (template.plain) {
      void save({ subject: template.subject, body: template.plain, config: { ...draft.config, emailEditorMode: "plain", emailSending: { ...sending, preheader: template.preheader } } });
      onModeChange("plain");
    }
    setGalleryOpen(false);
  };

  const generateOperator = async () => { setOperatorBusy(true);setOperatorError("");try{const response=await fetch("/api/messages/assist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...assistContext??messageAssistScope(draft),prompt:operatorPrompt})}),result=await response.json();if(!response.ok)throw new Error(result.error);await save({subject:result.subject,body:result.html,config:{...draft.config,emailEditorMode:"html"}});onModeChange("html");}catch(e){setOperatorError(e instanceof Error?e.message:"Generation failed.");}finally{setOperatorBusy(false);} };


  if (mode === "html") return <section className={sendingStyles.page} aria-label="HTML code editor">
    <header className={sendingStyles.header}><b>{draft.name}</b><span>{saveStateLabel(autoSaveState)}</span></header>
    <nav className={sendingStyles.iconRail} aria-label="Email editor sections"><button title="Sending settings" onClick={()=>void saveAndSending()}><Mail size={22}/></button><button className={sendingStyles.iconActive} title="Content" onClick={()=>setContentSection("Design and Build")}><FileCode2 size={22}/></button><button title="Preview & Test" onClick={()=>void persist().then(ok=>{if(ok)onOpenTest();})}><Eye size={22}/></button></nav>
    <aside className={sendingStyles.sideRail}><div className={sendingStyles.railTitle}>CONTENT<button aria-label="Back to campaign" onClick={()=>void saveAndClose()}><ChevronLeft size={15}/></button></div>{["Design and Build","Link Management","Gmail Promotion","Personalization","Languages"].map(name=><button key={name} className={contentSection===name?sendingStyles.navActive:""} onClick={()=>setContentSection(name)}>{name}</button>)}<hr className={sourceStyles.navSeparator}/><small>Create with Operator</small><button onClick={()=>setContentSection("Personalization")}>Liquid</button><button onClick={()=>void persist().then(ok=>{if(ok)onModeChange("operator");})}>Copy</button></aside>
    <main className={sendingStyles.formArea}>
      {contentSection==="Design and Build"&&<EmailSourceTools html={body} onHtml={setBody} plain={plain} onPlain={setPlain} customized={plainCustomized} onCustomized={setPlainCustomized} amp={amp} onAmp={setAmp} inputRef={codeRef}/>}
      {contentSection==="Gmail Promotion"&&<GmailPromotionFields value={promotion} onChange={setPromotion}/>}
      {contentSection==="Personalization"&&<CatalogPersonalizationPanel data={catalogData} onInsert={token=>{insertAtCursor(token);setContentSection("Design and Build");}} onClose={()=>setContentSection("Design and Build")}/>}
      {contentSection==="Languages"&&<><h2>Languages</h2><p>Manage localized subject lines and preheaders in Sending Settings. Content falls back to the default language.</p><button onClick={()=>void saveAndSending()}>Manage languages</button></>}
      {contentSection==="Link Management"&&<><h2>Link Management</h2><p>Add a unique alias to each link to track clicks.</p>{[...body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)].map((match,index)=><div key={index} className={sourceStyles.card}><p>{match[1]}</p><label>Link alias<input className={sourceStyles.fullField} value={/data-link-alias=["']([^"']*)/.exec(match[0])?.[1]??""} onChange={e=>{const next=match[0].replace(/\sdata-link-alias=["'][^"']*["']/gi,"").replace(/>$/,` data-link-alias="${e.target.value.replaceAll('"','&quot;')}">`);setBody(body.slice(0,match.index)+next+body.slice((match.index??0)+match[0].length));}}/></label></div>)}{!/<a\b/i.test(body)&&<p>No links yet. Add an HTML link to manage it here.</p>}</>}
    </main>
    <aside className={sendingStyles.preview+" "+sourceStyles.sourcePreview}>{contentSection==="Gmail Promotion"?<GmailPromotionCode value={promotion}/>:<><div className={sourceStyles.previewControls}><h2>Preview</h2><label><input type="checkbox" checked={expandContent} onChange={e=>setExpandContent(e.target.checked)}/>Expand Content Blocks</label></div><p><b>From:</b> {String(sending.fromName??"")} {String(sending.fromAddress??"")}</p><iframe title="Email HTML preview" className={sourceStyles.previewFrame} sandbox="" srcDoc={resolveLiquidPreview(body,undefined,"en",expandContent?workspace:{...workspace,contentBlocks:Object.fromEntries(Object.keys(workspace.contentBlocks??{}).map(name=>[name,`<div style="padding:10px;border:1px dashed #ccc;color:#777">Content block: ${escapeHtml(name)}</div>`]))}) || "<p style='text-align:center;margin-top:160px;color:#777'>No content available for preview</p>"}/><small>Actual rendering may not be identical to this preview depending on the user&apos;s environment</small><label className={sendingStyles.checkbox}><input type="checkbox" checked={inlineCss} onChange={e=>setInlineCss(e.target.checked)}/>CSS inlining {inlineCss?"enabled":"disabled"}</label></>}</aside>
    <footer className={sendingStyles.footer+" "+sourceStyles.sourceFooter}><span>{issues.length?issues.join(" · "):""}</span><button onClick={()=>downloadHtmlFile("email.html",applyGmailPromotion(body,promotion))}>Download file</button><button className={sendingStyles.done} onClick={()=>void saveAndClose()}>Done</button></footer>
  </section>;

  return <section className={styles.genPage} aria-label={translate(locale, labels[mode])}>
    <header className={styles.genHeader}>
      <button className={styles.back} onClick={() => void saveAndClose()}><ChevronLeft size={16} /> {translate(locale, "Back to campaign")}</button>
      <div className={styles.title}><b>{translate(locale, labels[mode])}</b><small>{draft.name} · {variantName} · {saveStateLabel(autoSaveState)}</small></div>
      <button className={styles.action} onClick={onOpenTest}><Eye size={14} /> {translate(locale, "Preview and test")}</button>
      <button className={styles.action} onClick={() => void saveAndSending()}><Mail size={14} /> {translate(locale, "Sending settings")}</button>
      <button className={styles.action + " " + styles.primary} onClick={() => void saveAndClose()}>{translate(locale, "Save")}</button>
    </header>
    <div className={styles.genBody}>
      <main className={styles.genMain}>
        <div className={styles.genCanvasLabel}>{translate(locale, "Email preview")} · {mode === "plain" ? "plain text" : "600 px"}</div>
        {mode === "plain" && <article className={styles.plainFrame}>{resolveLiquidPreview(body || "Write your plain-text email on the left.", undefined, "en", workspace)}</article>}
        {(mode === "template" || mode === "operator") && <article className={styles.emailFrame}>
          <p className={styles.tSubject}>{subject || "Message preview"}</p>
          <div style={{ display: "grid", placeItems: "center", minHeight: 180, border: "1px dashed #c9c2d8", borderRadius: 8, color: "#8d8698", fontSize: 13, padding: 20, textAlign: "center" }}>
            {mode === "template" ? "Pick a template from the gallery to load it into the right editor." : "Describe the email and generate a draft."}
          </div>
        </article>}
      </main>
      <aside className={styles.genSide}>
        <h2>{translate(locale, labels[mode])}</h2>
        <p>{mode === "plain" ? "Write the plain-text version. Users on clients without HTML rendering receive exactly this."
          : mode === "template" ? "Choose a template, then make changes in the editor."
          : "Describe the email you want to create."}</p>
        {mode === "plain" && <>
          <label className={styles.genField}>{translate(locale, "Subject line")}<input value={subject} onChange={event => setSubject(event.target.value)} /></label>
          <label className={styles.genField}>{translate(locale, "Preheader")}<input value={preheader} onChange={event => setPreheader(event.target.value)} /></label>
          <label className={styles.genField}>Plain text<textarea ref={codeRef} aria-label="Email plain-text source" value={body} onChange={e=>setBody(e.target.value)}/></label>
          <EmailAttachments value={attachments} onChange={setAttachments}/>
          <InboxVision html={body} subject={subject}/>
          <button type="button" className={styles.personalizationToggle} onClick={() => setPersonalizationOpen(!personalizationOpen)}><Sparkles size={13} /> {translate(locale, "Personalization")}</button>
          {personalizationOpen && <div className={styles.leftPanel} style={{ marginTop: 10 }}><PersonalizationMenu title="Insert into plain text" onInsert={insertAtCursor} /></div>}
          <div className={styles.modeNote}>Personalization, content blocks, and link tracking are available in this local editor.</div>
        </>}
        {mode === "operator" && <>
          <label className={styles.genField}>Prompt<textarea value={operatorPrompt} onChange={event => setOperatorPrompt(event.target.value)} /></label>
          <button type="button" className={styles.sendButton} disabled={operatorBusy} onClick={()=>void generateOperator()}><Sparkles size={14} /> {operatorBusy?"Generating…":translate(locale, "Generate email")}</button>{operatorError&&<p role="alert">{operatorError}</p>}
        </>}
        {mode === "template" && <button type="button" className={styles.sendButton} onClick={() => setGalleryOpen(true)}><LayoutDashboard size={14} /> {translate(locale, "Choose a template")}</button>}
      </aside>
    </div>
    {galleryOpen && <EmailTemplateGallery locale={locale} onApply={applyTemplate} onClose={() => setGalleryOpen(false)} />}
  </section>;
}
