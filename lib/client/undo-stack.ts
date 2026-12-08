// Named undo (DESIGN-PASS-2 §5.3). The last few local actions of this window,
// each with its inverse: Edit › Undo says what it will undo ("Undo Complete
// Task") and still works after the toast that offered it is gone.
//
// Pure: no React, no DOM. The toast's Undo button and ⌘Z both end up here, so
// an action is never undone twice.

export const UNDO_LIMIT = 20;

export type UndoableAction = {
  /** What was done, as the Edit menu names it: "Complete Task", "Move to Sprint 23". Title Case, no "Undo". */
  name: string;
  /** Puts things back. */
  undo: () => void | Promise<void>;
  /** Does it again after an undo. Without one, the action cannot be redone. */
  redo?: () => void | Promise<void>;
};

type Entry = UndoableAction & { id: number };

/** This window's undo history. One page is one window, so one stack. */
let shared: UndoStack | null = null;
export function undoStack(): UndoStack {
  return (shared ??= new UndoStack());
}

export class UndoStack {
  private done: Entry[] = [];
  private undone: Entry[] = [];
  private next = 1;
  private listeners = new Set<() => void>();
  /** One undo or redo at a time: a second ⌘Z waits for the first to finish. */
  private busy: Promise<void> = Promise.resolve();

  /** Records an action that just happened. Returns its id, for the toast's own Undo button. */
  push(action: UndoableAction): number {
    const id = this.next++;
    this.done.push({ ...action, id });
    if (this.done.length > UNDO_LIMIT) this.done.splice(0, this.done.length - UNDO_LIMIT);
    // A new action ends the redo history, as in every editor.
    this.undone = [];
    this.emit();
    return id;
  }

  /** What Undo would undo, or null. */
  get undoName(): string | null {
    return this.done.at(-1)?.name ?? null;
  }

  /** What Redo would do again, or null. */
  get redoName(): string | null {
    return this.undone.at(-1)?.name ?? null;
  }

  /** Whether this action can still be undone (it was not undone already, and is among the last 20). */
  has(id: number): boolean {
    return this.done.some((e) => e.id === id);
  }

  /**
   * Takes back an action that turned out not to have happened (it was offered
   * on the click, and its save then failed): it is gone from Undo and from
   * Redo, and nothing is run.
   */
  forget(id: number): void {
    if (!this.done.some((e) => e.id === id) && !this.undone.some((e) => e.id === id)) return;
    this.done = this.done.filter((e) => e.id !== id);
    this.undone = this.undone.filter((e) => e.id !== id);
    this.emit();
  }

  /** Undo the last action. Resolves with its name, or null when there was nothing. */
  undo(): Promise<string | null> {
    return this.run(() => this.done.at(-1) ?? null, "undo");
  }

  /** Undo one particular action (the toast's Undo button): a no-op when it was undone already. */
  undoById(id: number): Promise<string | null> {
    return this.run(() => this.done.find((e) => e.id === id) ?? null, "undo");
  }

  redo(): Promise<string | null> {
    return this.run(() => this.undone.at(-1) ?? null, "redo");
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private run(pick: () => Entry | null, dir: "undo" | "redo"): Promise<string | null> {
    const step = this.busy.then(async () => {
      const entry = pick();
      if (!entry) return null;
      if (dir === "undo") {
        this.done = this.done.filter((e) => e !== entry);
        // Only an action that can be done again waits for Redo.
        if (entry.redo) this.undone.push(entry);
        this.emit();
        await entry.undo();
      } else {
        this.undone = this.undone.filter((e) => e !== entry);
        this.done.push(entry);
        this.emit();
        await entry.redo!();
      }
      return entry.name;
    });
    // A failed inverse must not block the next one.
    this.busy = step.then(
      () => undefined,
      () => undefined,
    );
    return step;
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}
