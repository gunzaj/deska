"use client";

import { useLayoutEffect, useRef } from "react";

/** The space between panels, as in the grid's column gap (px). */
const GAP = 16;
const WIDE = "(min-width: 900px)";

/**
 * How many 1 px grid rows a panel needs: its height, plus the gap below it so
 * the next panel in the column starts one gap lower (the last row's gap is
 * taken back with a negative margin).
 */
export function rowSpan(innerHeight: number, gap = GAP): number {
  return Math.ceil(innerHeight) + gap;
}

/**
 * Pack Home's panels by their real height. A plain grid makes every row as tall
 * as its tallest panel, so a short panel beside a tall one leaves a hole under
 * it. Here the grid's rows are 1 px and each panel spans as many as its content
 * is tall; with dense placement the next panel moves up into the free space
 * beside a taller neighbour. A panel that grows or shrinks (a tab, a loaded
 * calendar) is measured again.
 *
 * Each grid item must wrap its content in one child element: that child is
 * measured, since the item itself is as tall as the rows it spans. Below 900 px
 * the grid is one column and the styles are taken off. `key` changes when the
 * set of panels does, so new ones are observed.
 */
export function useMasonry<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid || typeof ResizeObserver === "undefined") return;
    const mq = window.matchMedia(WIDE);
    const items = [...grid.children] as HTMLElement[];
    const layout = () => {
      const on = mq.matches;
      grid.style.gridAutoRows = on ? "1px" : "";
      grid.style.rowGap = on ? "0px" : "";
      // Every span includes the gap below its panel; the last row's is taken back.
      grid.style.marginBottom = on ? `-${GAP}px` : "";
      // Batch initial measurements before writing any spans to avoid forcing
      // a new grid layout between each pair of panels.
      const spans = items.map(({ firstElementChild: inner }) => on && inner ? `span ${rowSpan(inner.getBoundingClientRect().height)}` : "");
      items.forEach((el, i) => { el.style.gridRowEnd = spans[i]!; });
    };
    const observer = new ResizeObserver((entries) => {
      if (!mq.matches) return;
      // A tab change normally affects only one panel. The observer already
      // measured it; don't read every panel's bounding box again.
      for (const entry of entries) {
        const item = entry.target.parentElement;
        if (item?.parentElement !== grid) continue;
        const height = entry.borderBoxSize[0]?.blockSize ?? entry.target.getBoundingClientRect().height;
        item.style.gridRowEnd = `span ${rowSpan(height)}`;
      }
    });
    for (const el of items) if (el.firstElementChild) observer.observe(el.firstElementChild, { box: "border-box" });
    mq.addEventListener("change", layout);
    layout();
    return () => {
      observer.disconnect();
      mq.removeEventListener("change", layout);
      // Every style the layout set goes, so a one-column grid has no leftovers.
      grid.style.gridAutoRows = "";
      grid.style.rowGap = "";
      grid.style.marginBottom = "";
      for (const el of items) el.style.gridRowEnd = "";
    };
  }, [key]);
  return ref;
}
