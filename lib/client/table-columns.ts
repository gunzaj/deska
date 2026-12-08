import { isDimKey } from "../sync/field-map";
import { VIEW_LIMITS } from "../views/view";
import type { DisplayProp } from "./explorer";

/**
 * Table column widths (DESIGN-PASS-2 §9). A column has a standard width; a
 * view stores only the ones someone dragged, by column key, so a new column
 * and an old view both keep working. Stored with the rest of the view's state.
 */
export type TableColumn = DisplayProp | "title";
export type ColumnWidths = Record<string, number>;

const STANDARD: Record<Exclude<TableColumn, `dim:${string}`>, number> = {
  id: 76, title: 360, status: 150, priority: 110, release: 96, type: 96, labels: 200,
  parent: 190, subissues: 120, milestone: 110, assignee: 150, created: 84, updated: 84,
};
/** Dimension columns (`dim:<fieldId>`) are as wide as a team column was. */
const DIMENSION = 170;

/** One arrow-key press on a column's handle. */
export const COLUMN_STEP = 16;

export const standardWidth = (key: TableColumn): number => (isDimKey(key) ? DIMENSION : STANDARD[key]);

export function clampWidth(px: number): number {
  const { min, max } = VIEW_LIMITS.columnWidth;
  return Math.min(max, Math.max(min, Math.round(px)));
}

/** The width a column is drawn at: the view's, or the standard one. */
export function columnWidth(key: TableColumn, widths: ColumnWidths | undefined): number {
  const own = widths?.[key];
  return typeof own === "number" ? clampWidth(own) : standardWidth(key);
}

/**
 * The view's widths after one column is set. A column back at its standard
 * width is dropped, as is a column the table no longer shows, and no widths at
 * all is `undefined`: a view nobody resized stays the view it was.
 */
export function withColumnWidth(widths: ColumnWidths | undefined, key: TableColumn, px: number | null, shown: readonly TableColumn[]): ColumnWidths | undefined {
  const next: ColumnWidths = {};
  for (const col of shown) {
    const want = col === key ? px : (widths?.[col] ?? null);
    if (want == null) continue;
    const w = clampWidth(want);
    if (w !== standardWidth(col)) next[col] = w;
  }
  return Object.keys(next).length ? next : undefined;
}

/** What a handle says to a screen reader, and what the keys do to it. */
export function handleStep(key: string, width: number): number | null {
  if (key === "ArrowLeft") return clampWidth(width - COLUMN_STEP);
  if (key === "ArrowRight") return clampWidth(width + COLUMN_STEP);
  if (key === "Home") return VIEW_LIMITS.columnWidth.min;
  if (key === "End") return VIEW_LIMITS.columnWidth.max;
  return null;
}
