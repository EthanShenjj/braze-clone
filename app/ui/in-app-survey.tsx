"use client";

import { useId, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { type InAppVariant } from "@/lib/in-app-model";
import { surveyHelperText, type InAppSurvey } from "@/lib/in-app-survey";
import { Badge, Card, FormField, Tabs, styles } from "./workspace-kit";

export default function InAppSurveyComposer({ variant, update, settings, test }: { variant: InAppVariant & { survey: InAppSurvey }; update: (variant: InAppVariant) => void; settings: ReactNode; test: ReactNode }) {
  const [section, setSection] = useState("Compose");
  const [tab, setTab] = useState("Survey");
  const [width, setWidth] = useState("Mobile");
  const [reset, setReset] = useState(0);
  const { survey } = variant;
  const patch = (changes: Partial<InAppSurvey>) => update({ ...variant, survey: { ...survey, ...changes } });
  const moveChoice = (index: number, delta: number) => {
    const choices = [...survey.choices];
    [choices[index], choices[index + delta]] = [choices[index + delta], choices[index]];
    patch({ choices });
  };

  return <div className={styles.form}>
    <Tabs values={["Compose", "Settings", ...(test ? ["Test"] : [])]} value={section} onChange={setSection}/>
    {section === "Settings" ? settings : section === "Test" ? test : <div className={styles.grid}>
    <Card title="Survey preview" actions={<select aria-label="Preview device" value={width} onChange={event => setWidth(event.target.value)}><option>Mobile</option><option>Desktop</option></select>}>
      <div className={styles.surveyStage}>
        <SurveyPreview key={`${variant.id}:${tab}:${reset}:${survey.multiple}`} survey={survey} confirmation={tab === "Confirmation"} mobile={width === "Mobile"}/>
      </div>
      <button type="button" className="link-button" onClick={() => setReset(reset + 1)}>Reset preview</button>
    </Card>
    <Card title="Simple Survey">
      <div className={styles.form}>
        <Tabs values={["Survey", "Confirmation"]} value={tab} onChange={setTab}/>
        {tab === "Survey" ? <>
          <FormField label="Theme color"><input type="color" value={survey.color} onChange={event => patch({ color: event.target.value })}/></FormField>
          <FormField label="Question"><input value={survey.title} onChange={event => patch({ title: event.target.value })}/></FormField>
          <FormField label="Body (optional)"><textarea rows={2} value={survey.body} onChange={event => patch({ body: event.target.value })}/></FormField>
          <FormField label="Helper text (optional)"><input value={surveyHelperText(survey)} onChange={event => patch({ helperText: event.target.value })}/></FormField>
          <FormField label="Answer type"><select value={survey.multiple ? "multiple" : "single"} onChange={event => {
            const multiple = event.target.value === "multiple";
            patch({ multiple, helperText: surveyHelperText({ ...survey, multiple }) });
          }}><option value="single">Single choice</option><option value="multiple">Multiple choice</option></select></FormField>
          <div className={styles.statusLine}><strong>Choices</strong><Badge>{survey.choices.length} / 12</Badge></div>
          {survey.choices.map((choice, index) => <div className={styles.surveyChoice} key={choice.id}>
            <input className={styles.input} aria-label={`Choice ${index + 1}`} value={choice.label} onChange={event => patch({ choices: survey.choices.map(item => item.id === choice.id ? { ...item, label: event.target.value } : item) })}/>
            <button type="button" className="secondary small" aria-label={`Move choice ${index + 1} up`} disabled={index === 0} onClick={() => moveChoice(index, -1)}><ArrowUp size={14}/></button>
            <button type="button" className="secondary small" aria-label={`Move choice ${index + 1} down`} disabled={index === survey.choices.length - 1} onClick={() => moveChoice(index, 1)}><ArrowDown size={14}/></button>
            <button type="button" className="secondary small" aria-label={`Remove choice ${index + 1}`} disabled={survey.choices.length <= 2} onClick={() => patch({ choices: survey.choices.filter(item => item.id !== choice.id) })}><X size={14}/></button>
          </div>)}
          <button type="button" className="secondary" disabled={survey.choices.length >= 12} onClick={() => patch({ choices: [...survey.choices, { id: crypto.randomUUID(), label: "" }] })}><Plus size={14}/> Add choice</button>
          <FormField label="Submit label"><input value={survey.submitLabel} onChange={event => patch({ submitLabel: event.target.value })}/></FormField>
        </> : <>
          <FormField label="Confirmation title"><input value={survey.confirmationTitle} onChange={event => patch({ confirmationTitle: event.target.value })}/></FormField>
          <FormField label="Confirmation body"><textarea value={survey.confirmationBody} onChange={event => patch({ confirmationBody: event.target.value })}/></FormField>
        </>}
      </div>
    </Card>
    </div>}
  </div>;
}

export function SurveyPreview({ survey, confirmation = false, mobile = true }: { survey: InAppSurvey; confirmation?: boolean; mobile?: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const name = useId();
  const showConfirmation = confirmation || submitted;
  const valid = selected.some(id => survey.choices.some(choice => choice.id === id));
  return <div className={styles.surveyCard} style={{ maxWidth: mobile ? 330 : 520, borderTopColor: survey.color, accentColor: survey.color }}>
    <h4>{showConfirmation ? survey.confirmationTitle : survey.title}</h4>
    <p>{showConfirmation ? survey.confirmationBody : survey.body}</p>
    {showConfirmation ? <span role="status">{submitted ? "Preview submitted" : "Confirmation preview"}</span> : <>
      {survey.helperText && <small>{surveyHelperText(survey)}</small>}
      <fieldset aria-label="Survey answers">{survey.choices.map(choice => <label key={choice.id}><input name={name} type={survey.multiple ? "checkbox" : "radio"} checked={selected.includes(choice.id)} onChange={event => setSelected(survey.multiple ? event.target.checked ? [...selected, choice.id] : selected.filter(id => id !== choice.id) : [choice.id])}/>{choice.label}</label>)}</fieldset>
      <button type="button" className="primary" disabled={!valid} onClick={() => setSubmitted(true)}>{survey.submitLabel}</button>
    </>}
  </div>;
}
