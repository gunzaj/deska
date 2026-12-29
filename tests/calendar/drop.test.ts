import { describe, expect, it } from "vitest";
import { clampDuration, draggedLength, durationLabel, planAllDay, planAt, planDayLabel, planKey, PLAN_DAYS_AHEAD, pointerMinute, resizeTo, slotStart } from "@/lib/calendar/drop";
import { addDays } from "@/lib/tasks/dates";
import type { Recurrence, Task } from "@/lib/tasks/model";

const TODAY = "2026-12-01"; // a Tuesday
const TZ = "Europe/Prague";

type Planned = Pick<Task, "dueDate" | "dueTime" | "dueTz" | "durationMin" | "recurrence">;
const task = (over: Partial<Planned> = {}): Planned => ({ dueDate: TODAY, dueTime: null, dueTz: TZ, durationMin: null, recurrence: null, ...over });

describe("the slot under the pointer (CALENDAR-SPEC §4.3)", () => {
  it("turns a pointer position into the quarter hour it is in", () => {
    // 08:00 at the top, 0.5 px a minute: 135 px down is 12:30.
    expect(pointerMinute(135, 0.5, 480)).toBe(750);
    expect(slotStart(750)).toBe(750);
    expect(slotStart(757)).toBe(750);
    expect(slotStart(764.9)).toBe(750);
  });

  it("moves a block already on the grid to the closest quarter hour", () => {
    expect(slotStart(539.99, true)).toBe(540);
    expect(slotStart(546, true)).toBe(540);
    expect(slotStart(548, true)).toBe(555);
  });

  it("never starts before midnight or on the next day", () => {
    expect(slotStart(-40)).toBe(0);
    expect(slotStart(24 * 60 + 30)).toBe(23 * 60 + 45);
  });
});

describe("planAt", () => {
  it("gives the task that day and time in the viewer's zone, and keeps its length", () => {
    const out = planAt(task({ durationMin: 45 }), "2026-12-03", 14 * 60, TZ, TODAY);
    expect(out?.patch).toEqual({ dueDate: "2026-12-03", dueTime: "14:00", tz: TZ });
    expect(out?.message).toBe("Planned for Thursday 14:00");
  });

  it("undoes to the old date and no time", () => {
    const out = planAt(task(), "2026-12-03", 14 * 60, TZ, TODAY);
    expect(out?.undo).toEqual({ dueDate: TODAY, dueTime: null, tz: TZ });
  });

  it("undoes a task that had no date back to no date", () => {
    const out = planAt(task({ dueDate: null, dueTz: null }), TODAY, 9 * 60, TZ, TODAY);
    expect(out?.undo).toEqual({ dueDate: null, dueTime: null });
    expect(out?.message).toBe("Planned for Today 09:00");
  });

  it("names the old zone and the recurrence rule in Undo when the day moves", () => {
    const recurrence: Recurrence = { rule: "FREQ=MONTHLY;BYMONTHDAY=1", text: "every month", fromCompletion: false };
    const out = planAt(task({ dueTime: "09:00", dueTz: "America/New_York", recurrence }), "2026-12-02", 10 * 60, TZ, TODAY);
    expect(out?.undo).toEqual({ dueDate: TODAY, dueTime: "09:00", tz: "America/New_York", recurrence });
  });

  it("changes nothing when the task is already there", () => {
    expect(planAt(task({ dueTime: "14:00" }), TODAY, 14 * 60 + 7, TZ, TODAY)).toBeNull();
  });
});

describe("planAllDay", () => {
  it("sets the date and clears the time; Undo brings the time and the length back", () => {
    const out = planAllDay(task({ dueTime: "14:00", durationMin: 60 }), "2026-12-04", TODAY);
    expect(out?.patch).toEqual({ dueDate: "2026-12-04", dueTime: null });
    expect(out?.undo).toEqual({ dueDate: TODAY, dueTime: "14:00", durationMin: 60 });
  });

  it("changes nothing for a task already due that day with no time", () => {
    expect(planAllDay(task(), TODAY, TODAY)).toBeNull();
  });
});

describe("resizing", () => {
  it("snaps to quarter hours, from 15 minutes to 12 hours", () => {
    expect(clampDuration(52, 600)).toBe(45);
    expect(clampDuration(2, 600)).toBe(15);
    expect(clampDuration(-90, 600)).toBe(15);
    expect(clampDuration(5000, 0)).toBe(720);
  });

  it("stops at midnight", () => {
    expect(clampDuration(300, 23 * 60)).toBe(60);
  });

  it("follows how far the edge was dragged; a click on it keeps the length", () => {
    expect(draggedLength(40, 638, 638, 600)).toBe(40);
    expect(draggedLength(5, 604, 607, 600)).toBe(5);
    expect(draggedLength(30, 628, 703, 600)).toBe(105);
    expect(draggedLength(60, 658, 158, 600)).toBe(15);
    expect(draggedLength(30, 23 * 60 + 28, 23 * 60 + 328, 23 * 60)).toBe(60);
    // Grabbed a little above the edge (14:52 of 15:00): dropped on the 16:00 line, it ends at 16:00.
    expect(draggedLength(45, 14 * 60 + 52, 16 * 60 + 1, 14 * 60 + 15)).toBe(105);
  });

  it("sets the length, and Undo puts back 'not set'", () => {
    const out = resizeTo(task({ dueTime: "10:00" }), 60);
    expect(out).toEqual({ patch: { durationMin: 60 }, undo: { durationMin: null }, message: "Length 1 h" });
  });

  it("changes nothing at the length already shown (30 minutes when none is set)", () => {
    expect(resizeTo(task({ dueTime: "10:00" }), 30)).toBeNull();
    expect(resizeTo(task({ dueTime: "10:00", durationMin: 45 }), 45)).toBeNull();
    expect(resizeTo(task(), 60)).toBeNull();
  });

  it("writes lengths as people say them", () => {
    expect([15, 60, 90, 720].map(durationLabel)).toEqual(["15 min", "1 h", "1 h 30 min", "12 h"]);
  });
});

describe("keyboard moves", () => {
  const timed = task({ dueTime: "10:00", durationMin: 30 });

  it("moves a quarter hour up or down", () => {
    expect(planKey(timed, "later", TZ, TODAY)?.patch).toMatchObject({ dueDate: TODAY, dueTime: "10:15" });
    expect(planKey(timed, "earlier", TZ, TODAY)?.patch).toMatchObject({ dueDate: TODAY, dueTime: "09:45" });
  });

  it("stays inside the day", () => {
    expect(planKey(task({ dueTime: "00:00" }), "earlier", TZ, TODAY)).toBeNull();
    expect(planKey(task({ dueTime: "23:45" }), "later", TZ, TODAY)).toBeNull();
  });

  it("moves a day, from today to the last day the panel shows", () => {
    expect(planKey(timed, "nextDay", TZ, TODAY)?.patch).toMatchObject({ dueDate: "2026-12-02", dueTime: "10:00" });
    expect(planKey(timed, "prevDay", TZ, TODAY)).toBeNull();
    // A time off the quarter hour is not rounded by a day move.
    expect(planKey(task({ dueDate: TODAY, dueTime: "09:10" }), "nextDay", TZ, TODAY)?.patch).toMatchObject({ dueTime: "09:10" });
    const last = addDays(TODAY, PLAN_DAYS_AHEAD);
    expect(planKey(task({ dueDate: last, dueTime: "10:00" }), "nextDay", TZ, TODAY)).toBeNull();
  });

  it("makes it a quarter hour longer or shorter, never under 15 minutes", () => {
    expect(planKey(timed, "longer", TZ, TODAY)?.patch).toEqual({ durationMin: 45 });
    expect(planKey(timed, "shorter", TZ, TODAY)?.patch).toEqual({ durationMin: 15 });
    expect(planKey(task({ dueTime: "10:00", durationMin: 15 }), "shorter", TZ, TODAY)).toBeNull();
  });

  it("never makes a short task longer with 'shorter', nor a late one shorter with 'longer'", () => {
    expect(planKey(task({ dueTime: "10:00", durationMin: 5 }), "shorter", TZ, TODAY)).toBeNull();
    expect(planKey(task({ dueTime: "10:00", durationMin: 5 }), "longer", TZ, TODAY)?.patch).toEqual({ durationMin: 15 });
    expect(planKey(task({ dueTime: "23:30", durationMin: 60 }), "longer", TZ, TODAY)).toBeNull();
  });

  it("does nothing for a task with no time", () => {
    expect(planKey(task(), "later", TZ, TODAY)).toBeNull();
  });
});

describe("planDayLabel", () => {
  it("says Today, Tomorrow, the weekday, and the date from a week out", () => {
    expect(planDayLabel(TODAY, TODAY)).toBe("Today");
    expect(planDayLabel("2026-12-02", TODAY)).toBe("Tomorrow");
    expect(planDayLabel("2026-12-07", TODAY)).toBe("Monday");
    expect(planDayLabel("2026-12-08", TODAY)).toBe("Tuesday 8 Dec");
  });
});
