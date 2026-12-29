import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, replaceStep } from "@/components/app/tab-store";
import { currentUrl } from "@/lib/client/tabs";

const saved = { tabs: [{ entries: ["/my"], index: 0 }, { entries: ["/backlog", "/issues/100"], index: 1 }], active: 1 };
const urls = (s: ReturnType<ReturnType<typeof createStore>["get"]>) => s.tabs.map((t) => currentUrl(t));

describe("tab store", () => {
  it("restores the saved tabs on the first URL even when the strip read the store first", () => {
    const store = createStore(saved, true);
    const went: string[] = [];
    store.setNavigate((u) => went.push(u));
    // The strip renders (and reads the store) before the URL sync's effect runs.
    expect(store.get().tabs).toHaveLength(1);
    store.observe("/my");
    expect(urls(store.get())).toEqual(["/my", "/issues/100"]);
    expect(went).toEqual(["/issues/100"]);
    // Arriving there is the tab's own navigation, not a new step.
    store.observe("/issues/100");
    expect(store.get().tabs[1]!.entries).toEqual(["/backlog", "/issues/100"]);
  });

  it("without persistence it starts with one tab on the URL shown", () => {
    const store = createStore(saved, false);
    store.observe("/epics");
    expect(urls(store.get())).toEqual(["/epics"]);
  });

  it("a background open keeps the window where it is; switching navigates to the tab", () => {
    const store = createStore(null, false);
    const went: string[] = [];
    store.setNavigate((u) => went.push(u));
    store.observe("/backlog?issue=100");
    store.openIssue(101, false);
    expect(went).toEqual([]);
    const [, child] = store.get().tabs;
    store.switchTo(child!.id);
    expect(went).toEqual(["/issues/101"]);
    store.observe("/issues/101");
    store.number(1);
    expect(went).toEqual(["/issues/101", "/backlog?issue=100"]);
  });

  it("a tab opened on the URL already shown leaves nothing pending: the next page is a new step", () => {
    const store = createStore(null, false);
    const went: string[] = [];
    store.setNavigate((u) => went.push(u));
    store.observe("/my");
    store.open("/my#top", true);
    expect(went).toEqual([]);
    store.observe("/backlog");
    expect(store.get().tabs[1]!.entries).toEqual(["/my", "/backlog"]);
  });

  it("the same URL observed twice (an effect run twice) does not end a restore's navigation", () => {
    const store = createStore(saved, true);
    store.setNavigate(() => {});
    store.observe("/my");
    store.observe("/my");
    store.observe("/issues/100");
    expect(store.get().tabs[1]!.entries).toEqual(["/backlog", "/issues/100"]);
  });

  it("pages outside the shell are not opened; a flash and a title reach subscribers without a tab change", () => {
    const store = createStore(null, false);
    store.observe("/backlog");
    store.open("/onboarding", true);
    expect(store.get().tabs).toHaveLength(1);
    store.openIssue(101, false);
    const tabs = store.get();
    let calls = 0;
    store.subscribe(() => (calls += 1));
    const first = store.flash();
    store.openIssue(101, false);
    expect(store.get()).toBe(tabs);
    expect(store.flash()).not.toBe(first);
    expect(calls).toBe(1);
    const v = store.titleVersion();
    store.setTitle(tabs.active, "/backlog", "Backlog");
    expect(store.titleVersion()).toBe(v + 1);
    expect(store.title("/backlog")).toBe("Backlog");
    expect(calls).toBe(2);
  });

  it("a redirect on the way to a tab replaces the entry it asked for", () => {
    const store = createStore(null, false);
    store.setNavigate(() => {});
    store.observe("/backlog");
    store.open("/", true);
    store.observe("/my");
    expect(store.get().tabs[1]!.entries).toEqual(["/my"]);
  });

  it("switching back before the other tab's page landed takes the window back too", () => {
    const store = createStore(null, false);
    const went: string[] = [];
    store.setNavigate((u) => went.push(u));
    store.observe("/backlog");
    store.openIssue(101, false);
    store.number(2);
    store.number(1);
    // The router is still on its way to /issues/101: only a newer navigation stops it.
    expect(went).toEqual(["/issues/101", "/backlog"]);
    // Nothing is left pending: the next page is a step of this tab, not a redirect.
    store.observe("/epics");
    expect(store.get().tabs[0]!.entries).toEqual(["/backlog", "/epics"]);
    expect(store.get().tabs[1]!.entries).toEqual(["/issues/101"]);
  });

  it("a page that lands late, after another tab was picked, is not that tab's", () => {
    const store = createStore(null, false);
    store.setNavigate(() => {});
    store.observe("/backlog");
    store.openIssue(101, false);
    store.openIssue(102, false);
    store.number(2);
    store.number(3);
    store.observe("/issues/101");
    store.observe("/issues/102");
    expect(store.get().tabs.map((t) => t.entries)).toEqual([["/backlog"], ["/issues/101"], ["/issues/102"]]);
  });

  it("a page that redirects on arrival takes the place of its own step, so Back leaves it", () => {
    const store = createStore(null, false);
    store.setNavigate(() => {});
    store.observe("/home");
    // Plain Settings is its own URL first, then the page sends it on.
    store.observe("/settings");
    replaceStep();
    store.observe("/settings/general");
    expect(store.get().tabs[0]!.entries).toEqual(["/home", "/settings/general"]);
    // Without the marker the next page is a step all the same.
    store.observe("/settings/github");
    expect(store.get().tabs[0]!.entries).toEqual(["/home", "/settings/general", "/settings/github"]);
  });

  it("pin and unpin reorder without navigating; moving follows the drop; a pinned tab refuses to close with a toast", () => {
    const store = createStore(null, false);
    const went: string[] = [];
    const said: string[] = [];
    store.setNavigate((u) => went.push(u));
    store.setNotify((m) => said.push(m));
    store.observe("/my");
    store.openIssue(101, false);
    store.openIssue(102, false);
    const [, one, two] = store.get().tabs;

    store.pin(two!.id);
    expect(urls(store.get())).toEqual(["/issues/102", "/my", "/issues/101"]);
    expect(went).toEqual([]);

    // The pinned tab cannot be closed, and nothing changes but the message.
    const before = store.get();
    store.close(two!.id);
    expect(store.get()).toBe(before);
    expect(said.pop()).toMatch(/pinned/i);

    store.unpin(two!.id);
    expect(urls(store.get())).toEqual(["/issues/102", "/my", "/issues/101"]);

    // With a pinned block to drop into, a normal tab dragged to its left is pinned.
    store.pin(two!.id);
    store.move(one!.id, 0);
    expect(urls(store.get())).toEqual(["/issues/101", "/issues/102", "/my"]);
    expect(store.get().tabs.map((t) => t.pinned === true)).toEqual([true, true, false]);
    // And a pinned tab dragged past the block is unpinned where it lands.
    store.move(two!.id, 2);
    expect(urls(store.get())).toEqual(["/issues/101", "/my", "/issues/102"]);
    expect(store.get().tabs.map((t) => t.pinned === true)).toEqual([true, false, false]);
    expect(went).toEqual([]);
  });
});

describe("saving the tabs", () => {
  type Sent = { init: RequestInit; answer: (ok: boolean) => Promise<void> };
  let sent: Sent[];
  const urlsOf = (s: Sent) => (JSON.parse(String(s.init.body)) as { tabs: { entries: string[] }[] }).tabs.map((t) => t.entries.at(-1));

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => new Promise((resolve) => sent.push({ init, answer: async (ok) => { resolve({ ok }); await vi.advanceTimersByTimeAsync(0); } }))),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const open = () => {
    const store = createStore(null, true);
    store.setNavigate(() => {});
    store.observe("/my");
    return store;
  };

  it("sends a normal save without keepalive, which refuses more than 64 KB", async () => {
    const store = open();
    store.openIssue(101, false);
    await vi.advanceTimersByTimeAsync(400);
    expect(sent.map((s) => s.init.keepalive ?? false)).toEqual([false]);
    // The page going away needs keepalive, as long as it fits.
    await sent[0]!.answer(true);
    store.openIssue(102, false);
    store.flush();
    expect(sent[1]!.init.keepalive).toBe(true);
    await sent[1]!.answer(true);
    for (let i = 0; i < 48; i++) store.observe(`/tasks/p/${i}?q=${"a".repeat(1800)}`);
    store.flush();
    expect(String(sent[2]!.init.body).length).toBeGreaterThan(64 * 1024);
    expect(sent[2]!.init.keepalive ?? false).toBe(false);
  });

  it("one save at a time, the newest tabs last", async () => {
    const store = open();
    store.openIssue(101, false);
    await vi.advanceTimersByTimeAsync(400);
    store.openIssue(102, false);
    await vi.advanceTimersByTimeAsync(400);
    store.openIssue(103, false);
    await vi.advanceTimersByTimeAsync(400);
    expect(sent).toHaveLength(1);
    await sent[0]!.answer(true);
    expect(sent).toHaveLength(2);
    expect([...urlsOf(sent[1]!)].sort()).toEqual(["/issues/101", "/issues/102", "/issues/103", "/my"]);
    await sent[1]!.answer(true);
    expect(sent).toHaveLength(2);
  });

  it("a failed save is tried again", async () => {
    const store = open();
    store.openIssue(101, false);
    await vi.advanceTimersByTimeAsync(400);
    await sent[0]!.answer(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(2);
    expect(urlsOf(sent[1]!)).toContain("/issues/101");
    await sent[1]!.answer(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(2);
  });
});
