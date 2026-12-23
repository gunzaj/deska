// Sprint replay (SPEC §4.5): the numbers at the end of each day so far.
import { describe, expect, it } from "vitest";
import { replayDays, replayFrames, type ReplayInput } from "@/lib/client/sprint-replay";
import type { ClientIssue } from "@/lib/client/types";

const sprint = { startDate: "2026-10-02", endDate: "2026-10-30" }; // last day 29 Oct
const TODAY = "2026-10-06";

const issue = (n: number, over: Partial<ClientIssue> = {}): ClientIssue => ({ nodeId: `I_${n}`, number: n, title: `Issue ${n}`, state: "open", stateReason: null, statusId: null, closedAt: null, ...over }) as ClientIssue;
const closed = (n: number, at: string, over: Partial<ClientIssue> = {}) => issue(n, { state: "closed", stateReason: "completed", closedAt: at, ...over });
const frames = (over: Partial<ReplayInput>) => replayFrames({ rows: [], sprint, doneStatusIds: [], addedAt: new Map(), doneAt: new Map(), today: TODAY, tz: "UTC", ...over });

describe("replayDays", () => {
  it("runs from the start to yesterday, or to the last day of a sprint that has ended", () => {
    expect(replayDays(sprint, TODAY)).toEqual(["2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05"]);
    expect(replayDays(sprint, "2026-11-20").at(-1)).toBe("2026-10-29");
  });
  it("is empty on the first day and before it", () => {
    expect(replayDays(sprint, "2026-10-02")).toEqual([]);
    expect(replayDays(sprint, "2026-09-20")).toEqual([]);
  });
});

describe("replayFrames", () => {
  it("moves an issue from remaining to done on the day it closed", () => {
    const f = frames({ rows: [closed(1, "2026-10-04T15:00:00Z"), issue(2)] });
    expect(f.map((x) => [x.done, x.remaining, x.pct])).toEqual([[0, 2, 0], [0, 2, 0], [1, 1, 50], [1, 1, 50]]);
    expect(f[2]!.finishedToday.map((i) => i.number)).toEqual([1]);
    expect(f[3]!.finishedToday).toEqual([]);
  });

  it("leaves an added issue out until the day it was added", () => {
    const f = frames({ rows: [issue(1), issue(2)], addedAt: new Map([["I_2", "2026-10-04T09:00:00Z"]]) });
    expect(f.map((x) => [x.counted, x.added])).toEqual([[1, 0], [1, 0], [2, 1], [2, 1]]);
    expect(f[2]!.addedToday.map((i) => i.number)).toEqual([2]);
  });

  it("closed as not planned counts as remaining until then, and is in no percentage after", () => {
    const f = frames({ rows: [closed(1, "2026-10-03T10:00:00Z", { stateReason: "not_planned" }), issue(2)] });
    expect(f.map((x) => [x.remaining, x.notPlanned, x.counted])).toEqual([[2, 0, 2], [1, 1, 1], [1, 1, 1], [1, 1, 1]]);
    expect(f[1]!.finishedToday).toEqual([]);
  });

  it("uses the viewer's day, not UTC's", () => {
    const f = frames({ rows: [closed(1, "2026-10-03T23:30:00Z")], tz: "Europe/Prague" });
    expect(f.map((x) => x.done)).toEqual([0, 0, 1, 1]);
  });

  it("a Status that counts as done finishes the issue when it was set, before GitHub closed it", () => {
    const rows = [issue(1, { statusId: "s_qa" }), closed(2, "2026-10-05T10:00:00Z", { statusId: "s_qa" }), issue(3, { statusId: "s_qa" })];
    const f = frames({ rows, doneStatusIds: ["s_qa"], doneAt: new Map([["I_1", "2026-10-04T10:00:00Z"], ["I_2", "2026-10-03T10:00:00Z"]]) });
    // Issue 3 has no recorded change since the start: it was in that Status already.
    expect(f.map((x) => x.done)).toEqual([1, 2, 3, 3]);
  });

  it("an issue created during the sprint is in no numbers before it existed, and is not scope added", () => {
    const f = frames({ rows: [issue(1, { createdAt: "2026-09-01T10:00:00Z" }), issue(2, { createdAt: "2026-10-04T10:00:00Z" })] });
    expect(f.map((x) => [x.counted, x.added, x.createdToday.map((i) => i.number)])).toEqual([[1, 0, []], [1, 0, []], [2, 0, [2]], [2, 0, []]]);
    // Created and put into the sprint later: the recorded day counts, once.
    const later = frames({ rows: [issue(2, { createdAt: "2026-10-03T10:00:00Z" })], addedAt: new Map([["I_2", "2026-10-05T09:00:00Z"]]) });
    expect(later.map((x) => [x.counted, x.added, x.createdToday.length])).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0], [1, 1, 0]]);
  });

  it("closed before the sprint began is done from the first day; closed with no date, only today", () => {
    expect(frames({ rows: [closed(1, "2026-09-20T10:00:00Z")] })[0]!.done).toBe(1);
    expect(frames({ rows: [issue(1, { state: "closed" })] }).at(-1)!.done).toBe(0);
  });
});
