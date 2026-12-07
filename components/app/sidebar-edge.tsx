"use client";

import { useRef } from "react";
import { SIDEBAR, STANDARD_SIZE, draggedTo, keyed, sameSize, shownWidth, type SidebarSize } from "@/lib/client/sidebar-size";

/**
 * The sidebar's right edge: drag it to resize, drag it far left for the rail
 * (icons only), double-click for the standard width. The arrow keys, Home, End
 * and Enter do the same from the keyboard. `done` is false while the pointer
 * is still down: the width follows it and is saved when it is let go.
 */
export function SidebarEdge({ size, onChange }: { size: SidebarSize; onChange: (next: SidebarSize, done: boolean) => void }) {
  const drag = useRef<{ left: number; from: SidebarSize; now: SidebarSize } | null>(null);
  const end = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    // Let go where it started, or cancelled: nothing to save.
    if (commit && !sameSize(d.now, d.from)) onChange(d.now, true);
    else if (!commit) onChange(d.from, false);
  };
  const width = shownWidth(size);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR.rail}
      aria-valuemax={SIDEBAR.max}
      aria-valuetext={size.collapsed ? "Icons only" : `${width} pixels`}
      tabIndex={0}
      data-sidebar-edge
      title="Drag to resize. Double-click for the standard width."
      // Below the Mac window's title bar: that strip drags the window and takes the pointer.
      className="group/edge absolute bottom-0 -right-1 top-[var(--titlebar-h,0px)] z-20 flex w-2 cursor-col-resize touch-none justify-center outline-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { left: e.currentTarget.parentElement?.getBoundingClientRect().left ?? 0, from: size, now: size };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        // From where the drag began, not from the last move: on the way to the rail the pointer
        // crosses the least width, and the rail must keep the width the sidebar had before.
        const next = draggedTo(d.from, e.clientX - d.left);
        if (sameSize(next, d.now)) return;
        d.now = next;
        onChange(next, false);
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onDoubleClick={() => onChange(STANDARD_SIZE, true)}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const next = keyed(size, e.key);
        if (!next) return;
        e.preventDefault();
        e.stopPropagation();
        if (!sameSize(next, size)) onChange(next, true);
      }}
    >
      <span aria-hidden className="h-full w-px bg-transparent transition-colors group-hover/edge:bg-line-field group-focus-visible/edge:w-0.5 group-focus-visible/edge:bg-focus group-active/edge:bg-brand" />
    </div>
  );
}
