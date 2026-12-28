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
// "fri 4 dec", "friday, 4 dec": the weekday in front of a day and a month only
// confirms the date. Not in front of a time ("fri 9 am"), where it is the date.
const LABEL_WEEKDAY = /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,? (?=\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b)/i;
const WEEKDAY_NUM: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/**
 * A label read back ("Fri 20 Nov" for an overdue task) names a day this year
 * that has passed, which quick add would put in next year. The weekday tells
 * them apart: the year whose date falls on it.
 */
function labelYear(date: string, wd: string | undefined, today: string): string {
  if (!wd) return date;
  const want = WEEKDAY_NUM[wd.toLowerCase()];
  if (want === undefined || weekday(date) === want) return date;
  const thisYear = `${today.slice(0, 4)}${date.slice(4)}`;
  return isCompleteDate(thisYear) && weekday(thisYear) === want ? thisYear : date;
}

/** Saturday of the week after this one (weeks start on Monday), as "next fri" counts weeks. */
function nextWeeksSaturday(today: string): string {
  return addDays(today, 12 - ((weekday(today) + 6) % 7));
}

export function typedDate(text: string, today: string, min?: string): string | null {
  let s = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return null;
  if (s === "weekend") return comingSaturday(today);
  // This weekend is the one under way on a Saturday or a Sunday; next weekend
  // is the next week's, as "next fri" is the next week's Friday.
  if (s === "this weekend") return weekday(today) === 6 || weekday(today) === 0 ? today : comingSaturday(today);
  if (s === "next weekend") return nextWeeksSaturday(today);
  if (/^\d{1,2}$/.test(s)) {
    // The next such day on or after the first day the field takes.
    const from = min && min > today ? min : today;
    for (let i = 0; i <= 2; i++) {
      const [ny = 0, nm = 1] = addMonths(`${from.slice(0, 7)}-01`, i).split("-").map(Number);
      const next = ymd(ny, nm, Number(s));
      if (next && next >= from) return next;
    }
    return null;
  }
  if (/^\d{1,2}\. ?\d{1,2}$/.test(s)) s = `${s}.`;
  const wd = LABEL_WEEKDAY.exec(s)?.[1];
  const date = parseDate(s.replace(LABEL_WEEKDAY, ""), today);
  return date && isCompleteDate(date) ? labelYear(date, wd, today) : null;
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
  const s = text.trim().replace(/\s+/g, " ");
  const wd = LABEL_WEEKDAY.exec(s)?.[1];
  const p = parseQuickAdd(s.replace(LABEL_WEEKDAY, ""), { today, now, enabled: DUE_KINDS });
  if (p.title !== "" || !p.dueDate || !isCompleteDate(p.dueDate)) return null;
  const onlyTime = p.tokens.every((t) => t.kind === "time");
  return {
    date: onlyTime && date ? date : labelYear(p.dueDate, wd, today),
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
export function reschedule(task: Pick<Task, "dueDate" | "dueTime" | "dueTz" | "durationMin" | "recurrence">, date: string | null, today: string, tz: string): Reschedule {
  if (date === task.dueDate) return null;
  const zone = task.dueTz ? {} : { tz };
  if (date === null) {
    // Clearing the date also drops the time, its length and the repeat, so Undo names them all.
    return {
      patch: { dueDate: null, dueTime: null },
      undo: { dueDate: task.dueDate, dueTime: task.dueTime, ...(task.durationMin !== null ? { durationMin: task.durationMin } : {}), recurrence: task.recurrence, ...zone },
      message: "Due date removed",
    };
  }
  const { text } = dueLabel(date, today);
  return {
    patch: { dueDate: date, ...zone },
    // The server moves a repeat's pinned day of the month with the date.
    undo: { dueDate: task.dueDate, ...(task.recurrence ? { recurrence: task.recurrence } : {}) },
    // "Due today", "Due tomorrow", "Due Saturday", "Due 20 Dec".
    message: `Due ${/^(Today|Tomorrow|Yesterday)$/.test(text) ? text.toLowerCase() : text}`,
  };
}
