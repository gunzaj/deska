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
import { COMMAND_EVENT, goPath, isGoPage, scheduleDay, shortcutsFor, yieldsToTextField, type CommandDetail } from "@/lib/client/commands";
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
import { useOpenIssueInTab, useTabs } from "./tabs";
import { useTasksOnly } from "./tasks-only";

/** Task › Move to Project › Inbox: a task without a project. */
export const INBOX_OPTION = "inbox";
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

export function CommandCenter({ sidebarShown, onToggleSidebar }: { sidebarShown: boolean; onToggleSidebar: () => void }) {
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
  const targets = useMemo(() => (tasksOnly ? [] : issueTargets(list, openOne)), [tasksOnly, list, openOne]);
  const one = targets.length === 1 ? targets[0]! : null;
  const watched = targets.length > 0 && targets.every((i) => isWatching("issue", i.nodeId));

  // The task: the focused row, else the one open in the panel.
  const taskId = focus.task ?? params.get(TASK_PARAM);
  const task = taskId ? (tasks.find((t) => t.id === taskId) ?? null) : null;

  const [closing, setClosing] = useState<ClientIssue | null>(null);

  /** Whether a command has something to act on. A shortcut with nothing to do is left to the page. */
  const can = (command: MenuCommand): boolean => {
    if (command.startsWith("issue.") && command !== "issue.new") return targets.length > 0;
    if (command.startsWith("task.") && command !== "task.new") return task != null;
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

  const run = (command: MenuCommand, arg?: string) => {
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
        else window.close();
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
        router.push("/settings/data");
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
        router.push("/settings");
        return;
      case "sidebar.toggle":
        onToggleSidebar();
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
        if (isSelection(list)) requestBulk({ menu: command === "issue.assign" ? "assign" : "release" });
        else if (one) withIssueShown(one, () => openPicker(one.nodeId, field));
        return;
      }
      case "issue.priority":
      case "issue.status": {
        const field = command === "issue.priority" ? "priority" : "status";
        if (!targets.length || !arg || !meta.fields[field].some((o) => o.id === arg) || refuseWrite()) return;
        if (isSelection(list)) requestBulk({ menu: field, choose: arg });
        else if (one) void edit(one, field, arg);
        return;
      }
      case "issue.copyLink":
        if (targets.length) copy(targets.map((i) => i.url).join("\n"), several(targets.length, `Copied the link to #${targets[0]!.number}`, "links copied"));
        return;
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
        const before = { projectId: task.projectId, sectionId: task.sectionId };
        const patch = { projectId: project?.id ?? null };
        void update(id, patch).then((ok) => {
          if (ok) toast({ message: `Moved “${title}” to ${project?.name ?? "Inbox"}`, action: { label: "Undo", name: "Move Task", run: () => void update(id, before), redo: () => void update(id, patch) } });
        });
        return;
      }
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
  const latest = useRef({ run, can });
  latest.current = { run, can };

  // The menu bar and anything on the page that names a command.
  useEffect(() => {
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<CommandDetail>).detail;
      latest.current.run(d.command, d.arg);
    };
    window.addEventListener(COMMAND_EVENT, onEvent);
    const off = window.deska?.menu?.onCommand((command, arg) => latest.current.run(command, arg));
    return () => {
      window.removeEventListener(COMMAND_EVENT, onEvent);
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
    issue: targets.length ? { count: targets.length, watched, open: targets[0]!.state === "open" } : null,
    task: task ? { done: Boolean(task.completedAt) } : null,
    tabs: { count: tabsState?.tabs.length ?? 1, canReopen: (tabsState?.closed.length ?? 0) > 0 },
    sidebarShown,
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
    <Dialog open={closing != null} onClose={() => setClosing(null)} label={reopen ? "Reopen issue" : "Close issue"} width={400}>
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
                setClosing(null);
                void edit(issue, "state", issue.state === "open" ? "closed" : "open");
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
