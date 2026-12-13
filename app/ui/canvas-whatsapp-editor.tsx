"use client";

import { navigateTabs } from "./tab-strip";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, Info, Send, Sparkles, X } from "lucide-react";
import type { CanvasNode } from "@/lib/canvas-model";
import { normalizeWhatsAppVariants, renderWhatsAppVariant, customWhatsAppTemplates, validateWhatsAppCampaign } from "@/lib/whatsapp-model";
import CanvasWhatsAppComposer from "./canvas-whatsapp-composer";
import CanvasMessageDelivery from './canvas-message-delivery';
import styles from "./canvas-sms-editor.module.css";

type Config = NonNullable<CanvasNode["config"]>;
export default function CanvasWhatsAppEditor({ node, canvasId, workspaceId="local",quietEnabled=false,connected, onDone, testAvailable = true, onOtherChannel,channelControls }: {
  node: CanvasNode; canvasId: string;workspaceId?:string;quietEnabled?:boolean; connected: boolean; onDone: (config: Config) => void; testAvailable?: boolean; onOtherChannel?: (channel: string, config: Config) => void; channelControls?:(config:Config)=>React.ReactNode;
}) {
  const [config, setConfig] = useState<Config>({ ...node.config, channel: "whatsapp" });
  const [section, setSection] = useState("channels");
  const [review, setReview] = useState(false);
  const patch = (values: Config) => setConfig(current => ({ ...current, ...values }));
  const panel = useRef<HTMLDivElement>(null);
  const draft = { body: config.message, config };
  const variants = normalizeWhatsAppVariants(draft);
  const issues = validateWhatsAppCampaign(draft);
  const incomplete = !config.subscriptionGroupId || !config.whatsappVariants || config.whatsappSetupStage === "type" || issues.length > 0;
  const done = () => onDone({ ...config, message: renderWhatsAppVariant(variants[0], customWhatsAppTemplates(draft)), whatsappVariants: !config.whatsappVariants ? variants.map(v => ({ ...v, mode: "template", templateId: "" })) : variants });
  useEffect(() => {
    const overflow = document.body.style.overflow;
    const focused = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => { document.body.style.overflow = overflow; focused?.focus(); };
  }, []);
  useEffect(() => {
    if (JSON.stringify(config) === JSON.stringify(node.config ?? {})) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [config, node.config]);
  if (typeof document === "undefined") return null;
  return createPortal(<div className={styles.backdrop} onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); if (review) setReview(false); else done(); }
    if (event.key === "Tab" && panel.current) {
      const elements = Array.from(panel.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, select:not(:disabled), a[href]')).filter(element => element.getClientRects().length);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}><div className={styles.dialog} style={{maxWidth:1234}} role="dialog" aria-modal="true" aria-label={`${node.label} WhatsApp step editor`} tabIndex={-1} ref={panel}>
    <aside className={styles.stepColumn}><div className={styles.stepCard}><div className={styles.stepName}>{node.label}</div>{!connected && <div className={styles.disconnected}>DISCONNECTED</div>}<div className={`${styles.stepMessage} ${incomplete ? styles.incomplete : ""}`}>{incomplete && <div className={styles.incompleteTitle}><Info size={12}/> Incomplete Messages</div>}<button onClick={() => setSection("channels")}><Send size={16}/> Messages</button><div><img width="15" height="17" alt="" src="/braze-whatsapp/whatsapp.svg"/></div></div><p><ArrowDown size={18}/><span>All users who enter this step advance to the next step</span></p></div><button className={styles.done} onClick={done}>Done</button></aside>
    <main className={styles.main} style={{minHeight:section === "delivery" ? 636 : 0, marginRight:section === "delivery" || !config.subscriptionGroupId ? 0 : -4}}><header className={styles.header}>Set up Messages<button aria-label="BrazeAI Operator" aria-expanded={review} onClick={() => setReview(!review)}><Sparkles size={23}/></button></header><div className={styles.body}>
      <nav className={styles.tabs} role="tablist" onKeyDown={navigateTabs} aria-label="Message step"><button role="tab" aria-selected={section === "channels"} tabIndex={section === "channels" ? 0 : -1} onClick={() => setSection("channels")}>Messaging channels</button><button role="tab" aria-selected={section === "delivery"} tabIndex={section === "delivery" ? 0 : -1} onClick={() => setSection("delivery")}>Delivery settings</button></nav>
      {section === "delivery" ? <div className={styles.delivery}><CanvasMessageDelivery config={config} workspaceId={workspaceId} quietEnabled={quietEnabled} change={patch}/></div> : <CanvasWhatsAppComposer config={config} patch={patch} canvasId={canvasId} nodeId={node.id} testAvailable={testAvailable} channelControls={channelControls?.(config)} onChannel={channel => onOtherChannel?.(channel, config)}/>}
    </div></main>
    {review && <div className={styles.liquidBackdrop} onClick={() => setReview(false)}><section className={styles.liquidPanel} role="dialog" aria-label="Message review" onClick={event => event.stopPropagation()}><button className={styles.textButton} aria-label="Close message review" onClick={() => setReview(false)}><X size={18}/></button><h4>Message review</h4><p>Local formatting and configuration checks</p>{incomplete ? <ul>{!config.subscriptionGroupId && <li>Select a subscription group.</li>}{issues.map(issue => <li key={issue}>{issue}</li>)}</ul> : <p>Message content and subscription group are configured.</p>}</section></div>}

  </div></div>, document.body);
}
