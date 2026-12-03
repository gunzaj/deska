// SPEC §4.11: tasks linked to calendar meetings, through the service and the
// calendar-read refresh. One body, run on the in-memory repo (meetings.test.ts)
// and on PostgresTaskRepo over PGlite (meetings.pg.test.ts), so both stay equal.
// Fictional meetings only.
import { beforeEach, describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/lib/calendar/types";
import { meetingRefOf, type MeetingRef } from "@/lib/calendar/meeting-link";
import { createTaskSchema, patchTaskSchema, type Task } from "@/lib/tasks/model";
import { refreshLinkedMeetings, type MeetingRead } from "@/lib/tasks/meeting-refresh";
import { __setSeriesRead, type SeriesRead } from "@/lib/tasks/meeting-roll";
import { taskRepo } from "@/lib/tasks/repo";
import { createTask, deleteTask, listTasks, updateTask } from "@/lib/tasks/service";
import { undoPatchOf } from "@/lib/tasks/undo";

const me = "local";

const event = (over: Partial<CalendarEvent> & Pick<CalendarEvent, "id">): CalendarEvent => ({
  calendarId: "work",
  title: "Weekly sync",
  start: "2026-12-04T09:00:00.000Z",
  end: "2026-12-04T09:30:00.000Z",
  allDay: false,
  timeZone: null,
  location: null,
  url: null,
  meetingUrl: null,
  myStatus: "accepted",
  organizerIsMe: false,
  attendeeCount: 3,
  isRecurring: false,
  occurrenceDate: null,
  ...over,
});

const sync = event({ id: "EV-SYNC" });
// Two occurrences of one repeating meeting: same ID, their own original dates.
const standupMon = event({ id: "EV-STANDUP", title: "Standup", start: "2026-12-07T08:00:00.000Z", end: "2026-12-07T08:15:00.000Z", isRecurring: true, occurrenceDate: "2026-12-07T08:00:00.000Z" });
const standupTue = event({ id: "EV-STANDUP", title: "Standup", start: "2026-12-08T08:00:00.000Z", end: "2026-12-08T08:15:00.000Z", isRecurring: true, occurrenceDate: "2026-12-08T08:00:00.000Z" });

async function ok<T>(p: Promise<{ ok: true; value: T } | { ok: false; status: number; error: string }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`${r.status} ${r.error}`);
  return r.value;
}
const create = (over: Record<string, unknown>) => ok(createTask(me, createTaskSchema.parse({ title: "Research pricing", ...over })));
const patch = (id: string, p: Record<string, unknown>) => ok(updateTask(me, id, patchTaskSchema.parse(p)));
const byId = async (id: string): Promise<Task> => (await listTasks(me)).tasks.find((t) => t.id === id)!;
const refs = (t: Task): MeetingRef[] => t.meetings.map(({ removed: _r, ...m }) => m);

/** A read of Thu 3 Dec to Thu 17 Dec on the "work" calendar. */
const read = (events: CalendarEvent[], lookup: MeetingRead["lookup"] = async () => null): MeetingRead => ({
  events,
  from: new Date("2026-12-03T00:00:00Z"),
  to: new Date("2026-12-17T00:00:00Z"),
  calendarIds: ["work"],
  lookup,
});

export function defineMeetingTests(reset: () => Promise<void> | void): void {
  beforeEach(async () => {
    await reset();
    __setSeriesRead(null);
  });

  describe("linking", () => {
    it("a task is created with its meetings and reads them back with the copy", async () => {
      const t = await create({ meetings: [meetingRefOf(sync), meetingRefOf(standupMon)] });
      const back = await byId(t.id);
      expect(back.meetings).toEqual([
        { eventId: "EV-SYNC", occurrence: null, calendarId: "work", title: "Weekly sync", start: "2026-12-04T09:00:00.000Z", end: "2026-12-04T09:30:00.000Z", allDay: false, removed: false },
        { eventId: "EV-STANDUP", occurrence: "2026-12-07T08:00:00.000Z", calendarId: "work", title: "Standup", start: "2026-12-07T08:00:00.000Z", end: "2026-12-07T08:15:00.000Z", allDay: false, removed: false },
      ]);
      // The task's own dates are not touched by a link.
      expect(back).toMatchObject({ dueDate: null, dueTime: null });
    });

    it("links one occurrence of a repeating meeting, not the series", async () => {
      const t = await create({ meetings: [meetingRefOf(standupMon), meetingRefOf(standupTue), meetingRefOf(standupMon)] });
      expect((await byId(t.id)).meetings.map((m) => m.occurrence)).toEqual(["2026-12-07T08:00:00.000Z", "2026-12-08T08:00:00.000Z"]);
    });

    it("an empty title takes the meeting's title", async () => {
      const t = await create({ title: "", meetings: [meetingRefOf(sync)] });
      expect(t.title).toBe("Weekly sync");
    });

    it("adds and removes meetings; one kept keeps Deska's copy, not the one sent", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const stale = { ...meetingRefOf(sync), title: "Old name" };
      const next = await patch(t.id, { meetings: [stale, meetingRefOf(standupMon)] });
      expect(next.meetings.map((m) => m.title)).toEqual(["Weekly sync", "Standup"]);
      expect((await patch(t.id, { meetings: [meetingRefOf(standupMon)] })).meetings.map((m) => m.eventId)).toEqual(["EV-STANDUP"]);
      expect((await byId(t.id)).meetings).toHaveLength(1);
    });

    it("undo puts back the meetings that were linked before", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const change = { meetings: [] };
      const undo = undoPatchOf(t, change, []);
      await patch(t.id, change);
      expect((await patch(t.id, undo)).meetings.map((m) => m.eventId)).toEqual(["EV-SYNC"]);
    });
  });

  describe("refresh on a calendar read", () => {
    it("takes a new title and time, without changing the task's updatedAt", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const moved = event({ id: "EV-SYNC", title: "Weekly sync (moved)", start: "2026-12-05T13:00:00.000Z", end: "2026-12-05T14:00:00.000Z" });
      expect(await refreshLinkedMeetings(read([moved]))).toBe(true);
      const back = await byId(t.id);
      expect(back.meetings[0]).toMatchObject({ title: "Weekly sync (moved)", start: "2026-12-05T13:00:00.000Z", end: "2026-12-05T14:00:00.000Z", removed: false });
      expect(back.updatedAt).toBe(t.updatedAt);
      // Nothing new the second time.
      expect(await refreshLinkedMeetings(read([moved]))).toBe(false);
    });

    it("refreshes every task that links the same occurrence, and only that occurrence", async () => {
      const a = await create({ meetings: [meetingRefOf(standupMon)] });
      const b = await create({ title: "Notes", meetings: [meetingRefOf(standupMon), meetingRefOf(standupTue)] });
      const renamed = { ...standupMon, title: "Standup (room 2)" };
      await refreshLinkedMeetings(read([renamed, standupTue]));
      expect((await byId(a.id)).meetings[0]!.title).toBe("Standup (room 2)");
      expect((await byId(b.id)).meetings.map((m) => m.title)).toEqual(["Standup (room 2)", "Standup"]);
    });

    it("marks a meeting removed when the calendar no longer has it, keeps the link, and clears it when it comes back", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const looked: string[] = [];
      expect(await refreshLinkedMeetings(read([], async (id) => (looked.push(id), null)))).toBe(true);
      expect(looked).toEqual(["EV-SYNC"]);
      expect((await byId(t.id)).meetings[0]).toMatchObject({ title: "Weekly sync", removed: true });
      // Already marked: not looked up again.
      expect(await refreshLinkedMeetings(read([], async () => null))).toBe(false);
      // An edit that keeps the meeting keeps the mark.
      expect((await patch(t.id, { meetings: refs(await byId(t.id)) })).meetings[0]!.removed).toBe(true);
      expect(await refreshLinkedMeetings(read([sync]))).toBe(true);
      expect((await byId(t.id)).meetings[0]!.removed).toBe(false);
    });

    it("follows a single meeting moved outside the window", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const far = event({ id: "EV-SYNC", start: "2027-01-20T09:00:00.000Z", end: "2027-01-20T09:30:00.000Z" });
      expect(await refreshLinkedMeetings(read([], async () => far))).toBe(true);
      expect((await byId(t.id)).meetings[0]).toMatchObject({ start: "2027-01-20T09:00:00.000Z", removed: false });
    });

    it("leaves a missing occurrence of a series that still exists, and anything when the helper can't tell", async () => {
      const t = await create({ meetings: [meetingRefOf(standupMon), meetingRefOf(sync)] });
      expect(await refreshLinkedMeetings(read([], async (id) => (id === "EV-STANDUP" ? standupTue : Promise.reject(new Error("unknown command")))))).toBe(false);
      expect((await byId(t.id)).meetings.map((m) => m.removed)).toEqual([false, false]);
    });

    it("does not look for a meeting outside the read's time or calendars", async () => {
      const later = event({ id: "EV-LATER", start: "2027-02-01T09:00:00.000Z", end: "2027-02-01T10:00:00.000Z" });
      const private_ = event({ id: "EV-HOME", calendarId: "home" });
      await create({ meetings: [meetingRefOf(later), meetingRefOf(private_)] });
      const looked: string[] = [];
      expect(await refreshLinkedMeetings(read([], async (id) => (looked.push(id), null)))).toBe(false);
      expect(looked).toEqual([]);
    });

    it("follows one occurrence that was moved on its own (detached from its series)", async () => {
      const t = await create({ meetings: [meetingRefOf(standupMon)] });
      // The helper still calls it repeating and keeps its original date.
      const moved = { ...standupMon, start: "2026-12-07T13:00:00.000Z", end: "2026-12-07T13:15:00.000Z" };
      expect(await refreshLinkedMeetings(read([moved, standupTue]))).toBe(true);
      expect((await byId(t.id)).meetings[0]).toMatchObject({ occurrence: "2026-12-07T08:00:00.000Z", start: "2026-12-07T13:00:00.000Z" });
    });

    it("a single meeting made repeating becomes a link to that occurrence, once", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const first = event({ id: "EV-SYNC", isRecurring: true, occurrenceDate: "2026-12-04T09:00:00.000Z" });
      const second = event({ id: "EV-SYNC", isRecurring: true, occurrenceDate: "2026-12-11T09:00:00.000Z", start: "2026-12-11T09:00:00.000Z", end: "2026-12-11T09:30:00.000Z" });
      const looked: string[] = [];
      const lookup = async (id: string) => (looked.push(id), first);
      expect(await refreshLinkedMeetings(read([first, second], lookup))).toBe(true);
      expect((await byId(t.id)).meetings).toEqual([expect.objectContaining({ eventId: "EV-SYNC", occurrence: "2026-12-04T09:00:00.000Z", start: "2026-12-04T09:00:00.000Z", removed: false })]);
      // Found by its key from now on: nothing to write, nothing to look up.
      expect(await refreshLinkedMeetings(read([first, second], lookup))).toBe(false);
      expect(looked).toEqual(["EV-SYNC"]);
      // And it follows that occurrence like any other.
      expect(await refreshLinkedMeetings(read([{ ...first, title: "Weekly sync (new room)" }, second], lookup))).toBe(true);
      expect((await byId(t.id)).meetings[0]!.title).toBe("Weekly sync (new room)");
    });

    it("a single meeting made repeating and moved takes the series' first occurrence", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const first = event({ id: "EV-SYNC", isRecurring: true, occurrenceDate: "2026-12-04T10:00:00.000Z", start: "2026-12-04T10:00:00.000Z", end: "2026-12-04T10:30:00.000Z" });
      expect(await refreshLinkedMeetings(read([first], async () => first))).toBe(true);
      expect((await byId(t.id)).meetings[0]).toMatchObject({ occurrence: "2026-12-04T10:00:00.000Z", start: "2026-12-04T10:00:00.000Z" });
      expect(await refreshLinkedMeetings(read([first], async () => first))).toBe(false);
    });

    it("a link that moves to an occurrence the task already links leaves one link", async () => {
      const first = event({ id: "EV-SYNC", isRecurring: true, occurrenceDate: "2026-12-04T09:00:00.000Z" });
      const both = await create({ meetings: [meetingRefOf(sync), meetingRefOf(first)] });
      const one = await create({ title: "Agenda", meetings: [meetingRefOf(sync)] });
      expect(await refreshLinkedMeetings(read([first], async () => first))).toBe(true);
      expect((await byId(both.id)).meetings.map((m) => m.occurrence)).toEqual(["2026-12-04T09:00:00.000Z"]);
      expect((await byId(one.id)).meetings.map((m) => m.occurrence)).toEqual(["2026-12-04T09:00:00.000Z"]);
    });

    it("finds a meeting again under a new ID (moved to another calendar, or renumbered by a sync)", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const renumbered = event({ id: "EV-SYNC-2", calendarId: "home" });
      expect(await refreshLinkedMeetings({ ...read([renumbered]), calendarIds: ["work", "home"] })).toBe(true);
      expect((await byId(t.id)).meetings).toEqual([expect.objectContaining({ eventId: "EV-SYNC-2", calendarId: "home", occurrence: null, title: "Weekly sync", removed: false })]);
      expect(await refreshLinkedMeetings({ ...read([renumbered]), calendarIds: ["work", "home"] })).toBe(false);
    });

    it("prefers the meeting's own calendar, and marks it removed when two look the same", async () => {
      const a = await create({ meetings: [meetingRefOf(sync)] });
      const here = event({ id: "EV-A" });
      const there = event({ id: "EV-B", calendarId: "home" });
      await refreshLinkedMeetings({ ...read([here, there]), calendarIds: ["work", "home"] });
      expect((await byId(a.id)).meetings[0]).toMatchObject({ eventId: "EV-A", removed: false });

      await reset();
      const b = await create({ meetings: [meetingRefOf(sync)] });
      await refreshLinkedMeetings(read([event({ id: "EV-A" }), event({ id: "EV-B" })]));
      expect((await byId(b.id)).meetings[0]).toMatchObject({ eventId: "EV-SYNC", removed: true });
      // A meeting with another title or time is not it.
      await reset();
      const c = await create({ meetings: [meetingRefOf(sync)] });
      await refreshLinkedMeetings(read([event({ id: "EV-A", title: "Weekly sync 2" }), event({ id: "EV-B", start: "2026-12-04T09:15:00.000Z" })]));
      expect((await byId(c.id)).meetings[0]).toMatchObject({ eventId: "EV-SYNC", removed: true });
    });

    it("a link marked removed comes back when the same meeting is read under a new ID", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      await refreshLinkedMeetings(read([]));
      expect((await byId(t.id)).meetings[0]!.removed).toBe(true);
      const looked: string[] = [];
      expect(await refreshLinkedMeetings(read([event({ id: "EV-NEW" })], async (id) => (looked.push(id), null)))).toBe(true);
      expect((await byId(t.id)).meetings[0]).toMatchObject({ eventId: "EV-NEW", removed: false });
      expect(looked).toEqual([]);
    });

    it("stops asking once the helper fails: one lookup, not one per link", async () => {
      const t = await create({ meetings: Array.from({ length: 5 }, (_, i) => meetingRefOf(event({ id: `EV-${i}` }))) });
      let calls = 0;
      expect(await refreshLinkedMeetings(read([], async () => (calls++, Promise.reject(new Error("calendar helper did not answer")))))).toBe(false);
      expect(calls).toBe(1);
      expect((await byId(t.id)).meetings.map((m) => m.removed)).toEqual([false, false, false, false, false]);
    });

    it("does not wait for a helper that hangs", async () => {
      const t = await create({ meetings: [meetingRefOf(sync), meetingRefOf(event({ id: "EV-2" }))] });
      let calls = 0;
      const started = Date.now();
      const hangs = () => (calls++, new Promise<null>(() => {}));
      expect(await refreshLinkedMeetings({ ...read([], hangs), budgetMs: 30 })).toBe(false);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(calls).toBe(1);
      expect((await byId(t.id)).meetings.map((m) => m.removed)).toEqual([false, false]);
    });

    it("loads only the links a read can say something about", async () => {
      const far = event({ id: "EV-FAR", start: "2027-03-01T09:00:00.000Z", end: "2027-03-01T10:00:00.000Z" });
      const moved = event({ id: "EV-MOVED", start: "2027-04-01T09:00:00.000Z", end: "2027-04-01T10:00:00.000Z" });
      await create({ meetings: [meetingRefOf(sync), meetingRefOf(far), meetingRefOf(moved)] });
      const window = { from: new Date("2026-12-03T00:00:00Z"), to: new Date("2026-12-17T00:00:00Z") };
      const ids = async (eventIds: string[]) => (await taskRepo().meetingLinks({ eventIds, ...window })).map((l) => l.meeting.eventId).sort();
      // In the window by its copy; or returned by the read, wherever its copy says it is.
      expect(await ids([])).toEqual(["EV-SYNC"]);
      expect(await ids(["EV-MOVED", "EV-OTHER"])).toEqual(["EV-MOVED", "EV-SYNC"]);
      expect((await taskRepo().meetingLinks()).length).toBe(3);
      // A meeting moved into the window from far outside is still refreshed.
      const t = (await listTasks(me)).tasks[0]!;
      await refreshLinkedMeetings(read([sync, { ...moved, start: "2026-12-09T09:00:00.000Z", end: "2026-12-09T10:00:00.000Z" }]));
      expect((await byId(t.id)).meetings.find((m) => m.eventId === "EV-MOVED")!.start).toBe("2026-12-09T09:00:00.000Z");
    });

    it("copies nothing of a meeting moved to a calendar Deska does not read, and stops looking for it", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      const elsewhere = event({ id: "EV-SYNC", calendarId: "home", title: "Dentist", start: "2026-12-06T09:00:00.000Z", end: "2026-12-06T10:00:00.000Z" });
      const looked: string[] = [];
      const lookup = async (id: string) => (looked.push(id), elsewhere);
      expect(await refreshLinkedMeetings(read([], lookup))).toBe(false);
      expect((await byId(t.id)).meetings[0]).toMatchObject({ calendarId: "home", title: "Weekly sync", start: "2026-12-04T09:00:00.000Z", removed: false });
      expect(await refreshLinkedMeetings(read([], lookup))).toBe(false);
      expect(looked).toEqual(["EV-SYNC"]);
      // Once that calendar is read, the link follows the meeting again.
      expect(await refreshLinkedMeetings({ ...read([elsewhere]), calendarIds: ["work", "home"] })).toBe(true);
      expect((await byId(t.id)).meetings[0]).toMatchObject({ title: "Dentist", start: "2026-12-06T09:00:00.000Z" });
    });

    it("ignores the links of deleted tasks", async () => {
      const t = await create({ meetings: [meetingRefOf(sync)] });
      await ok(deleteTask(me, t.id));
      const looked: string[] = [];
      expect(await refreshLinkedMeetings(read([], async (id) => (looked.push(id), null)))).toBe(false);
      expect(looked).toEqual([]);
    });
  });
  describe("a repeating task (C5-L)", () => {
    const weekly = { rule: "FREQ=WEEKLY", text: "every week", fromCompletion: false };
    const standupNextMon = event({ id: "EV-STANDUP", title: "Standup", start: "2026-12-14T08:00:00.000Z", end: "2026-12-14T08:15:00.000Z", isRecurring: true, occurrenceDate: "2026-12-14T08:00:00.000Z" });
    /** The calendar as the roll reads it: the events that overlap the asked window. */
    const calendar =
      (events: CalendarEvent[], asked: string[] = []): SeriesRead =>
      async (calendarId, from, to) => {
        asked.push(calendarId);
        return events.filter((e) => e.calendarId === calendarId && Date.parse(e.start) < to.getTime() && Date.parse(e.end) > from.getTime());
      };
    const weeklyTask = (meetings: MeetingRef[]) => create({ dueDate: "2026-12-07", tz: "UTC", recurrence: weekly, meetings });

    it("completing an occurrence moves a link to the series' next occurrence, and undo moves it back", async () => {
      const t = await weeklyTask([meetingRefOf(standupMon), meetingRefOf(sync)]);
      const asked: string[] = [];
      __setSeriesRead(calendar([standupMon, standupTue, standupNextMon, sync], asked));
      const done = await patch(t.id, { completed: true });
      expect(done.dueDate).toBe("2026-12-14");
      // The repeating meeting moved a week on; the single one stays.
      expect(done.meetings.map((m) => [m.eventId, m.occurrence, m.start])).toEqual([
        ["EV-STANDUP", "2026-12-14T08:00:00.000Z", "2026-12-14T08:00:00.000Z"],
        ["EV-SYNC", null, "2026-12-04T09:00:00.000Z"],
      ]);
      expect((await byId(t.id)).meetings.map((m) => m.occurrence)).toEqual(["2026-12-14T08:00:00.000Z", null]);
      expect(asked).toEqual(["work"]);

      const back = await patch(t.id, { undoOccurrence: "2026-12-07" });
      expect(back.dueDate).toBe("2026-12-07");
      expect(back.meetings.map((m) => m.occurrence)).toEqual(["2026-12-07T08:00:00.000Z", null]);
    });

    it("follows an occurrence that was moved within its day, by its original date", async () => {
      const t = await weeklyTask([meetingRefOf(standupMon)]);
      __setSeriesRead(calendar([{ ...standupNextMon, start: "2026-12-14T15:00:00.000Z", end: "2026-12-14T15:15:00.000Z" }]));
      expect((await patch(t.id, { completed: true })).meetings[0]).toMatchObject({ occurrence: "2026-12-14T08:00:00.000Z", start: "2026-12-14T15:00:00.000Z" });
    });

    it("keeps the link when the series has no occurrence in step, or the calendar cannot be read", async () => {
      // The meeting is on Monday and Tuesday only: nothing a week after Tuesday.
      const a = await weeklyTask([meetingRefOf(standupTue)]);
      __setSeriesRead(calendar([standupMon, standupTue, standupNextMon]));
      expect((await patch(a.id, { completed: true })).meetings[0]!.occurrence).toBe("2026-12-08T08:00:00.000Z");

      const b = await weeklyTask([meetingRefOf(standupMon)]);
      __setSeriesRead(async () => null);
      expect((await patch(b.id, { completed: true })).meetings[0]!.occurrence).toBe("2026-12-07T08:00:00.000Z");

      const c = await weeklyTask([meetingRefOf(standupMon), meetingRefOf(standupTue)]);
      let calls = 0;
      __setSeriesRead(async () => (calls++, Promise.reject(new Error("calendar helper did not answer"))));
      const done = await patch(c.id, { completed: true });
      expect(done.dueDate).toBe("2026-12-14");
      expect(done.meetings.map((m) => m.occurrence)).toEqual(["2026-12-07T08:00:00.000Z", "2026-12-08T08:00:00.000Z"]);
      expect(calls).toBe(1);
    });

    it("reads no calendar for a task without a repeating meeting, or one that does not repeat", async () => {
      let calls = 0;
      __setSeriesRead(async () => (calls++, []));
      const single = await weeklyTask([meetingRefOf(sync)]);
      await patch(single.id, { completed: true });
      const once = await create({ dueDate: "2026-12-07", meetings: [meetingRefOf(standupMon)] });
      expect((await patch(once.id, { completed: true })).meetings[0]!.occurrence).toBe("2026-12-07T08:00:00.000Z");
      expect(calls).toBe(0);
    });
  });
}
