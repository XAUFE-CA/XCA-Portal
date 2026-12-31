import type { MessageKey } from "~/i18n";
import {
  type ActivityAgendaItem,
  type ActivityDetail,
  type ActivityInput,
  type ActivityResourceLink,
  type ActivitySpeaker,
  type ActivityUpdateInput,
  MAX_ACTIVITY_AGENDA,
  MAX_ACTIVITY_CATEGORIES,
  MAX_ACTIVITY_RESOURCES,
  MAX_ACTIVITY_SPEAKERS,
} from "./types";

function localTime(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const CLOCK_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CLOCK_RANGE_RE = /^([\d:]{0,5})(?:\s*[–—-]\s*([\d:]{0,5}))?$/;

export function isClockTime(value: string): boolean {
  return CLOCK_TIME_RE.test(value);
}

export function parseAgendaClock(
  raw: string,
): { mode: "clock"; start: string; end: string } | { mode: "custom"; text: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { mode: "clock", start: "", end: "" };
  const match = CLOCK_RANGE_RE.exec(trimmed);
  if (!match) return { mode: "custom", text: raw };
  return { mode: "clock", start: match[1] ?? "", end: match[2] ?? "" };
}

export function formatAgendaClock(start: string, end: string): string {
  return end ? `${start} – ${end}` : start;
}

function addClockMinutes(hhmm: string, delta: number): string {
  const total = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) + delta;
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

export function nextAgendaSlot(
  items: readonly ActivityAgendaItem[],
  activityStartIso?: string,
): string {
  let start = "";
  const last = items.at(-1);
  if (last) {
    const parsed = parseAgendaClock(last.time);
    if (parsed.mode === "clock") {
      if (isClockTime(parsed.end)) start = parsed.end;
      else if (isClockTime(parsed.start)) start = addClockMinutes(parsed.start, 30);
    }
  }
  if (!start && activityStartIso) {
    const date = new Date(activityStartIso);
    if (Number.isFinite(date.getTime())) {
      start = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    }
  }
  if (!start) start = "14:00";
  const end = addClockMinutes(start, 30);
  return end > start ? formatAgendaClock(start, end) : start;
}

export type ActivityDraft = Pick<
  ActivityDetail,
  | "slug"
  | "title"
  | "summary"
  | "categories"
  | "organizer_label"
  | "featured"
  | "starts_at"
  | "ends_at"
  | "format"
  | "location"
  | "online_access_policy"
  | "visibility"
  | "eligibility"
  | "waitlist_enabled"
  | "description_md"
> & { capacity: string; online_url: string };

export type ActivityContentDraft = Pick<
  ActivityDetail,
  "speakers" | "agenda" | "resources" | "recap_md"
>;

export function activityDraft(edit?: ActivityDetail): ActivityDraft {
  const start = edit ? new Date(edit.starts_at) : new Date(Date.now() + 24 * 3600_000);
  return {
    slug: edit?.slug ?? "",
    title: edit?.title ?? "",
    summary: edit?.summary ?? "",
    categories: edit?.categories.slice() ?? ["tech_talk"],
    organizer_label: edit?.organizer_label ?? "",
    featured: edit?.featured ?? false,
    starts_at: localTime(start),
    ends_at: localTime(edit ? new Date(edit.ends_at) : new Date(start.getTime() + 2 * 3600_000)),
    format: edit?.format ?? "offline",
    location: edit?.format === "online" ? "" : (edit?.location ?? ""),
    online_url: edit?.format === "offline" ? "" : (edit?.online_url ?? ""),
    online_access_policy:
      edit?.format === "offline" ? "registered" : (edit?.online_access_policy ?? "registered"),
    visibility: edit?.visibility ?? "public",
    eligibility: edit?.eligibility ?? "active_member",
    capacity: edit?.capacity ? String(edit.capacity) : "",
    waitlist_enabled: edit?.waitlist_enabled ?? false,
    description_md: edit?.description_md ?? "",
  };
}

export function mergeActivityDraft(
  form: ActivityDraft,
  before: ActivityDetail,
  latest: ActivityDetail,
) {
  const original = activityDraft(before);
  const merged = activityDraft(latest);
  function retain<K extends keyof ActivityDraft>(key: K) {
    if (key === "slug" && latest.status !== "draft") return;
    const value = form[key];
    const changed = Array.isArray(value)
      ? JSON.stringify(value) !== JSON.stringify(original[key])
      : value !== original[key];
    if (changed) merged[key] = value;
  }
  for (const key of Object.keys(original) as (keyof ActivityDraft)[]) retain(key);
  return merged;
}

export interface ActivityEditor {
  form: ActivityDraft;
  file?: File;
  blocked: boolean;
  pending?: ActivityInput;
  error?: MessageKey;
}

export function activityEditor(edit?: ActivityDetail): ActivityEditor {
  return {
    form: activityDraft(edit),
    blocked: false,
  };
}

export function activityContentDraft(detail: ActivityDetail): ActivityContentDraft {
  return {
    speakers: detail.speakers?.map((item) => ({ ...item })) ?? [],
    agenda: detail.agenda?.map((item) => ({ ...item })) ?? [],
    resources: detail.resources?.map((item) => ({ ...item })) ?? [],
    recap_md: detail.recap_md ?? "",
  };
}

export function activityContentEqual(draft: ActivityContentDraft, detail: ActivityDetail): boolean {
  const source = activityContentDraft(detail);
  return (
    draft.recap_md === source.recap_md &&
    JSON.stringify(draft.speakers) === JSON.stringify(source.speakers) &&
    JSON.stringify(draft.agenda) === JSON.stringify(source.agenda) &&
    JSON.stringify(draft.resources) === JSON.stringify(source.resources)
  );
}

// Match Go's utf8.RuneCountInString and control-character checks before submission.
// 提交前按与 Go 后端一致的字符计数和控制字符规则校验。
function runeCount(value: string) {
  return [...value].length;
}

function validSingleLine(value: string, min: number, max: number) {
  if (/[\p{Cc}]/u.test(value)) return false;
  const len = runeCount(value);
  return len >= min && len <= max;
}

function validMultiline(value: string, max: number) {
  if (/[\p{Cc}]/u.test(value.replace(/[\n\r\t]/g, ""))) return false;
  return runeCount(value) <= max;
}

function validHttpsUrl(value: string) {
  if (!/^https:\/\/[^\s/]+/i.test(value) || /[\p{Cc}\s]/u.test(value) || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    url.host !== "" &&
    !url.username &&
    !url.password &&
    new TextEncoder().encode(value).length <= 500
  );
}

function prepareSpeakers(
  items: ActivitySpeaker[],
): { data: ActivitySpeaker[] } | { error: MessageKey } {
  if (items.length > MAX_ACTIVITY_SPEAKERS) return { error: "activity.editor.tooManySpeakers" };
  const data: ActivitySpeaker[] = [];
  for (const item of items) {
    const name = item.name.trim();
    const role = item.role.trim();
    const bio = item.bio.trim();
    if (
      !validSingleLine(name, 1, 80) ||
      !validSingleLine(role, 0, 100) ||
      !validMultiline(bio, 300)
    ) {
      return { error: "activity.editor.invalidSpeaker" };
    }
    data.push({ name, role, bio });
  }
  return { data };
}

function prepareAgenda(
  items: ActivityAgendaItem[],
): { data: ActivityAgendaItem[] } | { error: MessageKey } {
  if (items.length > MAX_ACTIVITY_AGENDA) return { error: "activity.editor.tooManyAgenda" };
  const data: ActivityAgendaItem[] = [];
  for (const item of items) {
    const parsed = parseAgendaClock(item.time);
    let time = item.time.trim();
    if (parsed.mode === "clock") {
      if (
        !isClockTime(parsed.start) ||
        (parsed.end !== "" && (!isClockTime(parsed.end) || parsed.end <= parsed.start))
      ) {
        return { error: "activity.editor.invalidAgendaTime" };
      }
      time = formatAgendaClock(parsed.start, parsed.end);
    }
    const title = item.title.trim();
    const speaker = item.speaker.trim();
    const description = item.description.trim();
    if (
      !validSingleLine(time, 1, 40) ||
      !validSingleLine(title, 1, 140) ||
      !validSingleLine(speaker, 0, 80) ||
      !validMultiline(description, 400)
    ) {
      return { error: "activity.editor.invalidAgenda" };
    }
    data.push({ time, title, speaker, description });
  }
  return { data };
}

function prepareResources(
  items: ActivityResourceLink[],
): { data: ActivityResourceLink[] } | { error: MessageKey } {
  if (items.length > MAX_ACTIVITY_RESOURCES) return { error: "activity.editor.tooManyResources" };
  const data: ActivityResourceLink[] = [];
  for (const item of items) {
    const title = item.title.trim();
    const url = item.url.trim();
    const kind = item.kind.trim() || "link";
    if (!validSingleLine(title, 1, 120) || !validSingleLine(kind, 1, 32)) {
      return { error: "activity.editor.invalidResource" };
    }
    if (!validHttpsUrl(url)) return { error: "activity.editor.invalidResourceUrl" };
    data.push({ title, url, kind });
  }
  return { data };
}

export function activityContentPayload(
  draft: ActivityContentDraft,
  detail: ActivityDetail,
): { input: ActivityUpdateInput & ActivityContentDraft } | { error: MessageKey } {
  if (!validMultiline(draft.recap_md, 32000)) return { error: "activity.editor.invalidRecap" };
  const speakers = prepareSpeakers(draft.speakers);
  if ("error" in speakers) return speakers;
  const agenda = prepareAgenda(draft.agenda);
  if ("error" in agenda) return agenda;
  const resources = prepareResources(draft.resources);
  if ("error" in resources) return resources;
  return {
    input: {
      slug: detail.slug,
      title: detail.title,
      summary: detail.summary,
      description_md: detail.description_md,
      cover_url: detail.cover_url,
      categories: detail.categories.slice(),
      department_slug: detail.department_slug,
      organizer_label: detail.organizer_label,
      format: detail.format,
      location: detail.location,
      online_url: detail.online_url,
      online_access_policy: detail.online_access_policy,
      starts_at: detail.starts_at,
      ends_at: detail.ends_at,
      registration_opens_at: detail.registration_opens_at,
      registration_closes_at: detail.registration_closes_at,
      visibility: detail.visibility,
      eligibility: detail.eligibility,
      featured: detail.featured,
      capacity: detail.capacity,
      waitlist_enabled: detail.waitlist_enabled,
      speakers: speakers.data,
      agenda: agenda.data,
      resources: resources.data,
      recap_md: draft.recap_md,
      version: detail.version,
    },
  };
}

function capacityError(capacity: number | null, edit?: ActivityDetail): MessageKey | undefined {
  if (capacity === null) return;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000)
    return "activity.editor.invalidCapacity";
  if (edit && capacity < edit.registered_count) return "activity.editor.belowRegistered";
}

export function activityPayload(
  form: ActivityDraft,
  edit?: ActivityDetail,
): { input: ActivityInput } | { error: MessageKey } {
  const slug = form.slug.trim().toLowerCase();
  if (slug.length < 3 || slug.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { error: "activity.editor.invalidSlug" };
  }
  const title = form.title.trim();
  if (!title) return { error: "activity.editor.missingTitle" };
  if (
    !validSingleLine(title, 1, 160) ||
    !validMultiline(form.summary, 400) ||
    !validSingleLine(form.organizer_label.trim(), 0, 120) ||
    (form.format !== "online" && !validSingleLine(form.location.trim(), 0, 240)) ||
    !validMultiline(form.description_md, 32000)
  ) {
    return { error: "activity.error.invalid_request" };
  }
  const { categories } = form;
  if (
    !categories.length ||
    categories.length > MAX_ACTIVITY_CATEGORIES ||
    new Set(categories).size !== categories.length
  ) {
    return { error: "activity.category.selection" };
  }
  const start = new Date(form.starts_at);
  const end = new Date(form.ends_at);
  if (!(end > start) || localTime(start) !== form.starts_at || localTime(end) !== form.ends_at) {
    return { error: "activity.editor.invalidDates" };
  }
  const capacity = form.capacity.trim() ? Number(form.capacity) : null;
  const error = capacityError(capacity, edit);
  if (error) return { error };
  const offline = form.format === "offline";
  const onlineURL = offline ? null : form.online_url.trim() || null;
  if (onlineURL && !validHttpsUrl(onlineURL)) return { error: "activity.editor.invalidUrl" };
  return {
    input: {
      ...form,
      slug,
      title,
      summary: form.summary.trim(),
      organizer_label: form.organizer_label.trim(),
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      capacity,
      location: form.format === "online" ? "" : form.location.trim(),
      online_url: onlineURL,
      online_access_policy: offline ? "registered" : form.online_access_policy,
      cover_url: edit?.cover_url,
      department_slug: edit?.department_slug,
      registration_opens_at: edit?.registration_opens_at,
      registration_closes_at: edit?.registration_closes_at,
      speakers: edit?.speakers ?? [],
      agenda: edit?.agenda ?? [],
      resources: edit?.resources ?? [],
      recap_md: edit?.recap_md ?? "",
    },
  };
}
