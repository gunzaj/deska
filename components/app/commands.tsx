"use client";

// Where every command is run (DESIGN-PASS-2 §5.2). A menu-bar item, a ⌘
// shortcut and (DP3) a context-menu item all name a command from
// desktop/menu-state.ts; this component runs it against whatever is focused,
// selected or open, and tells the menu bar what applies right now so that its
// items are greyed, ticked and named to match.
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { APPEARANCES, GO_PAGES, TASK_SCHEDULES, type Appearance, type MenuCommand, type MenuState, type TaskSchedule } from "@/desktop/menu-state";
import { isSelection, issueTargets, listTarget, subscribeListTarget } from "@/lib/client/command-target";
import { INBOX_OPTION } from "@/desktop/row-menus";
import { COMMAND_EVENT, confirmedState, goPath, isGoPage, menuEchoesKey, scheduleDay, shortcutsFor, yieldsToTextField, type CommandDetail, type CommandOn, type KeyPress } from "@/lib/client/commands";
import { keyboardBusy } from "@/lib/client/keyboard";
import { issueLink, pageLink, taskLink } from "@/lib/client/deska-link";
import { issueClip, taskClip, writeClip, type RowClip } from "@/lib/client/row-clipboard";
import { EDITING_OFF } from "@/lib/client/edit";
import { sprintOn } from "@/lib/client/explorer";
import { reschedule } from "@/lib/client/reschedule";
import { issueOfUrl, type TabsState } from "@/lib/client/tabs";
import type { ClientIssue } from "@/lib/client/types";
import { undoStack } from "@/lib/client/undo-stack";
import { startPath } from "@/lib/tasks/model";
import { parseIssueNumber } from "@/lib/views/issue-number";
import { useAiReady } from "../ai/use-ai-ready";
import { requestBulk } from "../explorer/bulk";
import { requestAiTriage } from "../issue/ai-suggestion";
import { openCreateIssue } from "../issue/create-issue";
import { useIssueEdits } from "../issue/edits";
import { openPicker } from "../issue/field-picker";
import { usePrefs, useToday } from "../tasks/notifications";
import { closeTask, openTask, PICK_DATE_EVENT, TASK_PARAM } from "../tasks/open-task";
import { useTasks } from "../tasks/store";
import { btn } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { useToast } from "../ui/toast";
import { useWatchlist } from "../watch/store";
import { PEEK_PARAM, peekedIssue, useOpenIssue } from "./open-issue";
import { HELP_EVENT, PALETTE_EVENT } from "./palette";
import { useAppData, useAppTheme } from "./provider";
import { openSettings } from "../settings/store";
import { CUSTOMIZE_SIDEBAR_EVENT } from "./sidebar-customize";
import { closeWindow, useOpenIssueInTab, useTabs } from "./tabs";
import { useTasksOnly } from "./tasks-only";

/** Open in New Tab and Open on GitHub stop here: nobody means sixty tabs. */
const OPEN_MAX = 10;
/** Shortcuts another key handler already answers (the tab strip, the palette). The menu items still run here. */
const KEYED_ELSEWHERE: ReadonlySet<MenuCommand> = new Set(["tab.close", "tab.reopen", "tab.prev", "tab.next", "palette.open"]);

const noTabs = (): TabsState | null => null;
const noSubscribe = () => () => {};

function isTextField(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null;
  return !!e && (e.tagName === "INPUT" || e.tagName === "TEXTAREA" || e.tagName === "SELECT" || e.isContentEditable === true);
}

export function CommandCenter({
  sidebarShown,
  sidebarCollapsed,
  onToggleSidebar,
  onToggleRail,
}: {
  sidebarShown: boolean;
  /** The sidebar is the rail: icons only. */
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onToggleRail: () => void;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const { data, byNumber } = useAppData();
  const meta = data.meta;
  const tasksOnly = useTasksOnly();
  const { theme, setTheme } = useAppTheme();
  const tabs = useTabs();
  const tabsState = useSyncExternalStore(tabs?.subscribe ?? noSubscribe, tabs?.get ?? noTabs, tabs?.get ?? noTabs);
  const home = startPath(usePrefs().prefs.startPage, tasksOnly);
  const { tasks, projects, openCompose, update, toggleComplete, remove } = useTasks();
  const { today, tz } = useToday();
  const { edit } = useIssueEdits();
  const { isWatching, toggle: toggleWatch } = useWatchlist();
  const { toast } = useToast();
  const openIssue = useOpenIssue();
  // A `deska://issue/…` link: main asks this window to show the issue in the side panel (DESIGN-PASS-2 §10).
  useEffect(() => window.deska?.onOpenIssue?.((n) => openIssue(n)), [openIssue]);
  const openInTab = useOpenIssueInTab();
  const ai = useAiReady();
  const list = useSyncExternalStore(subscribeListTarget, listTarget, () => null);
  const [stack] = useState(undoStack);
  const undoName = useSyncExternalStore(
    (l) => stack.subscribe(l),
    () => stack.undoName,
    () => null,
  );
  const redoName = useSyncExternalStore(
    (l) => stack.subscribe(l),
    () => stack.redoName,
    () => null,
  );

  // Where the keyboard is: a task row, and whether a text field has it (Undo is then the field's own).
  const [focus, setFocus] = useState<{ task: string | null; editing: boolean }>({ task: null, editing: false });
  useEffect(() => {
    const read = () => {
      const el = document.activeElement as HTMLElement | null;
      const task = el?.closest<HTMLElement>("[data-task-row]")?.dataset.taskRow ?? null;
      const editing = isTextField(el);
      setFocus((prev) => (prev.task === task && prev.editing === editing ? prev : { task, editing }));
    };
    // After the blur the next element has the focus (or nothing has).
    const later = () => window.setTimeout(read, 0);
    document.addEventListener("focusin", read);
    document.addEventListener("focusout", later);
    return () => {
      document.removeEventListener("focusin", read);
      document.removeEventListener("focusout", later);
    };
  }, []);

  // The issue being read: the side panel's, or the issue page's.
  const openNumber = parseIssueNumber(params.get(PEEK_PARAM)) ?? issueOfUrl(path);
  const openOne = !tasksOnly && openNumber != null ? (byNumber.get(openNumber) ?? null) : null;
  const shownTargets = useMemo(() => (tasksOnly ? [] : issueTargets(list, openOne)), [tasksOnly, list, openOne]);
  const allWatched = (issues: readonly ClientIssue[]) => issues.length > 0 && issues.every((i) => isWatching("issue", i.nodeId));

  // The task: the focused row, else the one open in the panel.
  const taskId = focus.task ?? params.get(TASK_PARAM);
  const shownTask = taskId ? (tasks.find((t) => t.id === taskId) ?? null) : null;

  const [closing, setClosing] = useState<ClientIssue | null>(null);

  /** Whether a command has something to act on. A shortcut with nothing to do is left to the page. */
  const can = (command: MenuCommand): boolean => {
    if (command.startsWith("issue.") && command !== "issue.new") return shownTargets.length > 0;
    if (command.startsWith("task.") && command !== "task.new") return shownTask != null;
    if (command === "undo") return undoName != null;
    if (command === "redo") return redoName != null;
    // In a browser ⌘F stays the browser's own unless this page has a list to search.
    if (command === "find") return document.querySelector("[data-list-search]") != null || window.deska != null;
    return true;
  };

  const refuseWrite = (): boolean => {
    if (meta.writeMode) return false;
    toast({ message: meta.editOffReason ?? EDITING_OFF });
    return true;
  };
  /** The pickers live with the issue: show it, then ask for the picker. */
  const withIssueShown = (i: ClientIssue, then: () => void) => {
    const shown = peekedIssue() === i.number || issueOfUrl(path) === i.number;
    if (!shown) openIssue(i.number);
    window.setTimeout(then, shown ? 0 : 150);
  };
  const copy = (text: string, message: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toast({ message }),
      () => toast({ kind: "error", message: "Could not copy: the clipboard is not available." }),
    );
  };
  const several = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

  /** A copy this component asked for: the next `copy` event carries it, whatever is focused. */
  const copying = useRef<RowClip | null>(null);
  /**
   * Copy rows in the three formats (§6). Through the page's own Copy, so the
   * address goes along as a URL; where the page may not start a copy (no user
   * gesture), the text and the link still go through the clipboard API.
   */
  const copyRows = (clip: RowClip, message: string) => {
    copying.current = clip;
    let done = false;
    try {
      done = document.execCommand("copy");
    } catch {
      done = false;
    }
    const taken = copying.current === null;
    copying.current = null;
    if (done && taken) {
      toast({ message });
      return;
    }
    const items = typeof ClipboardItem === "undefined" ? null : [new ClipboardItem({ "text/plain": new Blob([clip.text], { type: "text/plain" }), "text/html": new Blob([clip.html], { type: "text/html" }) })];
    void (items ? navigator.clipboard.write(items) : navigator.clipboard.writeText(clip.text)).then(
      () => toast({ message }),
      () => toast({ kind: "error", message: "Could not copy: the clipboard is not available." }),
    );
  };

  const run = (command: MenuCommand, arg?: string, on?: CommandOn) => {
    // A right-click names its rows; anything else acts on what is selected, open or focused.
    const targets = on?.issues ? on.issues.map((n) => byNumber.get(n)).filter((i): i is ClientIssue => i != null) : shownTargets;
    const one = targets.length === 1 ? targets[0]! : null;
    const watched = allWatched(targets);
    const bulk = !on?.issues && isSelection(list);
    const task = on?.task ? (tasks.find((t) => t.id === on.task) ?? null) : shownTask;
    switch (command) {
      // File
      case "task.new":
        openCompose();
        return;
      case "issue.new":
        if (!tasksOnly && !refuseWrite()) openCreateIssue();
        return;
      case "tab.new":
        tabs?.open(home, true);
        return;
      case "tab.close": {
        const s = tabs?.get();
        // The last tab closes the window; the desktop app hides it instead (§5.1).
        if (s && s.tabs.length > 1) tabs!.close(s.active);
        else closeWindow();
        return;
      }
      case "tab.reopen":
        tabs?.reopen();
        return;
      case "tab.prev":
      case "tab.next":
        tabs?.cycle(command === "tab.prev" ? -1 : 1);
        return;
      case "data.export": {
        const a = document.createElement("a");
        a.href = "/api/local-data/export";
        a.download = "";
        a.click();
        return;
      }
      case "data.import":
        openSettings({ page: "data" });
        return;
      // Edit
      case "undo":
        void stack.undo();
        return;
      case "redo":
        void stack.redo();
        return;
      case "find": {
        const search = document.querySelector<HTMLInputElement>("[data-list-search]");
        if (search) {
          search.focus();
          search.select();
        } else window.dispatchEvent(new CustomEvent(PALETTE_EVENT));
        return;
      }
      case "palette.open":
        window.dispatchEvent(new CustomEvent(PALETTE_EVENT));
        return;
      // Deska, View, Go, Help
      case "settings.open":
        openSettings();
        return;
      case "sidebar.toggle":
        onToggleSidebar();
        return;
      case "sidebar.collapse":
        onToggleRail();
        return;
      case "sidebar.customize":
        window.dispatchEvent(new CustomEvent(CUSTOMIZE_SIDEBAR_EVENT));
        return;
      case "appearance.set":
        if ((APPEARANCES as readonly string[]).includes(arg ?? "")) setTheme(arg as Appearance);
        return;
      case "go": {
        if (!isGoPage(arg)) return;
        if (tasksOnly && GO_PAGES.find((p) => p.id === arg)?.issues) return;
        const to = goPath(arg, meta.currentReleaseId);
        if (to) router.push(to);
        return;
      }
      case "help.shortcuts":
        window.dispatchEvent(new CustomEvent(HELP_EVENT));
        return;
      // Issue
      case "issue.open":
        if (one) openIssue(one.number);
        return;
      case "issue.openTab":
        for (const i of targets.slice(0, OPEN_MAX)) openInTab(i.number, false);
        return;
      case "issue.github":
        if (!targets.length) return;
        if (meta.demo) {
          toast({ message: "Sample issues are not on GitHub." });
          return;
        }
        for (const i of targets.slice(0, OPEN_MAX)) window.open(i.url, "_blank", "noopener");
        return;
      case "issue.addTask":
        if (targets.length) openCompose({ links: targets.map((i) => i.number) });
        return;
      case "issue.assign":
      case "issue.sprint": {
        if (!targets.length || refuseWrite()) return;
        if (command === "issue.sprint" && !sprintOn(meta)) return;
        const field = command === "issue.assign" ? "assignees" : "release";
        if (bulk) requestBulk({ menu: command === "issue.assign" ? "assign" : "release" });
        else if (one) withIssueShown(one, () => openPicker(one.nodeId, field));
        return;
      }
      case "issue.priority":
      case "issue.status": {
        const field = command === "issue.priority" ? "priority" : "status";
        if (!targets.length || !arg || !meta.fields[field].some((o) => o.id === arg) || refuseWrite()) return;
        if (bulk) requestBulk({ menu: field, choose: arg });
        else if (one) void edit(one, field, arg);
        return;
      }
      case "issue.copyLink":
        if (targets.length) copy(targets.map((i) => i.url).join("\n"), several(targets.length, `Copied the GitHub link to #${targets[0]!.number}`, "GitHub links copied"));
        return;
      case "issue.copyDeskaLink":
        if (targets.length) copy(targets.map((i) => issueLink(i.number)).join("\n"), several(targets.length, `Copied the Deska link to #${targets[0]!.number}`, "Deska links copied"));
        return;
      case "page.copyLink": {
        // The address in the window is 127.0.0.1 on a port that changes at every launch; this one lasts.
        const link = pageLink(window.location.pathname, window.location.search);
        if (link) copy(link, "Copied the link to this page");
        else toast({ message: "This page has no link to copy." });
        return;
      }
      case "issue.copyNumber":
        if (targets.length) copy(targets.map((i) => `#${i.number}`).join(" "), several(targets.length, `Copied #${targets[0]!.number}`, "numbers copied"));
        return;
      case "issue.watch":
        // All watched: stop watching them. Otherwise watch the ones that are not yet.
        for (const i of targets) if (isWatching("issue", i.nodeId) === watched) void toggleWatch("issue", i.nodeId);
        return;
      case "issue.close":
        if (!one || refuseWrite()) return;
        if (meta.closeBlocked) toast({ message: meta.closeBlocked });
        else setClosing(one);
        return;
      case "issue.suggest":
        if (!one) return;
        if (peekedIssue() !== one.number && issueOfUrl(path) !== one.number) openIssue(one.number);
        requestAiTriage(one.number);
        return;
      // Task
      case "task.complete":
        if (task) toggleComplete(task);
        return;
      case "task.edit":
        if (task) openTask(task.id);
        return;
      case "task.schedule": {
        if (!task || !TASK_SCHEDULES.some((s) => s.id === arg)) return;
        const day = scheduleDay(arg as TaskSchedule, today);
        if (day == null) {
          // Pick Date…: the task opens with its date field.
          const shown = params.get(TASK_PARAM) === task.id;
          openTask(task.id);
          window.setTimeout(() => window.dispatchEvent(new CustomEvent(PICK_DATE_EVENT)), shown ? 0 : 200);
          return;
        }
        const out = reschedule(task, day, today, tz);
        if (!out) return;
        const { id, title } = task;
        void update(id, out.patch).then((ok) => {
          if (ok) toast({ message: `${out.message}: “${title}”`, action: { label: "Undo", name: "Reschedule Task", run: () => void update(id, out.undo), redo: () => void update(id, out.patch) } });
        });
        return;
      }
      case "task.project": {
        if (!task || !arg) return;
        const project = arg === INBOX_OPTION ? null : projects.find((p) => p.id === arg && !p.archived);
        if (project === undefined || (project?.id ?? null) === task.projectId) return;
        const { id, title } = task;
        // The server puts a moved task last: Undo names its old place too.
        const before = { projectId: task.projectId, sectionId: task.sectionId, position: task.position };
        const patch = { projectId: project?.id ?? null };
        void update(id, patch).then((ok) => {
          if (ok) toast({ message: `Moved “${title}” to ${project?.name ?? "Inbox"}`, action: { label: "Undo", name: "Move Task", run: () => void update(id, before), redo: () => void update(id, patch) } });
        });
        return;
      }
      case "task.copy":
        if (task) copyRows(taskClip([task]), `Copied “${task.title}”`);
        return;
      case "task.copyLink":
        if (task) copy(taskLink(task.id), `Copied the link to “${task.title}”`);
        return;
      case "task.delete": {
        if (!task) return;
        const { id } = task;
        // No question first: the toast offers Undo, and so does Edit › Undo after it (§5.3).
        void remove(id).then((ok) => {
          if (ok && new URL(window.location.href).searchParams.get(TASK_PARAM) === id) closeTask();
        });
        return;
      }
    }
  };

  // Listeners are set once; they run whatever this render knows.
  /** ⌘C with no text selected: the focused task, else the issues a command would act on. */
  const rowClip = (): { clip: RowClip; message: string } | null => {
    const sel = window.getSelection();
    if ((sel && !sel.isCollapsed) || isTextField(document.activeElement) || document.querySelector('[aria-modal="true"]')) return null;
    if (shownTask && focus.task === shownTask.id) return { clip: taskClip([shownTask]), message: `Copied “${shownTask.title}”` };
    if (shownTargets.length) return { clip: issueClip(shownTargets), message: several(shownTargets.length, `Copied #${shownTargets[0]!.number}`, "issues copied") };
    return shownTask ? { clip: taskClip([shownTask]), message: `Copied “${shownTask.title}”` } : null;
  };

  const latest = useRef({ run, can, rowClip });
  latest.current = { run, can, rowClip };

  // ⌘C and Edit › Copy on a row (§6): text, address and link at once.
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !e.clipboardData) return;
      const asked = copying.current;
      copying.current = null;
      const row = asked ? { clip: asked, message: null } : latest.current.rowClip();
      if (!row) return;
      writeClip(e.clipboardData, row.clip);
      e.preventDefault();
      if (row.message) toast({ message: row.message });
    };
    // Copy is only offered with a selection unless the page says it has something to copy.
    const onBeforeCopy = (e: Event) => {
      if (copying.current || latest.current.rowClip()) e.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("beforecopy", onBeforeCopy);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("beforecopy", onBeforeCopy);
    };
  }, [toast]);

  // The menu bar and anything on the page that names a command.
  useEffect(() => {
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<CommandDetail>).detail;
      latest.current.run(d.command, d.arg, d.on);
    };
    window.addEventListener(COMMAND_EVENT, onEvent);
    // The last key press, read before any handler on the page could change the
    // focus: a menu item a key ran answers to the page's rule for that key.
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    let lastKey: (KeyPress & { busy: boolean; at: number }) | null = null;
    const onKeyDown = (e: KeyboardEvent) => {
      lastKey = { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, busy: keyboardBusy(e), at: Date.now() };
    };
    window.addEventListener("keydown", onKeyDown, true);
    const off = window.deska?.menu?.onCommand((command, arg) => {
      const key = lastKey;
      lastKey = null;
      // The menu answers a key only after the page has seen it, so an echo arrives within moments.
      if (key && Date.now() - key.at < 1000 && menuEchoesKey(command, arg, key, mac)) return;
      latest.current.run(command, arg);
    });
    return () => {
      window.removeEventListener(COMMAND_EVENT, onEvent);
      window.removeEventListener("keydown", onKeyDown, true);
      off?.();
    };
  }, []);

  // The shortcuts the page answers itself (the menu bar shows them, and registers none of these).
  useEffect(() => {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const hits = shortcutsFor(e, mac).filter((s) => !KEYED_ELSEWHERE.has(s.command));
      if (!hits.length || document.querySelector('[aria-modal="true"]')) return;
      const typing = isTextField(e.target);
      // ⌘↩ means Complete on a task and Open in New Tab on an issue: the task wins when there is one.
      const pick = [...hits]
        .sort((a, b) => Number(b.command.startsWith("task.")) - Number(a.command.startsWith("task.")))
        .find((s) => latest.current.can(s.command) && !(typing && yieldsToTextField(s.command)));
      if (!pick) return;
      e.preventDefault();
      latest.current.run(pick.command, pick.arg);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // What the menu bar's items depend on: no titles, no task text.
  const state: MenuState = {
    tasksOnly,
    writes: meta.writeMode,
    editing: focus.editing,
    issue: shownTargets.length ? { count: shownTargets.length, watched: allWatched(shownTargets), open: shownTargets[0]!.state === "open" } : null,
    task: shownTask ? { done: Boolean(shownTask.completedAt) } : null,
    tabs: { count: tabsState?.tabs.length ?? 1, canReopen: (tabsState?.closed.length ?? 0) > 0 },
    sidebarShown,
    sidebarCollapsed,
    appearance: theme,
    undo: undoName,
    redo: redoName,
    currentRelease: meta.currentReleaseId != null,
    sprints: sprintOn(meta),
    ai,
    priorities: tasksOnly ? [] : meta.fields.priority.map((o) => ({ id: o.id, name: o.name })),
    statuses: tasksOnly ? [] : meta.fields.status.map((o) => ({ id: o.id, name: o.name })),
    projects: [{ id: INBOX_OPTION, name: "Inbox" }, ...projects.filter((p) => !p.archived).map((p) => ({ id: p.id, name: p.name }))],
  };
  const pushed = JSON.stringify(state);
  useEffect(() => {
    void window.deska?.menu?.setState(JSON.parse(pushed) as MenuState);
  }, [pushed]);

  const reopen = closing?.state !== "open";
  return (
    <Dialog open={closing != null} onClose={() => setClosing(null)} label={reopen ? "Reopen Issue" : "Close Issue"} width={400}>
      {closing && (
        <div className="p-4">
          <p className="text-dmd font-semibold">{reopen ? `Reopen #${closing.number}?` : `Close #${closing.number}?`}</p>
          <p className="mt-1 text-muted">
            “{closing.title}” {reopen ? "is opened again on GitHub." : "is closed on GitHub, and its Status moves to the done option."}
          </p>
          <div className="mt-4 flex justify-end gap-1.5">
            <button type="button" onClick={() => setClosing(null)} className={btn.outline}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const issue = byNumber.get(closing.number) ?? closing;
                const next = confirmedState(closing.state, issue.state);
                setClosing(null);
                if (next) void edit(issue, "state", next);
              }}
              className={btn.primary}
            >
              {reopen ? "Reopen Issue" : "Close Issue"}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
