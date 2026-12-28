import { describe, expect, it } from "vitest";
import { dateFieldLabel, monthGrid, quickDates, reschedule, typedDate, typedDue } from "@/lib/client/reschedule";

// 2026-12-01 is a Tuesday.
const TUE = "2026-12-01";
const task = (over: Partial<Parameters<typeof reschedule>[0]> = {}) => ({ dueDate: "2026-11-28", dueTime: null, dueTz: "Europe/Prague", durationMin: null, recurrence: null, ...over });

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

  it("undo of no date brings the planned length back with the time", () => {
    expect(reschedule(task({ dueTime: "09:30", durationMin: 45 }), null, TUE, "UTC")!.undo).toMatchObject({ dueTime: "09:30", durationMin: 45 });
  });

  it("undo of a moved date names the repeat: the server follows the date with a pinned day of the month", () => {
    const recurrence = { rule: "FREQ=MONTHLY;BYMONTHDAY=31", text: "every month", fromCompletion: false };
    expect(reschedule(task({ dueDate: "2026-10-31", recurrence }), "2026-11-15", TUE, "UTC")!.undo).toEqual({ dueDate: "2026-10-31", recurrence });
  });
});

describe("a date typed into a date field", () => {
  const typed = (text: string) => typedDate(text, TUE);

  it("reads what quick add reads, when the text is nothing but the date", () => {
    expect(typed("today")).toBe("2026-12-01");
    expect(typed(" Tomorrow ")).toBe("2026-12-02");
    expect(typed("fri")).toBe("2026-12-04");
    expect(typed("next week")).toBe("2026-12-07");
    expect(typed("in 3 days")).toBe("2026-12-04");
    expect(typed("20 dec")).toBe("2026-12-20");
    expect(typed("jan 5")).toBe("2027-01-05");
    expect(typed("20.12.")).toBe("2026-12-20");
    expect(typed("2030-01-15")).toBe("2030-01-15");
    expect(typed("call mom tomorrow")).toBeNull();
    expect(typed("soonish")).toBeNull();
    expect(typed("")).toBeNull();
  });

  it("also reads a bare day, a date without its last dot, the weekend and the field's own label", () => {
    expect(typed("15")).toBe("2026-12-15");
    expect(typed("1")).toBe("2026-12-01");
    expect(typedDate("15", "2026-12-20")).toBe("2027-01-15");
    // No 31 November: the next month that has one.
    expect(typedDate("31", "2026-11-30")).toBe("2026-12-31");
    expect(typed("32")).toBeNull();
    expect(typed("20.12")).toBe("2026-12-20");
    expect(typed("weekend")).toBe("2026-12-05");
    expect(typed("this weekend")).toBe("2026-12-05");
    expect(typed("Fri 4 Dec")).toBe("2026-12-04");
    expect(typed("Friday, 4 December 2026")).toBe("2026-12-04");
    expect(typed(dateFieldLabel("2027-03-09", TUE))).toBe("2027-03-09");
  });

  it("this weekend is the one under way; next weekend is next week's, as next fri is", () => {
    // Monday 7 Dec.
    expect(typedDate("this weekend", "2026-12-07")).toBe("2026-12-12");
    expect(typedDate("next weekend", "2026-12-07")).toBe("2026-12-19");
    expect(typedDate("next fri", "2026-12-07")).toBe("2026-12-18");
    // On the Saturday and the Sunday themselves.
    expect(typedDate("this weekend", "2026-12-12")).toBe("2026-12-12");
    expect(typedDate("this weekend", "2026-12-13")).toBe("2026-12-13");
    expect(typedDate("next weekend", "2026-12-12")).toBe("2026-12-19");
    expect(typedDate("next weekend", "2026-12-13")).toBe("2026-12-19");
  });

  it("reads 29 February in the next year that has one", () => {
    expect(typed("29 feb")).toBe("2028-02-29");
    expect(typed("feb 29")).toBe("2028-02-29");
    expect(typed("29.2.")).toBe("2028-02-29");
    expect(typedDate("29 feb", "2028-02-01")).toBe("2028-02-29");
  });

  it("reads an overdue date's own label back as that date, not next year's", () => {
    expect(dateFieldLabel("2026-11-20", TUE)).toBe("Fri 20 Nov");
    expect(typed("Fri 20 Nov")).toBe("2026-11-20");
    // Without the weekday, or with next year's, a passed day is next year's.
    expect(typed("20 nov")).toBe("2027-11-20");
    expect(typed("Sat 20 Nov")).toBe("2027-11-20");
    expect(typedDue("Fri 20 Nov 15:00", TUE, "10:00", null)).toMatchObject({ date: "2026-11-20", time: "15:00" });
  });

  it("a bare day is the next one the field takes", () => {
    // A snooze field takes tomorrow on: "1" on the 1st is next month's.
    expect(typedDate("1", TUE, "2026-12-02")).toBe("2027-01-01");
    expect(typedDate("2", TUE, "2026-12-02")).toBe("2026-12-02");
    expect(typedDate("15", TUE, "2026-12-20")).toBe("2027-01-15");
  });

  it("never returns an impossible or unfinished date", () => {
    expect(typed("2026-02-30")).toBeNull();
    expect(typed("0202-01-15")).toBeNull();
    expect(typed("31.2.")).toBeNull();
  });
});

describe("what is typed into the scheduler's box", () => {
  const due = (text: string, date: string | null = null) => typedDue(text, TUE, "10:00", date);

  it("reads a date, and a date with a time", () => {
    expect(due("fri")).toEqual({ date: "2026-12-04", time: null, recurrence: null });
    expect(due("15")).toEqual({ date: "2026-12-15", time: null, recurrence: null });
    expect(due("tomorrow 3pm")).toEqual({ date: "2026-12-02", time: "15:00", recurrence: null });
    expect(due("20 dec at 9:30")).toEqual({ date: "2026-12-20", time: "09:30", recurrence: null });
    // The box's own text for a timed task.
    expect(due("Fri 4 Dec 15:00")).toEqual({ date: "2026-12-04", time: "15:00", recurrence: null });
  });

  it("a time alone keeps the task's day; without one it is today, or tomorrow once it has passed", () => {
    expect(due("15:00", "2026-12-20")).toMatchObject({ date: "2026-12-20", time: "15:00" });
    expect(due("15:00")).toMatchObject({ date: TUE, time: "15:00" });
    expect(due("9am")).toMatchObject({ date: "2026-12-02", time: "09:00" });
  });

  it("reads a repeat rule with its first day", () => {
    expect(due("every friday at 9am")).toEqual({ date: "2026-12-04", time: "09:00", recurrence: { rule: "FREQ=WEEKLY;BYDAY=FR", text: "every friday", fromCompletion: false } });
  });

  it("a weekday before a time is the date, also with a space before am or pm", () => {
    for (const text of ["fri 9am", "fri 9 am", "Friday 9 am", "fri 9:00"]) {
      expect(due(text, "2026-12-20")).toMatchObject({ date: "2026-12-04", time: "09:00" });
    }
    expect(due("sat 12 pm", "2026-12-20")).toMatchObject({ date: "2026-12-05", time: "12:00" });
  });

  it("is null when any of the text is something else", () => {
    expect(due("soonish")).toBeNull();
    expect(due("call mom tomorrow")).toBeNull();
    expect(due("tomorrow p1")).toBeNull();
    expect(due("")).toBeNull();
  });
});

describe("a date field's label", () => {
  it("is the weekday, day and month, with the year when it is another one", () => {
    expect(dateFieldLabel("2026-12-04", TUE)).toBe("Fri 4 Dec");
    expect(dateFieldLabel("2027-01-15", TUE)).toBe("Fri 15 Jan 2027");
  });
});

describe("the month grid", () => {
  it("is six weeks from the Monday on or before the 1st", () => {
    const dec = monthGrid("2026-12-01");
    expect(dec).toHaveLength(42);
    expect(dec[0]).toBe("2026-11-30");
    expect(dec[41]).toBe("2027-01-10");
    // February 2027 starts on a Monday and has four weeks: two more follow.
    const feb = monthGrid("2027-02-01");
    expect(feb[0]).toBe("2027-02-01");
    expect(feb[41]).toBe("2027-03-14");
    // A month that starts on a Sunday begins six days back.
    expect(monthGrid("2026-11-01")[0]).toBe("2026-10-26");
  });
});
