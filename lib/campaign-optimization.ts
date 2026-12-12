import { allocation, campaignVariants, type MessageDraft } from "./campaign-shared.ts";
import { conversionConfigurationIssues, reentryDays, resolveConversionEvents } from "./campaign-form-model.ts";

const supportedChannels = ["email", "push", "sms", "whatsapp", "line", "iam", "content", "banner"];
export const campaignOptimizationMode = "conversion-adaptive";
export const campaignOptimizationReviewMs = 12 * 60 * 60 * 1000;
export const campaignOptimizationMinimum = 20;
export const campaignOptimizationStopMinMs = 3 * 24 * 3600000;
const day = 86400000;
type Draft = MessageDraft & { conversion?: string };

export function campaignOptimizationEnabled(draft: MessageDraft) {
  return draft.config?.optimizationMode === campaignOptimizationMode;
}

export function campaignOptimizationStopPolicy(draft: MessageDraft) {
  return draft.config?.optimizationStopPolicy === "confidence" ? "confidence" : "continuous";
}

export function campaignRepeats(draft: MessageDraft) {
  const delivery = draft.config?.delivery as Record<string, unknown> | undefined;
  return ["Action-based", "API-triggered"].includes(draft.schedule ?? "")
    || (draft.schedule ?? "One time") === "One time" && ["Daily", "Weekly", "Monthly"].includes(String(delivery?.frequency));
}

export function campaignReentryMs(draft: MessageDraft) {
  const delivery = draft.config?.delivery as Record<string, unknown> | undefined;
  if (delivery?.reeligible !== true) return 0;
  return day * (delivery.reentryValue === undefined
    ? Number(delivery.reentryDays ?? 1)
    : reentryDays(Number(delivery.reentryValue), String(delivery.reentryUnit ?? "Days")));
}

export function campaignConversionWindowMs(definition: ReturnType<typeof resolveConversionEvents>[number]) {
  const unitMs: Record<string, number> = { Days: day, Hours: 3600000, Minutes: 60000 };
  return definition.deadline * unitMs[definition.unit];
}

export function campaignOptimizationIssues(draft: Draft): string[] {
  const duration = campaignReentryMs(draft);
  if (draft.config?.decisioning) return ["This Campaign uses Decisioning Studio to select messages."];
  if (!supportedChannels.includes(draft.channel)) return ["Conversion optimization is unavailable for this channel."];
  if (!campaignRepeats(draft)) return ["Choose a recurring, action-based, or API-triggered schedule."];
  if (allocation(draft).weights.filter(weight => weight > 0).length < 2) return ["Give at least two message variants a positive allocation."];
  if ((!draft.conversion && !Array.isArray(draft.config?.conversionEvents)) || conversionConfigurationIssues(draft).length) {
    return ["Configure a valid primary conversion event."];
  }
  if (!Number.isFinite(duration) || duration < day) return ["Allow users to become eligible again after at least 24 hours."];
  return [];
}

export type CampaignOptimizationTrial = { dispatchId: string; userId: string; variantId: string; at: string; convertedAt?: string };
export type CampaignOptimizationVariant = { id: string; sent: number; converted: number; weight: number };
export type CampaignOptimizationSnapshot = {
  state: "learning" | "optimizing" | "stopped";
  control: number;
  variants: CampaignOptimizationVariant[];
  lastReviewAt?: string;
  nextReviewAt: string;
  stoppedAt?: string;
  winnerId?: string;
  confidence?: number;
  estimatedUpside?: number;
};

export function reviewCampaignOptimization(
  draft: Draft,
  trials: CampaignOptimizationTrial[],
  at: string,
): Pick<CampaignOptimizationSnapshot, "state" | "control" | "variants"> {
  const allocationConfig = allocation(draft), variants = campaignVariants(draft);
  const rows = variants.map((variant, index) => ({ id: variant.id, sent: 0, converted: 0, weight: allocationConfig.weights[index] }));
  const active = rows.filter(variant => variant.weight > 0), byVariant = new Map(active.map(row => [row.id, row]));
  const deadline = campaignConversionWindowMs(resolveConversionEvents(draft)[0]);
  const reviewTime = Date.parse(at);
  const dispatches = new Map<string, CampaignOptimizationTrial>();
  for (const trial of trials) {
    const key = JSON.stringify([trial.userId, trial.dispatchId]);
    const first = dispatches.get(key);
    if (!first) dispatches.set(key, { ...trial });
    else {
      if (trial.at < first.at) first.at = trial.at;
      if (trial.convertedAt && (!first.convertedAt || trial.convertedAt < first.convertedAt)) first.convertedAt = trial.convertedAt;
    }
  }
  for (const trial of dispatches.values()) {
    const variant = byVariant.get(trial.variantId), sentAt = Date.parse(trial.at), end = sentAt + deadline;
    if (!variant || !Number.isFinite(end) || end > reviewTime) continue;
    variant.sent += 1;
    const conversionAt = Date.parse(trial.convertedAt ?? "");
    if (conversionAt >= sentAt && conversionAt <= end) variant.converted += 1;
  }
  const control = allocationConfig.control;
  if (active.length < 2 || active.some(row => row.sent < campaignOptimizationMinimum)) return { state: "learning", control, variants: rows };

  // Beta(1,1) smoothing and a fixed exploration share keep every active variant observable.
  const rates = active.map(row => (row.converted + 1) / (row.sent + 2));
  const rateTotal = rates.reduce((sum, rate) => sum + rate, 0);
  const treatment = 100 - control;
  active.forEach((row, index) => { row.weight = treatment * (0.1 / active.length + 0.9 * rates[index] / rateTotal); });
  return { state: "optimizing", control, variants: rows };
}

// Deterministic posterior draws keep an identical review reproducible after worker restarts.
function posteriorSampler() {
  let seed = 0x6672617a;
  const uniform = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) + 1) / 0x100000001;
  };
  const gamma = (shape: number) => {
    // This sampler only receives shapes >= 1 because the prior adds one observation.
    const center = shape - 1 / 3;
    const scale = 1 / Math.sqrt(9 * center);
    for (;;) {
      const draw = Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
      const adjusted = 1 + scale * draw;
      if (adjusted <= 0) continue;
      const cube = adjusted ** 3;
      if (Math.log(uniform()) < 0.5 * draw * draw + center * (1 - cube + Math.log(cube))) return center * cube;
    }
  };
  return (sent: number, converted: number) => {
    const positive = gamma(converted + 1);
    return positive / (positive + gamma(sent - converted + 1));
  };
}

export function stopCampaignOptimization(
  draft: Draft, snapshot: CampaignOptimizationSnapshot, firstSentAt: string | undefined, at: string,
): CampaignOptimizationSnapshot {
  if (campaignOptimizationStopPolicy(draft) !== "confidence" || snapshot.state !== "optimizing" || !firstSentAt
    || Date.parse(at) - Date.parse(firstSentAt) < campaignOptimizationStopMinMs) return snapshot;

  const active = snapshot.variants.filter(row => row.weight > 0);
  const rate = (row: CampaignOptimizationVariant) => (row.converted + 1) / (row.sent + 2);
  const leader = active.reduce((best, row) => rate(row) > rate(best) ? row : best);
  const sample = posteriorSampler(), samples = 20000;
  let wins = 0, gain = 0;
  for (let i = 0; i < samples; i++) {
    const leaderRate = sample(leader.sent, leader.converted);
    const bestOther = Math.max(...active.filter(row => row !== leader).map(row => sample(row.sent, row.converted)));
    if (leaderRate >= bestOther) wins++;
    gain += Math.max(0, bestOther - leaderRate);
  }
  const confidence = wins / samples, estimatedUpside = gain / samples / rate(leader);
  if (confidence < 0.95 || estimatedUpside >= 0.01) return { ...snapshot, confidence, estimatedUpside };
  return {
    ...snapshot, state: "stopped", stoppedAt: at, winnerId: leader.id, confidence, estimatedUpside,
    variants: snapshot.variants.map(row => ({ ...row, weight: row.id === leader.id ? 100 - snapshot.control : 0 })),
  };
}
