import { expect, test } from "bun:test";
import {
  activityContentDraft,
  activityContentEqual,
  activityContentPayload,
  activityDraft,
  activityPayload,
  formatAgendaClock,
  isClockTime,
  nextAgendaSlot,
  parseAgendaClock,
} from "./editor";
import { activityCoverSource, speakerFallback } from "./presentation";
import { matchesActivitySave } from "./save";
import {
  type ActivityDetail,
  MAX_ACTIVITY_AGENDA,
  MAX_ACTIVITY_RESOURCES,
  MAX_ACTIVITY_SPEAKERS,
} from "./types";

function sampleDetail(overrides: Partial<ActivityDetail> = {}): ActivityDetail {
  return {
    id: "fcaa5388-329b-41eb-896f-e74a8e264781",
    slug: "systems-workshop",
    title: "Systems Workshop",
    summary: "Hands-on session",
    cover_url: null,
    categories: ["workshop"],
    department_slug: null,
    organizer_label: "XCA",
    format: "offline",
    location: "A201",
    starts_at: "2030-06-01T01:00:00Z",
    ends_at: "2030-06-01T03:00:00Z",
    registration_opens_at: null,
    registration_closes_at: null,
    visibility: "public",
    eligibility: "active_member",
    featured: false,
    capacity: 30,
    waitlist_enabled: false,
    status: "published",
    version: 3,
    registered_count: 2,
    waitlisted_count: 0,
    registration_open: true,
    ongoing: false,
    my_registration_status: null,
    pulse_open: false,
    can_manage: true,
    description_md: "## Overview",
    speakers: [{ name: "Lin", role: "Lead", bio: "Builds systems." }],
    online_url: null,
    online_access_policy: "registered",
    agenda: [{ time: "14:00", title: "Opening", speaker: "Lin", description: "Welcome." }],
    resources: [{ title: "Slides", url: "https://example.org/slides", kind: "slides" }],
    recap_md: "Great session.",
    checkpoints: [],
    my_attendance_count: 0,
    my_completed: false,
    published_at: null,
    completed_at: null,
    cancelled_at: null,
    archived_at: null,
    created_at: "2030-05-01T00:00:00Z",
    updated_at: "2030-05-01T00:00:00Z",
    attendance_count: 0,
    eligible_for_register: true,
    my_registration: null,
    my_checkpoints: [],
    ...overrides,
  };
}

const image = {
  image_id: "1d797d86-108d-4da8-899d-bf672c161090",
  url: "/api/v1/media/images/1d797d86-108d-4da8-899d-bf672c161090",
  width: 1600,
  height: 900,
  content_type: "image/jpeg",
} as const;

test("only bound image paths and safe legacy activity assets are displayed", () => {
  const detail = sampleDetail({ cover_image: image });
  expect(activityCoverSource(detail)).toBe(image.url);
  for (const url of [
    "https://example.org/cover.png",
    "//example.org/cover.png",
    `${image.url}?token=external`,
    `/api/v1/media/images/${detail.id}`,
    "/activities/%2e%2e/export",
    "/brand/../other.png",
    "/brand/a\\\\other.png",
    "/brand//other.png",
    "/activities/cover.jpg#remote",
  ]) {
    expect(activityCoverSource({ cover_url: url })).toBeUndefined();
    expect(activityCoverSource({ ...detail, cover_image: { ...image, url } })).toBeUndefined();
  }
  for (const cover_url of ["/brand/mark.png", "/activities/workshops/cover-2.webp"]) {
    expect(activityCoverSource({ cover_url })).toBe(cover_url);
  }
  expect(activityCoverSource({ cover_url: image.url })).toBeUndefined();
});

test("both editors preserve legacy URLs without turning bound image reads into writes", () => {
  for (const cover of [
    { cover_url: "/activities/workshop.jpg" },
    { cover_url: "https://example.org/cover.jpg" },
    { cover_url: null, cover_image: image },
  ]) {
    const detail = sampleDetail(cover);
    for (const result of [
      activityPayload(activityDraft(detail), detail),
      activityContentPayload(activityContentDraft(detail), detail),
    ]) {
      if ("error" in result) throw new Error(result.error);
      expect(result.input.cover_url).toBe(cover.cover_url);
      expect(result.input).not.toHaveProperty("cover_image");
      expect(result.input).not.toHaveProperty("cover_change");
    }
  }
});

test("save reconciliation requires the intended target, version and cover", () => {
  const edit = sampleDetail({ cover_url: "/brand/old.png" });
  const result = activityPayload(activityDraft(edit), edit);
  if ("error" in result) throw new Error(result.error);
  const input = result.input;
  input.cover_url = null;
  input.cover_change = { action: "set", image_id: image.image_id };
  const bound = sampleDetail({ version: edit.version + 1, cover_image: image });
  expect(matchesActivitySave(input, bound, edit)).toBe(true);
  expect(matchesActivitySave(input, { ...bound, id: image.image_id }, edit)).toBe(false);
  expect(matchesActivitySave(input, { ...bound, version: edit.version }, edit)).toBe(false);
  expect(matchesActivitySave(input, sampleDetail({ version: bound.version }), edit)).toBe(false);
  input.cover_change = { action: "remove" };
  expect(matchesActivitySave(input, bound, edit)).toBe(false);
  const removed = sampleDetail({ version: bound.version });
  expect(matchesActivitySave(input, removed, edit)).toBe(true);
  expect(matchesActivitySave(input, { ...removed, title: "Another edit" }, edit)).toBe(false);
});

test("speaker avatars keep short Chinese names and leave other initials to UiAvatar", () => {
  expect(speakerFallback(" 张晓明 ")).toBe("晓明");
  expect(speakerFallback("欧阳小雨")).toBe("小雨");
  expect(speakerFallback("王静")).toBe("王静");
  expect(speakerFallback("周")).toBe("周");
  expect(speakerFallback("王𠮷安")).toBe("𠮷安");
  expect(speakerFallback("张**")).toBe("张");
  expect(speakerFallback("欧阳**")).toBe("欧阳");
  for (const name of ["Ada Lovelace", "Alice", "王 Lin", "阿不都热合"]) {
    expect(speakerFallback(name)).toBeUndefined();
  }
});

test("activityContentDraft deep-clones lists and tracks dirty equality without mutating detail", () => {
  const detail = sampleDetail();
  const draft = activityContentDraft(detail);
  expect(activityContentEqual(draft, detail)).toBe(true);
  const [speaker] = draft.speakers;
  const [agenda] = draft.agenda;
  const [resource] = draft.resources;
  if (!speaker || !agenda || !resource) throw new Error("Expected cloned items");
  speaker.name = "Changed";
  agenda.title = "Changed";
  resource.title = "Changed";
  expect(activityContentEqual(draft, detail)).toBe(false);
  expect(detail.speakers[0]?.name).toBe("Lin");
  expect(detail.agenda[0]?.title).toBe("Opening");
  expect(detail.resources[0]?.title).toBe("Slides");
});

test("activityPayload preserves existing content fields when editing basic activity details", () => {
  const detail = sampleDetail();
  const form = activityDraft(detail);
  form.title = "Updated Workshop";
  const result = activityPayload(form, detail);
  expect("input" in result).toBe(true);
  if (!("input" in result)) return;
  expect(result.input.title).toBe("Updated Workshop");
  expect(result.input.speakers).toEqual(detail.speakers);
  expect(result.input.agenda).toEqual(detail.agenda);
  expect(result.input.resources).toEqual(detail.resources);
  expect(result.input.recap_md).toBe(detail.recap_md);
});

test("activityContentPayload trims content lists, defaults blank resource kind and carries version", () => {
  const detail = sampleDetail();
  const draft = activityContentDraft(detail);
  draft.speakers = [{ name: "  Lin  ", role: "  Host  ", bio: "  Line 1\nLine 2  " }];
  draft.agenda = [
    { time: " 14:00 – 14:30 ", title: " Intro ", speaker: " Lin ", description: " Notes " },
  ];
  draft.resources = [
    { title: " Repo ", url: " https://github.com/XAUFE-CA/XCA-Portal ", kind: "  " },
    { title: " Handout ", url: "https://example.org/handout.pdf", kind: " pdf " },
  ];
  draft.recap_md = "## Recap\n\nSummary text.";

  const result = activityContentPayload(draft, detail);
  expect("input" in result).toBe(true);
  if (!("input" in result)) return;
  expect(result.input.version).toBe(detail.version);
  expect(result.input.title).toBe(detail.title);
  expect(result.input.speakers).toEqual([{ name: "Lin", role: "Host", bio: "Line 1\nLine 2" }]);
  expect(result.input.agenda).toEqual([
    { time: "14:00 – 14:30", title: "Intro", speaker: "Lin", description: "Notes" },
  ]);
  expect(result.input.resources).toEqual([
    { title: "Repo", url: "https://github.com/XAUFE-CA/XCA-Portal", kind: "link" },
    { title: "Handout", url: "https://example.org/handout.pdf", kind: "pdf" },
  ]);
  expect(result.input.recap_md).toBe("## Recap\n\nSummary text.");
});

test("activityContentPayload enforces speaker, agenda, resource and recap rules matching Go backend", () => {
  const detail = sampleDetail();

  const missingSpeakerName = activityContentDraft(detail);
  missingSpeakerName.speakers = [{ name: "   ", role: "Host", bio: "" }];
  expect(activityContentPayload(missingSpeakerName, detail)).toEqual({
    error: "activity.editor.invalidSpeaker",
  });

  const tooManySpeakers = activityContentDraft(detail);
  tooManySpeakers.speakers = Array.from({ length: MAX_ACTIVITY_SPEAKERS + 1 }, (_, i) => ({
    name: `Speaker ${i}`,
    role: "",
    bio: "",
  }));
  expect(activityContentPayload(tooManySpeakers, detail)).toEqual({
    error: "activity.editor.tooManySpeakers",
  });

  const missingAgendaTime = activityContentDraft(detail);
  missingAgendaTime.agenda = [{ time: "", title: "Talk", speaker: "", description: "" }];
  expect(activityContentPayload(missingAgendaTime, detail)).toEqual({
    error: "activity.editor.invalidAgendaTime",
  });

  const reversedAgendaTime = activityContentDraft(detail);
  reversedAgendaTime.agenda = [
    { time: "15:00 – 14:30", title: "Talk", speaker: "", description: "" },
  ];
  expect(activityContentPayload(reversedAgendaTime, detail)).toEqual({
    error: "activity.editor.invalidAgendaTime",
  });

  const invalidClockAgenda = activityContentDraft(detail);
  invalidClockAgenda.agenda = [{ time: "24:00", title: "Talk", speaker: "", description: "" }];
  expect(activityContentPayload(invalidClockAgenda, detail)).toEqual({
    error: "activity.editor.invalidAgendaTime",
  });

  const legacyAgenda = activityContentDraft(detail);
  legacyAgenda.agenda = [{ time: "Day 1 14:00", title: "Talk", speaker: "", description: "" }];
  expect("input" in activityContentPayload(legacyAgenda, detail)).toBe(true);

  const tooManyAgenda = activityContentDraft(detail);
  tooManyAgenda.agenda = Array.from({ length: MAX_ACTIVITY_AGENDA + 1 }, (_, i) => ({
    time: `10:${String(i).padStart(2, "0")}`,
    title: `Item ${i}`,
    speaker: "",
    description: "",
  }));
  expect(activityContentPayload(tooManyAgenda, detail)).toEqual({
    error: "activity.editor.tooManyAgenda",
  });

  const insecureResource = activityContentDraft(detail);
  insecureResource.resources = [
    { title: "Insecure", url: "http://example.org/slides", kind: "slides" },
  ];
  expect(activityContentPayload(insecureResource, detail)).toEqual({
    error: "activity.editor.invalidResourceUrl",
  });

  const credentialedResource = activityContentDraft(detail);
  credentialedResource.resources = [
    { title: "Creds", url: "https://user:pass@example.org/slides", kind: "slides" },
  ];
  expect(activityContentPayload(credentialedResource, detail)).toEqual({
    error: "activity.editor.invalidResourceUrl",
  });

  const missingResourceTitle = activityContentDraft(detail);
  missingResourceTitle.resources = [
    { title: "   ", url: "https://example.org/slides", kind: "slides" },
  ];
  expect(activityContentPayload(missingResourceTitle, detail)).toEqual({
    error: "activity.editor.invalidResource",
  });

  const tooManyResources = activityContentDraft(detail);
  tooManyResources.resources = Array.from({ length: MAX_ACTIVITY_RESOURCES + 1 }, (_, i) => ({
    title: `Doc ${i}`,
    url: `https://example.org/${i}`,
    kind: "doc",
  }));
  expect(activityContentPayload(tooManyResources, detail)).toEqual({
    error: "activity.editor.tooManyResources",
  });

  const controlRecap = activityContentDraft(detail);
  controlRecap.recap_md = "Bad\u0000recap";
  expect(activityContentPayload(controlRecap, detail)).toEqual({
    error: "activity.editor.invalidRecap",
  });
});

test("agenda clock helpers parse ranges, advance sequential slots and preserve legacy text", () => {
  expect(isClockTime("09:30")).toBe(true);
  expect(isClockTime("24:00")).toBe(false);
  expect(parseAgendaClock("14:00 – 15:30")).toEqual({
    mode: "clock",
    start: "14:00",
    end: "15:30",
  });
  expect(parseAgendaClock("14:00")).toEqual({ mode: "clock", start: "14:00", end: "" });
  expect(parseAgendaClock("– 15:00")).toEqual({ mode: "clock", start: "", end: "15:00" });
  expect(parseAgendaClock("Day 1 Morning")).toEqual({ mode: "custom", text: "Day 1 Morning" });
  expect(formatAgendaClock("14:00", "15:00")).toBe("14:00 – 15:00");
  expect(formatAgendaClock("14:00", "")).toBe("14:00");

  expect(nextAgendaSlot([], "2030-06-01T06:00:00Z")).toMatch(/^\d\d:\d\d – \d\d:\d\d$/);
  expect(
    nextAgendaSlot([{ time: "14:00 – 14:45", title: "Intro", speaker: "", description: "" }]),
  ).toBe("14:45 – 15:15");
  expect(
    nextAgendaSlot([{ time: "23:45 – 23:59", title: "Wrap", speaker: "", description: "" }]),
  ).toBe("23:59");
});
