// The sidebar's width and its narrow form. It is dragged by its edge between
// a least and a greatest width; dragged narrower than that it becomes the
// rail (icons only), and dragged out again it is full at the width it had.
// The rules are here, away from the pointer and the DOM, so they can be tested.

export const SIDEBAR = {
  /** The width a new install has; stored as "no width". */
  standard: 232,
  min: 184,
  max: 420,
  /** The rail. Wide enough for the Mac window's traffic lights (desktop/window-chrome.ts); its top joins the tab strip in one title bar (app/styles/window.css). */
  rail: 76,
  /** One arrow key on the edge. */
  step: 16,
} as const;

/** Narrower than this while dragging is the rail; wider is the full sidebar. Halfway between the two. */
export const RAIL_SNAP = Math.round((SIDEBAR.rail + SIDEBAR.min) / 2);

export type SidebarSize = {
  /** Icons only. */
  collapsed: boolean;
  /** The full width in pixels, kept while collapsed; null is the standard. */
  width: number | null;
};

export const STANDARD_SIZE: SidebarSize = { collapsed: false, width: null };

/** A stored or computed width: a whole number inside the limits, null for the standard or anything else. */
export function sidebarWidth(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const px = Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, Math.round(v)));
  return px === SIDEBAR.standard ? null : px;
}

/** What the sidebar measures on screen. */
export function shownWidth(size: SidebarSize): number {
  return size.collapsed ? SIDEBAR.rail : (size.width ?? SIDEBAR.standard);
}

/**
 * The edge is at `px` from the sidebar's left side. `size` is what the sidebar
 * was when the drag began, so the rail keeps that width and not the least one
 * the pointer passed on its way.
 */
export function draggedTo(size: SidebarSize, px: number): SidebarSize {
  if (px < RAIL_SNAP) return size.collapsed ? size : { ...size, collapsed: true };
  // Out of the rail: back to the width it had, until the pointer is past the least width.
  if (size.collapsed && px < SIDEBAR.min) return { ...size, collapsed: false };
  return { collapsed: false, width: sidebarWidth(px) };
}

/**
 * A key on the edge: the arrows move it one step (the left arrow at the least
 * width makes the rail, the right arrow on the rail opens it), Home and End go
 * to the limits, Enter puts the standard width back. Null for any other key.
 */
export function keyed(size: SidebarSize, key: string): SidebarSize | null {
  const width = size.width ?? SIDEBAR.standard;
  switch (key) {
    case "ArrowLeft":
      if (size.collapsed) return size;
      return width <= SIDEBAR.min ? { ...size, collapsed: true } : { collapsed: false, width: sidebarWidth(width - SIDEBAR.step) };
    case "ArrowRight":
      return size.collapsed ? { ...size, collapsed: false } : { collapsed: false, width: sidebarWidth(width + SIDEBAR.step) };
    case "Home":
      return { collapsed: false, width: sidebarWidth(SIDEBAR.min) };
    case "End":
      return { collapsed: false, width: sidebarWidth(SIDEBAR.max) };
    case "Enter":
      return STANDARD_SIZE;
    default:
      return null;
  }
}

export const sameSize = (a: SidebarSize, b: SidebarSize) => a.collapsed === b.collapsed && a.width === b.width;
