"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { dueLabel, isCompleteDate, type DueTone } from "@/lib/tasks/dates";
import { PRIORITIES, type Priority } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { EmptyHint } from "../props";
import { fieldClass } from "../ui/button";
import { btn, PickList, Popover, type PickItem } from "../ui/popover";
import { SkeletonRows } from "../ui/skeleton";
import { useTasks } from "./store";

// Small visual atoms and pickers for tasks.

/** Todoist colours: P1 red, P2 orange, P3 blue, P4 neutral. */
const PRIORITY_COLOR: Record<Priority, string> = {
  1: "var(--prio-1)",
  2: "var(--prio-2)",
  3: "var(--prio-3)",
  4: "var(--fg-faint)",
};

export function priorityLabel(p: Priority): string {
  const o = PRIORITIES.find((x) => x.value === p)!;
  return `${o.short} ${o.label}`;
}

/** Length of the completion pop; matches `.anim-check-pop` in globals.css. */
const CHECK_POP_MS = 320;

/** Round checkbox, ringed in the priority colour, as in Todoist. */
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
  // Completing plays a short pop first (as in Todoist): the row often leaves
  // the list as soon as the task is done, so the toggle waits for it.
  const [popping, setPopping] = useState(false);
  const filled = done || popping;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={filled}
      disabled={disabled}
      aria-label={done ? `Mark "${title}" as not done` : `Complete "${title}"`}
      onClick={(e) => {
        e.stopPropagation();
        if (popping) return;
        if (done || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          onToggle();
          return;
        }
        setPopping(true);
        window.setTimeout(() => {
          onToggle();
          setPopping(false);
        }, CHECK_POP_MS);
      }}
      // A 24×24 touch target (WCAG 2.5.8, UI-PASS §8) around the 18 px circle;
      // the negative margin keeps the row's layout as it was.
      className="group/check -m-[3px] grid size-6 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        className={`grid size-[18px] place-items-center rounded-full border-[1.6px] transition-colors ${popping ? "anim-check-pop" : ""}`}
        style={{ borderColor: c, background: filled ? c : `color-mix(in srgb, ${c} ${priority === 4 ? 0 : 10}%, transparent)`, ["--check-c" as string]: c }}
      >
        <Icon
          name="check"
          size={11}
          strokeWidth={3}
          className={filled ? `text-surface ${popping ? "anim-check-tick" : ""}` : "opacity-0 transition-opacity group-hover/check:opacity-100"}
          style={filled ? undefined : { color: c }}
        />
      </span>
    </button>
  );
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

/** Native date (and optional time) inputs styled like the rest, with a clear button. `repeat` sits after the time. */
export function DueInput({
  value,
  onChange,
  time,
  onTimeChange,
  repeat,
  label = "Due date",
}: {
  value: string | null;
  onChange: (d: string | null) => void;
  time?: string | null;
  onTimeChange?: (t: string | null) => void;
  repeat?: ReactNode;
  label?: string;
}) {
  const field = fieldClass("sm");
  // Typing a year digit by digit passes through 0002, 0020, 0202: those stay in
  // the field and are saved only once complete (on blur or Enter at the latest).
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  const commit = (v: string) => {
    if (v === "" ? value !== null : isCompleteDate(v) && v !== value) onChange(v || null);
    else if (!isCompleteDate(v) && v !== "") setDraft(value ?? "");
  };
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="date"
        aria-label={label}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          if (isCompleteDate(e.target.value)) commit(e.target.value);
        }}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(e.currentTarget.value);
        }}
        className={field}
      />
      {onTimeChange && value && (
        <input type="time" aria-label="Due time" value={time ?? ""} onChange={(e) => onTimeChange(e.target.value || null)} className={`${field} w-[6.5rem]`} />
      )}
      {repeat}
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange(null);
            onTimeChange?.(null);
          }}
          className={btn.icon}
          aria-label="Clear due date"
          title="Clear due date"
        >
          <Icon name="x" size={13} />
        </button>
      )}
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
