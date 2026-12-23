// Where a "Plan My Day" plan fits in today (SPEC §4.9, §4.11).
import { describe, expect, it } from "vitest";
import { firstFree, planDay, wantsSlot, type PlanCandidate } from "@/lib/calendar/day-plan";
import type { CalendarEventView } from "@/lib/calendar/types";
import type { Task } from "@/lib/tasks/model";

const TODAY = "2026-12-01";
const task = (id: string, over: Partial<Task> = {}): Task => ({ id, title: id, dueDate: TODAY, dueTime: null, dueTz: "UTC", durationMin: null, completedAt: null, parentId: null, recurrence: null, ...over }) as Task;
const event = (start: string, end: string, over: Partial<CalendarEventView> = {}): CalendarEventView =>
  ({ id: start, calendarId: "work", title: "Meeting", start: `${TODAY}T${start}:00Z`, end: `${TODAY}T${end}:00Z`, allDay: false, myStatus: "accepted", ...over }) as CalendarEventView;
const c = (t: Task, next: PlanCandidate["next"] = null): PlanCandidate => ({ task: t, next });
const plan = (over: Partial<Parameters<typeof planDay>[0]>) => planDay({ candidates: [], tasks: [], events: [], today: TODAY, now: "08:00", tz: "UTC", workStart: "08:00", workEnd: "18:00", ...over });
const at = (p: ReturnType<typeof plan>) => p.slots.map((s) => [s.taskId, s.startMin / 60, s.endMin / 60]);

describe("planDay", () => {
  it("fills the free time in the plan's order, around meetings", () => {
    const p = plan({ candidates: [c(task("a", { durationMin: 60 })), c(task("b")), c(task("c"))], events: [event("09:00", "10:00")] });
    expect(at(p)).toEqual([["a", 8, 9], ["b", 10, 10.5], ["c", 10.5, 11]]);
  });

  it("starts at the next quarter hour from now, and never before working hours", () => {
    expect(at(plan({ candidates: [c(task("a"))], now: "13:07" }))).toEqual([["a", 13.25, 13.75]]);
    expect(at(plan({ candidates: [c(task("a"))], now: "05:00" }))).toEqual([["a", 8, 8.5]]);
  });

  it("goes around tasks that already have a time today, but not around finished ones", () => {
    const timed = task("t", { dueTime: "08:00", durationMin: 60 });
    expect(at(plan({ candidates: [c(task("a"))], tasks: [timed] }))).toEqual([["a", 9, 9.5]]);
    expect(at(plan({ candidates: [c(task("a"))], tasks: [{ ...timed, completedAt: `${TODAY}T07:00:00Z` }] }))).toEqual([["a", 8, 8.5]]);
  });

  it("a declined meeting and an all-day event take no time", () => {
    const events = [event("08:00", "09:00", { myStatus: "declined" }), event("00:00", "23:59", { allDay: true })];
    expect(at(plan({ candidates: [c(task("a"))], events }))).toEqual([["a", 8, 8.5]]);
  });

  it("keeps the time the plan suggests when it is free, else takes the next free one", () => {
    const late = task("a", { dueDate: "2026-11-28" });
    const next = { dueDate: TODAY, dueTime: "14:00" };
    expect(at(plan({ candidates: [c(late, next)] }))).toEqual([["a", 14, 14.5]]);
    expect(at(plan({ candidates: [c(late, next)], events: [event("13:30", "15:00")] }))).toEqual([["a", 15, 15.5]]);
  });

  it("an earlier task without a time does not take a suggested one, and a suggested minute is kept", () => {
    const late = (id: string, dueTime: string) => c(task(id, { dueDate: "2026-11-28" }), { dueDate: TODAY, dueTime });
    expect(at(plan({ candidates: [c(task("a")), late("b", "08:00")] }))).toEqual([["a", 8.5, 9], ["b", 8, 8.5]]);
    expect(plan({ candidates: [late("a", "14:10")] }).slots).toEqual([{ taskId: "a", startMin: 850, endMin: 880 }]);
    // One that has passed is not kept.
    expect(at(plan({ candidates: [late("a", "09:00")], now: "10:00" }))).toEqual([["a", 10, 10.5]]);
  });

  it("says which tasks no time is left for", () => {
    const p = plan({ candidates: [c(task("a", { durationMin: 120 })), c(task("b", { durationMin: 30 }))], now: "17:00" });
    expect(at(p)).toEqual([["b", 17, 17.5]]);
    expect(p.unplaced).toEqual(["a"]);
    expect(plan({ candidates: [c(task("a"))], now: "19:00" })).toEqual({ slots: [], unplaced: ["a"] });
  });
});

describe("wantsSlot", () => {
  it("offers a time for what is due today, overdue or has no date", () => {
    expect(wantsSlot(c(task("a")), TODAY)).toBe(true);
    expect(wantsSlot(c(task("a", { dueDate: null })), TODAY)).toBe(true);
    expect(wantsSlot(c(task("a", { dueDate: "2026-11-28" }), { dueDate: TODAY, dueTime: null }), TODAY)).toBe(true);
  });
  it("never for a later deadline, a task moved to another day, one with a time today or a finished one", () => {
    expect(wantsSlot(c(task("a", { dueDate: "2026-12-04" })), TODAY)).toBe(false);
    expect(wantsSlot(c(task("a", { dueDate: "2026-11-28" }), { dueDate: "2026-12-02", dueTime: null }), TODAY)).toBe(false);
    expect(wantsSlot(c(task("a", { dueTime: "15:00" })), TODAY)).toBe(false);
    expect(wantsSlot(c(task("a", { completedAt: `${TODAY}T07:00:00Z` })), TODAY)).toBe(false);
  });
});

it("firstFree gives null when nothing is left", () => {
  expect(firstFree([{ startMin: 0, endMin: 600 }], 0, 30, 600)).toBeNull();
});
