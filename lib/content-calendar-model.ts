export type CalendarItem = {
  id: string;
  name: string;
  channel: string;
  status: string;
  date: string;
  time: string;
  timezone: string;
  frequency: string;
  endDate?: string;
  weekday?: number;
  metrics: { delivered: number; failed: number; conversions: number };
};

export function calendarDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function monthlyOccurrenceDate(year: number, month: number, anchorDay: number) {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(anchorDay, lastDay));
}

export function occursOn(item: CalendarItem, date: string) {
  if (date < item.date || item.endDate && date > item.endDate) return false;
  if (item.frequency === "Daily") return true;
  if (item.frequency === "Weekly") return new Date(`${date}T00:00:00Z`).getUTCDay() === (item.weekday ?? new Date(`${item.date}T00:00:00Z`).getUTCDay());
  if (item.frequency === "Monthly") {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year, month - 1, day) === monthlyOccurrenceDate(year, month - 1, Number(item.date.slice(8)));
  }
  return date === item.date;
}

export function calendarItemPath(item: Pick<CalendarItem, "id" | "channel">, workspaceId?: string) {
  return `/engagement/${item.channel === "canvas" ? "canvas" : "campaigns"}/${encodeURIComponent(item.id)}${workspaceId ? `?${new URLSearchParams({ workspace: workspaceId })}` : ""}`;
}
