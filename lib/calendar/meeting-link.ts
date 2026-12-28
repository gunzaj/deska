// A task's link to one calendar meeting (CALENDAR-SPEC §7a, SPEC §4.11). Shared
// by the server and the browser; framework-free and free of Node imports.
//
// A link names one occurrence: a repeating meeting is linked by the event's ID
// plus that occurrence's original date (EventKit's `occurrenceDate`, which
// stays put when the one occurrence is moved). A single meeting is linked by
// its ID alone, so it is still found after it was moved to another day.
//
// Unlike the rest of the calendar data, the link keeps a copy of the meeting's
// title and times in the database (decided by the maintainer, C-F amended): the
// chip must read "Weekly sync · Thu 10:00" when the meeting is outside the
// window Deska reads, or calendar access is off.
import { z } from "zod";
import { addDays } from "../tasks/dates";
import type { CalendarEvent } from "./types";

/** What the browser sends to link a meeting: the event and the copy to keep. */
export type MeetingRef = {
  eventId: string;
  /** The occurrence's original date (ISO instant) for a repeating meeting; null for a single one. */
  occurrence: string | null;
  calendarId: string;
  title: string;
  /** ISO instants; `end` is exclusive for an all-day meeting. */
  start: string;
  end: string;
  allDay: boolean;
};

/** A linked meeting as a task carries it. `removed`: Deska read the meeting's time and it was gone. */
export type TaskMeeting = MeetingRef & { removed: boolean };

/** At most this many meetings per task. */
export const MEETINGS_MAX = 20;
export const MEETING_TITLE_MAX = 300;
/** The pickers offer today and this many days after it (the Home panel's range). */
export const MEETING_PICK_DAYS = 14;

export const meetingRefSchema = z
  .object({
    eventId: z.string().min(1).max(500),
    occurrence: z.string().datetime({ offset: true }).nullable(),
    calendarId: z.string().min(1).max(500),
    title: z.string().max(MEETING_TITLE_MAX),
    start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }),
    allDay: z.boolean(),
  })
  .strict()
  .refine((m) => Date.parse(m.end) >= Date.parse(m.start), { message: "a meeting ends after it starts", path: ["end"] });

export const meetingRefsSchema = z.array(meetingRefSchema).max(MEETINGS_MAX);

/** The occurrence key of an event as the helper sends it: only a repeating meeting has one. */
export function occurrenceOf(event: Pick<CalendarEvent, "isRecurring" | "occurrenceDate">): string | null {
  return event.isRecurring && event.occurrenceDate ? new Date(event.occurrenceDate).toISOString() : null;
}

/** One string per linked occurrence: equal for the same meeting, whatever its copy says. */
export function meetingKey(m: { eventId: string; occurrence: string | null }): string {
  return m.occurrence ? `${m.eventId}\u0000${new Date(m.occurrence).toISOString()}` : m.eventId;
}

/** The key of a meeting read from the calendar. */
export function eventKey(event: Pick<CalendarEvent, "id" | "isRecurring" | "occurrenceDate">): string {
  return meetingKey({ eventId: event.id, occurrence: occurrenceOf(event) });
}

/** The link to keep for an event the calendar answered with. */
export function meetingRefOf(event: Pick<CalendarEvent, "id" | "calendarId" | "title" | "start" | "end" | "allDay" | "isRecurring" | "occurrenceDate">): MeetingRef {
  return {
    eventId: event.id,
    occurrence: occurrenceOf(event),
    calendarId: event.calendarId,
    title: event.title.slice(0, MEETING_TITLE_MAX),
    start: new Date(event.start).toISOString(),
    end: new Date(event.end).toISOString(),
    allDay: event.allDay,
  };
}

/** The links to send back to the server: the copies without what only Deska sets. */
export function meetingRefs(list: readonly TaskMeeting[]): MeetingRef[] {
  return list.map(({ removed: _removed, ...m }) => m);
}

/** Same meeting, same copy: nothing to write. */
export function sameCopy(a: MeetingRef, b: MeetingRef): boolean {
  return a.title === b.title && a.calendarId === b.calendarId && a.allDay === b.allDay && Date.parse(a.start) === Date.parse(b.start) && Date.parse(a.end) === Date.parse(b.end);
}

/**
 * The same meeting under another ID: EventKit gives an event a new ID when it
 * moves to another calendar, and can after an account syncs again. Title and
 * times must match exactly; the calendar may differ.
 */
export function looksTheSame(a: Pick<MeetingRef, "title" | "start" | "end" | "allDay">, b: Pick<MeetingRef, "title" | "start" | "end" | "allDay">): boolean {
  return a.title === b.title && a.allDay === b.allDay && Date.parse(a.start) === Date.parse(b.start) && Date.parse(a.end) === Date.parse(b.end);
}

/** The set to save: one link per occurrence, in the order given. */
export function uniqueMeetings<T extends { eventId: string; occurrence: string | null }>(list: readonly T[]): T[] {
  const seen = new Set<string>();
  return list.filter((m) => {
    const k = meetingKey(m);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The meeting is over (its end has passed). */
export function meetingEnded(m: Pick<MeetingRef, "end">, now: Date): boolean {
  return Date.parse(m.end) <= now.getTime();
}

/**
 * The meetings a picker offers (§4.11): not over at `now` (when the list is
 * drawn, not when the calendar was read), not linked yet, and with every typed
 * word in the title. In the order given.
 */
export function pickableMeetings<E extends Pick<CalendarEvent, "id" | "title" | "end" | "isRecurring" | "occurrenceDate">>(
  events: readonly E[],
  linked: readonly { eventId: string; occurrence: string | null }[],
  now: Date,
  query = "",
): E[] {
  const taken = new Set(linked.map(meetingKey));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return events.filter((e) => !meetingEnded(e, now) && !taken.has(eventKey(e)) && words.every((w) => e.title.toLowerCase().includes(w)));
}

function zoneOk(tz: string): string {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/**
 * The due date and time a task made for this meeting starts with: the
 * meeting's start in the viewer's zone, a date alone when it is all day.
 */
export function meetingDue(m: Pick<MeetingRef, "start" | "allDay">, tz: string): { dueDate: string; dueTime: string | null } {
  const zone = zoneOk(tz);
  const start = new Date(m.start);
  const dueDate = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(start);
  const dueTime = m.allDay ? null : new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(start);
  return { dueDate, dueTime };
}

/** "Thu 4 Dec · 10:00", "Today · 10:00", "Thu 4 Dec · all day", in the viewer's zone. */
export function meetingWhen(m: Pick<MeetingRef, "start" | "allDay">, tz: string, now: Date): string {
  const zone = zoneOk(tz);
  const start = new Date(m.start);
  // An all-day meeting starts at midnight where the Mac is (EventKit), so its
  // date is read in the viewer's zone, as the calendar panel reads it
  // (`allDayDates`). Read in UTC it is a day early east of Greenwich.
  const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const day = ymd(start);
  const today = ymd(now);
  const tomorrow = addDays(today, 1);
  const dayText =
    day === today
      ? "Today"
      : day === tomorrow
        ? "Tomorrow"
        : // en-GB puts a comma after the weekday when the year is shown.
          start.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: zone, ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) }).replace(",", "");
  if (m.allDay) return `${dayText} · all day`;
  const time = start.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zone });
  return `${dayText} · ${time}`;
}

/**
 * A linked meeting as an AI input names it (the maintainer chose title and
 * time, SPEC §4.9): `"Weekly sync" 2026-12-04 10:00–10:30`, in the viewer's
 * zone. The title is untrusted text, like a task's own title.
 */
export function meetingForAi(m: Pick<TaskMeeting, "title" | "start" | "end" | "allDay" | "removed">, tz: string): string {
  const zone = zoneOk(tz);
  const date = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const time = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  const start = new Date(m.start);
  const when = m.allDay ? `${date(start)} all day` : `${date(start)} ${time(start)}–${time(new Date(m.end))}`;
  return `${JSON.stringify(m.title.slice(0, 120))} ${when}${m.removed ? " (removed from the calendar)" : ""}`;
}
