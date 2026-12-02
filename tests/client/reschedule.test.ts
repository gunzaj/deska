import { describe, expect, it } from "vitest";
import { quickDates, reschedule } from "@/lib/client/reschedule";

// 2026-12-01 is a Tuesday.
const TUE = "2026-12-01";
const task = (over: Partial<Parameters<typeof reschedule>[0]> = {}) => ({ dueDate: "2026-11-28", dueTime: null, dueTz: "Europe/Prague", recurrence: null, ...over });

describe("the quick dates of the reschedule menu", () => {
  it("offers today, tomorrow, the coming Saturday and the coming Monday", () => {
    expect(quickDates(TUE).map((o) => [o.label, o.date])).toEqual([
      ["Today", "2026-12-01"],
      ["Tomorrow", "2026-12-02"],
      ["This weekend", "2026-12-05"],
      ["Next week", "2026-12-07"],
    ]);
  });

  it("offers a day once: on a Friday tomorrow is the weekend, on a Sunday it is next week", () => {
    expect(quickDates("2026-12-04").map((o) => o.id)).toEqual(["today", "tomorrow", "next-week"]);
    expect(quickDates("2026-12-06").map((o) => [o.label, o.date])).toEqual([
      ["Today", "2026-12-06"],
      ["Tomorrow", "2026-12-07"],
      ["Next weekend", "2026-12-12"],
    ]);
  });

  it("on a Saturday the weekend is the next one, and a Monday's next week is a week on", () => {
    expect(quickDates("2026-12-05").find((o) => o.id === "weekend")).toMatchObject({ label: "Next weekend", date: "2026-12-12" });
    expect(quickDates("2026-12-07").find((o) => o.id === "next-week")!.date).toBe("2026-12-14");
  });
});

describe("rescheduling a task", () => {
  it("moves the date and keeps the time; undo puts the date back", () => {
    const out = reschedule(task({ dueTime: "15:00" }), "2026-12-02", TUE, "Europe/Prague")!;
    expect(out.patch).toEqual({ dueDate: "2026-12-02" });
    expect(out.undo).toEqual({ dueDate: "2026-11-28" });
    expect(out.message).toBe("Due tomorrow");
  });

  it("names the day in the message", () => {
    expect(reschedule(task(), TUE, TUE, "UTC")!.message).toBe("Due today");
    expect(reschedule(task(), "2026-12-05", TUE, "UTC")!.message).toBe("Due Saturday");
    expect(reschedule(task(), "2026-12-20", TUE, "UTC")!.message).toBe("Due 20 Dec");
  });

  it("sends the viewer's zone when the task has none", () => {
    expect(reschedule(task({ dueTz: null }), TUE, TUE, "Europe/Prague")!.patch).toEqual({ dueDate: TUE, tz: "Europe/Prague" });
  });

  it("the same date changes nothing", () => {
    expect(reschedule(task({ dueDate: TUE }), TUE, TUE, "UTC")).toBeNull();
  });

  it("no date also drops the time and the repeat, and undo restores all three", () => {
    const recurrence = { rule: "FREQ=DAILY", text: "every day", fromCompletion: false };
    const out = reschedule(task({ dueTime: "09:30", recurrence }), null, TUE, "UTC")!;
    expect(out.patch).toEqual({ dueDate: null, dueTime: null });
    expect(out.undo).toEqual({ dueDate: "2026-11-28", dueTime: "09:30", recurrence });
    expect(out.message).toBe("Due date removed");
  });
});
