// When a toast goes away (components/ui/toast.tsx). A toast's time only runs
// while the user can see it and is not holding it: it stops while the pointer
// or focus is on the toast, and while Deska is hidden or another app is in
// front (DESIGN-PASS-2 §3 #8), and goes on afterwards with the time it had
// left. The Undo of a completed task must not expire behind another window.

type Entry = { remaining: number; startedAt: number | null; handle: ReturnType<typeof setTimeout> | null };

export class ToastClock {
  private entries = new Map<number, Entry>();

  constructor(
    private readonly onDone: (id: number) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** A new toast with `ms` to live. It starts paused; `resume` sets it going. */
  add(id: number, ms: number): void {
    this.remove(id);
    this.entries.set(id, { remaining: ms, startedAt: null, handle: null });
  }

  /** Stops the time. What is left is kept. */
  pause(id: number): void {
    const e = this.entries.get(id);
    if (!e || e.startedAt === null) return;
    if (e.handle) clearTimeout(e.handle);
    e.remaining = Math.max(0, e.remaining - (this.now() - e.startedAt));
    e.startedAt = null;
    e.handle = null;
  }

  /** Lets the time run again, from what was left. */
  resume(id: number): void {
    const e = this.entries.get(id);
    if (!e || e.startedAt !== null) return;
    e.startedAt = this.now();
    e.handle = setTimeout(() => {
      this.entries.delete(id);
      this.onDone(id);
    }, e.remaining);
  }

  /** Forgets a toast (dismissed, or pushed out by newer ones). */
  remove(id: number): void {
    const e = this.entries.get(id);
    if (e?.handle) clearTimeout(e.handle);
    this.entries.delete(id);
  }

  clear(): void {
    for (const id of [...this.entries.keys()]) this.remove(id);
  }
}

/** The user is not looking at Deska: its window is hidden, minimised or behind another app. */
export function isAway(doc: Pick<Document, "hidden" | "hasFocus">): boolean {
  return doc.hidden || !doc.hasFocus();
}
