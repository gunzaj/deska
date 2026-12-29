// What dragging a task on the calendar grid means (CALENDAR-SPEC §4.3). Pure:
// the pointer position becomes a slot, and every gesture becomes one ordinary
// task edit plus the edit that undoes it. Nothing here touches a calendar; a
// planned task only gets a date, a time and a length in Deska (C-C).
import { addDays } from "../tasks/dates";
import { DEFAULT_DURATION_MIN, DURATION_MAX, type Recurrence, type Task } from "../tasks/model";
import { DAY_MINUTES, hhmmToMinutes, minutesToHhmm } from "./layout";

/** Drops, moves and resizes snap to a quarter of an hour. */
export const SLOT_MIN = 15;
/** The Home panel steps from today to this many days ahead. */
export const PLAN_DAYS_AHEAD = 14;

export type PlanPatch = { dueDate?: string | null; dueTime?: string | null; tz?: string; durationMin?: number | null; recurrence?: Recurrence | null };
export type PlanResult = { patch: PlanPatch; undo: PlanPatch; message: string } | null;

type Planned = Pick<Task, "dueDate" | "dueTime" | "dueTz" | "durationMin" | "recurrence">;

const snap = (min: number) => Math.round(min / SLOT_MIN) * SLOT_MIN;

/** The minute of the day under a pointer `y` pixels below the top of the grid. */
export function pointerMinute(y: number, pxPerMin: number, windowStart: number): number {
  return windowStart + y / pxPerMin;
}

/**
 * The slot a block starts in when it is dropped with its top at `min`, never
 * before 00:00 and never so late that the block would start on the next day.
 * A task dragged from a list lands in the quarter hour the pointer is in; a
 * block moved on the grid (`nearest`) goes to the closest quarter hour, so a
 * small nudge does not jump a whole slot.
 */
export function slotStart(min: number, nearest = false): number {
  const slot = (nearest ? Math.round(min / SLOT_MIN) : Math.floor(min / SLOT_MIN)) * SLOT_MIN;
  return Math.max(0, Math.min(DAY_MINUTES - SLOT_MIN, slot));
}

/** A length a block can have: quarter hours, 15 minutes to 12 hours, ending by midnight. */
export function clampDuration(durationMin: number, startMin: number): number {
  const most = Math.max(SLOT_MIN, Math.min(DURATION_MAX, DAY_MINUTES - startMin));
  return Math.max(SLOT_MIN, Math.min(most, snap(durationMin)));
}

/**
 * The length of a block whose bottom edge was dragged from the minute `grabbed`
 * to `at`: it ends at the slot line under the pointer. Moved less than half a
 * slot is a click or a slip: the length stays as it is, also one off the
 * quarter hour (40 min, from quick add).
 */
export function draggedLength(length: number, grabbed: number, at: number, startMin: number): number {
  if (Math.abs(at - grabbed) < SLOT_MIN / 2) return length;
  return clampDuration(at - startMin, startMin);
}

/** "45 min", "1 h", "1 h 30 min". */
export function durationLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** "Today", "Tomorrow", then the weekday; from a week out the date too ("Tuesday 15 Dec"). */
export function planDayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  const d = new Date(`${day}T00:00:00Z`);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  if (day > today && day <= addDays(today, 6)) return weekday;
  return `${weekday} ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
}

// The edit that puts the plan back. A moved date makes the server follow it
// with a pinned day of the month, so a recurring task's rule goes back too.
function before(task: Planned, patch: PlanPatch): PlanPatch {
  const undo: PlanPatch = {};
  if (patch.dueDate !== undefined) undo.dueDate = task.dueDate;
  if (patch.dueTime !== undefined) {
    undo.dueTime = task.dueTime;
    // Clearing the time clears the length on the server: Undo names it again.
    if (task.durationMin !== null) undo.durationMin = task.durationMin;
  }
  if (patch.tz !== undefined && task.dueTz) undo.tz = task.dueTz;
  if (patch.durationMin !== undefined) undo.durationMin = task.durationMin;
  if (patch.dueDate !== undefined && patch.dueDate !== task.dueDate && task.recurrence) undo.recurrence = task.recurrence;
  return undo;
}

/** Drop on a slot: that day and time in the viewer's zone; the length stays (§4.3). */
export function planAt(task: Planned, day: string, startMin: number, tz: string, today: string, /** Keep the minute: a suggested time, not a place on the grid. */ exact = false): PlanResult {
  const time = minutesToHhmm(exact ? startMin : slotStart(startMin));
  if (task.dueDate === day && task.dueTime === time && (task.dueTz ?? tz) === tz) return null;
  const patch: PlanPatch = { dueDate: day, dueTime: time, tz };
  return { patch, undo: before(task, patch), message: `Planned for ${planDayLabel(day, today)} ${time}` };
}

/** Drop on the all-day band: the date, and no time (§4.3). */
export function planAllDay(task: Planned, day: string, today: string): PlanResult {
  if (task.dueDate === day && !task.dueTime) return null;
  const patch: PlanPatch = { dueDate: day, dueTime: null };
  return { patch, undo: before(task, patch), message: `Due ${planDayLabel(day, today)}, no set time` };
}

/** A new length for a timed task, in quarter hours; null when nothing would change. */
export function resizeTo(task: Planned, durationMin: number): PlanResult {
  if (!task.dueTime) return null;
  const next = clampDuration(durationMin, hhmmToMinutes(task.dueTime));
  if (next === (task.durationMin ?? DEFAULT_DURATION_MIN)) return null;
  const patch: PlanPatch = { durationMin: next };
  return { patch, undo: before(task, patch), message: `Length ${durationLabel(next)}` };
}

export type PlanKey = "earlier" | "later" | "prevDay" | "nextDay" | "shorter" | "longer";

/**
 * The keyboard moves of a focused block (§4.3): a quarter hour up or down, a
 * day left or right (from `today` to the last day the panel shows), and a
 * quarter hour longer or shorter.
 */
export function planKey(task: Planned, key: PlanKey, tz: string, today: string): PlanResult {
  if (!task.dueDate || !task.dueTime) return null;
  const start = hhmmToMinutes(task.dueTime);
  const length = task.durationMin ?? DEFAULT_DURATION_MIN;
  switch (key) {
    case "earlier":
    case "later": {
      const next = start + (key === "later" ? SLOT_MIN : -SLOT_MIN);
      if (next < 0 || next > DAY_MINUTES - SLOT_MIN) return null;
      return planAt(task, task.dueDate, next, tz, today);
    }
    case "prevDay":
    case "nextDay": {
      const day = addDays(task.dueDate, key === "nextDay" ? 1 : -1);
      if (day < today || day > addDays(today, PLAN_DAYS_AHEAD)) return null;
      // Only the day changes: a time off the quarter hour (09:10) stays as written.
      const patch: PlanPatch = { dueDate: day, dueTime: task.dueTime };
      return { patch, undo: before(task, patch), message: `Planned for ${planDayLabel(day, today)} ${task.dueTime}` };
    }
    case "shorter":
    case "longer": {
      const step = key === "longer" ? SLOT_MIN : -SLOT_MIN;
      // The limits (15 minutes, midnight) must not turn the step around: a
      // 5-minute task does not get longer with "shorter".
      if ((clampDuration(length + step, start) - length) * step <= 0) return null;
      return resizeTo(task, length + step);
    }
  }
}
