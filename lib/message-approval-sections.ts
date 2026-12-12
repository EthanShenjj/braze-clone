export const messageApprovalSections = {
  campaign: ["Messages", "Delivery", "Target Audience", "Conversion Events"],
  canvas: ["Conversion Events", "Entry Schedule", "Target Audience", "Send Settings", "Build Canvas"],
} as const;

export type ApprovalEntity = keyof typeof messageApprovalSections;
export type SectionDecision = { status: "Approved" | "Rejected"; reviewedAt: string; reviewedBy: string; comment: string };
export type SectionDecisions = Record<string, SectionDecision>;

export function approvalStatus(entity: ApprovalEntity, decisions: SectionDecisions) {
  const sections = messageApprovalSections[entity].map(section => decisions[section]?.status);
  if (sections.includes("Rejected")) return "Rejected";
  return sections.every(status => status === "Approved") ? "Approved" : "Pending";
}
