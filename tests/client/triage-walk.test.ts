// The end of a triage walk (SPEC §4.3): what became of each issue on the way.
import { describe, expect, it } from "vitest";
import type { ClientDimension, ClientIssue } from "@/lib/client/types";
import { walkSummary } from "@/lib/client/triage-walk";

const TODAY = "2026-10-12";
const TEAM = { id: "f_team", key: "dim:f_team", name: "Team", options: [], missing: false } as ClientDimension;
const meta = { dimensions: [TEAM], today: TODAY };

const issue = (n: number, over: Partial<ClientIssue> = {}): ClientIssue =>
  ({
    nodeId: `I_${n}`, number: n, title: `Issue ${n}`, state: "open", stateReason: null, priorityId: null, priorityName: null, dims: {}, releaseId: null, releaseName: null,
    assignees: [], statusId: null, statusName: null, typeId: null, typeName: null, milestoneId: null, milestoneName: null, labelIds: [], ...over,
  }) as ClientIssue;

const run = (before: ClientIssue[], after: (ClientIssue | undefined)[], snoozes: [string, string][] = [], snoozedBefore: [string, string][] = []) =>
  walkSummary({ before, now: (id) => after.find((i) => i?.nodeId === id), snoozedBefore: new Map(snoozedBefore), snoozes: new Map(snoozes), meta });

describe("walkSummary", () => {
  it("names what changed, in the order the issues were walked", () => {
    const before = [issue(1), issue(2), issue(3), issue(4)];
    const after = [
      issue(1, { priorityId: "p1", priorityName: "🔥 High", assignees: ["alice"] }),
      issue(2, { dims: { f_team: { id: "o1", name: "Core", rank: 0 } } as ClientIssue["dims"] }),
      issue(3),
      issue(4),
    ];
    const s = run(before, after, [["I_3", "2026-10-15"]]);
    expect(s.rows.map((r) => r.issue.number)).toEqual([1, 2, 3, 4]);
    expect(s.rows.map((r) => r.changes)).toEqual([["High", "Assigned to alice"], ["Core"], ["Snoozed until 15 Oct"], []]);
    expect(s.groups.map((g) => [g.label, g.count])).toEqual([["Priority", 1], ["Team", 1], ["Assignee", 1], ["Snoozed", 1], ["Not changed", 1]]);
    expect([s.handled, s.left]).toEqual([3, 1]);
  });

  it("an edit that was undone is no change", () => {
    const before = [issue(1, { priorityId: "p2" })];
    expect(run(before, [issue(1, { priorityId: "p2" })]).rows[0]).toMatchObject({ groups: ["left"], changes: [] });
  });

  it("a snooze from before the walk is not this walk's, and one that has run out is none", () => {
    expect(run([issue(1)], [issue(1)], [["I_1", "2026-10-15"]], [["I_1", "2026-10-15"]]).left).toBe(1);
    expect(run([issue(1)], [issue(1)], [["I_1", TODAY]]).left).toBe(1);
  });

  it("closing counts as closed, also when the issue has left the cache", () => {
    const s = run([issue(1), issue(2)], [issue(1, { state: "closed" })]);
    expect(s.groups).toEqual([{ id: "closed", label: "Closed", count: 2 }]);
    expect(s.left).toBe(0);
  });

  it("clearing a value is a change too, and other fields share one group", () => {
    const s = run([issue(1, { priorityId: "p1", releaseId: "r1", releaseName: "Sprint 23" })], [issue(1, { labelIds: ["l1"], statusId: "s1", statusName: "To do" })]);
    expect(s.rows[0]!.changes).toEqual(["No priority", "No Release", "To do", "Labels changed"]);
    expect(s.groups.map((g) => g.id)).toEqual(["priority", "release", "other"]);
  });
});
