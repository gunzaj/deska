import { describe, expect, it } from "vitest";
import { cascadedIds, labelNameOf, mergeServerTask, optimisticFields, takeBack, type Flight } from "@/lib/client/task-optimistic";
import { endPosition, rowAfterLeaving } from "@/lib/client/task-order";
import { nameTaken } from "@/lib/client/task-names";
import { sidebarCounts } from "@/lib/tasks/counts";
import { isCompleteDate } from "@/lib/tasks/dates";
import type { Task, TaskLabel } from "@/lib/tasks/model";

const task = (over: Partial<Task> = {}): Task => ({
  id: "t1",
  creator: "local",
  parentId: null,
  sectionId: null,
  title: "Task",
  description: "",
  priority: 4,
  dueDate: null,
  dueTime: null, durationMin: null,
  dueTz: null,
  recurrence: null,
  reminders: [],
  completedAt: null,
  completedBy: null,
  links: [], meetings: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  projectId: null,
  position: 0,
  labels: [],
  ...over,
});
const labels: TaskLabel[] = [
  { id: "la", name: "waiting", color: "blue" },
  { id: "lb", name: "urgent", color: "red" },
];

describe("optimistic edits (T-4)", () => {
  it("two quick label picks keep both: the second builds on the first", () => {
    const names = (t: Task) => t.labels.map((id) => labelNameOf(id, labels)!);
    let t = task();
    // The picker sends the full list: the first pick, then the second on top of what it shows.
    t = { ...t, ...optimisticFields(t, { labels: [...names(t), "waiting"] }, labels) };
    t = { ...t, ...optimisticFields(t, { labels: [...names(t), "urgent"] }, labels) };
    expect(t.labels).toEqual(["la", "lb"]);
  });

  it("a brand-new label keeps its name until the server answers", () => {
    const t = { ...task(), ...optimisticFields(task(), { labels: ["fresh"] }, labels) };
    expect(t.labels).toEqual(["pending:fresh"]);
    expect(labelNameOf(t.labels[0]!, labels)).toBe("fresh");
  });

  it("removing two reminders quickly removes both, and links follow the same rule", () => {
    let t = task({
      reminders: [
        { id: "r1", kind: "relative", offsetMin: 10 },
        { id: "r2", kind: "relative", offsetMin: 60 },
        { id: "r3", kind: "absolute", at: "2026-10-12T08:00:00.000Z" },
      ],
      links: [{ kind: "issue", nodeId: "I_1", number: 1 }],
    });
    t = { ...t, ...optimisticFields(t, { reminders: [{ kind: "relative", offsetMin: 60 }, { kind: "absolute", at: "2026-10-12T08:00:00Z" }] }, labels) };
    expect(t.reminders.map((r) => r.id)).toEqual(["r2", "r3"]);
    t = { ...t, ...optimisticFields(t, { reminders: [{ kind: "absolute", at: "2026-10-12T08:00:00Z" }] }, labels) };
    expect(t.reminders.map((r) => r.id)).toEqual(["r3"]);
    t = { ...t, ...optimisticFields(t, { links: [1, 2] }, labels) };
    expect(t.links.map((l) => l.number)).toEqual([1, 2]);
  });
});

describe("a late answer (T-15)", () => {
  it("linked meetings: a kept one keeps its copy and mark, a new one shows at once", () => {
    const kept = { eventId: "EV-1", occurrence: null, calendarId: "work", title: "Weekly sync", start: "2026-12-04T09:00:00.000Z", end: "2026-12-04T09:30:00.000Z", allDay: false, removed: true };
    const added = { eventId: "EV-2", occurrence: "2026-12-07T08:00:00.000Z", calendarId: "work", title: "Standup", start: "2026-12-07T08:00:00.000Z", end: "2026-12-07T08:15:00.000Z", allDay: false };
    const o = optimisticFields(task({ meetings: [kept] }), { meetings: [{ ...kept, title: "Stale" }, added, added] }, []);
    expect(o.meetings).toEqual([kept, { ...added, removed: false }]);
  });

  it("does not bring back a task deleted meanwhile, but a create or restore adds it", () => {
    const answer = task({ updatedAt: "2026-10-02T00:00:00.000Z" });
    expect(mergeServerTask([], answer, false)).toEqual([]);
    expect(mergeServerTask([], answer, true)).toEqual([answer]);
  });
  it("an older copy never replaces a newer one", () => {
    const newer = task({ title: "new", updatedAt: "2026-10-03T00:00:00.000Z" });
    expect(mergeServerTask([newer], task({ title: "old" }), false)[0]!.title).toBe("new");
  });
});

describe("end of a list (T-6)", () => {
  const rows = [
    { id: "a", position: 1 },
    { id: "b", position: 2 },
    { id: "c", position: 5 },
  ];
  it("puts the first task after the last, and does nothing for the last one", () => {
    expect(endPosition(rows, "a")).toBe(6);
    expect(endPosition(rows, "c")).toBeNull();
  });
});

describe("completing a parent with its sub-tasks", () => {
  const recurrence = { rule: "FREQ=WEEKLY", text: "every week", fromCompletion: false };
  const parent = task({ id: "p", dueDate: "2026-10-12" });
  const subs = [task({ id: "open", parentId: "p" }), task({ id: "done", parentId: "p", completedAt: "2026-10-02T00:00:00.000Z" }), task({ id: "other", parentId: "q" })];
  it("closes its open sub-tasks, when asked to", () => {
    expect(cascadedIds(subs, parent, { completed: true, cascade: true })).toEqual(["open"]);
    expect(cascadedIds(subs, parent, { completed: true, cascade: false })).toEqual([]);
  });
  it("leaves them open when the parent repeats: it only moves to its next date (§12.5)", () => {
    const repeating = { ...parent, recurrence };
    expect(cascadedIds(subs, repeating, { completed: true, cascade: true })).toEqual([]);
    // Completed for good, it closes like any other.
    expect(cascadedIds(subs, repeating, { completed: true, cascade: true, endRecurrence: true })).toEqual(["open"]);
  });
});

describe("taking back a failed edit", () => {
  // What the store does: each edit shows at once and remembers what it replaced.
  const run = () => {
    let list = [task({ title: "Saved", priority: 4 })];
    const flights: Flight[] = [];
    const show = (changes: Flight) => (list = list.map((t) => ({ ...t, ...changes.get(t.id) })));
    return {
      edit(fields: Partial<Task>): Flight {
        const before = list[0]!;
        const flight: Flight = new Map([["t1", Object.fromEntries(Object.keys(fields).map((k) => [k, before[k as keyof Task]])) as Partial<Task>]]);
        flights.push(flight);
        show(new Map([["t1", fields]]));
        return flight;
      },
      fail(flight: Flight) {
        const back = takeBack(flights, flight);
        flights.splice(flights.indexOf(flight), 1);
        show(back);
      },
      land: (flight: Flight) => void flights.splice(flights.indexOf(flight), 1),
      shown: () => list[0]!,
    };
  };

  it("two edits of one field that both fail show the saved value again", () => {
    const s = run();
    const first = s.edit({ title: "First" });
    const second = s.edit({ title: "Second", priority: 1 });
    s.fail(first);
    // The second edit is still on its way: it stays on screen.
    expect(s.shown().title).toBe("Second");
    s.fail(second);
    expect(s.shown()).toMatchObject({ title: "Saved", priority: 4 });
  });

  it("a failed edit after one that landed goes back to the landed value", () => {
    const s = run();
    const first = s.edit({ title: "First" });
    const second = s.edit({ title: "Second" });
    s.land(first);
    s.fail(second);
    expect(s.shown().title).toBe("First");
  });

  it("only the fields of the failed edit go back", () => {
    const s = run();
    const first = s.edit({ priority: 2 });
    s.edit({ title: "Second" });
    s.fail(first);
    expect(s.shown()).toMatchObject({ title: "Second", priority: 4 });
  });
});

describe("the focused row when its task leaves the list", () => {
  const before = ["a", "b", "c"];
  it("the next row takes the focus, the one above when it was the last", () => {
    expect(rowAfterLeaving(before, ["a", "c"], "b")).toBe("c");
    expect(rowAfterLeaving(before, ["a", "b"], "c")).toBe("b");
    // Two left at once.
    expect(rowAfterLeaving(before, ["a"], "b")).toBe("a");
    expect(rowAfterLeaving(before, [], "b")).toBeNull();
  });
  it("a task that only moved to another group keeps the focus", () => {
    expect(rowAfterLeaving(before, ["b", "c", "a"], "a")).toBe("a");
  });
});

describe("dialog names and dates", () => {
  it("a name is taken regardless of case, except by the item being renamed (T-7)", () => {
    expect(nameTaken(labels, " Waiting ")).toBe(true);
    expect(nameTaken(labels, "waiting", "la")).toBe(false);
    expect(nameTaken(labels, "later")).toBe(false);
  });
  it("a year typed digit by digit is not a date to save (T-14)", () => {
    expect(["0002-10-12", "0020-10-12", "0202-10-12", ""].map(isCompleteDate)).toEqual([false, false, false, false]);
    expect(isCompleteDate("2026-10-12")).toBe(true);
  });
});

describe("sidebar counts (T-8)", () => {
  it("a project's count equals the rows its page lists: sub-tasks are not counted", () => {
    const tasks = [
      task({ id: "a", projectId: "p1" }),
      task({ id: "b", projectId: "p1", parentId: "a" }),
      task({ id: "c", projectId: "p1", completedAt: "2026-10-02T00:00:00.000Z" }),
      task({ id: "d" }),
      task({ id: "e", parentId: "d" }),
      task({ id: "f", projectId: "archived" }),
      task({ id: "g", parentId: "f" }),
    ];
    const c = sidebarCounts(tasks, [{ id: "p1", archived: false }, { id: "archived", archived: true }], "2026-10-12");
    expect(c.all).toBe(4); // Both open sub-tasks, no completed or archived tasks.
    const rows = tasks.filter((t) => t.projectId === "p1" && !t.parentId && !t.completedAt).length;
    expect(c.perProject.get("p1")).toBe(rows);
    expect(c.inbox).toBe(1);
  });
});
