// DESIGN-PASS-2 §7.3: the optional menu bar icon and its menu.
import { describe, expect, it, vi } from "vitest";
import { parseTodaySummary, syncedLabel, TRAY_TASKS, trayGlyph, trayMenuTemplate, trayTitle, type TrayDeps } from "../../desktop/tray";

const NOW = Date.parse("2026-03-10T12:00:00Z");

function deps(over: Partial<TrayDeps> = {}): TrayDeps {
  return {
    summary: { tasks: [], syncedAt: null },
    now: NOW,
    tasksOnly: false,
    quickAdd: vi.fn(),
    complete: vi.fn(),
    open: vi.fn(),
    sync: vi.fn(),
    settings: vi.fn(),
    quit: vi.fn(),
    ...over,
  };
}

const labels = (d: TrayDeps) => trayMenuTemplate(d).map((i) => (i.type === "separator" ? "―" : i.label));

describe("the menu bar icon's menu", () => {
  it("lists Quick Add, the day's tasks, Open, Sync, Settings and Quit", () => {
    const d = deps({
      summary: {
        tasks: [
          { id: "t1", title: "Pay rent", time: null, overdue: true },
          { id: "t2", title: "Call the bank", time: "14:00", overdue: false },
          { id: "t3", title: "Water the plants", time: null, overdue: false },
        ],
        syncedAt: "2026-03-10T11:58:00Z",
      },
    });
    expect(labels(d)).toEqual(["Quick Add Task…", "―", "Pay rent · Overdue", "Call the bank · 14:00", "Water the plants", "―", "Open Deska", "Sync Now", "Synced 2 min ago", "Settings…", "―", "Quit Deska"]);
  });

  it("says so when nothing is due, in a line that cannot be chosen", () => {
    const items = trayMenuTemplate(deps());
    const empty = items.find((i) => i.label === "Nothing due today");
    expect(empty?.enabled).toBe(false);
    expect(items.find((i) => i.label === "Not synced yet")?.enabled).toBe(false);
  });

  it("choosing a task completes that task", () => {
    const d = deps({ summary: { tasks: [{ id: "t1", title: "Pay rent", time: null, overdue: false }, { id: "t2", title: "Call", time: null, overdue: false }], syncedAt: null } });
    const item = trayMenuTemplate(d).find((i) => i.label === "Call")!;
    (item.click as () => void)();
    expect(d.complete).toHaveBeenCalledExactlyOnceWith("t2");
  });

  it("each command runs what it names", () => {
    const d = deps();
    const click = (label: string) => (trayMenuTemplate(d).find((i) => i.label === label)!.click as () => void)();
    click("Quick Add Task…");
    click("Open Deska");
    click("Sync Now");
    click("Settings…");
    click("Quit Deska");
    for (const fn of [d.quickAdd, d.open, d.sync, d.settings, d.quit]) expect(fn).toHaveBeenCalledOnce();
  });

  it("has no sync lines in tasks-only mode", () => {
    expect(labels(deps({ tasksOnly: true }))).toEqual(["Quick Add Task…", "―", "Nothing due today", "―", "Open Deska", "Settings…", "―", "Quit Deska"]);
  });
});

describe("the count beside the icon", () => {
  it("is the number, and nothing at zero", () => {
    expect(trayTitle(3)).toBe("3");
    expect(trayTitle(0)).toBe("");
    expect(trayTitle(-1)).toBe("");
  });
});

describe("syncedLabel", () => {
  it("rounds down to minutes, hours, then days", () => {
    const ago = (ms: number) => syncedLabel(new Date(NOW - ms).toISOString(), NOW);
    expect(ago(20_000)).toBe("Synced just now");
    expect(ago(60_000)).toBe("Synced 1 min ago");
    expect(ago(59 * 60_000)).toBe("Synced 59 min ago");
    expect(ago(3 * 3_600_000)).toBe("Synced 3 h ago");
    expect(ago(49 * 3_600_000)).toBe("Synced 2 d ago");
  });

  it("never shows a negative time, and says when there was no sync", () => {
    expect(syncedLabel(new Date(NOW + 60_000).toISOString(), NOW)).toBe("Synced just now");
    expect(syncedLabel(null, NOW)).toBe("Not synced yet");
  });
});

describe("parseTodaySummary", () => {
  it("keeps what is well formed", () => {
    expect(parseTodaySummary({ tasks: [{ id: "t1", title: "Pay rent", time: "09:30", overdue: true }], syncedAt: "2026-03-10T11:58:00Z" })).toEqual({
      tasks: [{ id: "t1", title: "Pay rent", time: "09:30", overdue: true }],
      syncedAt: "2026-03-10T11:58:00Z",
    });
  });

  it("drops what is not a task and repairs what is half of one", () => {
    const s = parseTodaySummary({ tasks: [null, { id: "", title: "x" }, { id: "t1" }, { id: "t2", title: "  two\nlines  ", time: "9am", overdue: "yes" }, { id: "t3", title: "" }], syncedAt: "yesterday" });
    expect(s).toEqual({ tasks: [{ id: "t2", title: "two lines", time: null, overdue: false }, { id: "t3", title: "Untitled", time: null, overdue: false }], syncedAt: null });
  });

  it("shows at most five tasks and one short line each", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, title: "x".repeat(200) }));
    const s = parseTodaySummary({ tasks: many });
    expect(s.tasks).toHaveLength(TRAY_TASKS);
    expect(s.tasks[0]!.title).toHaveLength(60);
    expect(s.tasks[0]!.title.endsWith("…")).toBe(true);
  });

  it("anything else is an empty summary", () => {
    for (const raw of [null, undefined, "x", 5, [], { tasks: "none" }]) expect(parseTodaySummary(raw)).toEqual({ tasks: [], syncedAt: null });
  });
});

describe("trayGlyph", () => {
  it("is a template image: alpha only, the right size, with something drawn", () => {
    for (const size of [16, 32]) {
      const buf = trayGlyph(size);
      expect(buf).toHaveLength(size * size * 4);
      let drawn = 0;
      for (let i = 0; i < buf.length; i += 4) {
        // No colour: macOS tints it for the light and the dark menu bar.
        expect(buf[i]! + buf[i + 1]! + buf[i + 2]!).toBe(0);
        if (buf[i + 3]! > 0) drawn++;
      }
      // An outline and a tick: some of the square, far from all of it.
      expect(drawn).toBeGreaterThan(size * size * 0.1);
      expect(drawn).toBeLessThan(size * size * 0.7);
      // The corners stay clear (the square is rounded and inset).
      expect(buf[3]).toBe(0);
      expect(buf[buf.length - 1]).toBe(0);
    }
  });
});
