import { describe, expect, it } from "vitest";
import { bulkConfirmText, bulkEdit, describeChange, lateTally, lateText, queuedText, rangeIds } from "@/lib/client/bulk";
import type { ClientIssue } from "@/lib/client/types";

const issue = { priorityId: "low", statusId: null, teamId: null, platformId: null, releaseId: "r1", labelIds: ["L1"], assignees: ["Alice"] } as unknown as ClientIssue;

describe("bulk edit", () => {
  it("skips issues that already hold the value", () => {
    expect(bulkEdit(issue, { kind: "set", field: "priority", value: "high", valueLabel: "HIGH" })).toEqual({ field: "priority", next: "high" });
    expect(bulkEdit(issue, { kind: "set", field: "priority", value: "low", valueLabel: "LOW" })).toBeNull();
    expect(bulkEdit(issue, { kind: "set", field: "release", value: null, valueLabel: "" })).toEqual({ field: "release", next: null });
  });
  it("labels and assignees go as one-item deltas", () => {
    expect(bulkEdit(issue, { kind: "label", op: "add", id: "L2", name: "x" })).toEqual({ field: "labels", next: { added: ["L2"], removed: [] } });
    expect(bulkEdit(issue, { kind: "label", op: "add", id: "L1", name: "x" })).toBeNull();
    expect(bulkEdit(issue, { kind: "assignee", op: "remove", login: "alice" })).toEqual({ field: "assignees", next: { added: [], removed: ["alice"] } });
    expect(bulkEdit(issue, { kind: "assignee", op: "remove", login: "bob" })).toBeNull();
  });
  it("asks for confirmation over 50 issues, with the count and the change", () => {
    const c = { kind: "set", field: "priority", value: "high", valueLabel: "HIGH" } as const;
    expect(bulkConfirmText(c, 50)).toBeNull();
    expect(bulkConfirmText(c, 51)).toBe("Set Priority to HIGH on 51 issues?");
    expect(describeChange({ kind: "assignee", op: "add", login: "bob" })).toBe("Assign bob");
  });
  it("Shift+click selects the range in display order", () => {
    expect(rangeIds(["a", "b", "c", "d"], "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeIds(["a", "b", "c", "d"], "c", "a")).toEqual(["a", "b", "c"]);
    expect(rangeIds(["a", "b"], null, "b")).toEqual(["b"]);
  });
});

describe("queued bulk edits report how they ended (late tally)", () => {
  it("reports once, after the run closed and every queued edit finished", () => {
    const calls: [string[], number][] = [];
    const t = lateTally<string>((failed, saved) => calls.push([failed.map((f) => f.item), saved]));
    const a = t.track("#1");
    const b = t.track("#2");
    const c = t.track("#3");
    c.notQueued(); // written right away: counts for nothing
    a.onLater("failed", "nope"); // may finish before the run is over
    expect(calls).toEqual([]);
    t.close();
    expect(calls).toEqual([]); // #2 still queued
    b.onLater("done", null);
    b.onLater("failed", "twice"); // a second call is ignored
    expect(calls).toEqual([[["#1"], 1]]);
  });

  it("says nothing when no edit was queued", () => {
    const calls: unknown[] = [];
    const t = lateTally<string>(() => calls.push(1));
    t.track("#1").notQueued();
    t.close();
    expect(calls).toEqual([]);
  });

  it("counts a conflict as not saved", () => {
    const calls: [number, number][] = [];
    const t = lateTally<string>((failed, saved) => calls.push([failed.length, saved]));
    t.track("#1").onLater("conflict", "Changed on GitHub");
    t.close();
    expect(calls).toEqual([[1, 0]]);
  });

  it("words the queued summary and the late report", () => {
    expect(queuedText("Set Status to To do", 2, 2)).toBe("Set Status to To do: 2 done, 2 still saving to GitHub");
    expect(queuedText("Set Status to To do", 0, 4)).toBe("Set Status to To do: 4 still saving to GitHub");
    expect(lateText("Set Status to To do", [], 4)).toBe("Set Status to To do: 4 saved to GitHub");
    expect(lateText("Set Status to To do", [{ number: 100, error: null }, { number: 101, error: "rate limited" }], 2)).toBe(
      "Set Status to To do: 2 of 4 couldn't be saved (#100, #101): rate limited",
    );
    expect(lateText("X", [{ number: 1, error: "e".repeat(300) }], 0)).toHaveLength("X: 1 of 1 couldn't be saved (#1): ".length + 160);
  });
});
