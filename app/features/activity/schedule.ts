import { isClockTime, parseAgendaClock } from "./editor";
import type { ActivityDetail, ActivitySummary } from "./types";

export type ActivityGroups = Map<number, ActivitySummary[]>;

// Move by calendar days, not by 24 hours across daylight-saving boundaries.
// 按本地日历翻日，跨夏令时不按 24 小时累加。
export function activityDay(value: string | number, offset = 0) {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime();
}

export function groupActivities(activities: readonly ActivitySummary[]) {
  const groups: ActivityGroups = new Map();
  for (const item of activities) {
    const day = activityDay(item.starts_at);
    const group = groups.get(day);
    if (group) group.push(item);
    else groups.set(day, [item]);
  }
  return groups;
}

export function liveActivity(item: ActivitySummary, now: number) {
  return (
    item.status === "published" &&
    Date.parse(item.starts_at) <= now &&
    now < Date.parse(item.ends_at)
  );
}

export const minute = 60_000;

export function agendaTiming(detail: Pick<ActivityDetail, "starts_at" | "ends_at" | "agenda">) {
  const start = Date.parse(detail.starts_at);
  const end = Date.parse(detail.ends_at);
  if (!detail.agenda.length || activityDay(start) !== activityDay(end - 1)) return;

  function clock(time: string) {
    const date = new Date(start);
    return date.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0);
  }

  // Unqualified times cannot disambiguate multiple days, overlaps or custom labels.
  // 跨日、时间重叠或自定义文字无法精确定位时，只展示原始议程。
  const slots: { start: number; end: number }[] = [];
  let boundary = end;
  for (let i = detail.agenda.length - 1; i >= 0; i--) {
    const entry = detail.agenda[i];
    if (!entry) return;
    const span = parseAgendaClock(entry.time);
    if (span.mode !== "clock" || !isClockTime(span.start) || (span.end && !isClockTime(span.end)))
      return;
    const from = clock(span.start);
    const to = span.end ? clock(span.end) : boundary;
    if (from < start || from >= to || to > boundary) return;
    slots[i] = { start: from, end: to };
    boundary = from;
  }
  return { start, end, slots };
}
