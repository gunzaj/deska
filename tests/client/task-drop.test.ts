import { describe, expect, it } from "vitest";
import { dropOutcome, replayDrop } from "@/lib/client/task-drop";
import type { Recurrence } from "@/lib/tasks/model";

const task = (over: Partial<{ projectId: string | null; dueDate: string | null; sectionId: string | null; position: number; recurrence: Recurrence | null }> = {}) => ({ projectId: null, dueDate: null, recurrence: null, sectionId: null, position: 0, ...over });
const TODAY = "2026-10-13";

describe("dropping a task on the sidebar", () => {
  it("a project files it, and undo puts it back", () => {
    const out = dropOutcome(task({ projectId: "p1", sectionId: "s1", position: 3 }), [], { kind: "project", id: "p2", name: "Website" }, TODAY)!;
    expect(out.patch).toEqual({ projectId: "p2" });
    expect(out.undo).toEqual({ projectId: "p1", sectionId: "s1", position: 3 });
    expect(out.message).toBe("Moved to Website");
    expect(dropOutcome(task({ projectId: "p2" }), [], { kind: "project", id: "p2", name: "Website" }, TODAY)).toBeNull();
  });

  it("Inbox clears the project", () => {
    expect(dropOutcome(task({ projectId: "p1" }), [], { kind: "inbox" }, TODAY)!.patch).toEqual({ projectId: null });
    expect(dropOutcome(task(), [], { kind: "inbox" }, TODAY)).toBeNull();
  });

  it("Today sets today's date; Upcoming sets tomorrow unless it is already later", () => {
    expect(dropOutcome(task({ dueDate: "2026-10-01" }), [], { kind: "today" }, TODAY)!.patch).toEqual({ dueDate: TODAY });
    expect(dropOutcome(task({ dueDate: TODAY }), [], { kind: "today" }, TODAY)).toBeNull();
    expect(dropOutcome(task(), [], { kind: "upcoming" }, TODAY)!.patch).toEqual({ dueDate: "2026-10-14" });
    expect(dropOutcome(task({ dueDate: "2026-10-20" }), [], { kind: "upcoming" }, TODAY)).toBeNull();
    expect(dropOutcome(task({ dueDate: TODAY }), [], { kind: "upcoming" }, TODAY)!.undo).toEqual({ dueDate: TODAY });
  });

  it("undo of a moved date names the repeat too: the server follows the date with a pinned day of the month", () => {
    const recurrence = { rule: "FREQ=MONTHLY;BYMONTHDAY=31", text: "every month", fromCompletion: false };
    const t = task({ dueDate: "2026-08-31", recurrence });
    expect(dropOutcome(t, [], { kind: "today" }, TODAY)!.undo).toEqual({ dueDate: "2026-08-31", recurrence });
    expect(dropOutcome(t, [], { kind: "upcoming" }, TODAY)!.undo).toEqual({ dueDate: "2026-08-31", recurrence });
  });

  it("a label is added once, case-insensitively", () => {
    expect(dropOutcome(task(), ["ui"], { kind: "label", name: "bug" }, TODAY)!.patch).toEqual({ labels: ["ui", "bug"] });
    expect(dropOutcome(task(), ["UI"], { kind: "label", name: "ui" }, TODAY)).toBeNull();
  });

  it("undo and redo of a label leave the labels picked since", () => {
    const target = { kind: "label", name: "bug" } as const;
    const out = dropOutcome(task(), ["ui"], target, TODAY)!;
    expect(replayDrop(out, target, ["ui", "Bug", "later"], "undo")).toEqual({ labels: ["ui", "later"] });
    expect(replayDrop(out, target, ["ui", "later"], "redo")).toEqual({ labels: ["ui", "later", "bug"] });
    // Any other drop sets one value: it goes back as recorded.
    const moved = dropOutcome(task({ projectId: "p1" }), [], { kind: "inbox" }, TODAY)!;
    expect(replayDrop(moved, { kind: "inbox" }, ["ui"], "undo")).toEqual(moved.undo);
  });
});
