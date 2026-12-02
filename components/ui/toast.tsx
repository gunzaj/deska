"use client";

// Toasts (IMPROVEMENTS U1): short confirmations with an optional action, such
// as Undo after completing or deleting a task. At most three are shown; the
// newest is at the bottom. Info toasts are announced politely, errors
// assertively. Esc dismisses the newest one, unless a dialog or side panel is
// open (then Esc is theirs) and focus isn't inside the toasts.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export type ToastInput = {
  message: string;
  action?: { label: string; run: () => void | Promise<void> };
  /**
   * What the toast is about, opened by clicking its message ("Created #12."
   * opens the issue). `issue` lets a ⌘-click open it in a tab instead.
   */
  open?: { title: string; run: () => void; issue?: number };
  kind?: "info" | "error";
  /** Milliseconds before it goes by itself (default 6 s, errors 10 s). */
  duration?: number;
};

type Shown = ToastInput & { id: number; ms: number };

type ToastCtx = { toast: (t: ToastInput) => number; dismiss: (id: number) => void };

const Ctx = createContext<ToastCtx | null>(null);

/** Outside a ToastProvider (tests rendering a piece of the app) toasts are dropped. */
const noop: ToastCtx = { toast: () => 0, dismiss: () => {} };

export function useToast(): ToastCtx {
  return useContext(Ctx) ?? noop;
}

export const MAX_TOASTS = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Shown[]>([]);
  const listRef = useRef(list);
  listRef.current = list;
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const region = useRef<HTMLDivElement>(null);
  // A toast being taken away: it keeps its place for the fade, then goes.
  const [leaving, setLeaving] = useState<number[]>([]);

  const dismiss = useCallback((id: number) => {
    if (!listRef.current.some((x) => x.id === id)) return;
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setLeaving((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setTimeout(() => {
      setLeaving((prev) => prev.filter((x) => x !== id));
      setList((prev) => prev.filter((x) => x.id !== id));
    }, 160);
  }, []);

  /** The pointer or focus is on a toast: it does not go until it leaves (WCAG 2.2.1). */
  const pause = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
  }, []);
  const resume = useCallback(
    (id: number) => {
      if (timers.current.has(id)) return;
      const ms = listRef.current.find((x) => x.id === id)?.ms;
      if (ms === undefined) return;
      // A toast on its way out is not resumed by a pointer leaving it.
      if (!listRef.current.some((x) => x.id === id)) return;
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), ms),
      );
    },
    [dismiss],
  );

  const toast = useCallback(
    (input: ToastInput) => {
      const id = ++seq.current;
      const ms = input.duration ?? (input.kind === "error" ? 10_000 : 6_000);
      setList((prev) => {
        const next = [...prev, { ...input, id, ms }];
        // Oldest go first when more than three pile up.
        for (const old of next.slice(0, Math.max(0, next.length - MAX_TOASTS))) {
          const t = timers.current.get(old.id);
          if (t) clearTimeout(t);
          timers.current.delete(old.id);
        }
        return next.slice(-MAX_TOASTS);
      });
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), ms),
      );
      return id;
    },
    [dismiss],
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

  useEffect(() => {
    const t = timers.current;
    return () => {
      for (const id of t.values()) clearTimeout(id);
    };
  }, []);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);
  const info = list.filter((t) => t.kind !== "error");
  const errors = list.filter((t) => t.kind === "error");

  return (
    <Ctx.Provider value={value}>
      {children}
      <div ref={region} className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex flex-col items-center gap-2 px-4 sm:left-auto sm:right-4 sm:items-end">
        {/* Two live regions: errors interrupt, confirmations wait their turn. */}
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-2 sm:items-end">
          {info.map((t) => (
            <ToastItem key={t.id} t={t} leaving={leaving.includes(t.id)} dismiss={dismiss} pause={pause} resume={resume} />
          ))}
        </div>
        <div role="alert" aria-live="assertive" className="flex flex-col items-center gap-2 sm:items-end">
          {errors.map((t) => (
            <ToastItem key={t.id} t={t} leaving={leaving.includes(t.id)} dismiss={dismiss} pause={pause} resume={resume} />
          ))}
        </div>
      </div>
    </Ctx.Provider>
  );
}

function ToastItem({
  t,
  leaving,
  dismiss,
  pause,
  resume,
}: {
  t: Shown;
  leaving: boolean;
  dismiss: (id: number) => void;
  pause: (id: number) => void;
  resume: (id: number) => void;
}) {
  // Hover and focus each hold the toast; it goes again when both are gone.
  const [held, setHeld] = useState({ hover: false, focus: false });
  const waiting = held.hover || held.focus;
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
      className={`${leaving ? "anim-toast-out" : "anim-toast-in"} pointer-events-auto relative max-w-[min(28rem,calc(100vw-2rem))] overflow-hidden rounded-lg border text-dsm shadow-modal ${
        t.kind === "error" ? "border-critical bg-critical-surface text-critical" : "border-line bg-surface text-fg"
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
              void t.action!.run();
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
