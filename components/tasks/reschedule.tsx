"use client";

import { useRef, useState } from "react";
import { quickDates, reschedule } from "@/lib/client/reschedule";
import { addDays, addMonths, weekday } from "@/lib/tasks/dates";
import type { Task } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { btn, Popover } from "../ui/popover";
import { useToast } from "../ui/toast";
import { DueChip } from "./bits";
import { useToday } from "./notifications";
import { useTasks } from "./store";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const shortDay = (d: string) => utc(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const longDay = (d: string) => utc(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const monthName = (d: string) => utc(d).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * The due date on a task row, as a button: it opens a small menu that moves
 * the task to today, tomorrow, the weekend, next week or any day of a month
 * grid, or takes the date off, without opening the task. Each change offers Undo.
 */
export function RescheduleChip({ task, today, now }: { task: Task & { dueDate: string }; today: string; now: string }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { update } = useTasks();
  const { tz } = useToday();
  const { toast } = useToast();

  const pick = async (date: string | null) => {
    setOpen(false);
    const out = reschedule(task, date, today, tz);
    if (!out) return;
    const res = await update(task.id, out.patch);
    if (res) toast({ message: `${out.message}: “${task.title}”`, action: { label: "Undo", run: () => void update(task.id, out.undo) } });
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        data-reschedule
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Reschedule “${task.title}”`}
        title="Reschedule"
        // A 24 px target around the chip; the negative margins keep the row's layout.
        className="-mx-1.5 -my-1 inline-flex h-6 items-center rounded-md px-1.5 hover:bg-active focus-visible:outline-2 focus-visible:outline-focus"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        <DueChip date={task.dueDate} time={task.dueTime} repeat={Boolean(task.recurrence)} today={today} now={now} />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={252} label="Reschedule">
        {/* React events bubble through the portal: a click in here must not open the task under the row. */}
        <div onClick={(e) => e.stopPropagation()}>
          <RescheduleMenu current={task.dueDate} today={today} onPick={(d) => void pick(d)} />
        </div>
      </Popover>
    </>
  );
}

function RescheduleMenu({ current, today, onPick }: { current: string; today: string; onPick: (d: string | null) => void }) {
  // The month on show, as its first day; it opens on the task's month, or this one if that has passed.
  const [month, setMonth] = useState(`${(current > today ? current : today).slice(0, 7)}-01`);
  const days = Number(addDays(addMonths(month, 1), -1).slice(8, 10));
  const lead = (weekday(month) + 6) % 7;
  const item = "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-dsm hover:bg-hover active:bg-active";
  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      <div className="p-1" role="group" aria-label="Quick dates">
        {quickDates(today).map((o, i) => (
          <button key={o.id} type="button" autoFocus={i === 0} onClick={() => onPick(o.date)} className={item}>
            <span className="flex-1">{o.label}</span>
            <span className="text-dxs text-faint">{shortDay(o.date)}</span>
            <Icon name="check" size={13} className={o.date === current ? "text-brand-text" : "invisible"} />
          </button>
        ))}
      </div>
      <div className="border-t border-line p-2">
        <div className="flex items-center gap-0.5 pb-1">
          <p className="flex-1 px-1 text-dsm font-semibold" aria-live="polite">
            {monthName(month)}
          </p>
          <button type="button" onClick={() => setMonth(addMonths(month, -1))} className={btn.icon} aria-label="Previous month">
            <Icon name="chevronLeft" size={14} />
          </button>
          <button type="button" onClick={() => setMonth(addMonths(month, 1))} className={btn.icon} aria-label="Next month">
            <Icon name="chevronRight" size={14} />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-y-0.5 text-center" role="group" aria-label={monthName(month)}>
          {WEEKDAYS.map((w) => (
            <span key={w} aria-hidden className="pb-0.5 text-dxs text-faint">
              {w}
            </span>
          ))}
          {Array.from({ length: days }, (_, i) => {
            const date = addDays(month, i);
            const on = date === current;
            return (
              <button
                key={date}
                type="button"
                aria-label={longDay(date)}
                aria-pressed={on}
                aria-current={date === today ? "date" : undefined}
                onClick={() => onPick(date)}
                style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
                className={`mx-auto grid size-8 place-items-center rounded-full text-dsm tabular-nums transition-colors ${
                  on
                    ? "bg-brand font-semibold text-brand-on"
                    : `hover:bg-hover active:bg-active ${date === today ? "font-semibold text-brand-text ring-1 ring-inset ring-brand-border" : date < today ? "text-faint" : "text-fg"}`
                }`}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
      </div>
      <div className="border-t border-line p-1">
        <button type="button" onClick={() => onPick(null)} className={`${item} text-muted hover:text-fg`}>
          <Icon name="x" size={13} />
          No date
        </button>
      </div>
    </div>
  );
}
