// DESIGN-PASS-2 §7.1: the Quick Add panel.
import { describe, expect, it } from "vitest";
import { centreOn, DRAFT_KEEP_MS, keepsDraft, QUICK_ADD_MAX_HEIGHT, QUICK_ADD_SIZE, quickAddOptions } from "../../desktop/quick-add-panel";

describe("quickAddOptions", () => {
  it("is a panel on macOS: it takes the keyboard without bringing Deska forward", () => {
    const o = quickAddOptions("darwin");
    expect(o.type).toBe("panel");
    expect(o.frame).toBe(false);
    expect(o.show).toBe(false);
    expect(o.resizable).toBe(false);
    expect(o.fullscreenable).toBe(false);
    expect(o).toMatchObject(QUICK_ADD_SIZE);
    expect(o.title).toBe("Quick Add");
  });

  it("is a small always-on-top window elsewhere", () => {
    const o = quickAddOptions("linux");
    expect(o.type).toBeUndefined();
    expect(o.alwaysOnTop).toBe(true);
  });
});

describe("centreOn", () => {
  it("centres on the display it is given, with room to grow", () => {
    // A second display to the right of the first.
    const at = centreOn({ x: 1920, y: 25, width: 1440, height: 875 });
    expect(at.x).toBe(1920 + (1440 - QUICK_ADD_SIZE.width) / 2);
    expect(at.y).toBe(Math.round(25 + (875 - QUICK_ADD_MAX_HEIGHT) / 2));
    // At its tallest it is still on the display.
    expect(at.y + QUICK_ADD_MAX_HEIGHT).toBeLessThanOrEqual(25 + 875);
  });

  it("stays on a display smaller than the panel", () => {
    expect(centreOn({ x: 0, y: 0, width: 500, height: 300 })).toEqual({ x: 0, y: 0 });
  });
});

describe("keepsDraft", () => {
  it("keeps half-typed text for ten minutes after the panel hides", () => {
    expect(DRAFT_KEEP_MS).toBe(600_000);
    expect(keepsDraft(null, 5_000)).toBe(true);
    expect(keepsDraft(1_000, 1_000 + DRAFT_KEEP_MS)).toBe(true);
    expect(keepsDraft(1_000, 1_001 + DRAFT_KEEP_MS)).toBe(false);
  });
});
