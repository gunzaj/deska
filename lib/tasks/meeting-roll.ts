// A repeating task's meeting links move with it (SPEC §4.11, CALENDAR-SPEC §7a
// C5-L). Completing "Prepare the weekly sync" moves its due date a week on; its
// link to this week's occurrence of the meeting moves to next week's too, so
// the chip does not read "ended" for every occurrence after the first.
//
// Only a link to one occurrence of a repeating meeting moves, and only in step:
// the series must have an occurrence the same number of days later (earlier,
// when the completion is undone). A daily task for a weekly meeting keeps its
// link; so does any link when the calendar cannot be read.
import { meetingRefOf, occurrenceOf, uniqueMeetings, type TaskMeeting } from "../calendar/meeting-link";
import { calendarEvents, calendarStatus } from "../calendar/provider";
import type { CalendarEvent } from "../calendar/types";
import { readCalendarPrefs } from "../settings";
import { shiftInstant } from "./dates";
import { within } from "./meeting-refresh";

const HOUR_MS = 3_600_000;
/** How far an occurrence's original date may be from the shifted one (a DST change moves it an hour). */
const STEP_SLACK_MS = 12 * HOUR_MS;
/** The read reaches this far around the shifted time, to find an occurrence moved within the day. */
const READ_AROUND_MS = 36 * HOUR_MS;
/** All reads of one completion together: completing a task never waits longer for the calendar. */
const ROLL_BUDGET_MS = 2_000;

/** One calendar's events in a window; null when Deska may not read that calendar. Throws when it cannot tell. */
export type SeriesRead = (calendarId: string, from: Date, to: Date) => Promise<CalendarEvent[] | null>;

/** Reads only a calendar the user chose in Settings → Calendar, with access granted. */
const chosenEvents: SeriesRead = async (calendarId, from, to) => {
  const prefs = await readCalendarPrefs();
  if (!prefs.enabled || !prefs.calendarIds.includes(calendarId)) return null;
  if ((await calendarStatus()) !== "fullAccess") return null;
  return calendarEvents(from, to, [calendarId]);
};

let read: SeriesRead = chosenEvents;
/** Tests: answer the calendar reads; null puts the real reader back. */
export function __setSeriesRead(r: SeriesRead | null): void {
  read = r ?? chosenEvents;
}

/** The occurrence of `m`'s series whose original date is nearest `at`, within the slack. */
export function occurrenceNear(events: readonly CalendarEvent[], m: Pick<TaskMeeting, "eventId">, at: number): CalendarEvent | null {
  let best: CalendarEvent | null = null;
  let bestGap = STEP_SLACK_MS;
  for (const e of events) {
    const occurrence = e.id === m.eventId ? occurrenceOf(e) : null;
    if (!occurrence) continue;
    const gap = Math.abs(Date.parse(occurrence) - at);
    if (gap <= bestGap) {
      best = e;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * The links after the task moved `days` days (negative: back); null when none
 * moved. `tz` is the task's zone: the shift keeps the wall-clock time across a
 * DST change, as a weekly meeting does.
 */
export async function rollMeetings(meetings: readonly TaskMeeting[], days: number, tz: string): Promise<TaskMeeting[] | null> {
  if (!days || !meetings.some((m) => m.occurrence && !m.removed)) return null;
  const deadline = Date.now() + ROLL_BUDGET_MS;
  let canAsk = true;
  let moved = false;
  const out: TaskMeeting[] = [];
  for (const m of meetings) {
    const left = deadline - Date.now();
    if (!m.occurrence || m.removed || !canAsk || left <= 0) {
      out.push(m);
      continue;
    }
    const at = Date.parse(shiftInstant(m.occurrence, days, tz));
    const startsNear = Date.parse(shiftInstant(m.start, days, tz));
    let events: CalendarEvent[] | null = null;
    try {
      events = await within(read(m.calendarId, new Date(startsNear - READ_AROUND_MS), new Date(startsNear + READ_AROUND_MS)), left);
    } catch {
      // The calendar did not answer: this link and the rest stay where they are.
      canAsk = false;
    }
    const next = events ? occurrenceNear(events, m, at) : null;
    if (next) moved = true;
    out.push(next ? { ...meetingRefOf(next), removed: false } : m);
  }
  return moved ? uniqueMeetings(out) : null;
}
