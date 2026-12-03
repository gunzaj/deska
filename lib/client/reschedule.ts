// Rescheduling a task from its row: the quick dates the menu offers and what
// picking one saves. Pure, so both are unit-tested.
import { addDays, addMonths, dueLabel, isCompleteDate, weekday, ymd } from "../tasks/dates";
import type { PatchTaskInput, Recurrence, Task } from "../tasks/model";
import { parseDate, parseQuickAdd, type TokenKind } from "../tasks/quick-add";

export type QuickDate = { id: "today" | "tomorrow" | "weekend" | "next-week"; label: string; date: string };

/** The coming Saturday; on a Saturday or a Sunday, the one of the next weekend. */
function comingSaturday(today: string): string {
  return addDays(today, ((6 - weekday(today) + 7) % 7) || 7);
}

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
    { id: "weekend", label: wd === 6 || wd === 0 ? "Next weekend" : "This weekend", date: comingSaturday(today) },
    { id: "next-week", label: "Next week", date: addDays(today, ((1 - wd + 7) % 7) || 7) },
  ];
  return all.filter((o, i) => all.findIndex((x) => x.date === o.date) === i);
}

const utc = (d: string) => new Date(`${d}T00:00:00Z`);

/** How a date field shows its date: "Fri 4 Dec", with the year when it isn't this one. */
export function dateFieldLabel(date: string, today: string): string {
  const year = date.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" as const };
  return utc(date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...year, timeZone: "UTC" }).replace(",", "");
}

/**
 * The date typed into a date field, or null when the text isn't one. Reads
 * what quick add reads ("tomorrow", "fri", "next week", "in 3 days", "20 oct",
 * "20.10.", "2026-10-20") and, as the field holds nothing but a date, also a
 * bare day of the month ("15": the next 15th), "20.10" without its last dot,
 * "weekend", and the field's own label ("Fri 4 Dec").
 */
// "fri 4 dec", "friday, 4 dec": the weekday in front of a full date says nothing new.
const LABEL_WEEKDAY = /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,? (?=\d{1,2}(?:st|nd|rd|th)? [a-z])/i;

export function typedDate(text: string, today: string): string | null {
  let s = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return null;
  if (/^(this |next )?weekend$/.test(s)) return comingSaturday(today);
  if (/^\d{1,2}$/.test(s)) {
    const [y = 0, m = 1] = today.split("-").map(Number);
    const here = ymd(y, m, Number(s));
    if (here && here >= today) return here;
    // Not this month any more (or it has no such day): the next month that has one.
    for (let i = 1; i <= 2; i++) {
      const [ny = 0, nm = 1] = addMonths(`${today.slice(0, 7)}-01`, i).split("-").map(Number);
      const next = ymd(ny, nm, Number(s));
      if (next) return next;
    }
    return null;
  }
  if (/^\d{1,2}\. ?\d{1,2}$/.test(s)) s = `${s}.`;
  const date = parseDate(s.replace(LABEL_WEEKDAY, ""), today);
  return date && isCompleteDate(date) ? date : null;
}

export type TypedDue = { date: string; time: string | null; recurrence: Recurrence | null };

const DUE_KINDS: ReadonlySet<TokenKind> = new Set<TokenKind>(["date", "time", "recurrence"]);

/**
 * What is typed into the due date's "Type a date" box: a date as `typedDate`
 * reads it, or a date, a time and a repeat rule as quick add reads them
 * ("tomorrow 3pm", "15:00", "every weekday at 9"). A time alone keeps `date`
 * (the task's day), or lands on today, or tomorrow once it has passed. Null
 * when any of the text is something else.
 */
export function typedDue(text: string, today: string, now?: string, date?: string | null): TypedDue | null {
  const plain = typedDate(text, today);
  if (plain) return { date: plain, time: null, recurrence: null };
  const p = parseQuickAdd(text.trim().replace(/\s+/g, " ").replace(LABEL_WEEKDAY, ""), { today, now, enabled: DUE_KINDS });
  if (p.title !== "" || !p.dueDate || !isCompleteDate(p.dueDate)) return null;
  const onlyTime = p.tokens.every((t) => t.kind === "time");
  return {
    date: onlyTime && date ? date : p.dueDate,
    time: p.dueTime,
    recurrence: p.recurrence ? { rule: p.recurrence.rule, text: p.recurrence.label, fromCompletion: p.recurrence.fromCompletion } : null,
  };
}

/**
 * The six weeks (Monday first) a month grid shows for `month` (its first day):
 * 42 dates, the first and last of them usually in the months around it, so the
 * grid keeps its height from month to month.
 */
export function monthGrid(month: string): string[] {
  const start = addDays(month, -((weekday(month) + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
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
