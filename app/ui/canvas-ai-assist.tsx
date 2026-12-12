"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import styles from "./canvas-ai-assist.module.css";

export type AssistContext = { workspaceId: string; canvasId: string; nodeId: string };
type Email = { subject: string; html: string };
type Result = Partial<Email> & { suggestions?: string[]; simulated?: boolean; error?: string };

export function CanvasAIAssist({ title, context, channel, operation, component, messageType, source = "", children, onClose }: {
  title: string;
  context: AssistContext;
  channel: string;
  operation: "canvas-email" | "canvas-variants";
  component?: string;
  messageType?: string;
  source?: string;
  children: (result: Result, close: () => void) => ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [goal, setGoal] = useState("");
  const [tone, setTone] = useState("");
  const [language, setLanguage] = useState("English");
  const [details, setDetails] = useState("");
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => {
    pending.current?.abort();
    dialog.current?.close();
    onClose();
  };
  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    return () => {
      pending.current?.abort();
      element?.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, []);

  async function generate() {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setResult(undefined);
    setError("");
    const prompt = [
      goal && `Goal: ${goal}`, tone && `Tone: ${tone}`, `Language: ${language}`,
      source && `Reference copy: ${source.slice(0, 5000)}`, details,
    ].filter(Boolean).join("\n");
    try {
      const response = await fetch("/api/messages/assist", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
        body: JSON.stringify({ ...context, operation, channel, component, messageType, prompt }),
      });
      const value: Result = await response.json();
      if (!response.ok) throw new Error(value.error ?? "Generation failed.");
      if (!request.signal.aborted) setResult(value);
    } catch (error) {
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : "Generation failed.");
    } finally {
      if (pending.current === request) pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-label={title} className={styles.dialog} onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>{title}</h2><button type="button" className="secondary" onClick={close}>Close</button></header>
    <form onSubmit={event => { event.preventDefault(); void generate(); }}>
      <fieldset disabled={busy}>
        <label>Goal<input value={goal} onChange={event => setGoal(event.target.value)} maxLength={1200} autoFocus /></label>
        <label>Tone<input value={tone} onChange={event => setTone(event.target.value)} maxLength={160} /></label>
        <label>Copy language<select value={language} onChange={event => setLanguage(event.target.value)}>
          {["English", "Simplified Chinese", "Japanese", "Korean", "French", "Spanish", "German"].map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Additional instructions<textarea value={details} onChange={event => setDetails(event.target.value)} maxLength={3000}/></label>
        {source && <details><summary>Component copy sent for generation</summary><pre>{source.slice(0, 5000)}</pre></details>}
      </fieldset>
      <p>The AI service receives the fields above. Use sample information.</p>
      <button type="submit" className="primary" disabled={busy || !(goal.trim() || details.trim() || source.trim())}>
        {busy ? "Generating…" : result ? "Regenerate" : "Generate"}
      </button>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && <section aria-label="Generated options">
      {result.simulated && <p role="status">Simulated AI response</p>}
      {children(result, close)}
    </section>}
  </dialog>;
}

export function EmailSuggestionReview({ current, suggestion, canReplaceBody, apply }: {
  current: Email; suggestion: Email; canReplaceBody: boolean; apply: (value: Partial<Email>) => void;
}) {
  const [subject, setSubject] = useState(true);
  const [body, setBody] = useState(canReplaceBody);
  const [copied, setCopied] = useState("");
  const isolated = (html: string) => "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" + html;
  return <>
    <div className={styles.comparison}>
      {[["Current email", current], ["Generated email", suggestion]].map(([label, value]) => {
        const email = value as Email;
        return <section key={String(label)}>
          <h3>{String(label)}</h3><p>{email.subject || "No subject"}</p>
          <iframe title={String(label)} sandbox="" srcDoc={isolated(email.html)} />
        </section>;
      })}
    </div>
    <label><input type="checkbox" checked={subject} onChange={event => setSubject(event.target.checked)} /> Apply subject</label>
    {canReplaceBody ? <label><input type="checkbox" checked={body} onChange={event => setBody(event.target.checked)} /> Apply HTML body</label> :
      <button type="button" className="secondary" onClick={() => {
        const document = new DOMParser().parseFromString(suggestion.html, "text/html");
        void navigator.clipboard.writeText(document.body.textContent ?? "").then(
          () => setCopied("Copied generated copy."), () => setCopied("Unable to copy generated copy."),
        );
      }}>Copy generated text</button>}
    {copied && <p role="status">{copied}</p>}
    <footer><button type="button" className="primary" disabled={!subject && !body}
      onClick={() => apply({ ...(subject ? { subject: suggestion.subject } : {}), ...(body ? { html: suggestion.html } : {}) })}>Apply to draft</button></footer>
  </>;
}

const liquidExpressions = (text: string) => text.match(/{{[\s\S]*?}}|{%[\s\S]*?%}/g) ?? [];

export function VariantSuggestionReview({ values, existing, source, slots, apply }: {
  values: string[]; existing: string[]; source: string; slots: number; apply: (values: string[]) => void;
}) {
  const [selected, setSelected] = useState<number[]>([]);
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const seen = new Set(existing.map(normalize));
  const tokens = liquidExpressions(source);
  return <>
    <p>{slots} variant slots available</p>
    {values.map((value, index) => {
      const key = normalize(value);
      const invalid = seen.has(key) ? "Duplicate" : tokens.some(token => !value.includes(token)) ? "Missing Liquid expression" : "";
      seen.add(key);
      const checked = selected.includes(index);
      return <label className={styles.suggestion} key={index}><input type="checkbox" checked={checked}
        disabled={Boolean(invalid) || !checked && selected.length >= slots}
        onChange={() => setSelected(current => checked ? current.filter(item => item !== index) : [...current, index])}/>
        <span>{value}{invalid && <small>{invalid}</small>}</span></label>;
    })}
    <footer><button type="button" className="primary" disabled={!selected.length}
      onClick={() => apply(selected.map(index => values[index]))}>Apply selected variants</button></footer>
  </>;
}
