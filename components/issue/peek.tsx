"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { usePanelFocus } from "../app/panel-focus";
import { useNarrow } from "../app/use-narrow";
import { usePresence } from "../ui/presence";
import { parseIssueNumber } from "@/lib/views/issue-number";
import { closePeek, PEEK_PARAM } from "../app/open-issue";
import { ErrorBoundary, PanelError } from "../ui/error-boundary";
import { IssueDetailView } from "./detail";

/** Keep a dragged panel wide enough to read and narrow enough to leave the list. */
function clampWidth(w: number) {
  return Math.max(360, Math.min(w, window.innerWidth - 260));
}

/**
 * Linear-style side panel over the right of the content. The list behind it
 * stays interactive, so j/k and clicks swap the issue shown here. After closing
 * it slides out as a still copy (`usePresence`): the issue view is already
 * unmounted, and the panel is inert, click-through and no side panel to
 * anything that looks for one.
 */
export function IssuePeek() {
  const params = useSearchParams();
  const n = parseIssueNumber(params.get(PEEK_PARAM));
  const open = n !== null;
  const panel = useRef<HTMLElement>(null);
  const shown = useRef(n);
  shown.current = n;
  const { mounted, closing } = usePresence(open, "--dur-2", panel);
  // Resize by dragging the panel's left edge (improvement 2); the width stays
  // for this launch, and a narrow window keeps the full-screen panel.
  const narrow = useNarrow();
  const [width, setWidth] = useState<number | null>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const resizeTo = (w: number) => setWidth(clampWidth(w));
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || narrow) return;
    e.preventDefault();
    drag.current = { x: e.clientX, width: panel.current?.getBoundingClientRect().width ?? 736 };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      setWidth(clampWidth(d.width + d.x - e.clientX));
    };
    const end = () => {
      if (!drag.current) return;
      drag.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      end();
    };
  }, []);
  // Focus to the heading on open; back to the row (or the row of the issue
  // last shown, after j/k) on close.
  usePanelFocus(panel, open, () => `[data-issue="${shown.current}"]`);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      // Escape belongs to a field being typed in; a radio (the activity filter) and a slider (the sprint replay) have no use for it.
      const typed = !(el?.tagName === "INPUT" && ["radio", "range"].includes((el as HTMLInputElement).type));
      if (el && typed && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (document.querySelector('[role="dialog"]')) return;
      // Taken: the page behind must not act on the same key once the panel is gone.
      e.preventDefault();
      closePeek();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!mounted) return null;
  return (
    <aside
      ref={panel}
      role={closing ? undefined : "complementary"}
      data-side-panel={closing ? undefined : ""}
      data-closing={closing ? "" : undefined}
      aria-label={closing ? undefined : `Issue #${n}`}
      aria-hidden={closing || undefined}
      inert={closing}
      // A panel on its way out sits under the one coming in (task → issue, issue → task).
      className={`${closing ? "anim-slide-out pointer-events-none z-[29]" : "anim-slide z-30"} fixed inset-0 bg-surface md:bottom-3 md:top-[calc(0.75rem+var(--tab-strip-h,0px))] md:left-auto md:right-3 md:w-[min(46rem,calc(100vw-260px))] md:rounded-xl md:shadow-modal`}
      style={!narrow && width ? { width, maxWidth: "calc(100vw - 260px)" } : undefined}
    >
      {n !== null && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize issue panel"
            aria-valuemin={360}
            aria-valuemax={typeof window === "undefined" ? 1200 : window.innerWidth - 260}
            aria-valuenow={width ?? 736}
            tabIndex={0}
            data-panel-resize
            onPointerDown={startResize}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const current = width ?? panel.current?.getBoundingClientRect().width ?? 736;
              resizeTo(current + (e.key === "ArrowLeft" ? 24 : -24));
            }}
            className="group absolute inset-y-0 left-0 z-10 hidden w-1.5 cursor-col-resize touch-none items-center justify-center md:flex"
          >
            <span aria-hidden className="h-10 w-px rounded-full bg-line-field transition-colors group-hover:bg-brand-border group-focus-visible:bg-brand-border" />
          </div>
          {/* A broken issue shows a message in the panel; the list behind it keeps working. */}
          <ErrorBoundary key={n} fallback={(retry) => <PanelError onRetry={retry} onClose={closePeek} />}>
            <IssueDetailView number={n} mode="peek" onClose={closePeek} />
          </ErrorBoundary>
        </>
      )}
    </aside>
  );
}
