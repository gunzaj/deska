import { describe, expect, it } from "vitest";
import { actionAt, actionRequest, reminderOptions, REMINDER_ACTIONS, todayInFront } from "../../desktop/reminder-notification";

describe("a reminder as a native notification (D12)", () => {
  it("shows the task title with Complete, Snooze 1 Hour and Tomorrow", () => {
    const o = reminderOptions({ notificationId: "n1", taskId: "t1", title: "Pay rent" });
    expect(o.title).toBe("Pay rent");
    expect(o.actions.map((a) => a.text)).toEqual(["Complete", "Snooze 1 Hour", "Tomorrow"]);
  });

  it("the body is the task's context, never the app's name (macOS shows that itself)", () => {
    expect(reminderOptions({ notificationId: "n", taskId: "t", title: "Pay rent" }).body).toBe("");
    const o = reminderOptions({ notificationId: "n", taskId: "t", title: "Pay rent", context: "Overdue since Saturday · #398 · Q1 Planning" });
    expect(o.body).toBe("Overdue since Saturday · #398 · Q1 Planning");
    expect(o.body).not.toContain("Deska");
    expect(reminderOptions({ notificationId: "n", taskId: "t", title: "x", context: "y".repeat(500) }).body).toHaveLength(200);
  });

  it("caps a huge title and never shows an empty one", () => {
    expect(reminderOptions({ notificationId: "n", taskId: "t", title: "x".repeat(500) }).title).toHaveLength(200);
    expect(reminderOptions({ notificationId: "n", taskId: "t", title: "" }).title).toBe("Reminder");
  });

  it("maps each button to its action; an unknown index is nothing", () => {
    expect(REMINDER_ACTIONS.map((_, i) => actionAt(i))).toEqual(["complete", "snooze1h", "tomorrow"]);
    expect(actionAt(3)).toBeNull();
    expect(actionAt(-1)).toBeNull();
  });

  it("each action is one local API call; none touches GitHub", () => {
    expect(actionRequest("complete", "t 1")).toEqual({ method: "PATCH", path: "/api/tasks/t%201", body: { completed: true } });
    expect(actionRequest("complete", "t1", "2026-10-12").body).toEqual({ completed: true, occurrence: "2026-10-12" });
    expect(actionRequest("snooze1h", "t1")).toEqual({ method: "POST", path: "/api/tasks/t1/snooze", body: { for: "1h" } });
    expect(actionRequest("tomorrow", "t1")).toEqual({ method: "POST", path: "/api/tasks/t1/snooze", body: { for: "tomorrow" } });
  });

  it("no banner while Deska is in front with Today open", () => {
    expect(todayInFront(true, "http://127.0.0.1:4100/tasks/today")).toBe(true);
    expect(todayInFront(true, "http://127.0.0.1:4100/tasks/today?task=t1")).toBe(true);
    // Another page, another app in front, or no window at all: the banner shows.
    expect(todayInFront(true, "http://127.0.0.1:4100/tasks/inbox")).toBe(false);
    expect(todayInFront(false, "http://127.0.0.1:4100/tasks/today")).toBe(false);
    for (const url of [null, undefined, "", "not a url"]) expect(todayInFront(true, url)).toBe(false);
  });
});
