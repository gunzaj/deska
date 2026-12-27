// The New Issue form starts in the To do Status and the viewer's "My default" team (§5 W3).
import { describe, expect, it } from "vitest";
import { createDefaults, defaultStatus, subIssueDefaults } from "@/lib/client/create-defaults";
import type { ClientDimension } from "@/lib/client/types";

const opt = (id: string, name: string) => ({ id, name });
const squad: ClientDimension = { id: "F_squad", key: "dim:F_squad", name: "Squad", missing: false, options: [{ id: "t1", name: "Core", color: "", position: 0 }] };

describe("New Issue defaults", () => {
  it("picks the To do option however it is written", () => {
    for (const name of ["To do", "Todo", "📋 To do", "TO-DO", "to_do"]) {
      expect(defaultStatus([opt("b", "Backlog"), opt("t", name), opt("d", "Done")])).toBe("t");
    }
  });

  it("falls back to the first option, and to none without options", () => {
    expect(defaultStatus([opt("b", "Backlog"), opt("d", "Done")])).toBe("b");
    expect(defaultStatus([])).toBeNull();
    expect(defaultStatus([opt("x", "Todo list review"), opt("t", "Todo")])).toBe("t");
  });

  it("sets Status only when it is mapped, and the default team when there is one", () => {
    const status = [opt("t", "📋 To do"), opt("d", "Done")];
    expect(createDefaults({ mapping: { status: "F_status" }, fields: { status } }, { dimension: squad, optionId: "t1" })).toEqual({ status: "t", "dim:F_squad": "t1" });
    expect(createDefaults({ mapping: {}, fields: { status } }, null)).toEqual({});
    expect(createDefaults({ mapping: { status: "F_status" }, fields: { status } }, { dimension: { ...squad, missing: true }, optionId: "t1" })).toEqual({ status: "t" });
  });

  it("a sub-issue takes its parent's dimensions and milestone, over the default team", () => {
    const status = [{ id: "t", name: "To do", color: "", position: 0 }];
    const two = { ...squad, options: [...squad.options, { id: "t2", name: "Apps", color: "", position: 1 }] };
    const meta = { mapping: { status: { id: "F_status", name: "Status", missing: false }, priority: null, sprint: null, missing: [], doneStatusIds: [] }, fields: { status, priority: [] }, dimensions: [two], milestones: [{ id: "M_1", title: "One", state: "open", dueOn: null }] };
    const team = { dimension: two, optionId: "t1" };
    expect(subIssueDefaults(meta, { dims: { F_squad: { id: "t2", name: "Apps", rank: 1 } }, milestoneId: "M_1" }, team)).toEqual({ fields: { status: "t", "dim:F_squad": "t2" }, milestoneId: "M_1" });
    // What the project no longer offers is left out.
    expect(subIssueDefaults(meta, { dims: { F_squad: { id: "gone", name: null, rank: 9 } }, milestoneId: "M_gone" }, team)).toEqual({ fields: { status: "t", "dim:F_squad": "t1" }, milestoneId: "" });
  });
});
