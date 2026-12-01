"use client";

import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "./focus-trap";
import { useLayer } from "./popover";

/**
 * Centered modal with backdrop; Esc and backdrop click close it. Focus moves
 * in on open, Tab is trapped inside, and focus returns on close (U2).
 */
export function Dialog({ open, onClose, children, width = 440, label }: { open: boolean; onClose: () => void; children: ReactNode; width?: number; label: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const isTop = useLayer(open);
  // Callers pass inline handlers. Depending on them would re-run the effect on
  // every parent render, and its cleanup would pull focus out of the open dialog.
  const close = useRef(onClose);
  close.current = onClose;
  useFocusTrap(panel, open, {
    escape: (e) => {
      // A popover opened from inside the dialog closes itself first.
      if (!isTop()) return;
      const other = (e.target as HTMLElement | null)?.closest?.('[role="dialog"]');
      if (other && other !== panel.current) return;
      // So does an open combobox (e.g. quick-add suggestions); the command
      // palette marks itself as one that Escape must close.
      const target = e.target as HTMLElement | null;
      if (target?.getAttribute?.("aria-expanded") === "true" && !target.hasAttribute("data-dialog-escape")) return;
      e.stopPropagation();
      close.current();
    },
  });
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh]">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="anim-fade absolute inset-0 cursor-default bg-underlay" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className="anim-pop relative max-h-[calc(100dvh-12vh-1rem)] w-full overflow-y-auto overscroll-contain rounded-2xl border border-line bg-popover shadow-modal outline-none" style={{ maxWidth: width }}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
