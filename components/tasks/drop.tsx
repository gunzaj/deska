"use client";

// Sidebar drop targets for tasks: drag a task row onto Inbox, Today, Upcoming,
// a project or a label to file or reschedule it, with an Undo toast.
import { useRef, useState, type DragEvent } from "react";
import { droppedText } from "@/lib/client/row-clipboard";
import { NAV_DRAG_TYPE } from "@/lib/client/sidebar-items";
import { dropOutcome, replayDrop, TASK_DRAG_TYPE, type DropTarget } from "@/lib/client/task-drop";
import { labelNameOf } from "@/lib/client/task-optimistic";
import type { Task } from "@/lib/tasks/model";
import { useToast } from "../ui/toast";
import { useToday } from "./notifications";
import { useTasks } from "./store";

/** Drags that are Deska's own moves (a task, a sidebar item, a tab): never text to make a task from. */
const OWN_DRAGS = [TASK_DRAG_TYPE, NAV_DRAG_TYPE, "application/x-deska-tab"];

/**
 * Inbox takes text (DESIGN-PASS-2 §6): plain text or an address dropped from
 * another app, or an issue row dragged from a list, opens Quick Add with that
 * line. Nothing is created until the user confirms.
 */
export function useTextDrop(enabled = true) {
  const { openCompose } = useTasks();
  const [over, setOver] = useState(false);
  const isText = (e: DragEvent) => {
    const types = e.dataTransfer.types;
    return enabled && !OWN_DRAGS.some((t) => types.includes(t)) && (types.includes("text/plain") || types.includes("text/uri-list"));
  };
  const handlers = {
    onDragOver(e: DragEvent) {
      if (!isText(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave() {
      setOver(false);
    },
    onDrop(e: DragEvent) {
      setOver(false);
      if (!isText(e)) return;
      e.preventDefault();
      const text = droppedText(e.dataTransfer);
      if (text) openCompose({ text });
    },
  };
  return { over, handlers, isText };
}

export function useTaskDrop(target: DropTarget) {
  const { tasks, labels, update } = useTasks();
  const text = useTextDrop(target.kind === "inbox");
  const { today } = useToday();
  const { toast } = useToast();
  const [over, setOver] = useState(false);
  const names = (t: Task) => t.labels.map((id) => labelNameOf(id, labels)).filter((n): n is string => Boolean(n));
  /** The task's labels when Undo or Redo runs, not when it was dropped. */
  const namesNow = (dropped: Task) => names(tasks.find((t) => t.id === dropped.id) ?? dropped);
  const latest = useRef(namesNow);
  latest.current = namesNow;
  const isTask = (e: DragEvent) => e.dataTransfer.types.includes(TASK_DRAG_TYPE);

  const handlers = {
    onDragOver(e: DragEvent) {
      if (!isTask(e)) return text.handlers.onDragOver(e);
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(true);
    },
    onDragLeave() {
      setOver(false);
      text.handlers.onDragLeave();
    },
    async onDrop(e: DragEvent) {
      setOver(false);
      if (!isTask(e)) return text.handlers.onDrop(e);
      e.preventDefault();
      const task = tasks.find((t) => t.id === e.dataTransfer.getData(TASK_DRAG_TYPE));
      // A sub-task lives under its parent; a project page would not list it (T-8).
      if (!task || (task.parentId && target.kind === "project")) return;
      const out = dropOutcome(task, names(task), target, today);
      if (!out) return;
      const res = await update(task.id, out.patch);
      const replay = (way: "undo" | "redo") => void update(task.id, replayDrop(out, target, latest.current(task), way));
      if (res) toast({ message: `${out.message}: “${task.title}”`, action: { label: "Undo", name: "Move Task", run: () => replay("undo"), redo: () => replay("redo") } });
    },
  };
  return { over: over || text.over, handlers };
}
