import { describe, expect, it, vi } from "vitest";
import { UNDO_LIMIT, UndoStack } from "@/lib/client/undo-stack";

describe("UndoStack", () => {
  it("names the last action, and undoes it", async () => {
    const s = new UndoStack();
    expect(s.undoName).toBeNull();
    const undoA = vi.fn();
    const undoB = vi.fn();
    s.push({ name: "Complete Task", undo: undoA });
    s.push({ name: "Move to Sprint 23", undo: undoB });
    expect(s.undoName).toBe("Move to Sprint 23");
    expect(await s.undo()).toBe("Move to Sprint 23");
    expect(undoB).toHaveBeenCalledTimes(1);
    expect(s.undoName).toBe("Complete Task");
    expect(await s.undo()).toBe("Complete Task");
    expect(await s.undo()).toBeNull();
    expect(undoA).toHaveBeenCalledTimes(1);
  });

  it("keeps the last 20 actions", async () => {
    const s = new UndoStack();
    const undone: number[] = [];
    for (let i = 0; i < UNDO_LIMIT + 5; i++) s.push({ name: `Action ${i}`, undo: () => void undone.push(i) });
    for (let i = 0; i < UNDO_LIMIT + 5; i++) await s.undo();
    expect(undone).toHaveLength(UNDO_LIMIT);
    expect(undone[0]).toBe(UNDO_LIMIT + 4);
    expect(undone.at(-1)).toBe(5);
  });

  it("an action undone from its toast is not undone again by ⌘Z", async () => {
    const s = new UndoStack();
    const first = vi.fn();
    const second = vi.fn();
    s.push({ name: "Delete Task", undo: first });
    const id = s.push({ name: "Complete Task", undo: second });
    expect(await s.undoById(id)).toBe("Complete Task");
    expect(s.has(id)).toBe(false);
    expect(await s.undoById(id)).toBeNull();
    expect(second).toHaveBeenCalledTimes(1);
    // ⌘Z now undoes the action before it.
    expect(s.undoName).toBe("Delete Task");
    await s.undo();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("redoes what was undone, when the action can be done again", async () => {
    const s = new UndoStack();
    const log: string[] = [];
    s.push({ name: "Complete Task", undo: () => void log.push("undo"), redo: () => void log.push("redo") });
    expect(s.redoName).toBeNull();
    await s.undo();
    expect(s.redoName).toBe("Complete Task");
    expect(await s.redo()).toBe("Complete Task");
    expect(s.undoName).toBe("Complete Task");
    expect(s.redoName).toBeNull();
    await s.undo();
    expect(log).toEqual(["undo", "redo", "undo"]);
  });

  it("an action without a redo leaves nothing to redo, and a new action clears the redo history", async () => {
    const s = new UndoStack();
    s.push({ name: "Snooze Issue", undo: () => {} });
    await s.undo();
    expect(s.redoName).toBeNull();
    s.push({ name: "Complete Task", undo: () => {}, redo: () => {} });
    await s.undo();
    expect(s.redoName).toBe("Complete Task");
    s.push({ name: "Delete Task", undo: () => {} });
    expect(s.redoName).toBeNull();
  });

  it("runs one inverse at a time, and a failed one does not block the next", async () => {
    const s = new UndoStack();
    const log: string[] = [];
    s.push({ name: "A", undo: () => void log.push("a") });
    s.push({ name: "B", undo: () => Promise.reject(new Error("offline")) });
    s.push({
      name: "C",
      undo: async () => {
        await new Promise((r) => setTimeout(r, 10));
        log.push("c");
      },
    });
    const [c, b, a] = [s.undo(), s.undo(), s.undo()];
    await expect(c).resolves.toBe("C");
    await expect(b).rejects.toThrow("offline");
    await expect(a).resolves.toBe("A");
    expect(log).toEqual(["c", "a"]);
  });

  it("forgets an action that did not happen after all, running nothing", async () => {
    const s = new UndoStack();
    const undoA = vi.fn();
    const undoB = vi.fn();
    const heard = vi.fn();
    s.push({ name: "Rename Task", undo: undoA });
    const failed = s.push({ name: "Complete Task", undo: undoB, redo: vi.fn() });
    s.subscribe(heard);
    s.forget(failed);
    expect(s.has(failed)).toBe(false);
    expect(s.undoName).toBe("Rename Task");
    expect(s.redoName).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(undoB).not.toHaveBeenCalled();
    // Forgetting what is not there says nothing.
    s.forget(failed);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(await s.undo()).toBe("Rename Task");
    expect(undoA).toHaveBeenCalledTimes(1);
  });

  it("tells its listeners when the names change", async () => {
    const s = new UndoStack();
    const seen: (string | null)[] = [];
    const off = s.subscribe(() => seen.push(s.undoName));
    s.push({ name: "Complete Task", undo: () => {} });
    await s.undo();
    off();
    s.push({ name: "Delete Task", undo: () => {} });
    expect(seen).toEqual(["Complete Task", null]);
  });
});
