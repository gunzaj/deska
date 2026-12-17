"use client";

import { useSearchParams } from "next/navigation";
import { memo, useRef, type ReactNode } from "react";
import type { Task } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { DueChip, TaskCheck } from "./bits";
import { LinkChip } from "./links";
import { MeetingChip } from "../calendar/meeting-links";
import { meetingKey } from "@/lib/calendar/meeting-link";
import { openTask, TASK_PARAM } from "./open-task";
import { LabelChip } from "./organize";
import { RescheduleChip } from "./reschedule";
import { TaskRowActions } from "./task-row-actions";
import { useTaskRowDeps } from "./store";
import { TASK_LIST_KEYS } from "@/lib/client/shortcuts";
import { TASK_DRAG_TYPE } from "@/lib/client/task-drop";

export type SubCount = { total: number; done: number };

/** Sub-task progress per parent, in one pass (a per-row filter was O(n²)). */
export function subCounts(tasks: Task[]): Map<string, SubCount> {
  const out = new Map<string, SubCount>();
  for (const t of tasks) {
    if (!t.parentId) continue;
    const c = out.get(t.parentId) ?? { total: 0, done: 0 };
    c.total++;
    if (t.completedAt) c.done++;
    out.set(t.parentId, c);
  }
  return out;
}

export type Drag = {
  onDragStart: () => void;
  onDragEnd: () => void;
  onDrop: () => void;
  over: boolean;
  setOver: (v: boolean) => void;
  /** Touch reorder (U4): the handle reports the row under the finger, then drops on it. */
  touchOver: (id: string | null) => void;
  touchDrop: (id: string | null) => void;
};

const rowUnder = (e: { clientX: number; clientY: number }) =>
  document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-task-row]")?.dataset.taskRow ?? null;

function TaskRowView({
  task,
  today,
  now,
  hideProject,
  parentTitle,
  subs,
  drag,
  tabbable,
  onFocusRow,
  onMove,
}: {
  task: Task;
  today: string;
  now: string;
  hideProject?: boolean;
  parentTitle?: string | null;
  subs?: SubCount;
  drag?: Drag;
  /** Roving focus (U2): the one row in the list that Tab reaches. */
  tabbable?: boolean;
  onFocusRow?: (id: string) => void;
  /** Alt+↑ / Alt+↓ on the row (U2): move it one place, like a drag. */
  onMove?: (id: string, dir: -1 | 1) => void;
}) {
  const handleDown = useRef(false);
  const { toggleComplete, labelsById } = useTaskRowDeps();
  const params = useSearchParams();
  const active = params.get(TASK_PARAM) === task.id;
  const done = Boolean(task.completedAt);
  const myLabels = task.labels.map((id) => labelsById.get(id)).filter((l): l is NonNullable<typeof l> => l != null);
  return (
    <li
      draggable={!done}
      onDragStart={(e) => {
        // Every open task can be dragged onto the sidebar; only manual lists also reorder.
        e.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
        // Moves inside Deska; another app takes a copy of its title.
        e.dataTransfer.effectAllowed = "copyMove";
        if (!drag) return;
        // A drag that began on the touch handle is the handle's own (a mouse would start both).
        if (handleDown.current) {
          e.preventDefault();
          return;
        }
        drag.onDragStart();
      }}
      // A drag dropped outside the list must not leave a stale drag behind for the next drop.
      onDragEnd={() => drag?.onDragEnd()}
      onDragOver={(e) => {
        if (!drag) return;
        e.preventDefault();
        drag.setOver(true);
      }}
      onDragLeave={() => drag?.setOver(false)}
      onDrop={(e) => {
        if (!drag) return;
        e.preventDefault();
        drag.setOver(false);
        drag.onDrop();
      }}
      className={`group flex min-h-11 cursor-pointer items-start gap-2.5 border-b border-line-soft px-4 py-2.5 in-data-[task-density=compact]:min-h-8 in-data-[task-density=compact]:py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${active ? "bg-active" : "hover:bg-hover active:bg-active"} ${drag?.over ? "shadow-[inset_0_2px_0_var(--brand-border)]" : ""}`}
      data-peek-row
      data-task-row={task.id}
      tabIndex={tabbable ? 0 : -1}
      aria-current={active ? "true" : undefined}
      data-focused={active ? "" : undefined}
      onFocus={(e) => {
        if (e.target === e.currentTarget) onFocusRow?.(task.id);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          if (!onMove) return;
          e.preventDefault();
          onMove(task.id, e.key === "ArrowUp" ? -1 : 1);
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const action = TASK_LIST_KEYS[e.key];
        if (action === "open") {
          e.preventDefault();
          openTask(task.id);
        } else if (action === "complete") {
          // Same as the checkbox, and through it: a repeating task moves to
          // its next date.
          e.preventDefault();
          const check = e.currentTarget.querySelector<HTMLElement>('[role="checkbox"]');
          if (check) check.click();
          else toggleComplete(task);
        } else if (action === "next" || action === "prev") {
          e.preventDefault();
          const rows = [...document.querySelectorAll<HTMLElement>("[data-task-row]")];
          rows[rows.indexOf(e.currentTarget) + (action === "next" ? 1 : -1)]?.focus();
        }
      }}
      onClick={() => openTask(task.id)}
    >
      <span className="pt-px">
        <TaskCheck done={done} priority={task.priority} title={task.title} onToggle={() => toggleComplete(task)} />
      </span>
      <div className="min-w-0 flex-1 in-data-[task-density=compact]:flex in-data-[task-density=compact]:flex-wrap in-data-[task-density=compact]:items-center in-data-[task-density=compact]:gap-x-3">
        {parentTitle && <p className="truncate text-dxs text-faint">{parentTitle} ›</p>}
        <button
          type="button"
          data-peek-title
          className={`block w-fit max-w-full truncate text-left text-dsm transition-colors ${done ? "text-faint line-through decoration-current/50" : "font-medium text-fg"}`}
          onClick={(e) => {
            e.stopPropagation();
            openTask(task.id);
          }}
        >
          {task.title}
        </button>
        <div className={`mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 empty:hidden in-data-[task-density=compact]:mt-0 ${done ? "text-faint" : "text-muted"}`}>
          {task.dueDate &&
            (done ? (
              <DueChip date={task.dueDate} time={task.dueTime} repeat={Boolean(task.recurrence)} today={today} now={now} done />
            ) : (
              <RescheduleChip task={task as Task & { dueDate: string }} today={today} now={now} />
            ))}
          {subs && subs.total > 0 && (
            <span className="inline-flex items-center gap-1 text-dxs tabular-nums" title="Sub-tasks done">
              <Icon name="list" size={12} />
              {subs.done}/{subs.total}
            </span>
          )}
          {task.links.map((l) => (
            <LinkChip key={l.nodeId} link={l} compact />
          ))}
          {task.meetings.map((m) => (
            <MeetingChip key={meetingKey(m)} meeting={m} compact />
          ))}
          {myLabels.map((l) => (
            <LabelChip key={l.id} label={l} />
          ))}
          {task.description && <Icon name="message" size={12} className="text-faint" aria-label="Has description" />}
        </div>
      </div>
      <span className="-my-0.5 flex shrink-0 items-center gap-1">
        {drag && (
          // HTML5 drag does nothing on touch screens: a handle that follows the finger instead.
          <button
            type="button"
            data-drag-handle
            aria-label={`Reorder “${task.title}”`}
            title="Drag to reorder (or Alt+↑ / Alt+↓)"
            className="-my-2 -mr-2 hidden size-10 touch-none place-items-center text-faint [@media(pointer:coarse)]:grid"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              handleDown.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.onDragStart();
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) drag.touchOver(rowUnder(e));
            }}
            onPointerUp={(e) => {
              handleDown.current = false;
              drag.touchDrop(rowUnder(e));
            }}
            onPointerCancel={() => {
              handleDown.current = false;
              drag.onDragEnd();
            }}
          >
            <Icon name="grip" size={16} />
          </button>
        )}
        <TaskRowActions task={task} today={today} hideProject={hideProject} />
      </span>
    </li>
  );
}

/**
 * A row re-renders when its own data changes. The one exception is a list with
 * drag handlers: those close over the drag in progress, so those rows compare
 * unequal on purpose.
 */
export const TaskRow = memo(TaskRowView, (a, b) => {
  if (a.drag || b.drag) return false;
  return (
    a.task === b.task &&
    a.today === b.today &&
    a.now === b.now &&
    a.hideProject === b.hideProject &&
    a.parentTitle === b.parentTitle &&
    a.subs === b.subs &&
    a.tabbable === b.tabbable &&
    a.onFocusRow === b.onFocusRow &&
    a.onMove === b.onMove
  );
});

/** A task dragged onto a group's header lands at the end of that group (sections, D13). */
export type HeaderDrop = { onDrop: () => void; over: boolean; setOver: (v: boolean) => void };

export function GroupSection({
  title,
  count,
  children,
  collapse,
  actions,
  drop,
  endDrop,
}: {
  title: string;
  count: number;
  children: ReactNode;
  /** A collapsible group (a section): the header toggles its tasks. */
  collapse?: { collapsed: boolean; toggle: () => void };
  /** Buttons at the end of the header. */
  actions?: ReactNode;
  drop?: HeaderDrop;
  /** While a task is dragged: a strip below the last row that drops it at the end of the group. */
  endDrop?: HeaderDrop;
}) {
  const collapsed = collapse?.collapsed ?? false;
  return (
    <section aria-label={title}>
      <h2
        className={`sticky top-0 z-10 flex h-8 items-center gap-2 border-b border-line bg-surface px-4 text-dxs font-semibold text-muted ${drop?.over ? "shadow-[inset_0_-2px_0_var(--brand-border)]" : ""}`}
        onDragOver={(e) => {
          if (!drop) return;
          e.preventDefault();
          drop.setOver(true);
        }}
        onDragLeave={() => drop?.setOver(false)}
        onDrop={(e) => {
          if (!drop) return;
          e.preventDefault();
          drop.setOver(false);
          drop.onDrop();
        }}
      >
        {collapse ? (
          <button type="button" onClick={collapse.toggle} aria-expanded={!collapsed} className="-ml-1 flex h-6 items-center gap-1 rounded px-1 hover:bg-hover active:bg-active hover:text-fg">
            <Icon name="chevronRight" size={13} className={`transition-transform ${collapsed ? "" : "rotate-90"}`} />
            {title}
          </button>
        ) : (
          title
        )}
        <span className="font-normal tabular-nums text-faint">{count}</span>
        {actions && <span className="ml-auto flex items-center gap-0.5 font-normal">{actions}</span>}
      </h2>
      {!collapsed && (
        <ul>
          {children}
          {endDrop && (
            <li
              data-end-drop
              aria-label={`Move to the end of ${title}`}
              className={`h-4 ${endDrop.over ? "shadow-[inset_0_2px_0_var(--brand-border)]" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                endDrop.setOver(true);
              }}
              onDragLeave={() => endDrop.setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                endDrop.setOver(false);
                endDrop.onDrop();
              }}
            />
          )}
        </ul>
      )}
    </section>
  );
}
