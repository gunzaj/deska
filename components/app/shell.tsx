"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, Logo } from "../icons";
import { CreateIssue } from "../issue/create-issue";
import { EditsProvider } from "../issue/edits";
import { IssuePeek } from "../issue/peek";
import { ComposeTask } from "../tasks/compose";
import { TaskPeek } from "../tasks/panel";
import { SnoozeProvider } from "../triage/snoozes";
import { useFocusTrap } from "../ui/focus-trap";
import { usePresence } from "../ui/presence";
import { WatchProvider } from "../watch/store";
import { DefaultScopeProvider } from "./team-scope";
import { NotificationsProvider } from "../tasks/notifications";
import { TasksProvider } from "../tasks/store";
import { useAppData } from "./provider";
import { CommandCenter } from "./commands";
import { ContextMenuProvider } from "./context-menu";
import { RowMenus } from "./row-menus";
import { CommandPalette } from "./palette";
import { PanelDismiss } from "./panel-dismiss";
import { GlobalShortcuts } from "./shortcuts";
import { Sidebar } from "./sidebar";
import { SidebarEdge } from "./sidebar-edge";
import { StatusBanners } from "./status-banner";
import { ConnectionBanner, ConnectionProvider } from "./connection";
import { useTasksOnly } from "./tasks-only";
import { TabsProvider, TabStrip, TabUrlSync } from "./tabs";
import { WindowTools } from "./window-tools";
import { initUiState, parseUiState, setUiState, uiState } from "@/lib/client/ui-state";
import { STANDARD_SIZE, shownWidth, type SidebarSize } from "@/lib/client/sidebar-size";
import { MainWindowLinks, SettingsWindowLinks, SettingsWindowProvider } from "./settings-window";

/**
 * Linear-style frame: a quiet sidebar on the page colour and the content in an
 * inset raised panel. On narrow screens the sidebar becomes a drawer.
 */
export function AppShell({
  children,
  savedTabs = null,
  persistTabs = false,
  savedUi = null,
  settingsWindow = false,
}: {
  children: ReactNode;
  savedTabs?: unknown;
  persistTabs?: boolean;
  /** Where the window was last time (the desktop app); null in a browser, which keeps it in `localStorage`. */
  savedUi?: unknown;
  /** The desktop app's Settings window: Settings and nothing else, with no sidebar and no tabs. */
  settingsWindow?: boolean;
}) {
  // Before anything below reads it (the Home tab, ⌘K's recent issues).
  initUiState(savedUi);
  const [drawer, setDrawer] = useState(false);
  // View › Hide Sidebar (⌃⌘S), remembered across launches. The server draws it shown or hidden as saved; a browser reads its own storage once it is up.
  const [sidebarShown, setSidebarShown] = useState(() => !(savedUi != null && parseUiState(savedUi).sidebarHidden));
  // Its width, and whether it is the rail (icons only): dragged by its edge, View › Collapse Sidebar to Icons (⌥⌘S), kept the same way.
  const [sidebarSize, setSidebarSize] = useState<SidebarSize>(() => {
    if (savedUi == null) return STANDARD_SIZE;
    const saved = parseUiState(savedUi);
    return { collapsed: saved.sidebarCollapsed, width: saved.sidebarWidth };
  });
  useEffect(() => {
    if (savedUi != null) return;
    const stored = uiState();
    if (stored.sidebarHidden) setSidebarShown(false);
    if (stored.sidebarCollapsed || stored.sidebarWidth != null) setSidebarSize({ collapsed: stored.sidebarCollapsed, width: stored.sidebarWidth });
  }, [savedUi]);
  /** `done` is false while the edge is still being dragged: drawn, not saved yet. */
  const resizeSidebar = (next: SidebarSize, done: boolean) => {
    setSidebarSize(next);
    if (done) setUiState({ sidebarCollapsed: next.collapsed, sidebarWidth: next.width });
  };
  /** Full or icons only. From a hidden sidebar it comes back as the rail: that is what was asked for. */
  const toggleRail = () => {
    const collapsed = sidebarShown ? !sidebarSize.collapsed : true;
    setSidebarSize({ ...sidebarSize, collapsed });
    setUiState(sidebarShown ? { sidebarCollapsed: collapsed } : { sidebarCollapsed: collapsed, sidebarHidden: false });
    if (!sidebarShown) setSidebarShown(true);
  };
  const rail = sidebarSize.collapsed;
  const toggleSidebar = () =>
    setSidebarShown((shown) => {
      setUiState({ sidebarHidden: shown });
      return !shown;
    });
  const path = usePathname();
  const tasksOnly = useTasksOnly();
  useEffect(() => setDrawer(false), [path]);

  if (settingsWindow) return <SettingsWindowShell>{children}</SettingsWindowShell>;

  return (
    <TabsProvider saved={savedTabs} persist={persistTabs}>
    <ConnectionProvider>
      <EditsProvider>
        <TasksProvider>
          <NotificationsProvider>
            <SnoozeProvider>
            <DefaultScopeProvider>
            <WatchProvider>
            <ContextMenuProvider>
            <div className="flex h-dvh overflow-hidden" data-app-shell data-sidebar={sidebarShown ? "shown" : "hidden"}>
              <aside className={`relative hidden shrink-0 flex-col ${sidebarShown ? "md:flex" : ""}`} style={{ width: shownWidth(sidebarSize) }} data-app-sidebar data-sidebar-size={rail ? "rail" : "full"}>
                {/* The Mac window's title bar runs through here: room for the traffic lights, and a place to drag the window by. */}
                <div aria-hidden data-titlebar-space data-window-drag className="hidden shrink-0" />
                <div className="min-h-0 flex-1">
                  <Sidebar rail={rail} onToggleRail={toggleRail} />
                </div>
                <SidebarEdge size={sidebarSize} onChange={resizeSidebar} />
              </aside>

              <MobileDrawer open={drawer} onClose={() => setDrawer(false)}>
                <Sidebar onNavigate={() => setDrawer(false)} />
              </MobileDrawer>

              <div className={`flex min-w-0 flex-1 flex-col md:py-2 md:pr-2 ${sidebarShown ? "" : "md:pl-2"}`} data-app-content>
                {/*
                  The top of the window: the tabs, and at the right the window's tools (New, search, the bell).
                  A narrow screen has the menu button and the tools in one row, and the tabs under it.
                */}
                <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto]" data-window-top>
                  <div className="col-start-1 row-start-1 flex h-11 items-center gap-2 border-b border-line pl-3 md:hidden" data-mobile-bar data-window-drag>
                    <button type="button" aria-label="Open menu" onClick={() => setDrawer(true)} className="grid size-8 place-items-center rounded-md hover:bg-hover active:bg-active">
                      <Icon name="sidebar" size={16} />
                    </button>
                    <Logo size={20} />
                    <span className="font-semibold">Deska</span>
                  </div>
                  <WindowTools className="col-start-2 row-start-1 h-11 border-b border-line pl-2 pr-3 md:h-9 md:items-end md:border-b-0 md:pb-1 md:pr-0" />
                  <div className="col-span-2 row-start-2 min-w-0 md:col-span-1 md:col-start-1 md:row-start-1">
                    <TabStrip />
                  </div>
                </div>
                <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface md:rounded-xl md:border md:border-line">
                  <StatusBanners />
                  {!tasksOnly && <ConnectionBanner />}
                  {!tasksOnly && <SampleBanner />}
                  {children}
                </main>
              </div>
              <Suspense>
                <TabUrlSync />
                <IssuePeek />
                <TaskPeek />
                <PanelDismiss />
                <CommandCenter sidebarShown={sidebarShown} sidebarCollapsed={rail} onToggleSidebar={toggleSidebar} onToggleRail={toggleRail} />
                <MainWindowLinks />
              </Suspense>
              <ComposeTask />
              <CreateIssue />
              <CommandPalette />
              <GlobalShortcuts />
              <RowMenus />
            </div>
            </ContextMenuProvider>
            </WatchProvider>
            </DefaultScopeProvider>
            </SnoozeProvider>
          </NotificationsProvider>
        </TasksProvider>
      </EditsProvider>
    </ConnectionProvider>
    </TabsProvider>
  );
}

/**
 * The Settings window (DESIGN-PASS-2 D-09): the same data and stores as the
 * main window, so every settings page works as it does there, and none of its
 * frame. Its one tab is never saved: the main window's tabs are what a relaunch
 * restores.
 */
function SettingsWindowShell({ children }: { children: ReactNode }) {
  return (
    <SettingsWindowProvider value>
      <TabsProvider saved={null} persist={false}>
        <ConnectionProvider>
          <EditsProvider>
            <TasksProvider>
              <NotificationsProvider>
                <SnoozeProvider>
                  <DefaultScopeProvider>
                    <WatchProvider>
                      <div className="flex h-dvh flex-col overflow-hidden bg-surface" data-settings-window>
                        {children}
                      </div>
                      <Suspense>
                        <TabUrlSync />
                        <SettingsWindowLinks />
                      </Suspense>
                    </WatchProvider>
                  </DefaultScopeProvider>
                </SnoozeProvider>
              </NotificationsProvider>
            </TasksProvider>
          </EditsProvider>
        </ConnectionProvider>
      </TabsProvider>
    </SettingsWindowProvider>
  );
}

/**
 * The narrow-screen menu drawer: a dialog that moves focus in on open, traps
 * Tab, closes on Escape and returns focus to the opener on close. Closed, it
 * slides back out to the left as a still copy (`usePresence`): the sidebar in
 * it is unmounted and the trap has let go.
 */
function MobileDrawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open, "--dur-2", ref);
  useFocusTrap(ref, open, { escape: () => onClose() });
  if (!mounted) return null;
  return (
    <div inert={closing} aria-hidden={closing || undefined} data-closing={closing ? "" : undefined} className={`fixed inset-0 z-40 md:hidden ${closing ? "pointer-events-none" : ""}`}>
      <button type="button" aria-label="Close menu" className={`${closing ? "anim-fade-out" : "anim-fade"} absolute inset-0 bg-underlay`} onClick={onClose} />
      <div
        ref={ref}
        role={closing ? undefined : "dialog"}
        aria-modal={closing ? undefined : "true"}
        aria-label={closing ? undefined : "Menu"}
        className={`${closing ? "anim-slide-out" : "anim-slide"} absolute inset-y-0 left-0 w-[264px] bg-bg shadow-modal [--slide-x:-16px]`}
      >
        {closing ? null : children}
      </div>
    </div>
  );
}

/** Shown whenever the app is rendering the generated preview instead of a synced cache. */
function SampleBanner() {
  const { data } = useAppData();
  if (!data.meta.demo) return null;
  return (
    <p className="shrink-0 border-b border-line bg-banner-warning px-3 py-1.5 text-dsm text-warning">
      Sample data. Titles, numbers, and assignees on this preview are generated in Deska.
    </p>
  );
}

/** Standard page frame: header row (title + actions), optional toolbar, scrolling body. */
export function Page({
  title,
  titleAs: Title = "h1",
  icon,
  actions,
  toolbar,
  summary,
  children,
}: {
  title: ReactNode;
  /** `div` when the page's content carries its own h1 (Home's greeting): one h1 per page. */
  titleAs?: "h1" | "div";
  icon?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  /** A line of facts under the header, for what the header has no room for on a phone. */
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        {icon && <span className="text-faint">{icon}</span>}
        <Title className="min-w-0 flex-1 truncate text-dmd font-semibold">{title}</Title>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </header>
      {summary}
      {toolbar && <div className="shrink-0 border-b border-line px-3 py-2">{toolbar}</div>}
      <div className="relative min-h-0 flex-1 overflow-auto">{children}</div>
    </>
  );
}
