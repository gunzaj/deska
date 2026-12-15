"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { activeTab, currentUrl, issueOfUrl, isTabUrl, type Tab, type TabsState } from "@/lib/client/tabs";
import { claimsAltArrow, keyboardBusy } from "@/lib/client/keyboard";
import { NotificationBell } from "../tasks/notifications";
import { createStore, type Store } from "./tab-store";

/**
 * ⌘W on the last tab closes the window. The desktop app hides it instead
 * (§5.1), and has to be asked: a window its page closes is destroyed.
 */
export function closeWindow() {
  const hide = window.deska?.hideWindow;
  if (hide) void hide();
  else window.close();
}
import { Icon, type IconName } from "../icons";
import { Popover } from "../ui/popover";
import { useToast } from "../ui/toast";
import { rememberIssue } from "./open-issue";
import { useAppData } from "./provider";
import { useTasksOnly } from "./tasks-only";
import { startPath } from "@/lib/tasks/model";
import { usePrefs } from "../tasks/notifications";

const TabsContext = createContext<Store | null>(null);

export function useTabs(): Store | null {
  return useContext(TabsContext);
}

function useTabsState(store: Store): TabsState {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** Open an issue in a tab from a click: background, or switching with ⇧. Null outside the provider. */
export function useOpenIssueInTab() {
  const store = useTabs();
  return useCallback(
    (n: number, activateIt = false) => {
      if (!store) return;
      rememberIssue(n);
      store.openIssue(n, activateIt);
    },
    [store],
  );
}

/** The page inside the app shell an anchor points at, if any (never onboarding or the API: no tabs there). */
function appHref(a: HTMLAnchorElement): string | null {
  if (a.target === "_blank" || a.hasAttribute("download")) return null;
  const raw = a.getAttribute("href");
  return isTabUrl(raw) ? raw : null;
}

/** ⌘ on macOS, Ctrl elsewhere. On macOS Ctrl+W, Ctrl+T and the like edit text, so Ctrl is never the tab key there. */
function modKey(e: KeyboardEvent | MouseEvent): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
}

/** What a modified or middle click on `target` opens in a tab, if anything. */
function tabTarget(target: EventTarget | null, meta: boolean): string | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>("[data-tab-issue]");
  if (el) {
    // List rows: ⌘-click on the number or title opens a tab, elsewhere it multi-selects.
    if (meta && el.hasAttribute("data-tab-title-only") && !target.closest("[data-tab-title]")) return null;
    const n = Number(el.dataset.tabIssue);
    return Number.isInteger(n) && n > 0 ? `/issues/${n}` : null;
  }
  const a = target.closest("a");
  return a ? appHref(a) : null;
}

/** Keys and clicks for tabs, mounted once with the provider. */
function TabInput({ store }: { store: Store }) {
  const { toast } = useToast();
  useEffect(() => store.setNotify((message) => toast({ message })), [store, toast]);
  useEffect(() => {
    const modal = () => !!document.querySelector('[role="dialog"][aria-modal="true"]');
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    // One press can arrive twice: a mouse's Back button as a button and as a
    // swipe, a key as a key and as the menu's shortcut. The second one is dropped.
    let last = { at: 0, dir: 0, from: "" };
    const stepFrom = (from: string, dir: 1 | -1) => {
      const now = Date.now();
      if (last.dir === dir && last.from !== from && now - last.at < 250) return;
      last = { at: now, dir, from };
      store.step(dir);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // ⌘← / ⌘→ (Alt+← / Alt+→ off macOS), as in a browser; in a text field they move the caret.
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.shiftKey && (mac ? e.metaKey && !e.altKey && !e.ctrlKey : e.altKey && !e.metaKey && !e.ctrlKey)) {
        if (keyboardBusy(e) || (!mac && claimsAltArrow(e))) return;
        e.preventDefault();
        e.stopPropagation();
        stepFrom("key", e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab") {
        if (store.get().tabs.length < 2 || modal()) return;
        e.preventDefault();
        store.cycle(e.shiftKey ? -1 : 1);
        return;
      }
      if (!modKey(e) || e.altKey || modal()) return;
      const code = e.code;
      if (code === "KeyW" && !e.shiftKey) {
        e.preventDefault();
        const s = store.get();
        if (s.tabs.length > 1) store.close(s.active);
        else closeWindow();
      } else if (code === "KeyT" && e.shiftKey) {
        e.preventDefault();
        store.reopen();
      } else if (/^Digit[1-9]$/.test(code) && !e.shiftKey) {
        if (store.get().tabs.length < 2) return;
        e.preventDefault();
        store.number(Number(code.slice(5)));
      } else if (code === "BracketLeft" || code === "BracketRight") {
        e.preventDefault();
        const dir = code === "BracketLeft" ? -1 : 1;
        if (e.shiftKey) store.cycle(dir);
        else stepFrom("key", dir);
      }
    };
    // Nothing else sees it: not the row (no panel, no selection) and not the
    // panel's outside-click rule, which listens on window too.
    const consume = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const open = (e: MouseEvent, url: string) => {
      consume(e);
      const n = issueOfUrl(url);
      if (n != null) rememberIssue(n);
      store.open(url, e.shiftKey);
    };
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || !modKey(e) || e.altKey) return;
      const url = tabTarget(e.target, true);
      if (url) open(e, url);
    };
    const onAux = (e: MouseEvent) => {
      if (e.button !== 1) return;
      const url = tabTarget(e.target, false);
      if (url) open(e, url);
    };
    // Middle-button down: no autoscroll over something that opens a tab.
    const onDown = (e: MouseEvent) => {
      if (e.button === 1 && tabTarget(e.target, false)) e.preventDefault();
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    // The mouse's Back and Forward buttons step through the tab's own history.
    const onUp = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      stepFrom("button", e.button === 3 ? -1 : 1);
    };
    // The desktop app: the Go menu, and a mouse whose Back/Forward buttons
    // arrive as a swipe (macOS) or an app command (Windows, Linux).
    const off = window.deska?.onHistoryStep?.((dir, from) => {
      if (from === "menu" && modal()) return;
      stepFrom(from, dir);
    });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("auxclick", onAux, true);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("mouseup", onUp, true);
    // Closing the window: what changed in the last moment is still saved.
    window.addEventListener("pagehide", store.flush);
    return () => {
      off?.();
      window.removeEventListener("pagehide", store.flush);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("auxclick", onAux, true);
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("mouseup", onUp, true);
    };
  }, [store]);
  return null;
}

/** Follows the window's URL into the active tab. Needs a Suspense boundary (search params). */
export function TabUrlSync() {
  const store = useTabs();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const qs = params.toString();
  const url = qs ? `${path}?${qs}` : path;
  useEffect(() => {
    store?.setNavigate((u) => router.replace(u, { scroll: false }));
  }, [store, router]);
  useEffect(() => {
    store?.observe(url);
    // The page's own heading names its tab (an issue tab is named from the data).
    if (!store) return;
    const id = store.get().active;
    const t = setTimeout(() => {
      const h = document.querySelector("main h1")?.textContent?.trim();
      if (h) store.setTitle(id, url, h.slice(0, 120));
    }, 250);
    return () => clearTimeout(t);
  }, [store, url]);
  return null;
}

export function TabsProvider({ saved, persist, children }: { saved: unknown; persist: boolean; children: ReactNode }) {
  const [store] = useState(() => createStore(saved, persist));
  return (
    <TabsContext.Provider value={store}>
      <TabInput store={store} />
      {children}
    </TabsContext.Provider>
  );
}

const PAGE_TITLES: Record<string, string> = {
  "/home": "Home",
  "/my": "My Issues",
  "/triage": "Triage",
  "/watching": "Watching",
  "/issues": "All Issues",
  "/backlog": "Backlog",
  "/board": "Board",
  "/releases": "Releases",
  "/epics": "Epics",
  "/insights": "Insights",
  "/views": "Views",
  "/settings": "Settings",
  "/tasks": "Inbox",
  "/tasks/all": "All Tasks",
  "/tasks/today": "Today",
  "/tasks/upcoming": "Upcoming",
  "/tasks/completed": "Completed",
};

/**
 * The icon a page's tab shows. Each page has its own, so a pinned page tab
 * collapsed to just its icon still says which page it is.
 */
function pageIcon(path: string): IconName {
  if (path === "/home" || path === "/") return "home";
  if (path === "/my") return "user";
  if (path === "/watching") return "star";
  if (path === "/backlog") return "list";
  if (path === "/board") return "board";
  if (path === "/epics") return "epic";
  if (path === "/insights") return "chart";
  if (path.startsWith("/settings")) return "sliders";
  if (path === "/tasks") return "inbox";
  if (path === "/tasks/all") return "list";
  if (path === "/tasks/today") return "star";
  if (path === "/tasks/upcoming") return "calendar";
  if (path === "/tasks/completed") return "circleCheck";
  if (path.startsWith("/triage")) return "inbox";
  if (path.startsWith("/releases")) return "rocket";
  if (path.startsWith("/views")) return "table";
  if (path.startsWith("/tasks/views/")) return "sliders";
  if (path.startsWith("/tasks/p/")) return "box";
  if (path.startsWith("/tasks/l/")) return "tag";
  if (path.startsWith("/teams/")) return "users";
  return "layers";
}

/** `titles` is the store's title version: a new title gives a new function, so labels follow it. */
function useTabLabel(store: Store, titles: number) {
  const { byNumber } = useAppData();
  return useCallback(
    (t: Tab): { label: string; issue: boolean; icon: IconName } => {
      const url = currentUrl(t);
      const n = issueOfUrl(url);
      if (n != null) {
        const i = byNumber.get(n);
        return { label: i ? `#${n} ${i.title}` : `#${n}`, issue: true, icon: "circleDot" };
      }
      const path = url.split("?")[0]!;
      return { label: store.title(url) ?? PAGE_TITLES[path] ?? "Deska", issue: false, icon: pageIcon(path) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `titles` stands for what store.title() returns
    [byNumber, store, titles],
  );
}

/**
 * The bell, then ← → for the active tab's own history (greyed out with nowhere
 * to go). In the Mac app they follow the traffic lights: over the
 * sidebar's top when it is full, at the start of this strip otherwise
 * (app/styles/window.css).
 */
function TitlebarCluster({ store, s }: { store: Store; s: TabsState }) {
  const t = activeTab(s);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const cls = "grid size-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:text-faint disabled:opacity-50";
  return (
    <div className="flex shrink-0 items-center gap-1" data-titlebar-cluster>
      {/* A narrow screen has the bell in the window tools: its strip shows only with two tabs or more. */}
      <div className="hidden md:block">
        <NotificationBell />
      </div>
      <div className="flex shrink-0 items-center" data-history-buttons>
        <button type="button" aria-label="Go back" title={`Back (${mac ? "⌘[" : "Ctrl+["})`} disabled={t.index <= 0} onClick={() => store.step(-1)} className={cls}>
          <Icon name="chevronLeft" size={16} />
        </button>
        <button type="button" aria-label="Go forward" title={`Forward (${mac ? "⌘]" : "Ctrl+]"})`} disabled={t.index >= t.entries.length - 1} onClick={() => store.step(1)} className={cls}>
          <Icon name="chevronRight" size={16} />
        </button>
      </div>
    </div>
  );
}

/** The line a dragged tab would land on. */
function DropLine() {
  return <div aria-hidden className="h-5 w-0.5 shrink-0 rounded-full bg-brand" data-tab-drop />;
}

/**
 * The strip above the content: the bell, Back and Forward, then the tabs once there are
 * two or more (or one pinned: a pin is a deliberate choice, so it shows). With
 * one tab only the buttons show, and only on a wide window (a narrow one keeps
 * the room for the page).
 */
export function TabStrip() {
  const store = useTabs();
  if (!store) return null;
  return <Strip store={store} />;
}

function Strip({ store }: { store: Store }) {
  const s = useTabsState(store);
  // Their own subscriptions: a flash or a new title leaves the tabs themselves unchanged.
  const flash = useSyncExternalStore(store.subscribe, store.flash, () => null);
  const titles = useSyncExternalStore(store.subscribe, store.titleVersion, () => 0);
  const label = useTabLabel(store, titles);
  // A new tab opens on the start page (HOME-SPEC §3.1).
  const home = startPath(usePrefs().prefs.startPage, useTasksOnly());
  const [lit, setLit] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The tab being dragged, if any, and where it would land. */
  const [drag, setDrag] = useState<{ id: string; over: number } | null>(null);
  const dragging = useRef<string | null>(null);
  /** The tab whose right-click menu is open, anchored to the tab it was opened on. */
  const [menu, setMenu] = useState<string | null>(null);
  const menuAnchor = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!flash || Date.now() - flash.at > 1000) return;
    setLit(flash.id);
    list.current?.querySelector(`[data-tab-id="${CSS.escape(flash.id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const t = setTimeout(() => setLit(null), 900);
    return () => clearTimeout(t);
  }, [flash]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [s.active]);
  const labels = useMemo(() => new Map(s.tabs.map((t) => [t.id, label(t)])), [s.tabs, label]);
  const pinnedCount = s.tabs.filter((t) => t.pinned).length;
  const many = s.tabs.length >= 2 || pinnedCount > 0;
  const menued = menu ? s.tabs.find((t) => t.id === menu) : undefined;
  // The side panels start below the strip, so they never cover it (they only
  // sit beside the page on a wide window, where the strip always shows).
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--tab-strip-h", "2.25rem");
    return () => {
      root.style.removeProperty("--tab-strip-h");
    };
  }, []);

  const focusTab = (i: number) => {
    const t = s.tabs[(i + s.tabs.length) % s.tabs.length]!;
    store.switchTo(t.id);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(t.id)}"]`)?.focus());
  };

  /** Where a drop at `clientX` lands: an insertion place in the strip, counting the dragged tab. */
  const dropAt = (clientX: number): number => {
    const els = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-tab-id]") ?? []);
    for (let i = 0; i < els.length; i++) {
      const r = els[i]!.getBoundingClientRect();
      if (clientX < r.left + r.width / 2) return i;
    }
    return els.length;
  };

  return (
    <div className={`h-9 shrink-0 items-end gap-1 px-1 pb-1 md:px-0 ${many ? "flex" : "hidden md:flex"}`} data-tab-strip data-window-drag>
      <TitlebarCluster store={store} s={s} />
      {many && (
      <div
        ref={list}
        role="tablist"
        aria-label="Open tabs"
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        onKeyDown={(e) => {
          const at = s.tabs.findIndex((t) => t.id === s.active);
          if (e.key === "ArrowRight") {
            e.preventDefault();
            focusTab(at + 1);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            focusTab(at - 1);
          } else if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            store.close(s.active);
          }
        }}
        onDragOver={(e) => {
          const id = dragging.current;
          if (!id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          const over = dropAt(e.clientX);
          setDrag((d) => (d && d.over === over ? d : { id, over }));
        }}
        onDrop={(e) => {
          const id = dragging.current;
          dragging.current = null;
          setDrag(null);
          if (!id) return;
          e.preventDefault();
          const from = s.tabs.findIndex((t) => t.id === id);
          // The strip counts the dragged tab; the model counts the tabs without it.
          const to = dropAt(e.clientX);
          store.move(id, to > from ? to - 1 : to);
        }}
      >
        {s.tabs.map((t, i) => {
          const on = t.id === s.active;
          const { label: text, issue, icon } = labels.get(t.id)!;
          const isPinned = t.pinned === true;
          // A pinned page tab is only its icon until hovered, like a browser's;
          // the page icons differ, so it still says which page it is.
          const compact = isPinned && !issue;
          const cls = on
            ? "border border-line bg-surface text-fg"
            : isPinned
              ? "border border-line-soft bg-surface text-muted hover:bg-hover active:bg-active hover:text-fg"
              : "border border-transparent text-muted hover:bg-hover active:bg-active hover:text-fg";
          return (
            <Fragment key={t.id}>
              {drag && drag.over === i && <DropLine />}
              <div
                role="tab"
                aria-selected={on}
                aria-label={compact ? text : undefined}
                tabIndex={on ? 0 : -1}
                title={text}
                draggable
                data-tab-id={t.id}
                data-pinned={isPinned ? "" : undefined}
                data-flash={lit === t.id ? "" : undefined}
                onClick={() => store.switchTo(t.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  menuAnchor.current = e.currentTarget;
                  setMenu(t.id);
                }}
                onAuxClick={(e) => {
                  if (e.button !== 1) return;
                  e.preventDefault();
                  store.close(t.id);
                }}
                onMouseDown={(e) => {
                  if (e.button === 1) e.preventDefault();
                }}
                onDragStart={(e) => {
                  dragging.current = t.id;
                  e.dataTransfer.effectAllowed = "move";
                  // A type of its own: dropped elsewhere (a note, a text field) it must not paste an id.
                  e.dataTransfer.setData("application/x-deska-tab", t.id);
                  setDrag({ id: t.id, over: -1 });
                }}
                onDragEnd={() => {
                  dragging.current = null;
                  setDrag(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    store.switchTo(t.id);
                  }
                }}
                // No fade and no growing on hover (DESIGN-PASS-2 §8.1, §8.7): a tab
                // switch is there on the next frame, and a compact tab keeps its
                // width, with its name in the tooltip and Unpin in its menu.
                className={`group flex h-7 cursor-default items-center rounded-lg text-dsm outline-none focus-visible:ring-2 focus-visible:ring-focus ${cls} ${
                  compact ? "w-9 shrink-0 justify-center px-0" : "min-w-[7rem] max-w-[14rem] flex-1 gap-1.5 pl-2.5 pr-1"
                } ${drag?.id === t.id ? "opacity-40" : ""} ${lit === t.id ? "ring-2 ring-brand-border" : ""}`}
              >
                <Icon name={isPinned && !compact ? "pin" : icon} size={12} className={`shrink-0 ${isPinned && !compact ? "text-brand-text" : "text-faint"}`} />
                {!compact && <span className="min-w-0 flex-1 truncate">{text}</span>}
                {compact ? null : isPinned ? (
                  // A pinned tab has no close button: it has to be unpinned first.
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Unpin ${text}`}
                    title="Unpin Tab"
                    onClick={(e) => {
                      e.stopPropagation();
                      store.unpin(t.id);
                    }}
                    className="grid size-5 shrink-0 place-items-center rounded text-faint opacity-0 hover:bg-active hover:text-fg group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Icon name="pinOff" size={12} />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={`Pin ${text}`}
                      title="Pin Tab"
                      onClick={(e) => {
                        e.stopPropagation();
                        store.pin(t.id);
                      }}
                      className="grid size-5 shrink-0 place-items-center rounded text-faint opacity-0 hover:bg-active hover:text-fg group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Icon name="pin" size={12} />
                    </button>
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={`Close ${text}`}
                      title="Close Tab (⌘W)"
                      onClick={(e) => {
                        e.stopPropagation();
                        store.close(t.id);
                      }}
                      className={`grid size-5 shrink-0 place-items-center rounded text-faint hover:bg-active hover:text-fg ${on ? "" : "opacity-0 group-hover:opacity-100"}`}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </>
                )}
              </div>
              {pinnedCount > 0 && i === pinnedCount - 1 && pinnedCount < s.tabs.length && (
                <div aria-hidden className="mx-0.5 h-4 w-px shrink-0 rounded-full bg-line" data-pinned-divider />
              )}
            </Fragment>
          );
        })}
        {drag && drag.over === s.tabs.length && <DropLine />}
      </div>
      )}
      {many && (
      <button
        type="button"
        aria-label="New Tab"
        title="New Tab"
        onClick={() => store.open(home, true)}
        className="grid size-7 shrink-0 place-items-center rounded-lg text-faint hover:bg-hover active:bg-active hover:text-fg"
      >
        <Icon name="plus" size={14} />
      </button>
      )}
      <Popover anchor={menuAnchor} open={menued != null} onClose={() => setMenu(null)} label="Tab actions" width={180}>
        {menued && (
          <div className="p-1">
            <button
              type="button"
              onClick={() => {
                const id = menued.id;
                setMenu(null);
                if (menued.pinned) store.unpin(id);
                else store.pin(id);
              }}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-dsm hover:bg-hover"
            >
              <Icon name={menued.pinned ? "pinOff" : "pin"} size={13} className="text-faint" />
              {menued.pinned ? "Unpin Tab" : "Pin Tab"}
            </button>
          </div>
        )}
      </Popover>
    </div>
  );
}
