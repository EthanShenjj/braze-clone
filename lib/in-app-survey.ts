export type InAppSurvey = {
  color: string;
  title: string;
  body: string;
  helperText: string;
  multiple: boolean;
  choices: Array<{ id: string; label: string }>;
  submitLabel: string;
  confirmationTitle: string;
  confirmationBody: string;
};

export function surveyHelperText(survey: Pick<InAppSurvey, "helperText" | "multiple">) {
  if (survey.helperText === "Select one.") return survey.multiple ? "Select one or more." : "Select one.";
  if (survey.helperText === "Select one or more.") return survey.multiple ? "Select one or more." : "Select one.";
  return survey.helperText;
}

export function defaultInAppSurvey(): InAppSurvey {
  return {
    color: "#087f8c", title: "What would you like to see next?", body: "", helperText: "Select one.", multiple: false,
    choices: [{ id: "choice_1", label: "Choice 1" }, { id: "choice_2", label: "Choice 2" }],
    submitLabel: "Submit", confirmationTitle: "Thank you", confirmationBody: "Your response has been recorded.",
  };
}

export function inAppSurveyIssues(value: unknown): string[] {
  if (!value || typeof value !== "object") return ["Invalid survey configuration."];
  const survey = value as InAppSurvey;
  if (typeof survey.multiple !== "boolean" || typeof survey.color !== "string" || !/^#[\da-f]{6}$/i.test(survey.color)) return ["Choose a valid survey theme and answer type."];
  if ([survey.title, survey.body, survey.helperText, survey.submitLabel, survey.confirmationTitle, survey.confirmationBody].some(v => typeof v !== "string")) return ["Invalid survey text."];
  if (!survey.title.trim()) return ["Enter a survey question."];
  if (!Array.isArray(survey.choices) || survey.choices.length < 2 || survey.choices.length > 12) return ["Add between 2 and 12 survey choices."];
  if (survey.choices.some(choice => typeof choice?.id !== "string" || !choice.id || typeof choice.label !== "string" || !choice.label.trim()) || new Set(survey.choices.map(choice => choice.id)).size !== survey.choices.length) return ["Enter a label for each survey choice and use unique choice IDs."];
  return survey.submitLabel.trim() && survey.confirmationTitle.trim() ? [] : ["Enter a submit label and confirmation title."];
}

export function surveyAnswerLabels(survey: InAppSurvey, answer: unknown): string[] {
  if (!Array.isArray(answer) || !answer.length || !survey.multiple && answer.length !== 1 || answer.some(id => typeof id !== "string") || new Set(answer).size !== answer.length) throw new Error("Select a valid survey answer.");
  const selected = survey.choices.filter(choice => answer.includes(choice.id));
  if (selected.length !== answer.length) throw new Error("Select a valid survey answer.");
  return selected.map(choice => choice.label);
}
