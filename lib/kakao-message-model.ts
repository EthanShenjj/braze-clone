import type { MessageDraft } from "./campaign-shared.ts";

export function kakaoRecipient(profile?: Record<string, unknown>) {
  const phone = String(profile?.phone ?? profile?.phone_number ?? "").replace(/[ ()-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : "";
}

function kakaoVariables(value: unknown): Record<string, string> {
  const variables = typeof value === "string" ? JSON.parse(value.trim() || "{}") : value ?? {};
  if (!variables || typeof variables !== "object" || Array.isArray(variables) ||
    Object.values(variables).some(item => typeof item !== "string")) {
    throw new Error("Enter KakaoTalk template variables as a JSON object with text values.");
  }
  return variables;
}

export function kakaoConfigurationIssues(draft: MessageDraft): string[] {
  const issues: string[] = [];
  const values = (draft.config?.channelValues ?? {}) as Record<string, unknown>;
  if (!String(draft.config?.subscriptionGroupId ?? "").trim()) issues.push("Select a KakaoTalk subscription group.");
  const templateId = values.kakaoTemplateId;
  if (typeof templateId !== "string" || !templateId.trim()) issues.push("Enter the gateway's KakaoTalk template ID.");
  try { kakaoVariables(values.kakaoTemplateVariables); }
  catch { issues.push("Enter KakaoTalk template variables as a JSON object with text values."); }
  return issues;
}

export function compileKakaoMessage(draft: MessageDraft, render: (source: string) => string) {
  const issues = kakaoConfigurationIssues(draft);
  if (issues.length) throw new Error(issues.join(" "));
  const values = draft.config?.channelValues as Record<string, unknown>;
  return {
    templateId: String(values.kakaoTemplateId).trim(),
    variables: Object.fromEntries(Object.entries(kakaoVariables(values.kakaoTemplateVariables))
      .map(([key, value]) => [key, render(value)])),
  };
}
