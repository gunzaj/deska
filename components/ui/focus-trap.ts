"use client";

import { useEffect, useRef, type RefObject } from "react";

export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Visible, focusable elements inside `root`, in tab order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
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
  useEffect(() => {
    if (!open) return;
    const panel = ref.current;
    const prev = document.activeElement as HTMLElement | null;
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
      prev?.focus?.();
    };
  }, [open, ref]);
}
