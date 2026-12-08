// The sidebar's width and its rail (icons only): the rules the edge, the
// menu command and the stored state all go through.
import { describe, expect, it } from "vitest";
import { RAIL_SNAP, SIDEBAR, STANDARD_SIZE, draggedTo, keyed, sameSize, shownWidth, sidebarWidth, type SidebarSize } from "@/lib/client/sidebar-size";

const full = (width: number | null = null): SidebarSize => ({ collapsed: false, width });
const rail = (width: number | null = null): SidebarSize => ({ collapsed: true, width });

describe("the sidebar's width", () => {
  it("is a whole number inside the limits, and the standard is stored as none", () => {
    expect(sidebarWidth(300)).toBe(300);
    expect(sidebarWidth(300.6)).toBe(301);
    expect(sidebarWidth(10)).toBe(SIDEBAR.min);
    expect(sidebarWidth(5000)).toBe(SIDEBAR.max);
    expect(sidebarWidth(SIDEBAR.standard)).toBeNull();
    for (const bad of [null, undefined, "300", NaN, Infinity, {}, []]) expect(sidebarWidth(bad), String(bad)).toBeNull();
  });

  it("on screen is its own, the standard, or the rail's", () => {
    expect(shownWidth(STANDARD_SIZE)).toBe(SIDEBAR.standard);
    expect(shownWidth(full(300))).toBe(300);
    expect(shownWidth(rail(300))).toBe(SIDEBAR.rail);
  });

  it("the rail has room for the Mac window's traffic lights (18 px in, 52 px wide)", () => {
    expect(SIDEBAR.rail).toBeGreaterThanOrEqual(18 + 52);
    expect(SIDEBAR.rail).toBeLessThan(RAIL_SNAP);
    expect(RAIL_SNAP).toBeLessThan(SIDEBAR.min);
    expect(SIDEBAR.min).toBeLessThan(SIDEBAR.standard);
    expect(SIDEBAR.standard).toBeLessThan(SIDEBAR.max);
  });
});

describe("dragging the edge", () => {
  it("follows the pointer between the least and the greatest width", () => {
    expect(draggedTo(full(), 300)).toEqual(full(300));
    expect(draggedTo(full(300), SIDEBAR.max + 200)).toEqual(full(SIDEBAR.max));
    expect(draggedTo(full(300), SIDEBAR.min - 10)).toEqual(full(SIDEBAR.min));
    expect(draggedTo(full(300), SIDEBAR.standard)).toEqual(full(null));
  });

  it("far to the left makes the rail and keeps the width for later", () => {
    expect(draggedTo(full(300), RAIL_SNAP - 1)).toEqual(rail(300));
    expect(draggedTo(full(300), 0)).toEqual(rail(300));
    expect(draggedTo(full(300), -40)).toEqual(rail(300));
    // Already the rail: the same object, so nothing is redrawn.
    const r = rail(300);
    expect(draggedTo(r, 20)).toBe(r);
  });

  it("out of the rail it is full again at the width it had, then follows the pointer", () => {
    expect(draggedTo(rail(300), RAIL_SNAP)).toEqual(full(300));
    expect(draggedTo(rail(300), SIDEBAR.min - 1)).toEqual(full(300));
    expect(draggedTo(rail(300), 350)).toEqual(full(350));
    expect(draggedTo(rail(), RAIL_SNAP + 5)).toEqual(full(null));
  });
});

describe("the keyboard on the edge", () => {
  it("moves it a step with the arrows", () => {
    expect(keyed(full(), "ArrowRight")).toEqual(full(SIDEBAR.standard + SIDEBAR.step));
    expect(keyed(full(), "ArrowLeft")).toEqual(full(SIDEBAR.standard - SIDEBAR.step));
    expect(keyed(full(SIDEBAR.max), "ArrowRight")).toEqual(full(SIDEBAR.max));
  });

  it("makes the rail with the left arrow at the least width, and opens it with the right arrow", () => {
    expect(keyed(full(SIDEBAR.min), "ArrowLeft")).toEqual(rail(SIDEBAR.min));
    expect(keyed(rail(SIDEBAR.min), "ArrowRight")).toEqual(full(SIDEBAR.min));
    const r = rail(300);
    expect(keyed(r, "ArrowLeft")).toBe(r);
  });

  it("goes to the limits with Home and End, and back to the standard with Enter", () => {
    expect(keyed(full(300), "Home")).toEqual(full(SIDEBAR.min));
    expect(keyed(rail(300), "End")).toEqual(full(SIDEBAR.max));
    expect(keyed(rail(300), "Enter")).toEqual(STANDARD_SIZE);
  });

  it("leaves every other key alone", () => {
    for (const key of ["a", "Tab", "Escape", " ", "ArrowUp", "ArrowDown"]) expect(keyed(full(), key), key).toBeNull();
  });

  it("every result is a size the store accepts", () => {
    let size = full();
    for (const key of ["ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowRight", "End", "ArrowRight", "Home", "ArrowLeft", "Enter"]) {
      size = keyed(size, key)!;
      expect(size.width === null || size.width === sidebarWidth(size.width), `${key}: ${size.width}`).toBe(true);
    }
    expect(sameSize(size, STANDARD_SIZE)).toBe(true);
  });
});
