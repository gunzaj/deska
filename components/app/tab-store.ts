// The in-app tab store (SPEC §4.2 [Tabs]): the pure model in lib/client/tabs.ts
// plus the window side (router, scroll, saving). Plain TS, no React, so it can be tested.
import {
  activate,
  activateNumber,
  activeTab,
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
  setScroll,
  step,
  unpinTab,
  type TabsState,
} from "@/lib/client/tabs";

/**
 * In-app tabs (browser-style): ⌘-click or middle-click an issue (or any in-app
 * link) opens it in a background tab; ⌘⇧-click opens it and switches. Every
 * tab keeps its own Back/Forward (the ← → buttons, ⌘[ / ⌘]) and scroll position. Only the
 * active tab is rendered: switching shows the tab's URL again.
 */
export type Store = {
  get: () => TabsState;
  subscribe: (l: () => void) => () => void;
  /** The tab that was just opened or found, briefly highlighted. */
  flash: () => { id: string; at: number } | null;
  open: (url: string, activate: boolean) => void;
  openIssue: (n: number, activate: boolean) => void;
  switchTo: (id: string) => void;
  close: (id: string) => void;
  reopen: () => void;
  /** Pin a tab to the left of the strip, or unpin it back into the normal tabs. */
  pin: (id: string) => void;
  unpin: (id: string) => void;
  /** Drag a tab to a new place: dropping into the pinned block pins it, out of it unpins it. */
  move: (id: string, to: number) => void;
  number: (n: number) => void;
  cycle: (dir: 1 | -1) => void;
  step: (dir: 1 | -1) => void;
  /** Called with every URL the active tab shows. */
  observe: (url: string) => void;
  setNavigate: (f: (url: string) => void) => void;
  setNotify: (f: (message: string) => void) => void;
  setTitle: (id: string, url: string, title: string) => void;
  title: (url: string) => string | undefined;
  /** Changes with every new title, so the strip can follow them. */
  titleVersion: () => number;
  /** Save now what is waiting to be saved (the window is closing). */
  flush: () => void;
};

/**
 * The next URL change keeps the current history step (J/K walking a list with
 * the side panel open moves the panel without adding a step per row).
 */
let keepAt = 0;
export function keepStep() {
  keepAt = Date.now();
}

/** The next URL change replaces the current step even at another path: a redirect, not a page. */
let replaceAt = 0;
export function replaceStep() {
  replaceAt = Date.now();
}

/** How long a tab's own navigation may take before a URL change counts as the user's again. */
const PENDING_MS = 4000;

/** Chromium refuses a `keepalive` body over 64 KiB, bytes of other requests included. */
const KEEPALIVE_BYTES = 60_000;
/** A failed save is tried again this often, this many times; the next change starts over. */
const RETRY_MS = 5000;
const RETRIES = 3;

const BLANK: TabsState = { tabs: [{ id: "blank", entries: ["/"], index: 0 }], active: "blank", closed: [] };

/** Home routes "/" redirects to: launching on one of them shows the saved active tab. */
const HOME = new Set(["/home", "/my", "/tasks/today"]);

/** The main scroller of the page shown: the tallest scrolling area in the content panel. */
function mainScroller(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const els = Array.from(document.querySelectorAll<HTMLElement>("main .overflow-auto, main .overflow-y-auto"));
  let best: HTMLElement | null = null;
  for (const el of els) if (!best || el.clientHeight > best.clientHeight) best = el;
  return best;
}

/** Bring a tab's scroll position back once its page has rendered tall enough (up to ~1 s). */
function restoreScroll(top: number | undefined) {
  if (top == null || typeof requestAnimationFrame === "undefined") return;
  let frames = 0;
  const tick = () => {
    const el = mainScroller();
    if (el && (el.scrollHeight - el.clientHeight >= top || frames > 60)) {
      el.scrollTop = top;
      return;
    }
    frames += 1;
    if (frames <= 60) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export function createStore(saved: unknown, persist: boolean): Store {
  let state: TabsState | null = null;
  /** Set by the first URL seen: the saved tabs are restored then, never later. */
  let started = false;
  let lastUrl = "";
  /** The navigation under way for a tab; `passed` are the ones it overtook, which may still land first. */
  let pending: { url: string; at: number; passed: string[] } | null = null;
  let titleVersion = 0;
  let navigate: (url: string) => void = () => {};
  let notify: (message: string) => void = () => {};
  let flash: { id: string; at: number } | null = null;
  const titles = new Map<string, string>();
  const listeners = new Set<() => void>();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  let sending = false;
  /** The tabs changed while a save was out: one more follows it, with the newest tabs. */
  let again = false;
  let failures = 0;

  const post = (body: string, keepalive: boolean) =>
    fetch("/api/settings/tabs", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive }).then(
      (res) => res.ok,
      () => false,
    );
  // One at a time, so an older save never lands after a newer one.
  const send = async () => {
    saveTimer = null;
    if (!state) return;
    if (sending) {
      again = true;
      return;
    }
    sending = true;
    const ok = await post(JSON.stringify(serialize(state)), false);
    sending = false;
    failures = ok ? 0 : failures + 1;
    if (again) {
      again = false;
      void send();
    } else if (!ok && !saveTimer && failures <= RETRIES) saveTimer = setTimeout(() => void send(), RETRY_MS);
  };
  const save = () => {
    if (!persist || !state) return;
    failures = 0;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void send(), 400);
  };
  const set = (next: TabsState) => {
    if (next === state) return;
    state = next;
    for (const l of listeners) l();
    save();
  };
  const ensure = () => (state ??= initTabs(lastUrl || "/"));
  /**
   * Show `url` in the window, unless it already is. With another tab's page
   * still on its way it navigates even so: only that stops the router there.
   */
  const go = (url: string, scroll?: number) => {
    const under = pending;
    pending = url === lastUrl ? null : { url, at: Date.now(), passed: under ? [...under.passed, under.url] : [] };
    if (pending || under) navigate(url);
    restoreScroll(scroll);
  };
  /** Show the tab `next` makes active; the tab being left keeps its scroll position. */
  const show = (next: TabsState) => {
    const s = ensure();
    const leaving = next.active !== s.active;
    set(leaving ? setScroll(next, s.active, mainScroller()?.scrollTop ?? 0) : next);
    const t = activeTab(state!);
    // A tab left at the top is shown at the top, also when the page under it stays mounted.
    go(currentUrl(t), leaving ? (t.scroll ?? 0) : undefined);
  };
  const ping = (id: string) => {
    flash = { id, at: Date.now() };
    for (const l of listeners) l();
  };

  const store: Store = {
    // Before the first URL is seen, one blank tab (no strip) without starting the state,
    // so the first observe() still restores the saved tabs.
    get: () => state ?? BLANK,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    flash: () => flash,
    open: (raw, act) => {
      if (!isTabUrl(raw)) return;
      const r = openTab(ensure(), normalizeUrl(raw), act);
      if (r.full) {
        notify(`${MAX_TABS} tabs are open. Close one first.`);
        return;
      }
      if (act) show(r.state);
      else set(r.state);
      ping(r.id);
    },
    openIssue: (n, act) => store.open(`/issues/${n}`, act),
    switchTo: (id) => show(activate(ensure(), id)),
    close: (id) => {
      const s = ensure();
      if (s.tabs.length <= 1) return;
      if (isPinned(s, id)) {
        notify("This tab is pinned. Unpin it to close it.");
        return;
      }
      // A reopened tab comes back where it was scrolled.
      show(closeTab(id === s.active ? setScroll(s, id, mainScroller()?.scrollTop ?? 0) : s, id));
    },
    reopen: () => show(reopenClosed(ensure())),
    pin: (id) => set(pinTab(ensure(), id)),
    unpin: (id) => set(unpinTab(ensure(), id)),
    move: (id, to) => set(moveTab(ensure(), id, to)),
    number: (n) => show(activateNumber(ensure(), n)),
    cycle: (dir) => show(cycle(ensure(), dir)),
    step: (dir) => show(step(ensure(), dir)),
    observe: (url) => {
      const prev = lastUrl;
      lastUrl = url;
      if (!started) {
        started = true;
        const restored = persist ? restore(parseSaved(saved), url, HOME.has(url)) : initTabs(url);
        state = restored;
        for (const l of listeners) l();
        const t = activeTab(restored);
        if (currentUrl(t) !== url) go(currentUrl(t), t.scroll);
        return;
      }
      // The same URL again (an effect run twice) is no navigation.
      if (url === prev) return;
      // A tab's own navigation that never changed the URL (it led back here) has lapsed.
      if (pending && Date.now() - pending.at > PENDING_MS) pending = null;
      if (pending != null) {
        // A page asked for before this one landed late: this one is still coming.
        if (url !== pending.url && pending.passed.includes(url)) return;
        const was = pending.url;
        pending = null;
        // A redirect on the way (say "/" to "/my") replaces the entry the tab asked for.
        if (url !== was) {
          const cur = ensure();
          const t = activeTab(cur);
          set({ ...cur, tabs: cur.tabs.map((x) => (x.id === t.id ? { ...x, entries: x.entries.map((e, i) => (i === x.index ? url : e)) } : x)) });
        }
        return;
      }
      const keep = Date.now() - keepAt < 1000;
      keepAt = 0;
      const replace = Date.now() - replaceAt < 1000;
      replaceAt = 0;
      set(recordNavigation(ensure(), url, keep, replace));
    },
    setNavigate: (f) => {
      navigate = f;
    },
    setNotify: (f) => {
      notify = f;
    },
    setTitle: (id, url, title) => {
      if (titles.get(url) === title) return;
      titles.set(url, title);
      titleVersion += 1;
      if (state?.tabs.some((t) => t.id === id)) for (const l of listeners) l();
    },
    title: (url) => titles.get(url),
    titleVersion: () => titleVersion,
    flush: () => {
      // A save still out would end with the page: it is sent again too.
      if (!state || (!saveTimer && !sending)) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      again = false;
      const body = JSON.stringify(serialize(state));
      void post(body, new TextEncoder().encode(body).length <= KEEPALIVE_BYTES);
    },
  };
  return store;
}
