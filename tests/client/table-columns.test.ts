// DESIGN-PASS-2 §9: table columns can be resized, and a view keeps the widths.
import { describe, expect, it } from "vitest";
import { applyState, decodeState, encodeState, sameState, stateOf, type ExplorerState } from "@/lib/client/explorer";
import { COLUMN_STEP, clampWidth, columnWidth, handleStep, standardWidth, withColumnWidth } from "@/lib/client/table-columns";
import { listStateSchema } from "@/lib/views/list-prefs";
import { decodeView, encodeView } from "@/lib/views/share";
import { VIEW_LIMITS, viewSchema, type View } from "@/lib/views/view";

const { min, max } = VIEW_LIMITS.columnWidth;
const SHOWN = ["id", "title", "status", "labels", "dim:F_team"] as const;

describe("a column's width", () => {
  it("is the standard one until a view says otherwise", () => {
    expect(columnWidth("status", undefined)).toBe(standardWidth("status"));
    expect(columnWidth("status", { labels: 300 })).toBe(standardWidth("status"));
    expect(columnWidth("status", { status: 220 })).toBe(220);
    expect(columnWidth("dim:F_team", undefined)).toBe(standardWidth("dim:F_team"));
    expect(columnWidth("title", { title: 500 })).toBe(500);
  });

  it("stays inside the limits, even when a stored number does not", () => {
    expect(clampWidth(3)).toBe(min);
    expect(clampWidth(99999)).toBe(max);
    expect(clampWidth(120.6)).toBe(121);
    expect(columnWidth("status", { status: 5 })).toBe(min);
  });
});

describe("setting a width", () => {
  it("keeps only the columns that differ from the standard", () => {
    expect(withColumnWidth(undefined, "status", 220, SHOWN)).toEqual({ status: 220 });
    expect(withColumnWidth({ status: 220 }, "labels", 320, SHOWN)).toEqual({ status: 220, labels: 320 });
    // Dragged back to where it was: nothing to store.
    expect(withColumnWidth({ status: 220 }, "status", standardWidth("status"), SHOWN)).toBeUndefined();
    // A reset (double-click) is the same thing.
    expect(withColumnWidth({ status: 220, labels: 320 }, "status", null, SHOWN)).toEqual({ labels: 320 });
  });

  it("clamps what it stores and forgets columns the table no longer shows", () => {
    expect(withColumnWidth(undefined, "title", 5000, SHOWN)).toEqual({ title: max });
    expect(withColumnWidth({ milestone: 300, status: 220 }, "labels", 320, SHOWN)).toEqual({ status: 220, labels: 320 });
  });

  it("everything it returns is a width the view schema takes", () => {
    const widths = withColumnWidth(withColumnWidth(undefined, "id", 1, SHOWN), "dim:F_team", 1e6, SHOWN);
    expect(widths).toEqual({ id: min, "dim:F_team": max });
    expect(listStateSchema.safeParse({ layout: "table", filters: [], sort: [], columnWidths: widths }).success).toBe(true);
  });
});

describe("the handle's keys", () => {
  it("step with the arrows, jump with Home and End, and leave other keys alone", () => {
    expect(handleStep("ArrowRight", 150)).toBe(150 + COLUMN_STEP);
    expect(handleStep("ArrowLeft", 150)).toBe(150 - COLUMN_STEP);
    expect(handleStep("ArrowLeft", min + 2)).toBe(min);
    expect(handleStep("ArrowRight", max - 2)).toBe(max);
    expect(handleStep("Home", 150)).toBe(min);
    expect(handleStep("End", 150)).toBe(max);
    expect(handleStep("j", 150)).toBeNull();
    expect(handleStep("ArrowDown", 150)).toBeNull();
  });
});

describe("a view keeps its widths", () => {
  const view: View = { id: "v1", name: "Wide", layout: "table", filters: [], sort: [], columns: ["id", "status"], columnWidths: { status: 220, title: 480 } };

  it("in the state, the URL, a saved view and a shared one", () => {
    const state = stateOf(view);
    expect(state.columnWidths).toEqual({ status: 220, title: 480 });
    expect(decodeState(encodeState(state))).toEqual(state);
    expect(applyState({ ...view, columnWidths: undefined }, state).columnWidths).toEqual({ status: 220, title: 480 });
    const shared = decodeView(encodeView(view));
    expect(shared.ok && shared.view.columnWidths).toEqual({ status: 220, title: 480 });
  });

  it("a resize makes the view modified, whatever order the columns were dragged in; a reset makes it saved again", () => {
    const saved = stateOf({ ...view, columnWidths: undefined });
    const resized: ExplorerState = { ...saved, columnWidths: { status: 220, title: 480 } };
    expect(sameState(saved, resized)).toBe(false);
    expect(sameState(resized, { ...saved, columnWidths: { title: 480, status: 220 } })).toBe(true);
    expect(sameState(saved, { ...saved, columnWidths: undefined })).toBe(true);
    expect(sameState(saved, stateOf({ ...view, columnWidths: {} }))).toBe(true);
    // Saving a view whose widths were reset clears them, rather than keeping the old ones.
    expect(applyState(view, saved).columnWidths).toBeUndefined();
  });

  it("and the schema refuses widths that are not widths", () => {
    const base = { id: "v", name: "n", layout: "table", filters: [], sort: [] };
    expect(viewSchema.safeParse({ ...base, columnWidths: { status: 220 } }).success).toBe(true);
    for (const bad of [{ status: min - 1 }, { status: max + 1 }, { status: 120.5 }, { status: "wide" }, { ["x".repeat(VIEW_LIMITS.id + 5)]: 100 }, Object.fromEntries(Array.from({ length: VIEW_LIMITS.columns + 3 }, (_, i) => [`c${i}`, 100]))]) {
      expect(viewSchema.safeParse({ ...base, columnWidths: bad }).success).toBe(false);
    }
  });
});
