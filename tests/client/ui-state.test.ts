// DESIGN-PASS-2 §7.8: recent issues, the last Settings and Home tab and the
// sidebar outlive a relaunch. The desktop app keeps them on the server; a
// browser keeps them in localStorage.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withIssueField } from "@/lib/client/issue-fields";
import { DEFAULT_UI_STATE, initUiState, parseUiState, RECENT_MAX, resetUiState, setUiState, uiState, withRecent } from "@/lib/client/ui-state";

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe("parseUiState", () => {
  it("keeps task list preferences sparse and tracks only distinct, valid projects", () => {
    expect(parseUiState({ compactTasks: true, hideDailyProgress: true, progressProjects: ["p1", "p1", null, "../x"] }))
      .toEqual({ ...DEFAULT_UI_STATE, compactTasks: true, hideDailyProgress: true, progressProjects: ["p1"] });
    expect(parseUiState({ compactTasks: "true", hideDailyProgress: false, progressProjects: [] })).toEqual(DEFAULT_UI_STATE);
  });

  it("keeps the hidden issue fields: distinct, well formed, and never Status", () => {
    expect(parseUiState({ hiddenIssueFields: ["milestone", "milestone", "status", "dim:PVTSSF_acme_squad", 5, "a b"] }))
      .toEqual({ ...DEFAULT_UI_STATE, hiddenIssueFields: ["milestone", "dim:PVTSSF_acme_squad"] });
    expect(parseUiState({ hiddenIssueFields: [] })).toEqual(DEFAULT_UI_STATE);
    expect(withIssueField(["milestone"], "labels", false)).toEqual(["milestone", "labels"]);
    expect(withIssueField(["milestone", "labels"], "milestone", true)).toEqual(["labels"]);
    expect(withIssueField([], "status", false)).toEqual([]);
  });

  it("keeps what is well formed", () => {
    const s = { recent: [101, 5], settingsPage: "desktop", homeTab: "upcoming", sidebarHidden: true, sidebarCollapsed: true, sidebarWidth: 300 };
    expect(parseUiState(s)).toEqual(s);
  });

  it("replaces each wrong field with its default", () => {
    expect(parseUiState({ recent: "101", settingsPage: "../x", homeTab: 5, sidebarHidden: "yes", sidebarCollapsed: 1, sidebarWidth: "300" })).toEqual(DEFAULT_UI_STATE);
    // A width outside the limits is pulled inside them; the standard width is stored as none.
    expect(parseUiState({ sidebarWidth: 5000 }).sidebarWidth).toBe(420);
    expect(parseUiState({ sidebarWidth: 232 }).sidebarWidth).toBeNull();
    for (const raw of [null, undefined, "x", 5, []]) expect(parseUiState(raw)).toEqual(DEFAULT_UI_STATE);
  });

  it("recent issues: whole positive numbers, each once, the newest eight", () => {
    expect(parseUiState({ recent: [3, 3, -1, 1.5, "4", 0, 7] }).recent).toEqual([3, 7]);
    expect(parseUiState({ recent: Array.from({ length: 20 }, (_, i) => i + 1) }).recent).toHaveLength(RECENT_MAX);
  });
});

describe("withRecent", () => {
  it("puts the issue first, once, and drops the oldest past eight", () => {
    expect(withRecent([1, 2, 3], 2)).toEqual([2, 1, 3]);
    expect(withRecent([1, 2, 3, 4, 5, 6, 7, 8], 9)).toEqual([9, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("on the server", () => {
  it("is the defaults and keeps nothing between requests", () => {
    resetUiState();
    initUiState({ recent: [5], settingsPage: "desktop", homeTab: null, sidebarHidden: true });
    expect(uiState()).toEqual(DEFAULT_UI_STATE);
  });
});

describe("in the desktop app", () => {
  beforeEach(() => {
    resetUiState();
    vi.useFakeTimers();
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", fakeStorage());
  });
  afterEach(() => {
    resetUiState();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts from what the server stored", () => {
    initUiState({ recent: [101], settingsPage: "desktop", homeTab: "upcoming", sidebarHidden: true });
    expect(uiState()).toEqual({ recent: [101], settingsPage: "desktop", homeTab: "upcoming", sidebarHidden: true, sidebarCollapsed: false, sidebarWidth: null });
  });

  it("a change shows at once and is saved in one request shortly after", async () => {
    initUiState({});
    const send = vi.fn(async () => new Response("{}"));
    setUiState({ homeTab: "upcoming" }, send as never);
    setUiState({ recent: [7] }, send as never);
    expect(uiState()).toMatchObject({ homeTab: "upcoming", recent: [7] });
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(send).toHaveBeenCalledOnce();
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/settings/ui-state");
    expect(init.method).toBe("POST");
    // Only what changed: the server keeps the rest.
    expect(JSON.parse(String(init.body))).toEqual({ homeTab: "upcoming", recent: [7] });
    // Nothing is written to the storage that the next launch empties.
    expect((localStorage as unknown as ReturnType<typeof fakeStorage>).map.size).toBe(0);
  });

  it("a save that fails is dropped: the page carries on", async () => {
    initUiState({});
    const send = vi.fn(async () => {
      throw new Error("offline");
    });
    setUiState({ sidebarHidden: true }, send as never);
    await vi.advanceTimersByTimeAsync(400);
    expect(uiState().sidebarHidden).toBe(true);
  });
});

describe("in a browser", () => {
  let storage: ReturnType<typeof fakeStorage>;
  beforeEach(() => {
    resetUiState();
    storage = fakeStorage();
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", storage);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads and writes localStorage, and asks the server for nothing", () => {
    initUiState(null);
    const send = vi.fn();
    expect(uiState()).toEqual(DEFAULT_UI_STATE);
    setUiState({ recent: [101, 5], settingsPage: "desktop", homeTab: "upcoming", sidebarHidden: true }, send as never);
    expect(send).not.toHaveBeenCalled();
    expect(uiState()).toEqual({ recent: [101, 5], settingsPage: "desktop", homeTab: "upcoming", sidebarHidden: true, sidebarCollapsed: false, sidebarWidth: null });
    // The sidebar's width and its rail, under keys of their own; the standard width takes its key away.
    setUiState({ sidebarCollapsed: true, sidebarWidth: 300 });
    expect(uiState()).toMatchObject({ sidebarCollapsed: true, sidebarWidth: 300 });
    expect(storage.map.get("deska.sidebar.collapsed")).toBe("1");
    expect(storage.map.get("deska.sidebar.width")).toBe("300");
    setUiState({ sidebarCollapsed: false, sidebarWidth: null });
    expect(uiState()).toMatchObject({ sidebarCollapsed: false, sidebarWidth: null });
    expect(storage.map.has("deska.sidebar.width")).toBe(false);
    // The keys the app used before, so nothing a browser remembered is lost.
    expect(storage.map.get("deska-recent")).toBe("[101,5]");
    expect(storage.map.get("deska.home.tab")).toBe("upcoming");
    setUiState({ sidebarHidden: false, homeTab: null });
    expect(uiState()).toMatchObject({ sidebarHidden: false, homeTab: null });
    expect(storage.map.has("deska.home.tab")).toBe(false);
  });

  it("damaged or blocked storage is the defaults", () => {
    storage.map.set("deska-recent", "{not json");
    expect(uiState()).toEqual(DEFAULT_UI_STATE);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(uiState()).toEqual(DEFAULT_UI_STATE);
    expect(() => setUiState({ sidebarHidden: true })).not.toThrow();
  });
});
