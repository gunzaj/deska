import { describe, expect, it } from "vitest";
import {
  activate,
  activateNumber,
  activeTab,
  classifyNav,
  closeTab,
  currentUrl,
  cycle,
  initTabs,
  isPinned,
  isTabUrl,
  MAX_TABS,
  moveTab,
  normalizeUrl,
  openTab,
  parseSaved,
  pinTab,
  recordNavigation,
  reopenClosed,
  restore,
  serialize,
  step,
  unpinTab,
  type TabsState,
} from "@/lib/client/tabs";

const urls = (s: TabsState) => s.tabs.map((t) => currentUrl(t));

describe("tab history", () => {
  it("a new page and every issue or task a side panel shows are history steps; the rest replaces", () => {
    expect(classifyNav("/my", "/backlog")).toBe("push");
    expect(classifyNav("/backlog", "/backlog?issue=100")).toBe("push");
    expect(classifyNav("/backlog?issue=100", "/backlog?issue=101")).toBe("push");
    expect(classifyNav("/backlog?issue=100", "/backlog?task=t1")).toBe("push");
    expect(classifyNav("/backlog?issue=100", "/backlog")).toBe("replace");
    expect(classifyNav("/issues?s=a", "/issues?s=b")).toBe("replace");
    expect(classifyNav("/issues?s=a&issue=100", "/issues?s=b&issue=100")).toBe("replace");
  });

  it("Back and Forward walk the issues the panel showed, and bring each one back exactly", () => {
    let s = initTabs("/my");
    s = recordNavigation(s, "/backlog");
    s = recordNavigation(s, "/backlog?issue=100");
    s = recordNavigation(s, "/backlog?issue=101");
    expect(activeTab(s).entries).toEqual(["/my", "/backlog", "/backlog?issue=100", "/backlog?issue=101"]);
    s = step(s, -1);
    expect(currentUrl(activeTab(s))).toBe("/backlog?issue=100");
    s = step(s, -1);
    expect(currentUrl(activeTab(s))).toBe("/backlog");
    s = step(s, 1);
    s = step(s, 1);
    expect(currentUrl(activeTab(s))).toBe("/backlog?issue=101");
  });

  it("walking a list with the panel open keeps one step", () => {
    let s = initTabs("/backlog");
    s = recordNavigation(s, "/backlog?issue=100");
    s = recordNavigation(s, "/backlog?issue=101", true);
    s = recordNavigation(s, "/backlog?issue=102", true);
    expect(activeTab(s).entries).toEqual(["/backlog", "/backlog?issue=102"]);
    // A new page is a step all the same.
    s = recordNavigation(s, "/epics", true);
    expect(activeTab(s).entries).toEqual(["/backlog", "/backlog?issue=102", "/epics"]);
  });

  it("closing a panel lands on the step before it opened, and Back/Forward walk the tab's own entries", () => {
    let s = initTabs("/my");
    s = recordNavigation(s, "/backlog");
    s = recordNavigation(s, "/backlog?issue=100");
    s = recordNavigation(s, "/backlog?issue=101");
    s = recordNavigation(s, "/backlog");
    expect(activeTab(s).entries).toEqual(["/my", "/backlog"]);
    // Closed after going Back inside the panel: the issues ahead go too.
    s = recordNavigation(s, "/backlog?issue=100");
    s = recordNavigation(s, "/backlog?issue=101");
    s = step(s, -1);
    s = recordNavigation(s, "/backlog");
    expect(activeTab(s).entries).toEqual(["/my", "/backlog"]);
    // A panel the tab started with has no step before it: the page takes its place.
    let p = initTabs("/issues?issue=100");
    p = recordNavigation(p, "/issues?issue=101");
    p = recordNavigation(p, "/issues");
    expect(activeTab(p).entries).toEqual(["/issues"]);
    s = step(s, -1);
    expect(currentUrl(activeTab(s))).toBe("/my");
    s = step(s, -1);
    expect(currentUrl(activeTab(s))).toBe("/my");
    s = step(s, 1);
    expect(currentUrl(activeTab(s))).toBe("/backlog");
    // A new page after Back drops the forward entries, like a browser.
    s = step(s, -1);
    s = recordNavigation(s, "/epics");
    expect(activeTab(s).entries).toEqual(["/my", "/epics"]);
  });

  it("each tab keeps its own history", () => {
    let s = initTabs("/my");
    s = recordNavigation(s, "/backlog");
    s = openTab(s, "/issues/100", true).state;
    s = recordNavigation(s, "/issues/101");
    expect(activeTab(s).entries).toEqual(["/issues/100", "/issues/101"]);
    s = cycle(s, -1);
    expect(activeTab(s).entries).toEqual(["/my", "/backlog"]);
  });
});

describe("opening and closing tabs", () => {
  it("background tabs open after the active tab and the tabs it already opened, in order", () => {
    let s = restore({ tabs: [{ entries: ["/backlog"], index: 0 }, { entries: ["/my"], index: 0 }], active: 0 }, "/backlog", true);
    s = openTab(s, "/issues/101", false).state;
    s = openTab(s, "/issues/102", false).state;
    expect(urls(s)).toEqual(["/backlog", "/issues/101", "/issues/102", "/my"]);
    expect(currentUrl(activeTab(s))).toBe("/backlog");
  });

  it("an issue already open in a tab is found, not opened twice; ⇧ switches to it", () => {
    let s = initTabs("/backlog");
    const first = openTab(s, "/issues/101", false);
    s = first.state;
    const again = openTab(s, "/issues/101?issue=7", false);
    expect(again.existing).toBe(true);
    expect(again.id).toBe(first.id);
    expect(again.state.tabs).toHaveLength(2);
    expect(openTab(s, "/issues/101", true).state.active).toBe(first.id);
    // Pages other than an issue may be open twice.
    expect(openTab(s, "/backlog", false).state.tabs).toHaveLength(3);
  });

  it("refuses past the tab limit", () => {
    let s = initTabs("/my");
    for (let n = 1; n < MAX_TABS; n++) s = openTab(s, `/issues/${n}`, false).state;
    const r = openTab(s, "/issues/9999", false);
    expect(r.full).toBe(true);
    expect(r.state).toBe(s);
  });

  it("closing the active tab goes to its next sibling, else back to its opener; ⌘⇧T reopens it", () => {
    let s = initTabs("/backlog");
    const home = s.active;
    s = openTab(s, "/issues/101", false).state;
    s = openTab(s, "/issues/102", false).state;
    s = activateNumber(s, 2);
    s = closeTab(s, s.active);
    expect(currentUrl(activeTab(s))).toBe("/issues/102");
    s = closeTab(s, s.active);
    expect(s.active).toBe(home);
    expect(s.closed.map((t) => currentUrl(t))).toEqual(["/issues/101", "/issues/102"]);
    s = reopenClosed(s);
    expect(currentUrl(activeTab(s))).toBe("/issues/102");
    expect(s.closed).toHaveLength(1);
    // Back where it stood, not next to the active tab.
    s = reopenClosed(s);
    expect(urls(s)).toEqual(["/backlog", "/issues/101", "/issues/102"]);
  });

  it("the last tab never closes", () => {
    const s = initTabs("/my");
    expect(closeTab(s, s.active)).toBe(s);
  });

  it("⌘9 is the last tab, ⌘1–8 by place; cycling wraps around", () => {
    let s = initTabs("/a");
    for (const u of ["/b", "/c", "/d"]) s = openTab(s, u, true).state;
    expect(currentUrl(activeTab(activateNumber(s, 9)))).toBe("/d");
    expect(currentUrl(activeTab(activateNumber(s, 2)))).toBe("/b");
    expect(activateNumber(s, 7)).toBe(s);
    expect(currentUrl(activeTab(cycle(activateNumber(s, 9), 1)))).toBe("/a");
    expect(currentUrl(activeTab(cycle(activateNumber(s, 1), -1)))).toBe("/d");
  });
});

describe("pinned tabs", () => {
  const three = () =>
    restore(
      {
        tabs: [
          { entries: ["/my"], index: 0 },
          { entries: ["/backlog"], index: 0 },
          { entries: ["/issues/100"], index: 0 },
        ],
        active: 2,
      },
      "/my",
      true,
    );
  const idOf = (s: TabsState, url: string) => s.tabs.find((t) => currentUrl(t) === url)!.id;
  const pinnedCount = (s: TabsState) => s.tabs.filter((t) => t.pinned).length;

  it("pinning moves a tab to the right end of the pinned block, which is always leftmost", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/issues/100"));
    expect(urls(s)).toEqual(["/issues/100", "/my", "/backlog"]);
    s = pinTab(s, idOf(s, "/backlog"));
    expect(urls(s)).toEqual(["/issues/100", "/backlog", "/my"]);
    expect(pinnedCount(s)).toBe(2);
    // Pinning twice is nothing, and the active tab is not switched.
    expect(pinTab(s, idOf(s, "/backlog"))).toBe(s);
    expect(currentUrl(activeTab(s))).toBe("/issues/100");
    expect(isPinned(s, idOf(s, "/my"))).toBe(false);
  });

  it("a pinned tab cannot be closed, by any path; unpinning puts it left of the normal tabs", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/issues/100"));
    const pinned = idOf(s, "/issues/100");
    expect(closeTab(s, pinned)).toBe(s);
    // The last tab still never closes.
    let one = pinTab(initTabs("/my"), initTabs("/my").active);
    one = pinTab(one, one.active);
    expect(closeTab(one, one.active)).toBe(one);

    s = unpinTab(s, pinned);
    // The only pinned tab has nowhere else to go: it is already left of the normal ones.
    expect(urls(s)).toEqual(["/issues/100", "/my", "/backlog"]);
    expect(isPinned(s, pinned)).toBe(false);
    expect(unpinTab(s, pinned)).toBe(s);
    // And now it closes like any other.
    s = closeTab(s, pinned);
    expect(urls(s)).toEqual(["/my", "/backlog"]);
    expect(s.closed.map((t) => currentUrl(t))).toEqual(["/issues/100"]);
  });

  it("pinning then unpinning puts the tab back where the pinned block ends", () => {
    let s = three();
    const id = idOf(s, "/backlog");
    s = pinTab(s, id);
    expect(urls(s)).toEqual(["/backlog", "/my", "/issues/100"]);
    expect(isPinned(s, id)).toBe(true);
    s = unpinTab(s, id);
    expect(isPinned(s, id)).toBe(false);
    expect(urls(s)).toEqual(["/backlog", "/my", "/issues/100"]);
  });

  it("a new tab opens after the pinned block even when the active tab is pinned", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/backlog"));
    s = activate(s, idOf(s, "/backlog"));
    expect(urls(s)).toEqual(["/backlog", "/my", "/issues/100"]);
    s = openTab(s, "/epics", false).state;
    expect(urls(s)).toEqual(["/backlog", "/epics", "/my", "/issues/100"]);
    // Background tabs still line up after the tab that opened them inside the normal block.
    s = activate(s, idOf(s, "/my"));
    s = openTab(s, "/releases", false).state;
    expect(urls(s)).toEqual(["/backlog", "/epics", "/my", "/releases", "/issues/100"]);
  });

  it("an issue already open in a pinned tab is found, not opened again", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/issues/100"));
    const r = openTab(s, "/issues/100", true);
    expect(r.existing).toBe(true);
    expect(isPinned(r.state, r.id)).toBe(true);
    expect(r.state.tabs).toHaveLength(3);
    expect(currentUrl(activeTab(r.state))).toBe("/issues/100");
  });

  it("dragging places a tab exactly and the pinned edge pins or unpins it", () => {
    let s = restore(
      {
        tabs: [
          { entries: ["/issues/100"], index: 0, pinned: true },
          { entries: ["/issues/101"], index: 0, pinned: true },
          { entries: ["/my"], index: 0 },
          { entries: ["/backlog"], index: 0 },
        ],
        active: 0,
      },
      "/my",
      true,
    );
    // Inside the pinned block: reorders and stays pinned.
    s = moveTab(s, idOf(s, "/issues/101"), 0);
    expect(urls(s)).toEqual(["/issues/101", "/issues/100", "/my", "/backlog"]);
    expect(pinnedCount(s)).toBe(2);
    // A normal tab dropped into the pinned block is pinned there.
    s = moveTab(s, idOf(s, "/backlog"), 1);
    expect(urls(s)).toEqual(["/issues/101", "/backlog", "/issues/100", "/my"]);
    expect(isPinned(s, idOf(s, "/backlog"))).toBe(true);
    // And a pinned tab dropped past the edge is unpinned, exactly where it lands.
    s = moveTab(s, idOf(s, "/backlog"), 3);
    expect(urls(s)).toEqual(["/issues/101", "/issues/100", "/my", "/backlog"]);
    expect(isPinned(s, idOf(s, "/backlog"))).toBe(false);
    expect(moveTab(s, idOf(s, "/my"), 2)).toBe(s);
    expect(moveTab(s, "nope", 0)).toBe(s);
  });

  it("a drop on the edge of the pinned block keeps the tab as it was", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/my"));
    s = pinTab(s, idOf(s, "/issues/100"));
    expect(urls(s)).toEqual(["/my", "/issues/100", "/backlog"]);
    // A pinned tab dragged to the end of the block stays pinned: the block is reordered.
    s = moveTab(s, idOf(s, "/my"), 1);
    expect(urls(s)).toEqual(["/issues/100", "/my", "/backlog"]);
    expect(isPinned(s, idOf(s, "/my"))).toBe(true);
    // Past the first normal tab it is unpinned.
    s = moveTab(s, idOf(s, "/my"), 2);
    expect(urls(s)).toEqual(["/issues/100", "/backlog", "/my"]);
    expect(isPinned(s, idOf(s, "/my"))).toBe(false);
    // A normal tab dropped on the edge stays normal.
    s = moveTab(s, idOf(s, "/my"), 1);
    expect(urls(s)).toEqual(["/issues/100", "/my", "/backlog"]);
    expect(isPinned(s, idOf(s, "/my"))).toBe(false);
  });

  it("a reopened tab never lands inside the pinned block", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/my"));
    // Closed while standing right after the pinned block…
    s = closeTab(s, idOf(s, "/backlog"));
    expect(urls(s)).toEqual(["/my", "/issues/100"]);
    // …and the block grows before it is reopened: it still comes back after it.
    s = pinTab(s, idOf(s, "/issues/100"));
    s = reopenClosed(s);
    expect(urls(s)).toEqual(["/my", "/issues/100", "/backlog"]);
    expect(isPinned(s, idOf(s, "/backlog"))).toBe(false);
  });

  it("pin state is saved, restored, and an old save still loads", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/issues/100"));
    s = activate(s, idOf(s, "/issues/100"));
    const saved = serialize(s);
    expect(saved).toEqual({
      tabs: [
        { entries: ["/issues/100"], index: 0, pinned: true },
        { entries: ["/my"], index: 0 },
        { entries: ["/backlog"], index: 0 },
      ],
      active: 0,
    });
    expect(parseSaved(saved)).toEqual(saved);
    expect(parseSaved(saved)).toEqual(serialize(restore(saved, "/my", true)));

    // Hand-edited or older order: the pinned block is put back first, `active` follows its tab.
    const messy = parseSaved({
      tabs: [
        { entries: ["/my"], index: 0 },
        { entries: ["/issues/100"], index: 0, pinned: true },
        { entries: ["/backlog"], index: 0 },
      ],
      active: 2,
    });
    expect(messy?.tabs.map((t) => t.entries[0])).toEqual(["/issues/100", "/my", "/backlog"]);
    expect(messy?.active).toBe(2);

    // A save from before pinning has no flag at all and restores exactly as it did.
    const old = { tabs: [{ entries: ["/my"], index: 0 }, { entries: ["/issues/100"], index: 0 }], active: 1 };
    expect(parseSaved(old)).toEqual(old);
    expect(urls(restore(old, "/my", true))).toEqual(["/my", "/issues/100"]);
    expect(pinnedCount(restore(old, "/my", true))).toBe(0);
  });

  it("pinned tabs keep their place in the ⌘1–⌘8 order and count toward the limit", () => {
    let s = three();
    s = pinTab(s, idOf(s, "/issues/100"));
    expect(currentUrl(activeTab(activateNumber(s, 1)))).toBe("/issues/100");
    expect(currentUrl(activeTab(activateNumber(s, 2)))).toBe("/my");
    expect(currentUrl(activeTab(activateNumber(s, 9)))).toBe("/backlog");

    let full = initTabs("/my");
    full = pinTab(full, full.active);
    for (let n = 1; n < MAX_TABS; n++) full = openTab(full, `/issues/${n}`, false).state;
    expect(full.tabs).toHaveLength(MAX_TABS);
    expect(openTab(full, "/issues/9999", false).full).toBe(true);
  });
});

describe("tab URLs", () => {
  it("only pages inside the app shell can be tabs", () => {
    for (const u of ["/my", "/issues/100?issue=101", "/tasks/p/abc", "/onboardingx"]) expect(isTabUrl(u)).toBe(true);
    for (const u of ["/onboarding", "/onboarding?step=2", "/importing", "/quick-add", "/api/local-data/export", "//evil.example", "https://evil.example/", null]) expect(isTabUrl(u)).toBe(false);
  });

  it("are compared in the form the window reports them", () => {
    expect(normalizeUrl("/views/x?s=a%20b#top")).toBe("/views/x?s=a+b");
    expect(normalizeUrl("/backlog#x")).toBe("/backlog");
    expect(normalizeUrl("/backlog?")).toBe("/backlog");
    expect(normalizeUrl("/issues/100?issue=101")).toBe("/issues/100?issue=101");
  });
});

describe("saved tabs", () => {
  it("a URL too long to keep is dropped from the save, and the entry shown stays the one shown", () => {
    const long = `/issues?s=${"x".repeat(2100)}`;
    let s = initTabs("/my");
    s = recordNavigation(s, long);
    s = recordNavigation(s, "/backlog");
    s = openTab(s, "/onboarding", false).state;
    const saved = serialize(s);
    expect(saved).toEqual({ tabs: [{ entries: ["/my", "/backlog"], index: 1 }], active: 0 });
    expect(parseSaved(saved)).toEqual(saved);
    // The step shown was the dropped one: the nearest earlier step is shown.
    expect(serialize(step(s, -1)).tabs[0]).toEqual({ entries: ["/my", "/backlog"], index: 0 });
  });

  it("round-trips and drops anything that is not an in-app URL", () => {
    let s = initTabs("/my");
    s = openTab(s, "/issues/101", true).state;
    expect(parseSaved(serialize(s))).toEqual({ tabs: [{ entries: ["/my"], index: 0 }, { entries: ["/issues/101"], index: 0 }], active: 1 });
    expect(
      parseSaved({
        tabs: [{ entries: ["//evil.example/x", "https://evil.example/", "/epics", 4], index: 9 }, { entries: [], index: 0 }, "junk"],
        active: 5,
      }),
    ).toEqual({ tabs: [{ entries: ["/epics"], index: 0 }], active: 0 });
    expect(parseSaved(null)).toBeNull();
    expect(parseSaved({ tabs: [] })).toBeNull();
  });

  it("launching on the home page shows the saved active tab; a specific launch URL opens in it", () => {
    const saved = { tabs: [{ entries: ["/my"], index: 0 }, { entries: ["/issues/100"], index: 0 }], active: 1 };
    expect(urls(restore(saved, "/my", true))).toEqual(["/my", "/issues/100"]);
    expect(currentUrl(activeTab(restore(saved, "/my", true)))).toBe("/issues/100");
    const fromReminder = restore(saved, "/tasks?task=abc", false);
    expect(currentUrl(activeTab(fromReminder))).toBe("/tasks?task=abc");
    expect(activeTab(fromReminder).entries).toEqual(["/issues/100", "/tasks?task=abc"]);
    expect(urls(restore(null, "/backlog", true))).toEqual(["/backlog"]);
  });
});
