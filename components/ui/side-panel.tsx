"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePanelFocus } from "../app/panel-focus";
import { usePresence } from "./presence";

/**
 * A panel beside the page (a full sheet on a narrow screen), for something
 * that is about the page behind it and must not hide it: "Ask About This List"
 * (DESIGN-PASS-2 §9). Not modal: the list stays in reach. Escape closes it,
 * focus moves in on open and back to `returnTo` on close, and it slides out as
 * a still copy like the issue and task panels do.
 */
export function SidePanel({ open, onClose, label, returnTo, children }: { open: boolean; onClose: () => void; label: string; /** A selector for what gets the focus back. */ returnTo?: string; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  const { mounted, closing } = usePresence(open, "--dur-2", panel);
  usePanelFocus(panel, open, () => returnTo ?? null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A dialog or a popover over the page closes itself first.
      if (document.querySelector('[role="dialog"]')) return;
      const el = e.target as HTMLElement | null;
      // Escape in a field outside the panel is that field's own (the list's search).
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && !panel.current?.contains(el)) return;
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!mounted) return null;
  return (
    <aside
      ref={panel}
      role={closing ? undefined : "complementary"}
      aria-label={closing ? undefined : label}
      aria-hidden={closing || undefined}
      inert={closing}
      data-closing={closing ? "" : undefined}
      data-aside-panel={closing ? undefined : ""}
      className={`${closing ? "anim-slide-out pointer-events-none z-[29]" : "anim-slide z-30"} fixed inset-0 flex flex-col bg-surface md:bottom-3 md:left-auto md:right-3 md:top-[calc(0.75rem+var(--tab-strip-h,0px))] md:w-[min(30rem,calc(100vw-260px))] md:rounded-xl md:shadow-modal`}
    >
      {closing ? null : children}
    </aside>
  );
}
