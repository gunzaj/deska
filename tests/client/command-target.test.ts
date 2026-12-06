import { describe, expect, it } from "vitest";
import { isSelection, issueTargets, listTarget, setListTarget, subscribeListTarget } from "@/lib/client/command-target";
import type { ClientIssue } from "@/lib/client/types";

const issue = (number: number) => ({ number, nodeId: `I_${number}` }) as ClientIssue;

describe("what a command acts on (DESIGN-PASS-2 §5.2)", () => {
  it("nothing focused, nothing open: nothing", () => {
    expect(issueTargets(null, null)).toEqual([]);
    expect(issueTargets({ focused: null, selected: [] }, null)).toEqual([]);
  });

  it("the focused row when nothing else is chosen", () => {
    expect(issueTargets({ focused: issue(1), selected: [] }, null)).toEqual([issue(1)]);
  });

  it("the open issue comes before the focused row: the pointer crosses rows on its way to the menu bar", () => {
    expect(issueTargets({ focused: issue(1), selected: [] }, issue(2))).toEqual([issue(2)]);
    expect(issueTargets(null, issue(2))).toEqual([issue(2)]);
  });

  it("ticked rows come first, all of them", () => {
    const list = { focused: issue(1), selected: [issue(3), issue(4)] };
    expect(issueTargets(list, issue(2))).toEqual([issue(3), issue(4)]);
    expect(isSelection(list)).toBe(true);
    expect(isSelection({ focused: issue(1), selected: [] })).toBe(false);
    expect(isSelection(null)).toBe(false);
  });

  it("the list on screen is one shared value, and listeners hear each change once", () => {
    let heard = 0;
    const off = subscribeListTarget(() => heard++);
    const list = { focused: issue(1), selected: [] };
    setListTarget(list);
    setListTarget(list);
    expect(listTarget()).toBe(list);
    expect(heard).toBe(1);
    setListTarget(null);
    expect(listTarget()).toBeNull();
    expect(heard).toBe(2);
    off();
    setListTarget(list);
    expect(heard).toBe(2);
    setListTarget(null);
  });
});
