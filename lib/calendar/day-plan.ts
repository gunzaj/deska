// Where a "Plan My Day" plan fits in today (SPEC §4.9, §4.11). Pure. The model
// gives the order; Deska finds the times, here, from the free quarter hours
// between today's meetings and the tasks already planned. The calendar is never
// sent to the model. Nothing is changed: a slot is a proposal until it is accepted.
import { DEFAULT_DURATION_MIN, type Task } from "../tasks/model";
import { SLOT_MIN } from "./drop";
import { DAY_MINUTES, hhmmToMinutes, layoutDay } from "./layout";
import type { CalendarEventView } from "./types";

export type PlanCandidate = {
  task: Task;
  /** The date and time the plan suggests for an overdue task; null when it suggests none. */
  next: { dueDate: string; dueTime: string | null } | null;
};
export type PlanSlot = { taskId: string; startMin: number; endMin: number };
export type DayPlan = {
  slots: PlanSlot[];
  /** Tasks for today that no free time is left for. */
  unplaced: string[];
};

type Busy = { startMin: number; endMin: number };

/**
 * Whether the plan may offer this task a time today: it is due today or
 * overdue, or has no date. A task due later keeps its date (accepting a time
 * today would move its deadline), so does one the plan itself moves to another
 * day, and one that already has a time today is on the grid as it is.
 */
export function wantsSlot({ task, next }: PlanCandidate, today: string): boolean {
  if (task.completedAt) return false;
  if (task.dueDate && task.dueDate > today) return false;
  if (next && next.dueDate !== today) return false;
  return !(task.dueDate === today && task.dueTime);
}

const isFree = (busy: readonly Busy[], at: number, length: number) => !busy.some((b) => at < b.endMin && at + length > b.startMin);

/** The first quarter hour at or after `from` with `length` free minutes that ends by `until`; null when there is none. */
export function firstFree(busy: readonly Busy[], from: number, length: number, until: number): number | null {
  for (let at = Math.ceil(from / SLOT_MIN) * SLOT_MIN; at + length <= until; at += SLOT_MIN) {
    if (isFree(busy, at, length)) return at;
  }
  return null;
}

export function planDay(opts: {
  /** The plan's tasks, in its order. */
  candidates: readonly PlanCandidate[];
  tasks: readonly Task[];
  events: readonly CalendarEventView[];
  today: string;
  /** HH:mm in `tz`. */
  now: string;
  tz: string;
  workStart: string;
  workEnd: string;
}): DayPlan {
  const { candidates, tasks, events, today, now, tz, workStart, workEnd } = opts;
  // A declined meeting takes no time, whatever the calendar panel shows.
  const day = layoutDay(events, today, { tz, workStart, workEnd, hideDeclined: true, tasks: tasks.filter((t) => !t.completedAt) });
  const busy: Busy[] = [...day.timed, ...day.tasks].map(({ startMin, endMin }) => ({ startMin, endMin }));
  const from = Math.max(hhmmToMinutes(now), hhmmToMinutes(workStart));
  const until = Math.min(DAY_MINUTES, hhmmToMinutes(workEnd));
  const open = candidates.filter((c) => wantsSlot(c, today)).map(({ task, next }) => ({ id: task.id, length: task.durationMin ?? DEFAULT_DURATION_MIN, wanted: next?.dueTime ? hhmmToMinutes(next.dueTime) : null }));
  const starts = new Map<string, number>();
  const take = (id: string, startMin: number, length: number) => {
    starts.set(id, startMin);
    busy.push({ startMin, endMin: startMin + length });
  };
  // The times the plan suggests come first, to the minute, where they are free.
  for (const { id, length, wanted } of open) {
    if (wanted != null && wanted >= from && wanted + length <= until && isFree(busy, wanted, length)) take(id, wanted, length);
  }
  // Then the rest, in the plan's order. A suggested time that is taken becomes the
  // next free one after it: the model does not know the meetings.
  for (const { id, length, wanted } of open) {
    if (starts.has(id)) continue;
    const startMin = firstFree(busy, Math.max(from, wanted ?? from), length, until) ?? firstFree(busy, from, length, until);
    if (startMin != null) take(id, startMin, length);
  }
  const slots = open.flatMap(({ id, length }): PlanSlot[] => {
    const startMin = starts.get(id);
    return startMin == null ? [] : [{ taskId: id, startMin, endMin: startMin + length }];
  });
  const unplaced = open.filter((o) => !starts.has(o.id)).map((o) => o.id);
  return { slots, unplaced };
}
