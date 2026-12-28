// The Break Down dialog's rows (SPEC §4.8).
import { describe, expect, it } from "vitest";
import { MAX_ROWS, newRow, pasteRows, readyRows, rowsProblem, titlesFrom, withSuggestions } from "@/lib/client/breakdown";
import { issueBody, issueTitle } from "@/lib/issue-text";

const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

describe("a pasted list", () => {
  it("is one title per line, without bullets, numbers and checkboxes", () => {
    expect(titlesFrom("- Add a field\r\n* [ ] Show an error\n\n  2) Save it\n1. [x] Load it\n• Test it\nPlain")).toEqual(["Add a field", "Show an error", "Save it", "Load it", "Test it", "Plain"]);
    // Not a list marker: part of the title.
    expect(titlesFrom("2 factors\n-5 degrees\n3.5 mm jack")).toEqual(["2 factors", "-5 degrees", "3.5 mm jack"]);
  });

  it("takes the place of an empty row, goes after a filled one, and stops at the limit", () => {
    const [a, b, c] = [newRow({ title: "A" }), newRow(), newRow({ title: "C" })];
    expect(titles(pasteRows([a, b, c], b.id, ["x", "y"]).rows)).toEqual(["A", "x", "y", "C"]);
    expect(titles(pasteRows([a, b, c], a.id, ["x", "y"]).rows)).toEqual(["A", "x", "y", "", "C"]);
    expect(pasteRows([b], b.id, Array.from({ length: 50 }, (_, i) => `t${i}`)).rows).toHaveLength(MAX_ROWS);
  });

  it("too long to fit, never pushes out a ticket already there, and says how many lines are left out", () => {
    const [a, b, c] = [newRow({ title: "A" }), newRow(), newRow({ title: "C", body: "Written by hand" })];
    const long = Array.from({ length: 50 }, (_, i) => `t${i}`);
    const { rows, left } = pasteRows([a, b, c], b.id, long);
    expect(rows).toHaveLength(MAX_ROWS);
    expect([rows[0], rows.at(-1)]).toEqual([a, c]);
    expect(left).toBe(50 - (MAX_ROWS - 2));
    expect(pasteRows([a, b, c], b.id, ["x"]).left).toBe(0);
  });
});

describe("suggested tickets", () => {
  it("come after what the user wrote, and replace only the last suggestion's untouched rows", () => {
    const rows = [newRow({ title: "Mine" }), newRow(), newRow({ title: "Old idea", suggested: true })];
    const next = withSuggestions(rows, [{ title: "mine ", description: "again" }, { title: "New idea", description: " Goal. " }]);
    expect(next.map((r) => [r.title, r.body, r.suggested])).toEqual([["Mine", "", false], ["New idea", "Goal.", true]]);
    // Nothing suggested, nothing written: there is still a row to type in.
    expect(withSuggestions([newRow()], [])).toHaveLength(1);
  });
});

describe("what can be created", () => {
  it("only rows with a title; two of one name or a description alone are refused", () => {
    expect(titles(readyRows([newRow({ title: " " }), newRow({ title: "A" })]))).toEqual(["A"]);
    expect(rowsProblem([newRow({ title: "A" }), newRow(), newRow({ title: "B" })])).toBeNull();
    expect(rowsProblem([newRow({ title: "Same" }), newRow({ title: " same" })])).toMatch(/Two tickets/);
    expect(rowsProblem([newRow({ body: "Goal" })])).toMatch(/needs a title/);
  });
});

describe("issue text", () => {
  it("compares descriptions without line endings and outer blank lines, and keeps indentation", () => {
    expect(issueBody("\r\n \r\n    code\r\nb\r\n\r\n")).toBe("    code\nb");
    expect(issueBody(null)).toBe("");
    expect(issueTitle(" a\n b  c ")).toBe("a b c");
  });
});
