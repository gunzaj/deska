"use client";

// Planning on the calendar grid (CALENDAR-SPEC §4.3, §4.4): which task is being
// dragged, and the one place a drop, a resize or a keyboard move becomes a task
// edit. Every edit goes through the task store, with the Undo toast; nothing is
// written to a calendar (C-C).
import { useCallback, useEffect, useRef, useState } from "react";
import { planAllDay, planAt, planKey, resizeTo, type PlanKey, type PlanResult } from "@/lib/calendar/drop";
import { eventKey, meetingKey, meetingRefOf, MEETINGS_MAX, type MeetingRef } from "@/lib/calendar/meeting-link";
import type { CalendarEventView } from "@/lib/calendar/types";
import { TASK_DRAG_TYPE } from "@/lib/client/task-drop";
import type { Task } from "@/lib/tasks/model";
import { openTask } from "../tasks/open-task";
import { useTasks } from "../tasks/store";
import { useToast } from "../ui/toast";

export type Dragged = { task: Task; /** How far below the block's top it was picked up, in minutes. */ grabMin: number };

export type Planning = {
  /** The task being dragged anywhere on the page, for the preview; null when none is. */
  dragging: Dragged | null;
  /** The same, readable inside drag events before React has rendered it. */
  dragged: () => Dragged | null;
  /** A block on the grid says where it was picked up, before its drag starts. */
  grab: (grabMin: number) => void;
  plan: (taskId: string, startMin: number) => void;
  allDay: (taskId: string) => void;
  resize: (task: Task, durationMin: number) => void;
  key: (task: Task, key: PlanKey) => void;
  /** A task dropped on a meeting: linked to it, its date and time left as they are (SPEC §4.11). */
  link: (taskId: string, event: CalendarEventView) => void;
  toggle: (task: Task) => void;
  open: (task: Task) => void;
};

export function usePlanning({ day, tz, today, onDay }: { day: string; tz: string; today: string; onDay: (day: string) => void }): Planning {
  const { tasks, update, toggleComplete } = useTasks();
  const { toast } = useToast();
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const current = useRef<Dragged | null>(null);
  const grabMin = useRef(0);
  const [dragging, setDragging] = useState<Dragged | null>(null);

  useEffect(() => {
    // Task rows anywhere on the page put the task's ID on the drag; it can only
    // be read here, at the start, and at the drop.
    const start = (e: DragEvent) => {
      const id = e.dataTransfer?.getData(TASK_DRAG_TYPE);
      const task = id ? tasksRef.current.find((t) => t.id === id) : undefined;
      if (!task) return;
      current.current = { task, grabMin: grabMin.current };
      grabMin.current = 0;
      // Not during dragstart itself: a page that changes under a drag that is
      // just starting can end it at once.
      window.setTimeout(() => setDragging(current.current), 0);
    };
    const end = () => {
      current.current = null;
      grabMin.current = 0;
      window.setTimeout(() => setDragging(null), 0);
    };
    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    document.addEventListener("drop", end);
    return () => {
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
      document.removeEventListener("drop", end);
    };
  }, []);

  const apply = useCallback(
    async (task: Task, out: PlanResult) => {
      if (!out) return false;
      const res = await update(task.id, out.patch);
      // The toast is a polite live region: it is also what a screen reader hears.
      if (res) toast({ message: `${out.message}: “${task.title}”`, action: { label: "Undo", name: "Plan Task", run: () => void update(task.id, out.undo), redo: () => void update(task.id, out.patch) } });
      return Boolean(res);
    },
    [update, toast],
  );
  const find = (id: string) => tasksRef.current.find((t) => t.id === id && !t.completedAt);

  return {
    dragging,
    dragged: () => current.current,
    grab: (min) => {
      grabMin.current = min;
    },
    plan: (id, startMin) => {
      const task = find(id);
      if (task) void apply(task, planAt(task, day, startMin, tz, today));
    },
    allDay: (id) => {
      const task = find(id);
      if (task) void apply(task, planAllDay(task, day, today));
    },
    resize: (task, durationMin) => void apply(task, resizeTo(task, durationMin)),
    key: (task, key) => {
      const out = planKey(task, key, tz, today);
      if (!out) return;
      void apply(task, out);
      const next = out.patch.dueDate;
      if (next && next !== day) {
        // The block goes to another day: the panel follows it, and so does focus.
        onDay(next);
        window.setTimeout(() => document.querySelector<HTMLElement>(`[data-calendar-task="${task.id}"]`)?.focus(), 60);
      }
    },
    link: (id, event) => {
      const task = find(id);
      if (!task) return;
      const title = event.title || "the meeting";
      if (task.meetings.some((m) => meetingKey(m) === eventKey(event))) {
        toast({ message: `“${task.title}” is already linked to ${title}` });
        return;
      }
      if (task.meetings.length >= MEETINGS_MAX) {
        toast({ message: `“${task.title}” already links ${MEETINGS_MAX} meetings, the most a task can` });
        return;
      }
      const before: MeetingRef[] = task.meetings.map(({ removed: _r, ...m }) => m);
      void update(task.id, { meetings: [...before, meetingRefOf(event)] }).then((res) => {
        if (res) toast({ message: `Linked “${task.title}” to ${title}`, action: { label: "Undo", name: "Link to Meeting", run: () => void update(task.id, { meetings: before }) } });
      });
    },
    toggle: (task) => void toggleComplete(task),
    open: (task) => openTask(task.id),
  };
}
