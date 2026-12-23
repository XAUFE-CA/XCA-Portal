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
