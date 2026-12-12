export type SegmentExtensionCondition = {
  id: string; event: string; days: number; count: number;
  operator: "at_least" | "fewer_than"; property: string; value: string;
};
export type SegmentExtensionDefinition = {
  baseSegmentId: string; operator: "AND" | "OR"; conditions: SegmentExtensionCondition[]; daily: boolean;
};

export function newExtensionCondition(): SegmentExtensionCondition {
  return { id: crypto.randomUUID(), event: "", days: 30, count: 1, operator: "at_least", property: "", value: "" };
}

export function validateExtensionDefinition(input: unknown): SegmentExtensionDefinition {
  const data = input as Partial<SegmentExtensionDefinition>;
  if (!data || typeof data.baseSegmentId !== "string" || !["AND","OR"].includes(String(data.operator)) || typeof data.daily !== "boolean"
    || !Array.isArray(data.conditions) || !data.conditions.length || data.conditions.length > 20) {
    throw new Error("Choose a base audience and between one and twenty event conditions.");
  }
  const ids = new Set<string>();
  const conditions = data.conditions.map(row => {
    if (!row || typeof row.id !== "string" || !row.id.trim() || ids.has(row.id)
      || typeof row.event !== "string" || !row.event.trim() || row.event.length > 200
      || !Number.isInteger(row.days) || row.days < 1 || row.days > 730
      || !Number.isSafeInteger(row.count) || row.count < 0 || !["at_least", "fewer_than"].includes(row.operator)
      || typeof row.property !== "string" || row.property.length > 200 || typeof row.value !== "string" || row.value.length > 500) {
      throw new Error("Each condition needs an event, a valid count and a lookback of 1–730 days.");
    }
    ids.add(row.id);
    return { id: row.id, event: row.event.trim(), days: row.days, count: row.count, operator: row.operator, property: row.property.trim(), value: row.value };
  });
  return { baseSegmentId: data.baseSegmentId, operator: data.operator!, conditions, daily: data.daily };
}
