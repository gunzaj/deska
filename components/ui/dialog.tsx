"use client";

import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "./focus-trap";
import { useLayer } from "./popover";
import { usePresence } from "./presence";

/**
 * Centered modal with backdrop; Esc and backdrop click close it. Focus moves
 * in on open, Tab is trapped inside, and focus returns on close (U2). It fades
 * out after closing: by then its content is unmounted and a still copy stands
 * in (`usePresence`), inert and nameless, so it holds no focus, takes no click
 * and is no dialog to anything that looks for one. An `instant` one does
 * neither: no way in, no way out.
 *
 * `frame="window"` is for a surface with pages of its own (Settings): centred in
 * the window at one fixed size, so it stays put as its pages change, and its
 * content scrolls inside instead of the panel.
 */
export function Dialog({
  open,
  onClose,
  children,
  width = 440,
  label,
  instant = false,
  frame = "sheet",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  label: string;
  /** One the keyboard opens (⌘K, Quick Add, the shortcuts sheet): there at once and gone at once, with no fade (DESIGN-PASS-2 §8.1). */
  instant?: boolean;
  frame?: "sheet" | "window";
}) {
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
  const { mounted, closing } = usePresence(open, "--dur-1", panel, instant);
  if (!mounted || typeof document === "undefined") return null;
  const windowed = frame === "window";
  return createPortal(
    <div inert={closing} aria-hidden={closing || undefined} data-closing={closing ? "" : undefined} className={`fixed inset-0 z-50 flex justify-center ${windowed ? "items-center p-2 md:p-8" : "items-start p-4 pt-[12vh]"} ${closing ? "pointer-events-none" : ""}`}>
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className={`${closing ? "anim-fade-out" : instant ? "" : "anim-fade"} absolute inset-0 cursor-default bg-underlay backdrop-blur-[2px]`} />
      <div
        ref={panel}
        role={closing ? undefined : "dialog"}
        aria-modal={closing ? undefined : "true"}
        aria-label={closing ? undefined : label}
        tabIndex={-1}
        className={`${closing ? "anim-pop-out" : instant ? "" : "anim-pop"} relative w-full ${windowed ? "flex h-full max-h-[760px] flex-col overflow-hidden" : "max-h-[calc(100dvh-12vh-1rem)] overflow-y-auto overscroll-contain"} rounded-2xl bg-popover shadow-modal outline-none`}
        style={{ maxWidth: width }}
      >
        {closing ? null : children}
      </div>
    </div>,
    document.body,
  );
}
