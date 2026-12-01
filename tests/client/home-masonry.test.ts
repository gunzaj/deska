import { describe, expect, it } from "vitest";
import { rowSpan } from "../../components/pages/home-masonry";

// Home's masonry sizes each panel's grid rows to its real height (HOME-SPEC
// §3): the span is the height plus the gap below, so the next panel starts one
// gap lower and no row is left taller than its panel.
describe("home masonry row span", () => {
  it("spans the panel's height plus the gap", () => {
    expect(rowSpan(0)).toBe(16);
    expect(rowSpan(100)).toBe(116);
    // Fractional heights round up, so the panel is never clipped.
    expect(rowSpan(100.2)).toBe(117);
  });

  it("takes the gap as an argument, so the grid and the span cannot disagree", () => {
    expect(rowSpan(100, 0)).toBe(100);
    expect(rowSpan(100, 8)).toBe(108);
  });
});
