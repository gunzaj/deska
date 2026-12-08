"use client";

import { useEffect, useRef, useState } from "react";
import { dueLabel, type DueTone } from "@/lib/tasks/dates";
import { PRIORITIES, type Priority, type Recurrence } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { EmptyHint } from "../props";
import { btn, PickList, Popover, type PickItem } from "../ui/popover";
import { collapseOnLeave } from "../ui/presence";
import { SkeletonRows } from "../ui/skeleton";
import { Scheduler } from "./date-picker";
import type { TypedDue } from "@/lib/client/reschedule";
import { useToday } from "./notifications";
import { RepeatPicker } from "./schedule";
import { useTasks } from "./store";
import { TimeField } from "./time-field";

// Small visual atoms and pickers for tasks.

/** Todoist colours: P1 red, P2 orange, P3 blue, P4 neutral. */
const PRIORITY_COLOR: Record<Priority, string> = {
  1: "var(--prio-1)",
  2: "var(--prio-2)",
  3: "var(--prio-3)",
  4: "var(--fg-faint)",
};

/** A completed check, whatever the task's priority was. */
const DONE_COLOR = "var(--ok)";

export function priorityLabel(p: Priority): string {
  const o = PRIORITIES.find((x) => x.value === p)!;
  return `${o.short} ${o.label}`;
}

/** Completes or reopens a task: a circle in the priority colour, as in Todoist. */
export function TaskCheck({
  done,
  priority,
  title,
  onToggle,
  disabled,
}: {
  done: boolean;
  priority: Priority;
  title: string;
  onToggle: () => void;
  /** Visible but not editable by the viewer (a sub-task seen through its parent). */
  disabled?: boolean;
}) {
  const c = PRIORITY_COLOR[priority];
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      disabled={disabled}
      aria-label={done ? `Mark "${title}" as not done` : `Complete "${title}"`}
      onClick={(e) => {
        e.stopPropagation();
        // Nothing waits for an animation (DESIGN-PASS-2 §8.2): the task is done,
        // and the Undo toast is up, on this click. A pointer's click also lets
        // the row close up if it leaves its list; a key's leaves at once.
        const row = e.currentTarget.closest<HTMLElement>("[data-task-row]");
        if (!done && row && document.documentElement.dataset.input !== "keyboard") collapseOnLeave(row, fillCheck);
        onToggle();
      }}
      // A 24×24 touch target (WCAG 2.5.8, UI-PASS §8) around the 18 px circle;
      // the negative margin keeps the row's layout as it was.
      className="group/check -m-[3px] grid size-6 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        // The fill is a colour fade in --dur-1, with no overshoot.
        className="grid size-[18px] place-items-center rounded-full border-[1.6px] transition-colors"
        // Open, the circle wears its priority; done, it is the one "done" green (DESIGN-PASS-2 §9).
        style={{ borderColor: done ? DONE_COLOR : c, background: done ? DONE_COLOR : `color-mix(in srgb, ${c} ${priority === 4 ? 0 : 10}%, transparent)`, ["--check-c" as string]: DONE_COLOR }}
      >
        <Icon
          name="check"
          size={11}
          strokeWidth={3}
          className={done ? "text-surface" : "opacity-0 transition-opacity group-hover/check:opacity-100"}
          style={done ? undefined : { color: c }}
        />
      </span>
    </button>
  );
}

/** On the copy of a row that is leaving: its check fills, as the row's own would have. */
function fillCheck(copy: HTMLElement): void {
  copy.querySelector('[role="checkbox"] > span')?.classList.add("anim-check-fill");
}

const TONE: Record<DueTone, string> = {
  overdue: "text-critical",
  today: "text-brand-text",
  soon: "text-[var(--prio-2)]",
  later: "text-muted",
};

/** Due date (and time) with Todoist colouring; a timed task turns red once its time passes. */
export function DueChip({ date, time, today, now, done, repeat }: { date: string; time?: string | null; today: string; now?: string; done?: boolean; repeat?: boolean }) {
  const { text, tone } = dueLabel(date, today);
  const late = tone === "today" && time != null && now != null && time < now;
  return (
    <span className={`inline-flex items-center gap-1 text-dxs ${done ? "text-faint" : TONE[late ? "overdue" : tone]}`} title={time ? `${date} ${time}` : date}>
      <Icon name="calendar" size={12} />
      {text}
      {time && <span className="tabular-nums">{time}</span>}
      {repeat && <Icon name="repeat" size={11} aria-label="Repeats" />}
    </span>
  );
}

export function PriorityFlag({ priority, size = 13 }: { priority: Priority; size?: number }) {
  return (
    <span role="img" aria-label={priorityLabel(priority)} className="inline-grid">
      <Icon name="flag" size={size} style={{ color: PRIORITY_COLOR[priority] }} />
    </span>
  );
}

/** Priority dropdown: P1–P4. */
export function PriorityPicker({ value, onChange }: { value: Priority; onChange: (p: Priority) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const items: PickItem[] = PRIORITIES.map((p) => ({
    id: String(p.value),
    label: `${p.short} · ${p.label}`,
    icon: <PriorityFlag priority={p.value} />,
    checked: p.value === value,
  }));
  return (
    <>
      <button ref={anchor} type="button" onClick={() => setOpen(true)} className={btn.ghost} aria-label={`Priority: ${priorityLabel(value)}`}>
        <PriorityFlag priority={value} />
        {priorityLabel(value)}
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={200}>
        <PickList
          items={items}
          placeholder="Priority…"
          onPick={(id) => {
            onChange(Number(id) as Priority);
            setOpen(false);
          }}
        />
      </Popover>
    </>
  );
}

export type Due = { date: string | null; time: string | null; recurrence: Recurrence | null };

/**
 * A task's due date, as in Todoist: one button that says when ("Tomorrow
 * 15:00", coloured like the row's chip) and opens the scheduler: a box to type
 * the date in, the quick dates, the month grid, and the time and the repeat
 * under it. `onChange` gets only what changed; taking the date off takes the
 * time with it, and a time or a repeat set without a date brings its day.
 */
export function DueInput({
  value,
  onChange,
  today,
  now,
  done,
  openOn,
}: {
  value: Due;
  onChange: (patch: Partial<Due>) => void;
  /** A window event that opens the scheduler (the task panel: Task › Schedule › Pick Date…). */
  openOn?: string;
  /** The viewer's day and time, where the caller has its own clock; else the shared one. */
  today?: string;
  now?: string;
  done?: boolean;
}) {
  const clock = useToday();
  const day = today ?? clock.today;
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!openOn) return;
    const show = () => setOpen(true);
    window.addEventListener(openOn, show);
    return () => window.removeEventListener(openOn, show);
  }, [openOn]);
  const { date, time, recurrence } = value;
  const label = date ? dueLabel(date, day) : null;
  const late = label?.tone === "today" && time != null && time < (now ?? clock.now);
  const name = label ? `Due date: ${label.text}${time ? ` ${time}` : ""}${recurrence ? `, repeats ${recurrence.text}` : ""}` : "Set Due Date";
  /** Saves a choice that closes the scheduler; the day already chosen saves nothing. */
  const set = (patch: Partial<Due>) => {
    if (Object.keys(patch).length) onChange(patch);
    setOpen(false);
  };
  const clear = () => set(date === null && time === null ? {} : { date: null, time: null });
  /** What a typed due changes: Enter on the text already there saves nothing. */
  const typed = (d: TypedDue) =>
    set({
      ...(d.date !== date ? { date: d.date } : {}),
      ...(d.time && d.time !== time ? { time: d.time } : {}),
      ...(d.recurrence && (d.recurrence.rule !== recurrence?.rule || d.recurrence.fromCompletion !== recurrence?.fromCompletion) ? { recurrence: d.recurrence } : {}),
    });
  return (
    <span className="inline-flex items-center gap-0.5">
      <button ref={anchor} type="button" data-date={date ?? ""} aria-haspopup="dialog" aria-expanded={open} aria-label={name} title={name} onClick={() => setOpen((o) => !o)} className={btn.ghost}>
        {label ? (
          <span className={`inline-flex items-center gap-1.5 ${done ? "text-faint" : late ? TONE.overdue : label.tone === "later" ? "text-fg" : TONE[label.tone]}`}>
            <Icon name="calendar" size={13} />
            {label.text}
            {time && <span className="tabular-nums">{time}</span>}
            {recurrence && <Icon name="repeat" size={12} />}
          </span>
        ) : (
          <>
            <Icon name="calendar" size={13} />
            Date
          </>
        )}
      </button>
      {date && (
        <button type="button" onClick={clear} className={btn.icon} aria-label="Clear Due Date" title="Clear Due Date">
          <Icon name="x" size={13} />
        </button>
      )}
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={256} label="Schedule">
        <Scheduler
          full
          date={date}
          today={day}
          now={now ?? clock.now}
          onPick={(d) => (d === null ? clear() : set(d === date ? {} : { date: d }))}
          onTyped={typed}
          footer={
            <>
              <TimeField label="Due time" placeholder="Time" className="w-[5.25rem] shrink-0" value={time} onChange={(t) => onChange({ time: t, ...(t && !date ? { date: day } : {}) })} />
              <RepeatPicker
                value={recurrence}
                dueDate={date}
                today={day}
                className={`${btn.outline} min-w-0 flex-1 justify-center`}
                // The due date moves to the rule's first day (Tue/Fri rule on a Monday → Tuesday).
                onChange={(r, first) => onChange({ recurrence: r, ...(first && first !== date ? { date: first } : {}) })}
              />
            </>
          }
        />
      </Popover>
    </span>
  );
}

/** The task store's last failure (a save, delete or load), dismissible. */
export function TaskErrorBanner() {
  const { error, clearError } = useTasks();
  if (!error) return null;
  return (
    <div role="alert" className="flex items-center gap-2 border-b border-line bg-critical-soft px-4 py-2 text-dsm text-critical">
      <span className="flex-1">{error}</span>
      <button type="button" onClick={clearError} className={btn.icon} aria-label="Dismiss error">
        <Icon name="x" size={13} />
      </button>
    </div>
  );
}

/**
 * The task lists' loading and load-error states (SPEC §4.2: loading, empty and
 * error are distinct). Before the first load: skeleton rows. If that load
 * failed: the reason and Retry, never "Loading" forever.
 */
export function TaskListState({ loadingText = "Loading tasks…" }: { loadingText?: string }) {
  const { loadError, reload } = useTasks();
  const [retrying, setRetrying] = useState(false);
  if (loadError) {
    return (
      <div data-list-state="error" role="alert">
        <EmptyHint
          size="sm"
          icon="alert"
          tone="error"
          title="Couldn't load tasks"
          hint={loadError}
          action={
            <button
              type="button"
              disabled={retrying}
              onClick={() => {
                setRetrying(true);
                void reload().finally(() => setRetrying(false));
              }}
              className={btn.outline}
            >
              {retrying ? "Retrying…" : "Retry"}
            </button>
          }
        />
      </div>
    );
  }
  return (
    <div data-list-state="loading" role="status" aria-busy="true">
      <span className="sr-only">{loadingText}</span>
      <SkeletonRows count={5} />
    </div>
  );
}
