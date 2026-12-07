"use client";

// Tasks linked to calendar meetings (SPEC §4.11): the meetings a picker offers,
// a linked meeting's chip, the "Link Meeting" button, and a meeting's tasks in
// its popover on Home. A link keeps a copy of the meeting's title and times, so
// a chip reads the same with the calendar out of reach.
import { useEffect, useMemo, useRef, useState } from "react";
import { eventKey, meetingEnded, meetingKey, meetingRefOf, meetingWhen, MEETING_PICK_DAYS, MEETINGS_MAX, pickableMeetings, type MeetingRef, type TaskMeeting } from "@/lib/calendar/meeting-link";
import type { CalendarEventsResponse, CalendarEventView } from "@/lib/calendar/types";
import { addDays, localTime, zonedToUtc } from "@/lib/tasks/dates";
import type { Task } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { TaskCheck } from "../tasks/bits";
import { useToday } from "../tasks/notifications";
import { openTask } from "../tasks/open-task";
import { btn, PickList, Popover, type PickItem } from "../ui/popover";
import { EventPopover } from "./event-popover";

export type MeetingChoices =
  | { state: "loading" }
  /** Calendar reading is off, not allowed, or not in this app: `reason` says which. */
  | { state: "off"; reason: string }
  | { state: "error" }
  | { state: "ready"; events: CalendarEventView[] };

/** Shown where a task has all the meetings it can link. */
export const MEETINGS_FULL = `A task links at most ${MEETINGS_MAX} meetings`;

/** One read serves every picker opened within a minute. */
const CHOICES_TTL_MS = 60_000;
let cache: { key: string; at: number; data: CalendarEventsResponse } | null = null;

function offReason(data: CalendarEventsResponse): string | null {
  if (data.connected) return null;
  if (data.status === "denied" || data.status === "restricted") return "Deska can’t read your calendars. Allow it in System Settings → Privacy & Security → Calendars.";
  if (data.status === "unavailable") return "Meetings come from your calendars in the Deska desktop app.";
  return "Connect your calendars in Settings → Calendar to link meetings.";
}

/**
 * The meetings of today and the next 14 days, soonest first (§4.11);
 * `meetingItems` leaves out the ones that are over. Read each time `active`
 * turns true, so closing and opening a picker tries a failed read again.
 */
export function useMeetingChoices(active: boolean, today: string, tz: string): MeetingChoices {
  const [data, setData] = useState<CalendarEventsResponse | null>(null);
  const [error, setError] = useState(false);
  const key = `${today}|${tz}`;
  useEffect(() => {
    if (!active) return;
    if (cache && cache.key === key && Date.now() - cache.at < CHOICES_TTL_MS) {
      setData(cache.data);
      return;
    }
    let live = true;
    const from = zonedToUtc(today, "00:00", tz).toISOString();
    const to = zonedToUtc(addDays(today, MEETING_PICK_DAYS + 1), "00:00", tz).toISOString();
    setError(false);
    fetch(`/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as CalendarEventsResponse;
      })
      .then((next) => {
        // "Not connected" is not kept: the next picker must see the calendars once they are connected.
        if (next.connected) cache = { key, at: Date.now(), data: next };
        if (live) setData(next);
      })
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [active, key, today, tz]);

  return useMemo<MeetingChoices>(() => {
    if (!data) return error ? { state: "error" } : { state: "loading" };
    const reason = offReason(data);
    if (reason) return { state: "off", reason };
    return { state: "ready", events: data.events };
  }, [data, error]);
}

/** The picker's day heading: "Today", "Tomorrow", "Thu 4 Dec". */
function daySection(event: CalendarEventView, tz: string, now: Date): string {
  return meetingWhen(event, tz, now).split(" · ")[0]!;
}

function timeHint(event: CalendarEventView, tz: string): string {
  return event.allDay ? "All day" : localTime(new Date(event.start), tz);
}

/** The picker's rows: meetings not over and not linked yet, grouped by day. */
export function meetingItems(events: readonly CalendarEventView[], linked: readonly { eventId: string; occurrence: string | null }[], tz: string, now: Date, query = ""): PickItem[] {
  return pickableMeetings(events, linked, now, query).map((e) => ({
    id: eventKey(e),
    label: e.title || "Untitled meeting",
    section: daySection(e, tz, now),
    hint: timeHint(e, tz),
    icon: <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: e.calendarColor }} />,
  }));
}

/** "Link Meeting": a searchable list of the coming meetings. */
export function AddMeetingButton({ linked, onAdd }: { linked: readonly MeetingRef[]; onAdd: (m: MeetingRef) => void }) {
  const { today, tz } = useToday();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const choices = useMeetingChoices(open, today, tz);
  const events = choices.state === "ready" ? choices.events : [];
  const items = meetingItems(events, linked, tz, new Date(), q);
  const full = linked.length >= MEETINGS_MAX;
  return (
    <>
      <button ref={anchor} type="button" onClick={() => setOpen(true)} disabled={full} title={full ? MEETINGS_FULL : undefined} className={`${btn.ghost} disabled:cursor-not-allowed disabled:opacity-50`} data-link-meeting>
        <Icon name="calendar" size={13} /> Link Meeting
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={340}>
        {choices.state === "off" ? (
          <p className="p-3.5 text-dsm text-muted" data-link-meeting-off>
            {choices.reason}
          </p>
        ) : (
          <PickList
            items={items}
            onSearch={setQ}
            onPick={(id) => {
              const event = events.find((e) => eventKey(e) === id);
              if (event) onAdd(meetingRefOf(event));
              setOpen(false);
            }}
            placeholder="Search meetings by title…"
            emptyText={choices.state === "loading" ? "Reading your calendar…" : choices.state === "error" ? "Couldn’t read your calendar" : q ? "No matching meetings" : `No meetings in the next ${MEETING_PICK_DAYS} days`}
          />
        )}
      </Popover>
    </>
  );
}

/** A linked meeting drawn with the popover's shape: the live event when Deska has it, else the copy. */
function asEventView(m: TaskMeeting, live: CalendarEventView | undefined): CalendarEventView {
  if (live) return live;
  return {
    id: m.eventId,
    calendarId: m.calendarId,
    title: m.title,
    start: m.start,
    end: m.end,
    allDay: m.allDay,
    timeZone: null,
    location: null,
    url: null,
    meetingUrl: null,
    myStatus: null,
    organizerIsMe: false,
    attendeeCount: 0,
    isRecurring: m.occurrence != null,
    occurrenceDate: m.occurrence,
    calendarTitle: "",
    calendarColor: "#7a7a7a",
    joinUrl: null,
  };
}

/** "Removed from calendar", "Ended", or nothing. */
function meetingState(m: TaskMeeting, now: Date): "removed" | "ended" | null {
  if (m.removed) return "removed";
  return meetingEnded(m, now) ? "ended" : null;
}

/**
 * A linked meeting (§4.11): its title and when, greyed once it is over, struck
 * through when the calendar no longer has it. A click opens the meeting's
 * popover (Join and Open in Calendar when Deska can read it).
 */
export function MeetingChip({ meeting, compact = false, onRemove }: { meeting: TaskMeeting; compact?: boolean; onRemove?: () => void }) {
  const { today, tz } = useToday();
  const anchor = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const now = new Date();
  const state = meetingState(meeting, now);
  // The live event, for Join: only a meeting still ahead can be in the read.
  const choices = useMeetingChoices(open && state === null, today, tz);
  const live = choices.state === "ready" ? choices.events.find((e) => eventKey(e) === meetingKey(meeting)) : undefined;
  const when = meetingWhen(meeting, tz, now);
  const title = meeting.title || "Untitled meeting";
  const stateText = state === "removed" ? "Removed from calendar" : state === "ended" ? "ended" : null;
  const label = `${title} · ${state === "ended" ? "ended" : when}${state === "removed" ? " · removed from calendar" : ""}`;
  const show = (el: HTMLElement) => {
    anchor.current = el;
    setOpen(true);
  };

  const popover = open && (
    <EventPopover
      event={asEventView(meeting, live)}
      anchor={anchor}
      tz={tz}
      onClose={() => setOpen(false)}
      note={
        <p className="text-dxs text-faint" data-meeting-when>
          {when}
          {stateText && <span className={state === "removed" ? "text-critical" : ""}> · {stateText}</span>}
        </p>
      }
    />
  );

  if (compact) {
    return (
      <>
        <button
          type="button"
          data-meeting-chip={meetingKey(meeting)}
          data-meeting-state={state ?? "upcoming"}
          onClick={(e) => {
            e.stopPropagation();
            show(e.currentTarget);
          }}
          title={label}
          className={`inline-flex h-5 max-w-[16rem] items-center gap-1 rounded-full border border-line px-1.5 text-dxs hover:bg-hover active:bg-active hover:text-fg ${state ? "text-faint" : "text-muted"}`}
        >
          <Icon name="calendar" size={11} className="shrink-0" />
          <span className={`truncate ${state === "removed" ? "line-through" : ""}`}>{title}</span>
          <span className="shrink-0 tabular-nums text-faint">· {state === "ended" ? "ended" : when}</span>
        </button>
        {/* The popover is portalled, but React events still bubble to the row it sits in. */}
        {open && (
          <span className="contents" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            {popover}
          </span>
        )}
      </>
    );
  }

  return (
    <div className="group flex min-h-9 items-center gap-2 rounded-lg border border-line px-2 py-1.5" data-meeting-link={meetingKey(meeting)} data-meeting-state={state ?? "upcoming"}>
      <Icon name="calendar" size={14} className="shrink-0 text-faint" />
      <button type="button" onClick={(e) => show(e.currentTarget)} className="min-w-0 flex-1 text-left">
        <span className={`text-dsm ${state ? "text-muted" : ""} ${state === "removed" ? "line-through" : ""}`}>{title}</span>{" "}
        <span className="text-dxs tabular-nums text-faint">{when}</span>
      </button>
      {stateText && <span className={`shrink-0 text-dxs ${state === "removed" ? "text-critical" : "text-faint"}`}>{state === "ended" ? "Ended" : stateText}</span>}
      {onRemove && (
        <button type="button" onClick={onRemove} className={`${btn.icon} size-6 opacity-60 group-hover:opacity-100`} aria-label={`Unlink ${title}`} title="Unlink">
          <Icon name="x" size={13} />
        </button>
      )}
      {popover}
    </div>
  );
}

/** Tasks by the meeting occurrence they link, for the grid's markers and the popover. */
export function tasksByMeeting(tasks: readonly Task[]): Map<string, Task[]> {
  const out = new Map<string, Task[]>();
  for (const t of tasks) for (const m of t.meetings) out.set(meetingKey(m), [...(out.get(meetingKey(m)) ?? []), t]);
  return out;
}

/** The meeting's tasks in its popover on Home, with checkboxes, and "New Task" (§4.11). */
export function MeetingTasks({ tasks, onToggle, onAdd, onOpen }: { tasks: readonly Task[]; onToggle: (t: Task) => void; onAdd: () => void; onOpen: () => void }) {
  const sorted = [...tasks].sort((a, b) => Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || a.createdAt.localeCompare(b.createdAt));
  return (
    <div className="space-y-1 border-t border-line-soft pt-2.5" data-meeting-tasks>
      <p className="text-dxs font-medium text-muted">{sorted.length ? "Tasks for this meeting" : "No tasks for this meeting yet"}</p>
      {sorted.length > 0 && (
        <ul className="space-y-0.5">
          {sorted.map((t) => (
            <li key={t.id} className="flex min-w-0 items-center gap-1" data-meeting-task={t.id}>
              <span className="origin-left scale-[0.85]">
                <TaskCheck done={Boolean(t.completedAt)} priority={t.priority} title={t.title} onToggle={() => onToggle(t)} />
              </span>
              <button
                type="button"
                onClick={() => {
                  openTask(t.id);
                  onOpen();
                }}
                className={`min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left hover:bg-hover ${t.completedAt ? "text-faint line-through" : ""}`}
              >
                {t.title}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={btn.ghost} onClick={onAdd} data-meeting-add-task>
        <Icon name="plus" size={12} /> New Task
      </button>
    </div>
  );
}
