export type LandingQuestion = { id: string; label: string; type: string; required?: boolean; options?: string[] };

export function publishedLandingData(page: { status: string; data: Record<string, unknown> }): Record<string, unknown> | null {
  if (page.status !== "Published") return null;
  const snapshot = page.data.published;
  const values = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot as Record<string, unknown> : page.data;
  const slug = values.slug ?? page.data.slug;
  return typeof slug === "string" && slug ? { ...values, slug } : null;
}

export function landingSurveyAnswers(questions: LandingQuestion[], answers: Record<string, unknown>) {
  const values = questions.map(question => {
    const value = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
    if (value == null || typeof value === "string" && !value.trim() || Array.isArray(value) && !value.length) {
      if (question.required) throw new Error(`${question.label} is required.`);
      return [question.id, null] as const;
    }
    if (question.type === "rating" && (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 5)) throw new Error("Select a rating from 1 to 5.");
    if (question.type === "single_choice" && (typeof value !== "string" || !question.options?.includes(value))) throw new Error("Select a valid option.");
    if (question.type === "multiple_choice" && (!Array.isArray(value) || new Set(value).size !== value.length || value.some(option => typeof option !== "string" || !question.options?.includes(option)))) throw new Error("Select valid options.");
    if (question.type === "text" && (typeof value !== "string" || value.length > 5000)) throw new Error("Answer must contain at most 5,000 characters.");
    return [question.id, value] as const;
  });
  return Object.fromEntries(values);
}
