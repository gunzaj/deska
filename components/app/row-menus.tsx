"use client";

// The right-click menus of issues and tasks (DESIGN-PASS-2 §6). The items come
// from desktop/row-menus.ts and what is chosen runs as a command, the same one
// the menu bar and the shortcuts run.
import { useCallback, useEffect, useRef } from "react";
import { INBOX_OPTION, issueRowMenu, taskRowMenu, type RowMenuPick } from "@/desktop/row-menus";
import { listTarget } from "@/lib/client/command-target";
import { runCommand } from "@/lib/client/commands";
import { sprintOn } from "@/lib/client/explorer";
import { issueClip, taskClip, writeClip } from "@/lib/client/row-clipboard";
import { NAV_DRAG_TYPE } from "@/lib/client/sidebar-items";
import type { ClientIssue } from "@/lib/client/types";
import type { Task } from "@/lib/tasks/model";
import { useTasks } from "../tasks/store";
import { useWatchlist } from "../watch/store";
import { useContextMenu } from "./context-menu";
import { useAppData } from "./provider";
import { useTasksOnly } from "./tasks-only";

type At = { clientX: number; clientY: number };
/** Drags that are not a row: a sidebar item being reordered, a tab. */
const OTHER_DRAGS = [NAV_DRAG_TYPE, "application/x-deska-tab"];

/**
 * Show an issue's menu and run what is chosen. `selection`: the issues are the
 * list's ticked rows, so writes go through the bulk bar. "Move to Column…" is
 * the board's own: the pick comes back for the caller to act on.
 */
export function useIssueMenu() {
  const show = useContextMenu();
  const { data } = useAppData();
  const { isWatching } = useWatchlist();
  const meta = data.meta;
  return useCallback(
    async (at: At, issues: readonly ClientIssue[], opts: { movable?: boolean; selection?: boolean } = {}): Promise<RowMenuPick | null> => {
      if (!issues.length) return null;
      const items = issueRowMenu({
        count: issues.length,
        watched: issues.every((i) => isWatching("issue", i.nodeId)),
        writes: meta.writeMode,
        sprints: sprintOn(meta),
        priorities: meta.fields.priority.map((o) => ({ id: o.id, name: o.name })),
        movable: opts.movable,
      });
      const pick = await show(at, items, issues.length === 1 ? `Issue #${issues[0]!.number}` : `${issues.length} issues`);
      if (pick && pick.command !== "issue.move") runCommand(pick.command, pick.arg, opts.selection ? undefined : { issues: issues.map((i) => i.number) });
      return pick;
    },
    [show, meta, isWatching],
  );
}

export function useTaskMenu() {
  const show = useContextMenu();
  const { projects } = useTasks();
  return useCallback(
    async (at: At, task: Task): Promise<RowMenuPick | null> => {
      const items = taskRowMenu({
        done: Boolean(task.completedAt),
        projectId: task.projectId,
        projects: [{ id: INBOX_OPTION, name: "Inbox" }, ...projects.filter((p) => !p.archived).map((p) => ({ id: p.id, name: p.name }))],
      });
      const pick = await show(at, items, "Task");
      if (pick) runCommand(pick.command, pick.arg, { task: task.id });
      return pick;
    },
    [show, projects],
  );
}

/**
 * Right-click anywhere an issue or a task is shown: list rows, Home's rows, a
 * sub-issue, a linked issue on a task. One listener for the window, so every
 * place gets the same menu without each wiring its own. A place with a menu of
 * its own (a board card, a tab, the sidebar) has already taken the event.
 */
export function RowMenus() {
  const { byNumber } = useAppData();
  const { tasks } = useTasks();
  const tasksOnly = useTasksOnly();
  const issueMenu = useIssueMenu();
  const taskMenu = useTaskMenu();
  const latest = useRef({ byNumber, tasks, tasksOnly, issueMenu, taskMenu });
  latest.current = { byNumber, tasks, tasksOnly, issueMenu, taskMenu };

  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      // Text keeps its own menu: a field being typed in, or a selection under the pointer.
      if (!t || t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [aria-modal="true"]')) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.containsNode(t, true)) return;
      const el = t.closest<HTMLElement>("[data-task-row], [data-tab-issue]");
      if (!el) return;
      const { byNumber, tasks, tasksOnly, issueMenu, taskMenu } = latest.current;

      if (el.dataset.taskRow !== undefined) {
        const task = tasks.find((x) => x.id === el.dataset.taskRow);
        if (!task) return;
        e.preventDefault();
        // The row is the selection now, as in Finder: the keyboard carries on from it.
        el.focus({ preventScroll: true });
        void taskMenu(e, task);
        return;
      }

      const issue = tasksOnly ? undefined : byNumber.get(Number(el.dataset.tabIssue));
      if (!issue) return;
      e.preventDefault();
      const list = listTarget();
      const rowKey = el.dataset.rowKey;
      // A ticked row: the menu is for every ticked row. Any other row becomes the selection first.
      if (rowKey !== undefined && list?.selected.some((i) => i.nodeId === issue.nodeId)) {
        void issueMenu(e, list.selected, { selection: true });
        return;
      }
      if (rowKey !== undefined) {
        list?.clearSelection?.();
        list?.focusRow?.(rowKey);
      }
      void issueMenu(e, [issue]);
    };
    // Dragging a row out (§6): the same three formats as ⌘C, so the drop is a
    // line of text, a link or the GitHub address, never this window's own address.
    const onDragStart = (e: DragEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      const dt = e.dataTransfer;
      if (!t || !dt || OTHER_DRAGS.some((type) => dt.types.includes(type))) return;
      const el = t.closest<HTMLElement>("[data-task-row], [data-tab-issue]");
      if (!el) return;
      const { byNumber, tasks, tasksOnly } = latest.current;
      if (el.dataset.taskRow !== undefined) {
        const task = tasks.find((x) => x.id === el.dataset.taskRow);
        if (task) writeClip(dt, taskClip([task]));
        return;
      }
      const issue = tasksOnly ? undefined : byNumber.get(Number(el.dataset.tabIssue));
      if (!issue) return;
      const ticked = listTarget()?.selected ?? [];
      writeClip(dt, issueClip(el.dataset.rowKey !== undefined && ticked.some((i) => i.nodeId === issue.nodeId) ? ticked : [issue]));
    };
    window.addEventListener("contextmenu", onMenu);
    window.addEventListener("dragstart", onDragStart);
    return () => {
      window.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("dragstart", onDragStart);
    };
  }, []);
  return null;
}
