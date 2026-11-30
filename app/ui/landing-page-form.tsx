"use client";
import { useState, type FormEvent } from "react";
import { landingSurveyAnswers, type LandingQuestion } from "@/lib/landing-page-model";
import { FormField, Notice, requestJson, styles } from "./workspace-kit";
export default function LandingPageForm({ slug, publicationId, collectEmail, buttonLabel, questions, previewMessage }: { slug?: string; publicationId?: string; previewMessage?: string; collectEmail: boolean; buttonLabel: string; questions: LandingQuestion[] }) {
  const [email, setEmail] = useState(""); const [consent, setConsent] = useState(false); const [answers, setAnswers] = useState<Record<string, unknown>>({}); const [error, setError] = useState(""); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  if (!collectEmail && !questions.length) return null;
  if (message) return <><Notice>{message}</Notice>{!slug && <button type="button" className="secondary" onClick={() => { setMessage(""); setEmail(""); setConsent(false); setAnswers({}); }}>Reset preview</button>}</>;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const validated = landingSurveyAnswers(questions, answers);
      if (!slug) { setMessage(previewMessage || "Thank you."); return; }
      const result = await requestJson<{ message: string }>(`/api/pages/${encodeURIComponent(slug)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, consent, answers: validated, publicationId }),
      });
      setMessage(result.message);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to submit.");
    } finally { setBusy(false); }
  };

  return <form className={styles.form} style={{ marginTop: 32 }} onSubmit={submit}>
    {collectEmail && <FormField label="Email address"><input type="email" value={email} onChange={e => setEmail(e.target.value)} required/></FormField>}
    {questions.map(q => <fieldset key={q.id} style={{ border: "1px solid #ded8e4", borderRadius: 6, padding: 20 }}><legend>{q.label}{q.required ? " *" : ""}</legend>{q.type === "text" ? <FormField label="Your answer"><textarea required={q.required} maxLength={5000} value={String(answers[q.id] ?? "")} onChange={e => setAnswers({ ...answers, [q.id]: e.target.value })}/></FormField> : q.type === "rating" ? <FormField label="Rating"><select required={q.required} value={String(answers[q.id] ?? "")} onChange={e => setAnswers({ ...answers, [q.id]: e.target.value ? Number(e.target.value) : "" })}><option value="">Select a rating</option>{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select></FormField> : q.options?.map(option => <label className={styles.checkRow} key={option}><input type={q.type === "multiple_choice" ? "checkbox" : "radio"} name={q.id} checked={q.type === "multiple_choice" ? (answers[q.id] as string[] ?? []).includes(option) : answers[q.id] === option} onChange={e => setAnswers({ ...answers, [q.id]: q.type === "multiple_choice" ? e.target.checked ? [...(answers[q.id] as string[] ?? []), option] : (answers[q.id] as string[] ?? []).filter(v => v !== option) : option })}/>{option}</label>)}</fieldset>)}
    {collectEmail && <label className={styles.checkRow}><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/>I agree to receive email updates.</label>}
    {error && <Notice error>{error}</Notice>}<button className="primary" disabled={busy}>{busy ? "Submitting…" : buttonLabel}</button>
  </form>;
}
