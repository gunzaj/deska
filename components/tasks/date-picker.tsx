"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { dateFieldLabel, monthGrid, quickDates, typedDate, typedDue, type QuickDate, type TypedDue } from "@/lib/client/reschedule";
import { addDays, addMonths, isCompleteDate } from "@/lib/tasks/dates";
import { Icon, type IconName } from "../icons";
import { fieldClass, type ControlSize } from "../ui/button";
import { btn, Popover } from "../ui/popover";

// The one date picker, laid out like Todoist's scheduler: a box to type a date
// in, the quick dates, a month grid, and room under it for a time and a repeat
// rule. `Scheduler` is the whole of it (a task's due date, the row's
// reschedule menu); `DateField` is a plain field with the dates under it.

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => utc(d).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const longDay = (d: string) => fmt(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const monthName = (d: string) => fmt(d, { month: "long", year: "numeric" });
const shortMonth = (d: string) => fmt(d, { month: "short", year: "numeric" });
const monthOf = (d: string) => `${d.slice(0, 7)}-01`;

const QUICK: Record<QuickDate["id"], { icon: IconName; color: string }> = {
  today: { icon: "calendar", color: "var(--brand-text)" },
  tomorrow: { icon: "sun", color: "var(--prio-2)" },
  weekend: { icon: "armchair", color: "var(--prio-3)" },
  "next-week": { icon: "arrowRight", color: "var(--violet)" },
};

const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

const row = "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-dsm hover:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-focus";

/**
 * Quick dates (today, tomorrow, the weekend, next week, no date) and a month
 * grid. The grid always shows six weeks, so it keeps its height from month to
 * month; the arrow keys walk its days and carry on into the next month.
 */
export function DateMenu({
  current,
  today,
  onPick,
  typed = null,
  typedNote,
  passive = false,
  hint,
  min,
}: {
  current: string | null;
  today: string;
  onPick: (d: string | null) => void;
  /** The date being typed in the field above: offered first, and the grid turns to its month. */
  typed?: string | null;
  /** What else was typed with it (a time, a repeat rule), shown after the date. */
  typedNote?: string;
  /** Under a field that keeps the focus: nothing in here takes it, the field is the keyboard's way in. */
  passive?: boolean;
  /** A line under the grid, e.g. what the field accepts. */
  hint?: string;
  /** The first day that can be picked (a snooze starts tomorrow): earlier days and quick dates are left out. */
  min?: string;
}) {
  // The month on show, as its first day: the typed date's, else the chosen date's, or this month if that has passed.
  const [month, setMonth] = useState(monthOf(typed ?? (current && current > today ? current : today)));
  useEffect(() => {
    if (typed) setMonth(monthOf(typed));
  }, [typed]);

  const grid = useRef<HTMLDivElement>(null);
  // The day the arrow keys last moved to: the grid's one tab stop, and what to focus once another month has rendered.
  const [cursor, setCursor] = useState<string | null>(null);
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    grid.current?.querySelector<HTMLElement>(`[data-date="${focusNext.current}"]`)?.focus();
    focusNext.current = null;
  }, [month]);

  const days = monthGrid(month);
  const inMonth = (d: string) => monthOf(d) === month;
  const stop = [cursor, current, today].find((d): d is string => d != null && inMonth(d)) ?? month;
  const tab = passive ? -1 : undefined;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = (e.target as HTMLElement).dataset.date;
    const step = STEP[e.key];
    if (!from || !step) return;
    e.preventDefault();
    const to = addDays(from, step);
    setCursor(to);
    if (inMonth(to)) grid.current?.querySelector<HTMLElement>(`[data-date="${to}"]`)?.focus();
    else {
      focusNext.current = to;
      setMonth(monthOf(to));
    }
  };

  const quick = quickDates(today).filter((o) => !min || o.date >= min);
  const early = (d: string) => min != null && d < min;
  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      {typed && (typed !== current || typedNote) && (
        <div className="border-b border-line p-1">
          <button type="button" tabIndex={tab} data-date-row data-typed-date={typed} onClick={() => onPick(typed)} className={`${row} bg-brand-soft`}>
            <Icon name="calendar" size={14} className="text-brand-text" />
            <span className="min-w-0 flex-1 truncate font-medium">
              {fmt(typed, { weekday: "short", day: "numeric", month: "short", ...(typed.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) }).replace(",", "")}
              {typedNote && <span className="font-normal text-muted"> {typedNote}</span>}
            </span>
            <kbd className="rounded border border-line px-1 text-dxs text-muted">↵</kbd>
          </button>
        </div>
      )}
      <div className="p-1" role="group" aria-label="Quick dates">
        {quick.map((o) => {
          const on = o.date === current;
          return (
            <button key={o.id} type="button" tabIndex={tab} data-date-row aria-pressed={on} onClick={() => onPick(o.date)} className={row}>
              <Icon name={QUICK[o.id].icon} size={14} style={{ color: QUICK[o.id].color }} />
              <span className={`flex-1 ${on ? "font-semibold" : ""}`}>{o.label}</span>
              <span className={`text-dxs ${on ? "font-medium text-brand-text" : "text-faint"}`}>
                {fmt(o.date, o.id === "next-week" ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "short" }).replace(",", "")}
              </span>
            </button>
          );
        })}
        {current && (
          <button type="button" tabIndex={tab} data-date-row onClick={() => onPick(null)} className={row}>
            <Icon name="circleSlash" size={14} className="text-faint" />
            <span className="flex-1">No Date</span>
          </button>
        )}
      </div>
      <div className="border-t border-line px-2 pb-2 pt-1.5">
        <div className="flex items-center gap-0.5 pb-1">
          <p className="flex-1 px-1 text-dsm font-semibold" aria-live="polite">
            {shortMonth(month)}
          </p>
          <button type="button" tabIndex={tab} disabled={min != null && month <= monthOf(min)} onClick={() => setMonth(addMonths(month, -1))} className={btn.icon} aria-label="Previous month">
            <Icon name="chevronLeft" size={14} />
          </button>
          <button type="button" tabIndex={tab} disabled={inMonth(today)} onClick={() => setMonth(monthOf(today))} className={btn.icon} aria-label="This month" title="Today">
            <Icon name="dot" size={14} />
          </button>
          <button type="button" tabIndex={tab} onClick={() => setMonth(addMonths(month, 1))} className={btn.icon} aria-label="Next month">
            <Icon name="chevronRight" size={14} />
          </button>
        </div>
        <div ref={grid} className="grid grid-cols-7 text-center" role="group" aria-label={monthName(month)} onKeyDown={onKey}>
          {WEEKDAYS.map((w, i) => (
            <span key={i} aria-hidden className={`pb-1 text-dxs ${i > 4 ? "text-faint" : "text-muted"}`}>
              {w}
            </span>
          ))}
          {days.map((date, i) => {
            const on = date === current;
            const off = early(date);
            const look = on
              ? "bg-brand font-semibold text-brand-on"
              : off
                ? "cursor-default text-faint opacity-40"
                : `hover:bg-hover active:bg-active ${
                  date === typed
                    ? "bg-brand-soft font-semibold text-brand-text"
                    : date === today
                      ? "font-semibold text-brand-text ring-1 ring-inset ring-brand-border"
                      : !inMonth(date) || date < today
                        ? "text-faint"
                        : i % 7 > 4
                          ? "text-muted"
                          : "text-fg"
                }`;
            return (
              <button
                key={date}
                type="button"
                data-date={date}
                data-outside={inMonth(date) ? undefined : ""}
                tabIndex={passive ? -1 : date === stop ? 0 : -1}
                aria-label={longDay(date)}
                aria-pressed={on}
                aria-current={date === today ? "date" : undefined}
                // Not `disabled`: the arrow keys still walk over a day that can't be picked.
                aria-disabled={off || undefined}
                onClick={() => !off && onPick(date)}
                className={`mx-auto grid size-8 place-items-center rounded-full text-dsm tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-focus ${look} ${inMonth(date) ? "" : "opacity-60"}`}
              >
                {Number(date.slice(8, 10))}
              </button>
            );
          })}
        </div>
      </div>
      {hint && <p className="truncate border-t border-line px-3 py-2 text-dxs text-faint">{hint}</p>}
    </div>
  );
}

/** "15:00 · every weekday": what a typed due carries besides its date. */
const dueNote = (d: TypedDue) => [d.time, d.recurrence?.text].filter(Boolean).join(" · ");

/**
 * The whole scheduler, as in Todoist: a box to type the date in (the typed
 * date is offered first and Enter takes it), the quick dates, the month grid,
 * and `footer` under it (a task's time and repeat). With `full` the box also
 * reads a time and a repeat rule ("tomorrow 3pm", "every weekday at 9"). The
 * box shows the date alone: a date typed over it moves the task and keeps its
 * time, which is changed or removed in the footer. The up and down arrows walk
 * from the box through the quick dates into the grid.
 */
export function Scheduler({
  date,
  today,
  now,
  full = false,
  onPick,
  onTyped,
  footer,
}: {
  date: string | null;
  today: string;
  now?: string;
  full?: boolean;
  /** A quick date, a day of the grid, or null for "No date". */
  onPick: (d: string | null) => void;
  /** Enter on what was typed. */
  onTyped: (d: TypedDue) => void;
  footer?: ReactNode;
}) {
  const shown = date ? dateFieldLabel(date, today) : "";
  const [text, setText] = useState(shown);
  // A repeat rule picked under the grid can move the date.
  useEffect(() => setText(shown), [shown]);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  /** Up and down: the box, the rows under it (the typed date, the quick dates), then the grid's day. */
  const onArrow = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-date-row]") ?? []);
    const inBox = e.target === box.current;
    const at = rows.indexOf(e.target as HTMLElement);
    if (!inBox && at < 0) return;
    const to = e.key === "ArrowDown" ? (rows[at + 1] ?? root.current?.querySelector<HTMLElement>('[data-date][tabindex="0"]')) : inBox ? null : (rows[at - 1] ?? box.current);
    if (!to) return;
    e.preventDefault();
    to.focus();
  };
  const [bad, setBad] = useState(false);
  const read = (t: string): TypedDue | null => {
    if (full) return typedDue(t, today, now, date);
    const d = typedDate(t, today);
    return d ? { date: d, time: null, recurrence: null } : null;
  };
  const typed = text.trim() === "" || text === shown ? null : read(text);
  return (
    <div ref={root} className="flex min-h-0 flex-col" onKeyDown={onArrow}>
      <div className="border-b border-line px-3 py-2">
        <input
          ref={box}
          autoFocus
          type="text"
          autoComplete="off"
          spellCheck={false}
          aria-label="Type a date"
          aria-invalid={bad}
          placeholder="Type a date"
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setText(e.target.value);
            setBad(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            // Enter must not reach the quick-add form the scheduler may sit in (React bubbles through portals).
            e.preventDefault();
            e.stopPropagation();
            if (typed) onTyped(typed);
            else if (text.trim() === "") onPick(null);
            else if (text === shown) onPick(date);
            else setBad(true);
          }}
          className="h-7 w-full bg-transparent text-dsm outline-none placeholder:text-faint"
        />
        {bad && <p className="text-dxs text-critical">Try “tomorrow”, “fri”, “20 oct”{full ? " or “mon 3pm”" : ""}</p>}
      </div>
      <DateMenu current={date} today={today} typed={typed?.date ?? null} typedNote={typed ? dueNote(typed) : undefined} onPick={(d) => (typed && d === typed.date ? onTyped(typed) : onPick(d))} />
      {footer && <div className="flex items-center gap-1.5 border-t border-line p-2">{footer}</div>}
    </div>
  );
}

/**
 * A date, typed or picked. The field shows it as "Fri 4 Dec" and reads what
 * quick add reads ("tomorrow", "fri", "next week", "in 3 days", "20 oct",
 * "20.10.", "2026-10-20"); what is typed is offered first in the menu and
 * Enter takes it. The menu under it has the quick dates and the month grid.
 */
export function DateField({
  value,
  onChange,
  today,
  label,
  disabled,
  size = "sm",
  className,
  min,
}: {
  value: string | null;
  onChange: (d: string | null) => void;
  today: string;
  label: string;
  disabled?: boolean;
  size?: ControlSize;
  /** The first day the field takes; an earlier one, typed, is not a date here. */
  min?: string;
  /** The field's width and margins; without it the field is as wide as its text ("Fri 4 Dec", or with a year). */
  className?: string;
}) {
  const anchor = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const shown = value ? dateFieldLabel(value, today) : "";
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);

  const set = (d: string | null) => {
    setDraft(d ? dateFieldLabel(d, today) : "");
    if (d !== value) onChange(d);
  };
  const read = (text: string) => {
    const d = typedDate(text, today, min);
    return d && (!min || d >= min) ? d : null;
  };
  /** Saves what was typed; text that isn't a date goes back to the saved one. */
  const commit = (text: string) => {
    if (text.trim() === "") set(null);
    else if (text !== shown) set(read(text) ?? value);
  };
  const typed = draft === shown ? null : read(draft);

  return (
    <>
      <span className={`relative inline-flex ${className ?? ""}`} style={className ? undefined : { width: `calc(${Math.min(Math.max(draft.length, 8), 20)}ch + 2.75rem)` }}>
        <Icon name="calendar" size={13} className={`pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 ${value ? "text-muted" : "text-faint"}`} />
        <input
          ref={anchor}
          type="text"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={label}
          placeholder="Add date"
          disabled={disabled}
          data-date={value ?? ""}
          value={draft}
          onChange={(e) => {
            const v = e.target.value;
            setDraft(v);
            setOpen(true);
            // A complete YYYY-MM-DD saves as typed; anything else waits for Enter or blur.
            if (/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) && isCompleteDate(v.trim()) && read(v)) set(v.trim());
          }}
          onFocus={(e) => {
            // The whole date is selected, so typing replaces it.
            e.currentTarget.select();
            setOpen(true);
          }}
          onClick={() => setOpen(true)}
          onBlur={(e) => {
            commit(e.currentTarget.value);
            setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // With the menu closed and nothing new typed, Enter is the form's (the snooze dialog submits on it).
              if (!open && e.currentTarget.value === shown) return;
              e.preventDefault();
              commit(e.currentTarget.value);
              setOpen(false);
            } else if (e.key === "ArrowDown" && !open) {
              e.preventDefault();
              setOpen(true);
            }
          }}
          className={`${fieldClass(size)} w-full pl-7 placeholder:text-faint`}
        />
      </span>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={264} label="Pick a date">
        {/* Clicks keep the caret in the field, so a pick can still be corrected by typing. */}
        <div className="flex min-h-0 flex-col" onMouseDown={(e) => e.preventDefault()}>
          <DateMenu
            current={value}
            today={today}
            typed={typed}
            passive
            min={min}
            hint="Or type it: fri, 20 oct"
            onPick={(d) => {
              set(d);
              setOpen(false);
            }}
          />
        </div>
      </Popover>
    </>
  );
}
