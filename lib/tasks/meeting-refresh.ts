// Keeping the copies of linked meetings current (SPEC §4.11, CALENDAR-SPEC §7a).
// Every calendar read the server makes passes its events through here: a linked
// meeting that was read with a new title or time gets the new copy, and one
// whose time was read but that is no longer there is looked up by its ID. If
// the calendar no longer has that ID, the read is searched for the same meeting
// under a new one (EventKit renumbers an event that moves to another calendar);
// only when that fails is the link marked removed (and stays, until the user
// unlinks it). A single meeting moved outside the window is followed.
import { eventKey, looksTheSame, meetingKey, meetingRefOf, sameCopy, type TaskMeeting } from "../calendar/meeting-link";
import type { CalendarEvent } from "../calendar/types";
import { taskRepo } from "./repo";

/** At most this many ID lookups per read: each is a round trip to the helper. */
const MAX_LOOKUPS = 20;
/**
 * All of a read's lookups together get this long. They run before the read
 * answers, so a helper that hangs must not hold the Home panel for its own
 * timeout once per link.
 */
const LOOKUP_BUDGET_MS = 4_000;

export type MeetingRead = {
  /** Every event the read returned, declined ones included. */
  events: readonly CalendarEvent[];
  from: Date;
  to: Date;
  /** The calendars that were read: a meeting on another one was not looked for. */
  calendarIds: readonly string[];
  /** The event with this ID now, null when the calendar has none; throws when it cannot tell. */
  lookup: (eventId: string) => Promise<CalendarEvent | null>;
  /** How long the lookups may take together; `LOOKUP_BUDGET_MS` when left out. */
  budgetMs?: number;
};

/** `p`, or a rejection when it has not settled within `ms`. A late answer is dropped. */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the calendar lookup took too long")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * The meeting a link names, read under another ID: the one event in the read
 * with the copy's title and times. Its own calendar is tried first; two
 * candidates are no answer.
 */
function sameMeetingIn(events: readonly CalendarEvent[], m: TaskMeeting): CalendarEvent | null {
  const key = meetingKey(m);
  const like = events.filter((e) => eventKey(e) !== key && looksTheSame(meetingRefOf(e), m));
  const near = like.filter((e) => e.calendarId === m.calendarId);
  if (near.length === 1) return near[0]!;
  return like.length === 1 ? like[0]! : null;
}

/** Refresh the copies; true when one changed (the browser then reloads its tasks). */
export async function refreshLinkedMeetings(read: MeetingRead): Promise<boolean> {
  const repo = taskRepo();
  // Only the links this read can say something about: a link far outside the
  // window, to an event the read did not return, stays as it is.
  const links = await repo.meetingLinks({ eventIds: read.events.map((e) => e.id), from: read.from, to: read.to });
  if (links.length === 0) return false;

  const byKey = new Map(read.events.map((e) => [eventKey(e), e]));
  const chosen = new Set(read.calendarIds);
  const from = read.from.getTime();
  const to = read.to.getTime();
  // One check per occurrence, however many tasks link it.
  const linked = new Map<string, TaskMeeting>();
  for (const { meeting } of links) if (!linked.has(meetingKey(meeting))) linked.set(meetingKey(meeting), meeting);

  let changed = false;
  /** Write `next` over the link `m`; `next` may name another event or occurrence. */
  const save = async (m: TaskMeeting, next: TaskMeeting) => {
    await repo.refreshMeeting({ eventId: m.eventId, occurrence: m.occurrence }, next);
    changed = true;
  };

  const deadline = Date.now() + (read.budgetMs ?? LOOKUP_BUDGET_MS);
  let lookups = 0;
  // False once the helper failed or ran out of time: the rest wait for the next read.
  let canAsk = true;
  for (const [key, m] of linked) {
    const found = byKey.get(key);
    if (found) {
      const copy = meetingRefOf(found);
      if (m.removed || !sameCopy(copy, m)) await save(m, { ...copy, removed: false });
      continue;
    }
    // Not read: only news when the read covered its time.
    if (Date.parse(m.start) >= to || Date.parse(m.end) <= from) continue;
    if (m.removed) {
      // Marked removed, and the same meeting is in the read under another ID: it is back.
      const back = sameMeetingIn(read.events, m);
      if (back) await save(m, { ...meetingRefOf(back), removed: false });
      continue;
    }
    // A meeting on a calendar the read left out was not looked for.
    if (!chosen.has(m.calendarId)) continue;
    if (!canAsk || lookups >= MAX_LOOKUPS) continue;
    const left = deadline - Date.now();
    if (left <= 0) {
      canAsk = false;
      continue;
    }
    lookups++;
    let now: CalendarEvent | null;
    try {
      now = await within(read.lookup(m.eventId), left);
    } catch {
      // The helper could not tell (an older helper, a timeout): leave this link
      // and the rest as they are. Asking again would wait once more per link.
      canAsk = false;
      continue;
    }
    if (now && !chosen.has(now.calendarId)) {
      // It moved to a calendar the user left out of Deska: nothing of it is
      // copied but where it is, so later reads leave it alone like any meeting
      // on that calendar. The chip keeps the last copy, so nothing to reload.
      await repo.refreshMeeting({ eventId: m.eventId, occurrence: m.occurrence }, { ...m, calendarId: now.calendarId });
      continue;
    }
    if (now === null) {
      // The ID is gone. Moved to another calendar or renumbered by a sync, the
      // meeting is still in the read: the link moves to it. Else it was deleted.
      const again = sameMeetingIn(read.events, m);
      await save(m, again ? { ...meetingRefOf(again), removed: false } : { ...m, removed: true });
    } else if (!m.occurrence) {
      // A single meeting moved out of the window: follow it. One that was made
      // repeating is now an occurrence: the link takes the occurrence at the
      // time it had (else the first), so later reads find it by its key.
      const occurrence = read.events.find((e) => e.id === m.eventId && Date.parse(e.start) === Date.parse(m.start)) ?? now;
      const copy = meetingRefOf(occurrence);
      if (copy.occurrence !== null || !sameCopy(copy, m)) await save(m, { ...copy, removed: false });
    }
    // One occurrence of a repeating meeting that was moved far away or
    // deleted: the series is still there, so Deska cannot tell which. It stays.
  }
  return changed;
}
