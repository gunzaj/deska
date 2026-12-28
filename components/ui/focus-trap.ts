"use client";

import { useEffect, useRef, type RefObject } from "react";

export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Visible, focusable elements inside `root`, in tab order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
}

/** Open dialogs and popovers, and where the focus goes when each closes. */
const surfaces: { panel: HTMLElement; back: HTMLElement[] }[] = [];

/**
 * Where to give the focus back to later: the element that has it, then, when
 * that is inside an open dialog or popover, where that one gives it back to.
 * ⌘K closes as New Task opens, and its search field is gone by the time New
 * Task closes: the focus then goes to what had it before ⌘K.
 */
function focusTrail(): HTMLElement[] {
  const at = typeof document === "undefined" ? null : document.activeElement;
  if (!(at instanceof HTMLElement) || at === document.body) return [];
  return [at, ...(surfaces.filter((s) => s.panel.contains(at)).at(-1)?.back ?? [])];
}

/** Registers an open dialog or popover with where its focus goes back to, for one opened from inside it. */
export function registerSurface(panel: HTMLElement | null, back: HTMLElement[]): () => void {
  if (!panel) return () => {};
  const me = { panel, back };
  surfaces.push(me);
  return () => {
    surfaces.splice(surfaces.indexOf(me), 1);
  };
}

/**
 * Keep focus inside `ref` while `open` is true: move it in on open, wrap Tab
 * and Shift+Tab at the ends, and give it back to whatever had it on close.
 * `escape` runs on Escape; the caller decides whether this dialog is the top
 * one (a popover inside it closes first).
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, open: boolean, { escape }: { escape?: (e: KeyboardEvent) => void } = {}) {
  const escapeRef = useRef(escape);
  escapeRef.current = escape;
  // Read while it opens: a field with `autoFocus` has the focus before any effect runs.
  const wasOpen = useRef(false);
  const before = useRef<HTMLElement[]>([]);
  if (open && !wasOpen.current) before.current = focusTrail();
  wasOpen.current = open;
  useEffect(() => {
    if (!open) return;
    const panel = ref.current;
    const back = panel?.contains(document.activeElement) ? before.current : focusTrail();
    const unregister = registerSurface(panel, back);
    // Focus moves in (U2): the first focusable control, else the container.
    const raf = requestAnimationFrame(() => {
      const p = ref.current;
      if (!p || p.contains(document.activeElement)) return;
      (focusables(p)[0] ?? p).focus();
    });
    const onKey = (e: KeyboardEvent) => {
      // Escape (or Tab) while an input method is composing is the input method's.
      if (e.isComposing) return;
      if (e.key === "Escape") {
        escapeRef.current?.(e);
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      // A popover opened from the dialog (the due date's scheduler) is a portal
      // outside it: Tab walks its own fields, and leaving it closes it.
      const from = document.activeElement;
      if (from instanceof Element && from.closest("[data-popover]") && !panel.contains(from)) return;
      // Tab and Shift+Tab stay inside.
      const list = focusables(panel);
      if (!list.length) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const at = document.activeElement;
      if (e.shiftKey && (at === first || !panel.contains(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !panel.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
      unregister();
      // The dialog that opened as this one closed (⌘K, then New Task) keeps the focus it took.
      const other = document.activeElement?.closest('[role="dialog"]');
      if (other && other !== panel) return;
      back.find((el) => el.isConnected && !el.closest("[inert]"))?.focus({ preventScroll: true });
    };
  }, [open, ref]);
}
