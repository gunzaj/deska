"use client";

import { useRef, useState } from "react";
import { reschedule } from "@/lib/client/reschedule";
import type { Task } from "@/lib/tasks/model";
import { Popover } from "../ui/popover";
import { useToast } from "../ui/toast";
import { DueChip } from "./bits";
import { Scheduler } from "./date-picker";
import { useToday } from "./notifications";
import { useTasks } from "./store";

/**
 * The due date on a task row, as a button: it opens a small menu that moves
 * the task to today, tomorrow, the weekend, next week, a typed date or any day
 * of a month grid, or takes the date off, without opening the task. Each change offers Undo.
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
    if (res) toast({ message: `${out.message}: “${task.title}”`, action: { label: "Undo", name: "Reschedule Task", run: () => void update(task.id, out.undo), redo: () => void update(task.id, out.patch) } });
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
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={256} label="Reschedule">
        {/* React events bubble through the portal: a click or a key in here must not reach the row under it. */}
        <div className="flex min-h-0 flex-col" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Scheduler date={task.dueDate} today={today} onPick={(d) => void pick(d)} onTyped={(d) => void pick(d.date)} />
        </div>
      </Popover>
    </>
  );
}
