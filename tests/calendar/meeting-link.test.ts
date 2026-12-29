// SPEC §4.11: what identifies a linked meeting, how a chip names it, and what
// an AI input says about it. Pure; fictional meetings only.
import { describe, expect, it } from "vitest";
import { eventKey, meetingEnded, meetingForAi, meetingDue, meetingKey, meetingRefOf, meetingRefSchema, meetingWhen, pickableMeetings, sameCopy, uniqueMeetings } from "@/lib/calendar/meeting-link";
import type { CalendarEvent } from "@/lib/calendar/types";

const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "EV-1",
  calendarId: "work",
  title: "Design review",
  start: "2026-12-04T09:00:00Z",
  end: "2026-12-04T10:00:00Z",
  allDay: false,
  timeZone: null,
  location: "Room 4",
  url: null,
  meetingUrl: null,
  myStatus: "accepted",
  organizerIsMe: false,
  attendeeCount: 5,
  isRecurring: false,
  occurrenceDate: "2026-12-04T09:00:00Z",
  ...over,
});

describe("meeting keys", () => {
  it("a single meeting is its ID, whatever its occurrence date says (it can be moved)", () => {
    expect(eventKey(ev())).toBe("EV-1");
    expect(eventKey(ev({ start: "2026-12-09T09:00:00Z", occurrenceDate: "2026-12-09T09:00:00Z" }))).toBe("EV-1");
    expect(meetingRefOf(ev()).occurrence).toBeNull();
  });

  it("an occurrence of a repeating meeting is its ID plus its original date", () => {
    const mon = ev({ isRecurring: true, occurrenceDate: "2026-12-07T09:00:00Z" });
    const tue = ev({ isRecurring: true, occurrenceDate: "2026-12-08T09:00:00Z" });
    expect(eventKey(mon)).not.toBe(eventKey(tue));
    // Moving that one occurrence keeps its original date, so its key.
    expect(eventKey(ev({ isRecurring: true, occurrenceDate: "2026-12-07T09:00:00Z", start: "2026-12-07T15:00:00Z" }))).toBe(eventKey(mon));
    expect(meetingKey(meetingRefOf(mon))).toBe(eventKey(mon));
  });

  it("the copy keeps the title and times only: no location, attendees or links", () => {
    expect(meetingRefOf(ev({ meetingUrl: "https://meet.google.com/abc-defg-hij" }))).toEqual({
      eventId: "EV-1",
      occurrence: null,
      calendarId: "work",
      title: "Design review",
      start: "2026-12-04T09:00:00.000Z",
      end: "2026-12-04T10:00:00.000Z",
      allDay: false,
    });
  });

  it("dedupes by occurrence and compares copies by value", () => {
    const a = meetingRefOf(ev());
    expect(uniqueMeetings([a, { ...a, title: "Other" }])).toEqual([a]);
    expect(sameCopy(a, { ...a, start: "2026-12-04T09:00:00Z" })).toBe(true);
    expect(sameCopy(a, { ...a, title: "Design review v2" })).toBe(false);
  });

  it("the API refuses a meeting that ends before it starts, or extra fields", () => {
    const a = meetingRefOf(ev());
    expect(meetingRefSchema.safeParse(a).success).toBe(true);
    expect(meetingRefSchema.safeParse({ ...a, end: "2026-12-04T08:00:00Z" }).success).toBe(false);
    expect(meetingRefSchema.safeParse({ ...a, notes: "x" }).success).toBe(false);
  });
});

describe("what a picker offers", () => {
  const events = [
    ev({ id: "a", title: "Standup", start: "2026-12-03T08:00:00Z", end: "2026-12-03T08:15:00Z" }),
    ev({ id: "b", title: "Weekly sync", start: "2026-12-03T15:00:00Z", end: "2026-12-03T15:30:00Z" }),
    ev({ id: "c", title: "Pricing review", start: "2026-12-04T09:00:00Z", end: "2026-12-04T10:00:00Z" }),
  ];
  const ids = (now: string, linked: { eventId: string; occurrence: string | null }[] = [], q = "") => pickableMeetings(events, linked, new Date(now), q).map((e) => e.id);

  it("leaves out a meeting that is over when the list is drawn, not when the calendar was read", () => {
    expect(ids("2026-12-03T07:00:00Z")).toEqual(["a", "b", "c"]);
    expect(ids("2026-12-03T09:00:00Z")).toEqual(["b", "c"]);
    expect(ids("2026-12-03T16:00:00Z")).toEqual(["c"]);
  });

  it("leaves out the meetings already linked and filters by every typed word", () => {
    expect(ids("2026-12-03T07:00:00Z", [{ eventId: "b", occurrence: null }])).toEqual(["a", "c"]);
    expect(ids("2026-12-03T07:00:00Z", [], "pricing REV")).toEqual(["c"]);
    expect(ids("2026-12-03T07:00:00Z", [], "pricing sync")).toEqual([]);
  });
});

describe("how a meeting reads", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  it("names the day relative to today, and the time, in the viewer's zone", () => {
    expect(meetingWhen({ start: "2026-12-03T15:00:00Z", allDay: false }, "Europe/Prague", now)).toBe("Today · 16:00");
    expect(meetingWhen({ start: "2026-12-04T09:00:00Z", allDay: false }, "Europe/Prague", now)).toBe("Tomorrow · 10:00");
    expect(meetingWhen({ start: "2026-12-10T09:00:00Z", allDay: false }, "Europe/Prague", now)).toBe("Thu 10 Dec · 10:00");
    expect(meetingWhen({ start: "2027-01-05T09:00:00Z", allDay: false }, "UTC", now)).toBe("Tue 5 Jan 2027 · 09:00");
  });

  it("'Tomorrow' is the next date, on the days the clocks change too", () => {
    // Prague: 29 March 2026 has 23 hours, 25 October 2026 has 25.
    const before = new Date("2026-03-28T22:30:00Z"); // 28 March 23:30
    expect(meetingWhen({ start: "2026-03-29T08:00:00Z", allDay: false }, "Europe/Prague", before)).toBe("Tomorrow · 10:00");
    expect(meetingWhen({ start: "2026-03-30T08:00:00Z", allDay: false }, "Europe/Prague", before)).toBe("Mon 30 Mar · 10:00");
    const early = new Date("2026-10-24T22:30:00Z"); // 25 October 00:30
    expect(meetingWhen({ start: "2026-10-26T09:00:00Z", allDay: false }, "Europe/Prague", early)).toBe("Tomorrow · 10:00");
  });

  it("an all-day meeting reads as its own date east and west of Greenwich", () => {
    // EventKit starts an all-day meeting at midnight where the Mac is.
    expect(meetingWhen({ start: "2026-12-09T23:00:00Z", allDay: true }, "Europe/Prague", now)).toBe("Thu 10 Dec · all day");
    expect(meetingWhen({ start: "2026-12-10T08:00:00Z", allDay: true }, "America/Los_Angeles", now)).toBe("Thu 10 Dec · all day");
    expect(meetingWhen({ start: "2026-12-03T23:00:00Z", allDay: true }, "Europe/Prague", now)).toBe("Tomorrow · all day");
    expect(meetingWhen({ start: "2026-12-02T23:00:00Z", allDay: true }, "Europe/Prague", now)).toBe("Today · all day");
  });

  it("a task made for a meeting is due when the meeting starts, in the viewer's zone", () => {
    expect(meetingDue({ start: "2026-12-04T09:00:00Z", allDay: false }, "Europe/Prague")).toEqual({ dueDate: "2026-12-04", dueTime: "10:00" });
    // Late in the evening in UTC is already the next day in Tokyo.
    expect(meetingDue({ start: "2026-12-04T16:30:00Z", allDay: false }, "Asia/Tokyo")).toEqual({ dueDate: "2026-12-05", dueTime: "01:30" });
    // All day: the date alone, read where the viewer is.
    expect(meetingDue({ start: "2026-12-09T23:00:00Z", allDay: true }, "Europe/Prague")).toEqual({ dueDate: "2026-12-10", dueTime: null });
  });

  it("is over once its end has passed", () => {
    expect(meetingEnded({ end: "2026-12-03T11:59:00Z" }, now)).toBe(true);
    expect(meetingEnded({ end: "2026-12-03T12:30:00Z" }, now)).toBe(false);
  });

  it("an AI input gets the title and time, quoted, and whether it was removed", () => {
    const m = { title: 'Pricing "deep dive"', start: "2026-12-04T09:00:00Z", end: "2026-12-04T10:00:00Z", allDay: false, removed: false };
    expect(meetingForAi(m, "Europe/Prague")).toBe('"Pricing \\"deep dive\\"" 2026-12-04 10:00–11:00');
    // All day on 4 Dec in Prague starts at 23:00 UTC the day before.
    expect(meetingForAi({ ...m, allDay: true, start: "2026-12-03T23:00:00Z", removed: true }, "Europe/Prague")).toBe('"Pricing \\"deep dive\\"" 2026-12-04 all day (removed from the calendar)');
  });
});
