import { allocation, campaignVariants, type MessageDraft } from "./campaign-shared.ts";
import { campaignRepeats } from "./campaign-optimization.ts";
import { conversionConfigurationIssues } from "./campaign-form-model.ts";

export const winningVariantMode = "winning-variant";
const supported = ["email", "push", "sms", "whatsapp", "line", "iam", "content", "banner"];
export type ExperimentMetric = "opened" | "clicked" | "conversion";
export type ExperimentFallback = "send-best" | "pause";
type Draft = MessageDraft & { conversion?: string };

export function winningVariantEnabled(draft: MessageDraft) {
  return draft.config?.optimizationMode === winningVariantMode;
}

export function winningVariantMetrics(draft: MessageDraft): ExperimentMetric[] {
  if (draft.channel === "email") return ["clicked", "opened", "conversion"];
  if (draft.channel === "push") return ["opened", "conversion"];
  if (["sms", "whatsapp"].includes(draft.channel)) return ["clicked", "conversion"];
  return ["conversion"];
}

export function winningVariantSettings(draft: MessageDraft) {
  const input = draft.config?.winningVariant as Record<string, unknown> | undefined;
  const metric = (input?.metric ?? winningVariantMetrics(draft)[0]) as ExperimentMetric;
  return {
    metric,
    hours: Number(input?.hours ?? (metric === "conversion" ? 24 : 4)),
    samplePercent: Number(input?.samplePercent ?? 20),
    fallback: (input?.fallback ?? "send-best") as ExperimentFallback,
  };
}

export function winningVariantIssues(draft: Draft) {
  const settings = winningVariantSettings(draft);
  if (draft.config?.decisioning || !supported.includes(draft.channel)) return ["Winning Variant is unavailable for this channel."];
  if ((draft.schedule ?? "One time") !== "One time" || campaignRepeats(draft)) return ["Choose a single-send Campaign to use Winning Variant."];
  if (allocation(draft).weights.filter(weight => weight > 0).length < 2) return ["Give at least two message variants a positive allocation."];
  const issues: string[] = [];
  if (!winningVariantMetrics(draft).includes(settings.metric)) issues.push("Choose an available experiment metric.");
  if (settings.metric === "conversion" && ((!draft.conversion && !Array.isArray(draft.config?.conversionEvents)) || conversionConfigurationIssues(draft).length)) {
    issues.push("Configure a valid primary conversion event.");
  }
  if (!Number.isSafeInteger(settings.hours) || settings.hours < 1 || settings.hours > 720) issues.push("Enter an experiment duration from 1 to 720 hours.");
  if (!Number.isFinite(settings.samplePercent) || settings.samplePercent < 1 || settings.samplePercent >= 100) {
    issues.push("Send the test to 1% or more of the treatment audience and reserve some users for the winner.");
  }
  if (!["send-best", "pause"].includes(settings.fallback)) issues.push("Choose what should happen when no variant wins with confidence.");
  return issues;
}

export type ExperimentVariant = { id: string; name: string; assigned: number; sent: number; responded: number };
export type WinningVariantResult = { winnerId: string | null; reason: "significant" | "best-observed" | "insufficient-evidence" | "no-exposure" };

export function emptyExperimentVariants(draft: MessageDraft): ExperimentVariant[] {
  const weights = allocation(draft).weights;
  return campaignVariants(draft).flatMap(({ id, name }, index) => weights[index] > 0 ? [{ id, name, assigned: 0, sent: 0, responded: 0 }] : []);
}

export function selectWinningVariant(variants: ExperimentVariant[], fallback: ExperimentFallback): WinningVariantResult {
  const tested = variants.filter(row => row.sent > 0).sort((a, b) =>
    b.responded / b.sent - a.responded / a.sent || b.sent - a.sent || a.id.localeCompare(b.id));
  const leader = tested[0];
  if (!leader) return { winnerId: null, reason: "no-exposure" };
  const significant = tested.length === variants.length && tested.length > 1 && tested.slice(1).every(row => {
    const combined = (leader.responded + row.responded) / (leader.sent + row.sent);
    const expected = [combined * leader.sent, (1 - combined) * leader.sent, combined * row.sent, (1 - combined) * row.sent];
    if (expected.some(count => count < 5)) return false;
    const difference = leader.responded / leader.sent - row.responded / row.sent;
    const error = Math.sqrt(combined * (1 - combined) * (1 / leader.sent + 1 / row.sent));
    return difference / error > 1.959963984540054;
  });
  if (significant) return { winnerId: leader.id, reason: "significant" };
  return fallback === "send-best"
    ? { winnerId: leader.id, reason: "best-observed" }
    : { winnerId: null, reason: "insufficient-evidence" };
}
