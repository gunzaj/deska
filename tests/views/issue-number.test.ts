import { describe, expect, it } from "vitest";
import { parseIssueNumber } from "@/lib/views/issue-number";

describe("parseIssueNumber", () => {
  it("reads #12, 12 and #012 as the same issue", () => {
    expect(parseIssueNumber("#12")).toBe(12);
    expect(parseIssueNumber("12")).toBe(12);
    expect(parseIssueNumber(" #012 ")).toBe(12);
  });

  it("refuses what is not an issue number, the same way the server does", () => {
    for (const raw of ["", "#", "#0", "0", "0x10", "1e3", "-7", "1.5", "#12a", "1234567890"]) {
      expect(parseIssueNumber(raw), raw).toBeNull();
    }
    expect(parseIssueNumber(null)).toBeNull();
    expect(parseIssueNumber(undefined)).toBeNull();
  });
});
