"use client";

// "Plan My Day" on a timeline (SPEC §4.9, §4.11): today's meetings and planned
// tasks, with the plan's tasks as dashed blocks in the free time. Accepting one
// is the ordinary "plan at this time" edit, and its block turns solid. Where they
// go is decided in `lib/calendar/day-plan.ts`, on this Mac: no meeting is sent
// to the model.
import { useMemo, useRef, useState, type ReactNode } from "react";
import { planDay, type PlanCandidate, type PlanSlot } from "@/lib/calendar/day-plan";
import { minutesToHhmm } from "@/lib/calendar/layout";
import { DEFAULT_CALENDAR_PREFS } from "@/lib/calendar/settings";
import type { CalendarEventView } from "@/lib/calendar/types";
import type { Task } from "@/lib/tasks/model";
import { CalendarDayGrid, type Proposal } from "../calendar/day-grid";
import { EventPopover } from "../calendar/event-popover";
import { useCalendar, type CalendarFeed } from "../calendar/use-calendar";
import { usePlanning } from "../calendar/use-planning";
import { useToday } from "./notifications";
import { useTasks } from "./store";

const NO_EVENTS: CalendarEventView[] = [];

export type DaySlots = { feed: CalendarFeed; /** What the grid shows and the free times go around. */ tasks: Task[]; slots: ReadonlyMap<string, PlanSlot>; unplaced: number; /** The first read is still under way: no time is offered yet. */ waiting: boolean };

/** The free times today for the plan's tasks. Read by the list and the grid, so both offer the same. */
export function useDaySlots(candidates: readonly PlanCandidate[]): DaySlots {
  const { tasks: all, projects, reload } = useTasks();
  // Tasks of archived projects take no time here, as they are not in Today or on the Home calendar.
  const tasks = useMemo(() => {
    const archived = new Set(projects.filter((p) => p.archived).map((p) => p.id));
    return all.filter((t) => !(t.projectId && archived.has(t.projectId)));
  }, [all, projects]);
  const { today, now, tz } = useToday();
  const feed = useCalendar(today, tz, () => void reload());
  const waiting = !feed.data && !feed.error;
  const events = feed.data?.events ?? NO_EVENTS;
  const { workStart, workEnd } = feed.data?.prefs ?? DEFAULT_CALENDAR_PREFS;
  const plan = useMemo(
    () => (waiting ? { slots: [], unplaced: [] } : planDay({ candidates, tasks, events, today, now, tz, workStart, workEnd })),
    [waiting, candidates, tasks, events, today, now, tz, workStart, workEnd],
  );
  const slots = useMemo(() => new Map(plan.slots.map((s) => [s.taskId, s])), [plan]);
  return { feed, tasks, slots, unplaced: plan.unplaced.length, waiting };
}

export function PlanTimeline({ day, onAccept, onOpenTask, active, onActive }: { day: DaySlots; onAccept: (task: Task, startMin: number) => void; /** A planned task opens beside the page: the dialog is in its way. */ onOpenTask: () => void; /** The task pointed at, in the list or here. */ active: string | null; onActive: (taskId: string | null) => void }) {
  const { today, tz } = useToday();
  const { feed, tasks, slots, unplaced, waiting } = day;
  const planning = usePlanning({ day: today, tz, today, onDay: () => {} });
  const [open, setOpen] = useState<CalendarEventView | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const prefs = feed.data?.prefs ?? DEFAULT_CALENDAR_PREFS;
  const proposals = useMemo<Proposal[]>(
    () =>
      [...slots.values()].flatMap((s) => {
        const task = tasks.find((t) => t.id === s.taskId);
        return task ? [{ task, startMin: s.startMin, endMin: s.endMin }] : [];
      }),
    [slots, tasks],
  );
  const note: ReactNode = waiting
    ? "Reading your calendar…"
    : feed.error
      ? "Couldn’t read your calendar. These times may overlap a meeting."
      : !feed.data?.connected
        ? "Calendars aren’t connected, so meetings aren’t shown."
        : null;
  return (
    <section aria-label="Today’s timeline" data-ai-plan-timeline className="min-w-0">
      <CalendarDayGrid
        events={feed.data?.events ?? NO_EVENTS}
        day={today}
        tz={tz}
        workStart={prefs.workStart}
        workEnd={prefs.workEnd}
        hideDeclined
        now={new Date()}
        tasks={tasks}
        planning={{
          ...planning,
          // One of the plan's tasks dragged to another time is taken, as with a click.
          plan: (id, startMin) => {
            const task = slots.has(id) ? tasks.find((t) => t.id === id) : undefined;
            if (task) onAccept(task, startMin);
            else planning.plan(id, startMin);
          },
          open: (task) => {
            onOpenTask();
            planning.open(task);
          },
        }}
        proposals={proposals}
        activeProposal={active}
        onProposalActive={onActive}
        onAcceptProposal={onAccept}
        onOpen={(event, el) => {
          anchor.current = el;
          setOpen(event);
        }}
      />
      {note && (
        <p className="mt-2 text-dxs text-faint" data-ai-plan-calendar-note>
          {note}
        </p>
      )}
      {unplaced > 0 && (
        <p className="mt-2 text-dxs text-faint" data-ai-plan-unplaced>
          No free time before {prefs.workEnd} for {unplaced === 1 ? "1 task" : `${unplaced} tasks`}.
        </p>
      )}
      {open && <EventPopover event={open} anchor={anchor} tz={tz} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** "10:00–10:30" of a slot. */
export const slotLabel = (s: Pick<PlanSlot, "startMin" | "endMin">) => `${minutesToHhmm(s.startMin)}–${minutesToHhmm(s.endMin)}`;
