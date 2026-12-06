// DESIGN-PASS-2 §7.4: what a reminder says under the task's title.
import { describe, expect, it } from "vitest";
import { dueLine, reminderContext } from "@/lib/desktop/reminder-context";

// 2026-10-12 is a Monday.
const TODAY = "2026-10-12";

describe("dueLine", () => {
  it("names today and tomorrow, with the time when there is one", () => {
    expect(dueLine("2026-10-12", "14:00", TODAY)).toBe("Due today at 14:00");
    expect(dueLine("2026-10-12", null, TODAY)).toBe("Due today");
    expect(dueLine("2026-10-13", null, TODAY)).toBe("Due tomorrow");
    expect(dueLine("2026-10-13", "09:30", TODAY)).toBe("Due tomorrow at 09:30");
    expect(dueLine("2026-10-17", null, TODAY)).toBe("Due 17 Oct");
  });

  it("says since when a task is overdue: yesterday, a weekday, then a date", () => {
    expect(dueLine("2026-10-11", "08:00", TODAY)).toBe("Overdue since yesterday");
    expect(dueLine("2026-10-10", null, TODAY)).toBe("Overdue since Saturday");
    expect(dueLine("2026-10-06", null, TODAY)).toBe("Overdue since Tuesday");
    // A week or more: the weekday would be ambiguous.
    expect(dueLine("2026-10-05", null, TODAY)).toBe("Overdue since 5 Oct");
  });

  it("is nothing for a task with no date", () => {
    expect(dueLine(null, null, TODAY)).toBeNull();
  });
});

describe("reminderContext", () => {
  it("joins the due line, the linked issue and the project", () => {
    expect(reminderContext({ dueDate: "2026-10-10", dueTime: null, links: [{ number: 398 }, { number: 7 }] }, "Q1 Planning", TODAY)).toBe("Overdue since Saturday · #398 · Q1 Planning");
  });

  it("leaves out what the task does not have", () => {
    expect(reminderContext({ dueDate: "2026-10-12", dueTime: "14:00", links: [] }, null, TODAY)).toBe("Due today at 14:00");
    expect(reminderContext({ dueDate: null, dueTime: null, links: [] }, "Home", TODAY)).toBe("Home");
    expect(reminderContext({ dueDate: null, dueTime: null, links: [] }, null, TODAY)).toBe("");
  });
});
