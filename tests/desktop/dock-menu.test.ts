// DESIGN-PASS-2 §7.2: the Dock icon's menu.
import { describe, expect, it, vi } from "vitest";
import { dockMenuTemplate, type DockDeps } from "../../desktop/dock-menu";

function deps(over: Partial<DockDeps> = {}): DockDeps {
  return { tasksOnly: false, writes: true, quickAdd: vi.fn(), run: vi.fn(), sync: vi.fn(), ...over };
}

const rows = (d: DockDeps) => dockMenuTemplate(d).map((i) => (i.type === "separator" ? "―" : `${i.label}${i.enabled === false ? " (off)" : ""}`));

describe("the Dock menu", () => {
  it("has Quick Add, New Issue, the three pages and Sync Now", () => {
    expect(rows(deps())).toEqual(["Quick Add Task", "New Issue…", "―", "Today", "Inbox", "Triage", "―", "Sync Now"]);
  });

  it("New Issue needs the write gate open", () => {
    expect(rows(deps({ writes: false }))).toContain("New Issue… (off)");
  });

  it("tasks-only mode greys what needs GitHub", () => {
    expect(rows(deps({ tasksOnly: true }))).toEqual(["Quick Add Task", "New Issue… (off)", "―", "Today", "Inbox", "Triage (off)", "―", "Sync Now (off)"]);
  });

  it("each item runs the same command the menu bar runs", () => {
    const d = deps();
    const click = (label: string) => (dockMenuTemplate(d).find((i) => i.label === label)!.click as () => void)();
    click("Quick Add Task");
    expect(d.quickAdd).toHaveBeenCalledOnce();
    click("New Issue…");
    click("Today");
    click("Inbox");
    click("Triage");
    expect(vi.mocked(d.run).mock.calls).toEqual([["issue.new"], ["go", "today"], ["go", "inbox"], ["go", "triage"]]);
    click("Sync Now");
    expect(d.sync).toHaveBeenCalledOnce();
  });
});
