// The New Issue form starts in the To do Status and the viewer's "My default" team (§5 W3).
import { describe, expect, it } from "vitest";
import { createDefaults, defaultStatus } from "@/lib/client/create-defaults";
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
});
