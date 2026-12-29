"use client";

// A day's meetings and timed tasks on a time grid (CALENDAR-SPEC §3.2, §4.3).
// All the placement is in `lib/calendar/layout.ts` and what a drop means in
// `lib/calendar/drop.ts`; this file only draws it and reads the pointer. The
// Planner (C2) will draw the same grid for a week, so it takes the day explicitly.
import { useMemo, useRef, useState, type DragEvent } from "react";
import { draggedLength, durationLabel, pointerMinute, slotStart, SLOT_MIN, type PlanKey } from "@/lib/calendar/drop";
import { DAY_MINUTES, layoutDay, minutesToHhmm, type GridEvent, type GridTask } from "@/lib/calendar/layout";
import { eventKey } from "@/lib/calendar/meeting-link";
import type { CalendarEventView } from "@/lib/calendar/types";
import { TASK_DRAG_TYPE } from "@/lib/client/task-drop";
import { DEFAULT_DURATION_MIN, type Priority, type Task } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { TaskCheck } from "../tasks/bits";
import type { Planning } from "./use-planning";

/** The most a minute may take on screen, and the height the window aims for. */
const MAX_PX_PER_MIN = 0.8;
const TARGET_HEIGHT = 460;

const EVENT_CLASS = "absolute min-w-0 overflow-hidden rounded-md border-l-2 px-1.5 py-0.5 text-left text-dxs hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus";

const PRIORITY_VAR: Record<Priority, string> = { 1: "var(--prio-1)", 2: "var(--prio-2)", 3: "var(--prio-3)", 4: "var(--fg-faint)" };

function blockStyle(event: CalendarEventView): React.CSSProperties {
  const color = /^#[0-9a-f]{6}$/i.test(event.calendarColor) ? event.calendarColor : "#7a7a7a";
  return { backgroundColor: `${color}1f`, borderLeftColor: color };
}

const isTaskDrag = (e: DragEvent) => e.dataTransfer.types.includes(TASK_DRAG_TYPE);

/** A meeting's share of its column while a task is dragged; the rest is where a drop plans the task. */
const MEETING_DRAG_SHARE = 0.7;

/** The meeting's linked tasks as a marker: a dot and the open count, or a check and the total when all are done (SPEC §4.11). */
function TaskMarker({ tasks }: { tasks: readonly Task[] | undefined }) {
  if (!tasks?.length) return null;
  const open = tasks.filter((t) => !t.completedAt).length;
  const text = open ? `${open} open task${open === 1 ? "" : "s"}` : `${tasks.length} task${tasks.length === 1 ? "" : "s"} done`;
  return (
    <span className={`ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-full bg-surface/80 px-1 text-d2xs tabular-nums ${open ? "text-fg" : "text-faint"}`} data-calendar-event-tasks={open ? `${open}` : `done:${tasks.length}`} title={text} aria-label={text}>
      <Icon name={open ? "circleDot" : "check"} size={9} />
      {open || tasks.length}
    </span>
  );
}

/**
 * Dropping a task on a meeting links it to that meeting and leaves its date
 * and time alone (§4.11). The drop stops here, so the grid under the meeting
 * does not also plan the task.
 */
function linkDrop(event: CalendarEventView, planning: Planning | undefined, over: (on: boolean) => void) {
  if (!planning) return {};
  return {
    onDragOver(e: DragEvent<HTMLElement>) {
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      // The task rows allow "move" only; any other effect cancels the drop.
      e.dataTransfer.dropEffect = "move";
      over(true);
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) over(false);
    },
    onDrop(e: DragEvent<HTMLElement>) {
      over(false);
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      planning.link(e.dataTransfer.getData(TASK_DRAG_TYPE), event);
    },
  };
}

function EventBlock({
  item,
  px,
  windowStart,
  onOpen,
  tasks,
  planning,
  onOver,
  narrow = false,
}: {
  item: GridEvent;
  px: number;
  windowStart: number;
  onOpen: (event: CalendarEventView, el: HTMLElement) => void;
  tasks?: readonly Task[];
  planning?: Planning;
  /** A task is being dragged over this meeting: the grid hides its slot preview. */
  onOver: (on: boolean) => void;
  /** A task is being dragged anywhere: the block leaves room beside it to plan the task there. */
  narrow?: boolean;
}) {
  const { event, startMin, endMin, column, columns } = item;
  const [over, setOver] = useState(false);
  const top = (startMin - windowStart) * px;
  const height = Math.max(18, (endMin - startMin) * px - 1);
  return (
    <button
      type="button"
      onClick={(e) => onOpen(event, e.currentTarget)}
      data-calendar-event={event.id}
      data-calendar-timed
      data-calendar-link-target={over || undefined}
      data-calendar-narrow={narrow || undefined}
      title={`${event.title} · ${minutesToHhmm(startMin)}–${minutesToHhmm(endMin)}${planning ? " · drop a task here to link it" : ""}`}
      className={`${EVENT_CLASS} text-fg ${over ? "z-30 outline outline-2 outline-[var(--brand-border)]" : ""}`}
      style={{
        ...blockStyle(event),
        top,
        height,
        left: `${(column / columns) * 100}%`,
        // While a task is dragged, a drop on the meeting links it and a drop on
        // the strip beside it plans it at that time (SPEC §4.11).
        width: `calc(${(100 / columns) * (narrow ? MEETING_DRAG_SHARE : 1)}% - 2px)`,
      }}
      {...linkDrop(event, planning, (on) => {
        setOver(on);
        onOver(on);
      })}
    >
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate font-medium">{event.title}</span>
        <TaskMarker tasks={tasks} />
      </span>
      {over ? (
        <span className="block truncate text-dxs font-medium text-fg">Link to this meeting</span>
      ) : (
        height >= 30 && (
          <span className="block truncate text-dxs text-muted">
            {minutesToHhmm(startMin)}–{minutesToHhmm(endMin)}
          </span>
        )
      )}
    </button>
  );
}

function AllDayEvent({ event, tasks, planning, onOpen }: { event: CalendarEventView; tasks?: readonly Task[]; planning?: Planning; onOpen: (event: CalendarEventView, el: HTMLElement) => void }) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => onOpen(event, e.currentTarget)}
      data-calendar-event={event.id}
      data-calendar-link-target={over || undefined}
      className={`flex w-full min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left text-dxs hover:bg-hover active:bg-active ${over ? "bg-hover outline outline-1 outline-[var(--brand-border)]" : ""}`}
      {...linkDrop(event, planning, setOver)}
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: blockStyle(event).borderLeftColor }} />
      <span className="truncate">{event.title}</span>
      <TaskMarker tasks={tasks} />
      <span className={`shrink-0 text-dxs text-faint ${tasks?.length ? "" : "ml-auto"}`}>{over ? "Link" : "All day"}</span>
    </button>
  );
}

const KEYS: Record<string, { plain: PlanKey; shift?: PlanKey }> = {
  ArrowUp: { plain: "earlier", shift: "shorter" },
  ArrowDown: { plain: "later", shift: "longer" },
  ArrowLeft: { plain: "prevDay" },
  ArrowRight: { plain: "nextDay" },
};

/**
 * A timed task: drawn as a task (checkbox, priority colour), not as a meeting.
 * It can be dragged to another slot, resized by its bottom edge and moved with
 * ⌥ and the arrow keys; `length` is the length shown while it is being resized.
 */
function TaskBlock({
  item,
  px,
  windowStart,
  planning,
  length,
  onResizeStart,
}: {
  item: GridTask;
  px: number;
  windowStart: number;
  planning: Planning;
  length: number | null;
  onResizeStart: (task: Task, e: React.PointerEvent<HTMLElement>) => void;
}) {
  const { task, startMin, column, columns } = item;
  const endMin = length == null ? item.endMin : Math.min(DAY_MINUTES, startMin + length);
  const done = Boolean(task.completedAt);
  const top = (startMin - windowStart) * px;
  const height = Math.max(18, (endMin - startMin) * px - 1);
  const range = `${minutesToHhmm(startMin)}–${minutesToHhmm(endMin)}`;
  return (
    <div
      role="group"
      tabIndex={0}
      draggable={!done}
      data-calendar-task={task.id}
      data-calendar-task-time={range}
      aria-label={`Task: ${task.title}, ${range}`}
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown"
      title={`${task.title} · ${range} · ${durationLabel(endMin - startMin)}`}
      onDragStart={(e) => {
        e.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
        e.dataTransfer.effectAllowed = "move";
        // Where it was picked up, so the block does not jump to the pointer.
        planning.grab((e.clientY - e.currentTarget.getBoundingClientRect().top) / px);
      }}
      onClick={() => planning.open(task)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" && !e.altKey && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          planning.open(task);
          return;
        }
        const move = KEYS[e.key];
        if (!move || !e.altKey || e.metaKey || e.ctrlKey || done) return;
        const key = e.shiftKey ? move.shift : move.plain;
        if (!key) return;
        e.preventDefault();
        planning.key(task, key);
      }}
      className={`absolute flex min-w-0 cursor-pointer items-start gap-1 overflow-hidden rounded-md border border-line border-l-2 bg-surface px-1 text-left text-dxs shadow-sm hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus ${done ? "opacity-60" : ""}`}
      style={{
        borderLeftColor: PRIORITY_VAR[task.priority],
        top,
        height,
        left: `${(column / columns) * 100}%`,
        width: `calc(${100 / columns}% - 2px)`,
      }}
    >
      <span className="origin-top-left scale-[0.8] pt-px">
        <TaskCheck done={done} priority={task.priority} title={task.title} onToggle={() => planning.toggle(task)} />
      </span>
      <span className="-ml-1 min-w-0 flex-1 pt-px">
        <span className={`block truncate font-medium ${done ? "text-faint line-through" : ""}`}>{task.title}</span>
        {height >= 30 && <span className="block truncate text-dxs tabular-nums text-muted">{range}</span>}
      </span>
      {!done && (
        <span
          aria-hidden
          data-calendar-resize
          title="Drag to change the length"
          // No drag of the block from its bottom edge: that edge resizes.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            onResizeStart(task, e);
          }}
          className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize touch-none"
        />
      )}
    </div>
  );
}

/** A time the plan offers a task, not yet accepted (SPEC §4.9): nothing is saved for it. */
export type Proposal = { task: Task; startMin: number; endMin: number };

/** A proposal: dashed, and planned by a click. It can also be dragged to another time, which plans it there. */
function ProposalBlock({ item, px, windowStart, active, onGrab, onActive, onAccept }: { item: Proposal; px: number; windowStart: number; active: boolean; /** Where it was picked up, in minutes below its top. */ onGrab?: (grabMin: number) => void; onActive?: (taskId: string | null) => void; onAccept?: (task: Task, startMin: number) => void }) {
  const { task, startMin, endMin } = item;
  const range = `${minutesToHhmm(startMin)}–${minutesToHhmm(endMin)}`;
  const height = Math.max(18, (endMin - startMin) * px - 1);
  return (
    <button
      type="button"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
        e.dataTransfer.effectAllowed = "move";
        onGrab?.((e.clientY - e.currentTarget.getBoundingClientRect().top) / px);
      }}
      onClick={() => onAccept?.(task, startMin)}
      onMouseEnter={() => onActive?.(task.id)}
      onMouseLeave={() => onActive?.(null)}
      onFocus={() => onActive?.(task.id)}
      onBlur={() => onActive?.(null)}
      data-calendar-proposal={task.id}
      data-calendar-proposal-time={range}
      aria-label={`Plan ${task.title} at ${range}`}
      title={`${task.title} · ${range} · click to plan it`}
      className={`absolute inset-x-0 flex min-w-0 items-start gap-1.5 overflow-hidden rounded-md border border-dashed px-1.5 pt-px text-left text-dxs ${active ? "border-[var(--brand-border)] bg-brand-soft text-fg" : "border-line-field bg-surface/60 text-muted"}`}
      style={{ top: (startMin - windowStart) * px, height, width: "calc(100% - 2px)" }}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{task.title}</span>
        {height >= 30 && <span className="block truncate tabular-nums">{range}</span>}
      </span>
      {active && <Icon name="check" size={11} className="mt-0.5 shrink-0" />}
    </button>
  );
}

export function CalendarDayGrid({
  events,
  day,
  tz,
  workStart,
  workEnd,
  hideDeclined,
  now,
  onOpen,
  emptyNote,
  tasks,
  untimed = [],
  linked,
  planning,
  proposals = [],
  activeProposal = null,
  onProposalActive,
  onAcceptProposal,
}: {
  events: readonly CalendarEventView[];
  day: string;
  tz: string;
  workStart: string;
  workEnd: string;
  hideDeclined: boolean;
  now: Date;
  onOpen: (event: CalendarEventView, el: HTMLElement) => void;
  emptyNote?: string;
  /** Tasks to draw on the grid; the ones timed on this day are shown. */
  tasks?: readonly Task[];
  /** Tasks due this day with no time, listed in the band above the grid. */
  untimed?: readonly Task[];
  /** Tasks by the meeting they link (`tasksByMeeting`), for each meeting's marker. */
  linked?: ReadonlyMap<string, readonly Task[]>;
  /** Given: tasks can be dropped, moved and resized. Without it the grid is read-only. */
  planning?: Planning;
  /** Times offered for today's plan (SPEC §4.9), drawn dashed in the free slots they were found in. */
  proposals?: readonly Proposal[];
  activeProposal?: string | null;
  onProposalActive?: (taskId: string | null) => void;
  onAcceptProposal?: (task: Task, startMin: number) => void;
}) {
  const layout = useMemo(
    () => layoutDay(events, day, { tz, workStart, workEnd, hideDeclined, now, tasks }),
    // The clock moves once a minute; the layout only needs the minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, day, tz, workStart, workEnd, hideDeclined, tasks, Math.floor(now.getTime() / 60_000)],
  );
  const span = Math.max(1, layout.windowEnd - layout.windowStart);
  const px = Math.max(0.35, Math.min(MAX_PX_PER_MIN, TARGET_HEIGHT / span));
  const height = span * px;
  const hours: number[] = [];
  for (let h = Math.ceil(layout.windowStart / 60); h <= Math.floor(layout.windowEnd / 60); h++) hours.push(h * 60);

  const column = useRef<HTMLDivElement | null>(null);
  // The slot a dragged task would land in, and whether it is over the band.
  const [slot, setSlot] = useState<number | null>(null);
  const [overBand, setOverBand] = useState(false);
  // A dragged task is over a meeting: the drop links, so no slot is previewed.
  const [overMeeting, setOverMeeting] = useState(false);
  const [resizing, setResizing] = useState<{ task: Task; startMin: number; /** The length drawn, and the minute under the pointer, when the drag began. */ from: number; grabbed: number; length: number } | null>(null);

  const slotUnder = (e: DragEvent<HTMLElement>): number => {
    const top = e.currentTarget.getBoundingClientRect().top;
    const grabMin = planning?.dragged()?.grabMin ?? 0;
    return slotStart(pointerMinute(e.clientY - top, px, layout.windowStart) - grabMin, grabMin > 0);
  };
  const gridDrop = planning && {
    onDragOver(e: DragEvent<HTMLElement>) {
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const next = slotUnder(e);
      setSlot((s) => (s === next ? s : next));
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSlot(null);
    },
    onDrop(e: DragEvent<HTMLElement>) {
      setSlot(null);
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      planning.plan(e.dataTransfer.getData(TASK_DRAG_TYPE), slotUnder(e));
    },
  };
  const bandDrop = planning && {
    onDragOver(e: DragEvent<HTMLElement>) {
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOverBand(true);
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverBand(false);
    },
    onDrop(e: DragEvent<HTMLElement>) {
      setOverBand(false);
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      planning.allDay(e.dataTransfer.getData(TASK_DRAG_TYPE));
    },
  };

  /** Measured from the grid, so a scroll during the drag does not count as a move. */
  const minuteAt = (clientY: number) => pointerMinute(clientY - (column.current?.getBoundingClientRect().top ?? 0), px, layout.windowStart);
  const resize = planning && {
    onPointerMove(e: React.PointerEvent<HTMLElement>) {
      if (!resizing) return;
      const length = draggedLength(resizing.from, resizing.grabbed, minuteAt(e.clientY), resizing.startMin);
      if (length !== resizing.length) setResizing({ ...resizing, length });
    },
    onPointerUp() {
      if (!resizing) return;
      if (resizing.length !== resizing.from) planning.resize(resizing.task, resizing.length);
      setResizing(null);
    },
    onPointerCancel: () => setResizing(null),
  };

  const dragged = planning?.dragging ?? null;
  const ghostLength = dragged ? (dragged.task.durationMin ?? DEFAULT_DURATION_MIN) : DEFAULT_DURATION_MIN;
  const hasBand = layout.allDay.length > 0 || untimed.length > 0;

  return (
    <div data-calendar-grid={day} className="relative">
      {hasBand && (
        <ul
          className={`mb-2 space-y-1 border-b border-line-soft pb-2 ${overBand ? "rounded bg-hover outline outline-1 outline-[var(--brand-border)]" : ""}`}
          aria-label="All-day events and tasks with no time"
          data-calendar-all-day
          {...bandDrop}
        >
          {layout.allDay.map((event) => (
            <li key={`${event.id}:${day}`}>
              <AllDayEvent event={event} tasks={linked?.get(eventKey(event))} planning={planning} onOpen={onOpen} />
            </li>
          ))}
          {planning &&
            untimed.map((task) => (
              <li
                key={task.id}
                draggable
                data-calendar-untimed={task.id}
                onDragStart={(e) => {
                  e.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                className="flex min-w-0 items-center gap-1 rounded px-1 text-dxs hover:bg-hover"
              >
                <span className="origin-left scale-[0.8]">
                  <TaskCheck done={false} priority={task.priority} title={task.title} onToggle={() => planning.toggle(task)} />
                </span>
                <button type="button" onClick={() => planning.open(task)} className="-ml-1 min-w-0 flex-1 truncate py-0.5 text-left">
                  {task.title}
                </button>
                <span className="ml-auto shrink-0 text-dxs text-faint">No time</span>
              </li>
            ))}
        </ul>
      )}
      {planning && dragged && !hasBand && (
        // No band to drop on: one appears over the line above the grid while a task is dragged.
        <div
          data-calendar-all-day
          data-calendar-drop-all-day
          className={`absolute inset-x-0 -top-7 z-20 grid h-6 place-items-center rounded border border-dashed text-dxs ${overBand ? "border-[var(--brand-border)] bg-hover text-fg" : "border-line bg-surface text-faint"}`}
          {...bandDrop}
        >
          Drop here for no set time
        </div>
      )}
      <div className="relative flex pl-10">
        <div ref={column} className="relative min-w-0 flex-1" style={{ height }} data-calendar-column {...gridDrop} {...resize}>
          {hours.map((h) => (
            <div key={h} aria-hidden className="absolute inset-x-0 border-t border-line-soft" style={{ top: (h - layout.windowStart) * px }}>
              <span className="absolute -left-10 -top-1.5 w-9 text-right text-d2xs tabular-nums text-faint">{minutesToHhmm(h)}</span>
            </div>
          ))}
          {layout.timed.map((item) => (
            <EventBlock
              key={`${item.event.id}:${item.startMin}`}
              item={item}
              px={px}
              windowStart={layout.windowStart}
              onOpen={onOpen}
              tasks={linked?.get(eventKey(item.event))}
              planning={planning}
              narrow={dragged != null}
              onOver={(on) => {
                setOverMeeting(on);
                if (on) setSlot(null);
              }}
            />
          ))}
          {planning &&
            layout.tasks.map((item) => (
              <TaskBlock
                key={item.task.id}
                item={item}
                px={px}
                windowStart={layout.windowStart}
                planning={planning}
                length={resizing?.task.id === item.task.id ? resizing.length : null}
                onResizeStart={(task, e) => setResizing({ task, startMin: item.startMin, from: item.endMin - item.startMin, grabbed: minuteAt(e.clientY), length: item.endMin - item.startMin })}
              />
            ))}
          {proposals.map((item) => (
            <ProposalBlock key={item.task.id} item={item} px={px} windowStart={layout.windowStart} active={activeProposal === item.task.id} onGrab={planning?.grab} onActive={onProposalActive} onAccept={onAcceptProposal} />
          ))}
          {slot != null && !overMeeting && (
            <div
              aria-hidden
              data-calendar-drop-preview={minutesToHhmm(slot)}
              className="pointer-events-none absolute inset-x-0 z-20 overflow-hidden rounded-md border border-dashed border-[var(--brand-border)] bg-hover px-1.5 text-dxs tabular-nums text-fg"
              style={{ top: (slot - layout.windowStart) * px, height: Math.max(18, Math.min(ghostLength, DAY_MINUTES - slot) * px - 1) }}
            >
              {minutesToHhmm(slot)}–{minutesToHhmm(Math.min(DAY_MINUTES, slot + ghostLength))}
            </div>
          )}
          {layout.nowMin != null && layout.nowMin >= layout.windowStart && layout.nowMin <= layout.windowEnd && (
            <div aria-hidden data-calendar-now className="pointer-events-none absolute inset-x-0 z-10 border-t border-critical" style={{ top: (layout.nowMin - layout.windowStart) * px }}>
              <span className="absolute -left-1 -top-[3px] size-1.5 rounded-full bg-critical" />
            </div>
          )}
          {layout.timed.length === 0 && layout.tasks.length === 0 && proposals.length === 0 && slot == null && emptyNote && (
            <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 px-2 text-center text-dxs text-faint" data-calendar-empty>
              {emptyNote}
            </p>
          )}
        </div>
      </div>
      <span className="sr-only">
        Meetings and planned tasks on {day}. {planning ? `Drop a task on the grid to plan it, or on a meeting to link it; a planned task moves with Alt and the arrow keys, ${SLOT_MIN} minutes at a time.` : ""}
      </span>
    </div>
  );
}
