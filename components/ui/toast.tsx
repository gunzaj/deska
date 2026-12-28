"use client";

// Toasts (IMPROVEMENTS U1): short confirmations with an optional action, such
// as Undo after completing or deleting a task. At most three are shown; the
// newest is at the bottom. Info toasts are announced politely, errors
// assertively. Esc dismisses the newest one, unless a dialog or side panel is
// open (then Esc is theirs) and focus isn't inside the toasts.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isAway, ToastClock } from "@/lib/client/toast-clock";
import { undoStack } from "@/lib/client/undo-stack";
import { motionMs } from "./presence";

export type ToastInput = {
  message: string;
  action?: {
    label: string;
    run: () => void | Promise<void>;
    /**
     * For an Undo: what was done, as Edit › Undo names it ("Complete Task").
     * The action then also goes on the window's undo stack, so ⌘Z undoes it
     * after the toast is gone, and never twice.
     */
    name?: string;
    /** Does it again after an undo (Edit › Redo). Plain writes only: no toast of its own. */
    redo?: () => void | Promise<void>;
  };
  /**
   * What the toast is about, opened by clicking its message ("Created #12."
   * opens the issue). `issue` lets a ⌘-click open it in a tab instead.
   */
  open?: { title: string; run: () => void; issue?: number };
  kind?: "info" | "error";
  /** Milliseconds before it goes by itself (default 6 s, errors 10 s). */
  duration?: number;
};

type Shown = ToastInput & { id: number; ms: number; undoId?: number };

type ToastCtx = {
  toast: (t: ToastInput) => number;
  dismiss: (id: number) => void;
  /** Takes a toast back because what it announced did not happen after all: it goes, and so does its Undo. */
  retract: (id: number) => void;
};

const Ctx = createContext<ToastCtx | null>(null);

/** Outside a ToastProvider (tests rendering a piece of the app) toasts are dropped. */
const noop: ToastCtx = { toast: () => 0, dismiss: () => {}, retract: () => {} };

export function useToast(): ToastCtx {
  return useContext(Ctx) ?? noop;
}

export const MAX_TOASTS = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Shown[]>([]);
  const listRef = useRef(list);
  listRef.current = list;
  const seq = useRef(0);
  // Each toast's action on the undo stack: a save can fail after its toast has gone.
  const undoIds = useRef(new Map<number, number>());
  // Set below, once `dismiss` exists: the clock calls it when a toast's time is up.
  const onDone = useRef<(id: number) => void>(() => {});
  const [clock] = useState(() => new ToastClock((id) => onDone.current(id)));
  const away = useAway();
  const region = useRef<HTMLDivElement>(null);
  // A toast being taken away: it keeps its place for the fade, then goes.
  const [leaving, setLeaving] = useState<number[]>([]);

  const dismiss = useCallback((id: number) => {
    if (!listRef.current.some((x) => x.id === id)) return;
    clock.remove(id);
    setLeaving((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setTimeout(() => {
      setLeaving((prev) => prev.filter((x) => x !== id));
      setList((prev) => prev.filter((x) => x.id !== id));
    }, motionMs("--dur-2"));
  }, [clock]);

  onDone.current = dismiss;

  const retract = useCallback(
    (id: number) => {
      const undoId = undoIds.current.get(id);
      if (undoId !== undefined) undoStack().forget(undoId);
      dismiss(id);
    },
    [dismiss],
  );

  /**
   * The pointer or focus is on a toast (WCAG 2.2.1), or Deska is hidden or
   * behind another app: its time stops, and goes on with what was left.
   */
  const pause = useCallback((id: number) => clock.pause(id), [clock]);
  const resume = useCallback((id: number) => clock.resume(id), [clock]);

  const toast = useCallback(
    (input: ToastInput) => {
      const id = ++seq.current;
      const ms = input.duration ?? (input.kind === "error" ? 10_000 : 6_000);
      const undoId = input.action?.name ? undoStack().push({ name: input.action.name, undo: input.action.run, redo: input.action.redo }) : undefined;
      if (undoId !== undefined) undoIds.current.set(id, undoId);
      setList((prev) => {
        const next = [...prev, { ...input, id, ms, undoId }];
        // Oldest go first when more than three pile up.
        for (const old of next.slice(0, Math.max(0, next.length - MAX_TOASTS))) clock.remove(old.id);
        return next.slice(-MAX_TOASTS);
      });
      // Paused until its Toast mounts and says whether anything is holding it.
      clock.add(id, ms);
      return id;
    },
    [clock],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const current = listRef.current;
      if (e.key !== "Escape" || e.defaultPrevented || !current.length) return;
      const inside = region.current?.contains(document.activeElement) ?? false;
      const busy = document.querySelector('[data-side-panel], [aria-modal="true"], [role="dialog"]');
      if (!inside && busy) return;
      dismiss(current[current.length - 1]!.id);
      if (inside) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismiss]);

  useEffect(() => () => clock.clear(), [clock]);

  // Undone from the Edit menu or with ⌘Z while its toast is still up: the toast has nothing left to offer.
  useEffect(
    () =>
      undoStack().subscribe(() => {
        for (const t of listRef.current) if (t.undoId !== undefined && !undoStack().has(t.undoId)) dismiss(t.id);
      }),
    [dismiss],
  );

  const value = useMemo(() => ({ toast, dismiss, retract }), [toast, dismiss, retract]);
  const info = list.filter((t) => t.kind !== "error");
  const errors = list.filter((t) => t.kind === "error");

  return (
    <Ctx.Provider value={value}>
      {children}
      <div ref={region} className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex flex-col items-center gap-2 px-4 sm:left-auto sm:right-4 sm:items-end">
        {/* Two live regions: errors interrupt, confirmations wait their turn. */}
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-2 sm:items-end">
          {info.map((t) => (
            <ToastItem key={t.id} t={t} leaving={leaving.includes(t.id)} dismiss={dismiss} pause={pause} resume={resume} away={away} />
          ))}
        </div>
        <div role="alert" aria-live="assertive" className="flex flex-col items-center gap-2 sm:items-end">
          {errors.map((t) => (
            <ToastItem key={t.id} t={t} leaving={leaving.includes(t.id)} dismiss={dismiss} pause={pause} resume={resume} away={away} />
          ))}
        </div>
      </div>
    </Ctx.Provider>
  );
}

function subscribeAway(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
  };
}

/** True while Deska is hidden or another app is in front: nobody is reading a toast then. */
function useAway(): boolean {
  return useSyncExternalStore(
    subscribeAway,
    () => isAway(document),
    () => false,
  );
}

function ToastItem({
  t,
  leaving,
  dismiss,
  pause,
  resume,
  away,
}: {
  t: Shown;
  leaving: boolean;
  dismiss: (id: number) => void;
  pause: (id: number) => void;
  resume: (id: number) => void;
  away: boolean;
}) {
  // Hover, focus and being away each hold the toast; it goes on when all are gone.
  const [held, setHeld] = useState({ hover: false, focus: false });
  const waiting = held.hover || held.focus || away;
  useEffect(() => {
    if (waiting) pause(t.id);
    else resume(t.id);
  }, [waiting, t.id, pause, resume]);
  return (
    <div
      data-toast
      onMouseEnter={() => setHeld((h) => ({ ...h, hover: true }))}
      onMouseLeave={() => setHeld((h) => ({ ...h, hover: false }))}
      onFocus={() => setHeld((h) => ({ ...h, focus: true }))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld((h) => ({ ...h, focus: false }));
      }}
      className={`${leaving ? "anim-toast-out" : "anim-toast-in"} pointer-events-auto relative max-w-[min(28rem,calc(100vw-2rem))] overflow-hidden rounded-lg text-dsm shadow-modal ${
        t.kind === "error" ? "bg-critical-surface text-critical" : "bg-surface text-fg"
      }`}
    >
      <div className="flex items-center gap-3 px-3 py-2">
        {t.open ? (
          // The button reaches the toast's left, top and bottom edges: the whole
          // message side is the target, not only the words.
          <button
            type="button"
            data-toast-open
            data-tab-issue={t.open.issue}
            title={t.open.title}
            onClick={() => {
              dismiss(t.id);
              t.open!.run();
            }}
            className="-my-2 -ml-3 min-w-0 flex-1 py-2 pl-3 text-left hover:underline"
          >
            {t.message}
          </button>
        ) : (
          <span className="min-w-0 flex-1">{t.message}</span>
        )}
        {t.action && (
          <button
            type="button"
            onClick={() => {
              dismiss(t.id);
              // Through the stack when it is there, so the same action is not undone again by ⌘Z.
              if (t.undoId !== undefined) void undoStack().undoById(t.undoId);
              else void t.action!.run();
            }}
            className="shrink-0 rounded-md px-2 py-0.5 font-semibold text-brand-text hover:bg-hover active:bg-active"
          >
            {t.action.label}
          </button>
        )}
        <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="shrink-0 rounded-md px-1.5 text-faint hover:bg-hover active:bg-active hover:text-fg">
          ×
        </button>
      </div>
      {/* The time left, as a thin bar: paused with the toast when it is held. */}
      <span
        aria-hidden
        data-toast-timer
        className={`absolute inset-x-0 bottom-0 h-0.5 origin-left ${t.kind === "error" ? "bg-critical" : "bg-brand"}`}
        style={{ animation: `deska-toast-timer ${t.ms}ms linear both`, animationPlayState: leaving ? "paused" : waiting ? "paused" : "running" }}
      />
    </div>
  );
}
