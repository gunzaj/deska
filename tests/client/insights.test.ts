import { describe, expect, it } from "vitest";
import { buildClientData } from "@/lib/client/build";
import { runExplorer } from "@/lib/client/explorer";
import { hydrate } from "@/lib/client/hydrate";
import { axisMax, barPointLabel, barsSummary, chartStep, flowPointLabel, flowSummary, flowWeeks, insightStats, parseScope, scopeFilters, scopeParam, scopedIssues, weekStart } from "@/lib/client/insights";
import { demoSnapshot } from "@/lib/demo/generate";
import { withDefaultScope, withoutDefaultScope } from "@/lib/client/team-scope";
import { importFull } from "@/lib/sync/import";
import { MemoryStore } from "@/lib/sync/store-memory";
import type { Filter, View } from "@/lib/views/view";

const NOW = new Date("2026-10-12T10:00:00Z");

async function demo() {
  const store = new MemoryStore();
  await importFull(demoSnapshot(), store);
  return hydrate(buildClientData(store, { viewer: "alice", writeMode: false, demo: true, now: NOW }));
}

describe("scoped Insights (F4)", () => {
  it("parses and prints the scope from the URL", () => {
    expect(parseScope(null)).toEqual({ kind: "all" });
    expect(parseScope("nonsense")).toEqual({ kind: "all" });
    expect(parseScope("dim:F1:abc")).toEqual({ kind: "dim", field: "F1", id: "abc" });
    expect(scopeParam(parseScope("dim:F1:abc"))).toBe("dim:F1:abc");
    expect(parseScope("team:abc")).toEqual({ kind: "all" });
    expect(scopeParam(parseScope("release:r:1"))).toBe("release:r:1");
    expect(scopeParam({ kind: "all" })).toBeNull();
  });

  it("scoped counts match the explorer filtered the same way (dimension, Release, saved view)", async () => {
    const data = await demo();
    const { meta, issues } = data;
    const team = meta.dimensions[0]!;
    const triageBase: Filter[] = [{ field: "state", op: "in", values: ["open"] }, { field: "any", filters: [{ field: "priority", op: "empty" }, { field: team.key, op: "empty" }] }];
    const view = { id: "v1", filters: [{ field: "state", op: "in", values: ["open"] }, { field: "priority", op: "in", values: [meta.fields.priority.at(-1)!.id] }] } as Pick<View, "id" | "filters">;
    const scopes = [
      { scope: { kind: "dim" as const, field: team.id, id: team.options[0]!.id }, filters: [{ field: team.key, op: "in", values: [team.options[0]!.id] }] as Filter[] },
      { scope: { kind: "release" as const, id: meta.currentReleaseId! }, filters: [{ field: "release", op: "in", values: [meta.currentReleaseId!] }] as Filter[] },
      { scope: { kind: "view" as const, id: "v1" }, filters: view.filters },
    ];
    for (const { scope, filters } of scopes) {
      const scoped = scopedIssues(issues, scope, [view], meta);
      const viaExplorer = runExplorer(issues, filters, [], meta);
      expect(scoped.map((i) => i.number).sort()).toEqual(viaExplorer.map((i) => i.number).sort());
      expect(scoped.length).toBeGreaterThan(0);
      const stats = insightStats(scoped, meta, triageBase);
      expect(stats.open.length).toBe(viaExplorer.filter((i) => i.state === "open").length);
      expect(stats.triage).toBe(runExplorer(issues, [...filters, ...triageBase], [], meta).length);
    }
    // The whole repo is everything.
    expect(scopedIssues(issues, { kind: "all" }, [], meta)).toBe(issues);
  });

  it("a number opens the issues it counts when a default team is set and the scope is wider than it", async () => {
    const { meta, issues } = await demo();
    const team = meta.dimensions[0]!;
    const mine = { dimension: team, optionId: team.options[0]!.id };
    const release: Filter[] = [{ field: "release", op: "in", values: [meta.currentReleaseId!] }];
    // What /issues runs for a link: the default comes on top unless the link says something about the team.
    const opened = (filters: Filter[]) => runExplorer(issues, withDefaultScope(filters, [], mine), [], meta).length;
    const counted = runExplorer(issues, release, [], meta).length;
    expect(opened(release)).toBeLessThan(counted);
    expect(opened(withoutDefaultScope(release, mine))).toBe(counted);
    // A link that names a team already, and a viewer without a default, are left alone.
    const named: Filter[] = [{ field: team.key, op: "in", values: [team.options[1]!.id] }];
    expect(withoutDefaultScope(named, mine)).toEqual(named);
    expect(withoutDefaultScope(release, null)).toEqual(release);
  });

  it("a saved view that is gone is not a scope", () => {
    expect(scopeFilters({ kind: "view", id: "x" }, [])).toBeNull();
  });
});

describe("the age histogram", () => {
  it("counts an issue made after the end of the viewer's date (evening, west of UTC) in the newest bucket", async () => {
    const data = await demo();
    const { meta } = data;
    const open = data.issues.filter((i) => i.state === "open");
    // Two hours past `today T23:59:59Z`: a negative age used to fall out of every bucket.
    const late = new Date(Date.parse(`${meta.today}T23:59:59Z`) + 2 * 3600_000).toISOString();
    const issues = [...open, { ...open[0]!, nodeId: "I_late", number: 99_999, createdAt: late, updatedAt: late }];
    const stats = insightStats(issues, meta, []);
    expect(stats.ages.reduce((n, b) => n + b.n, 0)).toBe(stats.open.length);
  });
});

// DESIGN-PASS-2 §9: a chart has a one-line summary, a label per point and arrow keys between points.
describe("charts in words", () => {
  const issue = (createdAt: string, closedAt: string | null = null) => ({ createdAt, closedAt });

  it("counts opened and closed per week, Monday to Sunday, for the weeks that end with today's", () => {
    // 2026-11-11 is a Wednesday: its week starts on Monday 9 Nov.
    const weeks = flowWeeks([issue("2026-11-09T00:00:00Z"), issue("2026-11-15T23:59:00Z", "2026-11-15T23:59:30Z"), issue("2026-11-08T23:00:00Z", "2026-11-10T10:00:00Z"), issue("2020-01-01T00:00:00Z")], "2026-11-11", 3);
    expect(weeks.map((w) => new Date(w.start).toISOString().slice(0, 10))).toEqual(["2026-10-26", "2026-11-02", "2026-11-09"]);
    expect(weeks.map((w) => [w.created, w.closed])).toEqual([[0, 0], [1, 0], [2, 2]]);
    expect(weekStart(Date.parse("2026-11-15T23:59:00Z"))).toBe(Date.parse("2026-11-09T00:00:00Z"));
  });

  it("says the flow chart in one sentence: totals, the backlog's direction, the busiest week", () => {
    const weeks = [
      { start: Date.parse("2026-10-26T00:00:00Z"), created: 2, closed: 1 },
      { start: Date.parse("2026-11-02T00:00:00Z"), created: 5, closed: 3 },
      { start: Date.parse("2026-11-09T00:00:00Z"), created: 1, closed: 0 },
    ];
    expect(flowSummary(weeks)).toBe("8 opened and 4 closed in the last 3 weeks: the backlog grew by 4. Busiest week: 2 Nov (5 opened, 3 closed).");
    expect(flowSummary(weeks.map((w) => ({ ...w, created: w.closed, closed: w.created })))).toContain("the backlog shrank by 4");
    expect(flowSummary(weeks.map((w) => ({ ...w, closed: w.created })))).toContain("the backlog stayed level");
    expect(flowSummary(weeks.map((w) => ({ ...w, created: 0, closed: 0 })))).toBe("Nothing was opened or closed in the last 3 weeks.");
    expect(flowPointLabel(weeks[1]!)).toBe("Week of 2 Nov: 5 opened, 3 closed");
  });

  it("says a bar chart in one sentence: the largest group, its share, and the next", () => {
    const bars = [
      { label: "P2 Medium", n: 3 },
      { label: "P1 High", n: 12 },
      { label: "P3 Low", n: 0 },
    ];
    expect(barsSummary(bars, 40)).toBe("Most: P1 High, 12 of 40 (30%). Then P2 Medium, 3.");
    expect(barsSummary([{ label: "Bug", n: 4 }], 4)).toBe("All 4 in Bug.");
    // One bar is not everything: a label chart has no bar for issues without a label.
    expect(barsSummary([{ label: "bug", n: 3 }], 40)).toBe("3 of 40 (8%) in bug.");
    expect(barsSummary([{ label: "A", n: 2 }, { label: "B", n: 2 }], 4)).toBe("Most, level with the next: A, 2 of 4 (50%). Then B, 2.");
    expect(barsSummary([], 0)).toBe("Nothing to count here.");
    expect(barsSummary([{ label: "A", n: 0 }], 0)).toBe("Nothing to count here.");
    expect(barPointLabel({ label: "P1 High", n: 12 }, 40)).toBe("P1 High: 12 issues, 30% of open");
    expect(barPointLabel({ label: "Bug", n: 1 }, 3)).toBe("Bug: 1 issue, 33% of open");
  });

  it("has an axis whose middle line is a whole number of issues", () => {
    for (let max = 1; max <= 60; max++) {
      expect(axisMax(max)).toBeGreaterThanOrEqual(max);
      expect(axisMax(max) % 2).toBe(0);
    }
  });

  it("moves between points with the arrow keys, and stops at the ends", () => {
    expect(chartStep("ArrowRight", 0, 12)).toBe(1);
    expect(chartStep("ArrowDown", 0, 12)).toBe(1);
    expect(chartStep("ArrowLeft", 5, 12)).toBe(4);
    expect(chartStep("ArrowUp", 5, 12)).toBe(4);
    expect(chartStep("ArrowLeft", 0, 12)).toBe(0);
    expect(chartStep("ArrowRight", 11, 12)).toBe(11);
    expect(chartStep("Home", 7, 12)).toBe(0);
    expect(chartStep("End", 7, 12)).toBe(11);
    // Focus is not on a point yet: the first arrow lands on one.
    expect(chartStep("ArrowDown", -1, 4)).toBe(0);
    expect(chartStep("Enter", 3, 12)).toBeNull();
    expect(chartStep("ArrowRight", 0, 0)).toBeNull();
  });
});
