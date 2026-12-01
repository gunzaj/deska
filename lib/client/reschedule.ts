// Rescheduling a task from its row: the quick dates the menu offers and what
// picking one saves. Pure, so both are unit-tested.
import { addDays, dueLabel, weekday } from "../tasks/dates";
import type { PatchTaskInput, Task } from "../tasks/model";

export type QuickDate = { id: "today" | "tomorrow" | "weekend" | "next-week"; label: string; date: string };

/**
 * Today, tomorrow, the coming Saturday and the coming Monday. Two that land on
 * the same day are offered once, under the first name (on a Friday, Tomorrow
 * is the weekend).
 */
export function quickDates(today: string): QuickDate[] {
  const wd = weekday(today);
  const all: QuickDate[] = [
    { id: "today", label: "Today", date: today },
    { id: "tomorrow", label: "Tomorrow", date: addDays(today, 1) },
    { id: "weekend", label: wd === 6 || wd === 0 ? "Next weekend" : "This weekend", date: addDays(today, ((6 - wd + 7) % 7) || 7) },
    { id: "next-week", label: "Next week", date: addDays(today, ((1 - wd + 7) % 7) || 7) },
  ];
  return all.filter((o, i) => all.findIndex((x) => x.date === o.date) === i);
}

export type Reschedule = { patch: PatchTaskInput; undo: PatchTaskInput; message: string } | null;

/**
 * What moving `task` to `date` (null = no date) saves, with the patch that
 * undoes it, or null when it would change nothing. `tz` is the viewer's zone,
 * sent when the task has none yet.
 */
export function reschedule(task: Pick<Task, "dueDate" | "dueTime" | "dueTz" | "recurrence">, date: string | null, today: string, tz: string): Reschedule {
  if (date === task.dueDate) return null;
  const zone = task.dueTz ? {} : { tz };
  if (date === null) {
    // Clearing the date also drops the time and the repeat, so Undo names all three.
    return {
      patch: { dueDate: null, dueTime: null },
      undo: { dueDate: task.dueDate, dueTime: task.dueTime, recurrence: task.recurrence, ...zone },
      message: "Due date removed",
    };
  }
  const { text } = dueLabel(date, today);
  return {
    patch: { dueDate: date, ...zone },
    undo: { dueDate: task.dueDate },
    // "Due today", "Due tomorrow", "Due Saturday", "Due 20 Dec".
    message: `Due ${/^(Today|Tomorrow|Yesterday)$/.test(text) ? text.toLowerCase() : text}`,
  };
}
