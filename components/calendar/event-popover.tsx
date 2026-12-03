"use client";

// A meeting's read-only popover (CALENDAR-SPEC §3.2): title, time, calendar,
// location, attendee count, Join and Open in Calendar. Home's Calendar panel
// opens it from the grid, with the meeting's tasks below (SPEC §4.11); a task's
// linked meeting opens it from the task, with what Deska last read of it.
import type { ReactNode } from "react";
import { eventTimeLabel, eventZoneNote } from "@/lib/calendar/layout";
import type { CalendarEventView } from "@/lib/calendar/types";
import { Icon } from "../icons";
import { Popover, btn } from "../ui/popover";

export function EventPopover({
  event,
  anchor,
  onClose,
  tz,
  note,
  children,
}: {
  event: CalendarEventView;
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  tz: string;
  /** A line under the time, e.g. "Removed from calendar". */
  note?: ReactNode;
  /** More below the details: the meeting's tasks on Home. */
  children?: ReactNode;
}) {
  const zone = eventZoneNote(event, tz);
  const bridge = typeof window === "undefined" ? undefined : window.deska?.calendar;
  return (
    <Popover anchor={anchor} open onClose={onClose} width={300}>
      <div className="space-y-2 p-3.5 text-dsm" data-calendar-popover>
        <p className="pr-4 font-semibold">{event.title || "Untitled meeting"}</p>
        <p className="text-muted">
          <span data-calendar-popover-time>{eventTimeLabel(event, tz)}</span>
          {zone && <span className="text-faint"> · {zone}</span>}
        </p>
        {note}
        {event.calendarTitle && (
          <p className="flex items-center gap-1.5 text-muted">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: event.calendarColor }} />
            <span className="truncate" data-calendar-popover-calendar>
              {event.calendarTitle}
            </span>
          </p>
        )}
        {event.location && (
          <p className="break-words text-muted" data-calendar-popover-location>
            {event.location}
          </p>
        )}
        {event.attendeeCount > 0 && (
          <p className="flex items-center gap-1.5 text-muted" data-calendar-popover-attendees>
            <Icon name="users" size={12} className="shrink-0 text-faint" />
            {event.attendeeCount} {event.attendeeCount === 1 ? "person" : "people"}
          </p>
        )}
        {(event.joinUrl || bridge) && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-2.5">
            {event.joinUrl && (
              <a href={event.joinUrl} target="_blank" rel="noopener noreferrer" className={btn.primary} data-calendar-join onClick={onClose}>
                Join
              </a>
            )}
            {bridge && (
              <button type="button" className={btn.outline} data-calendar-open-app onClick={() => void bridge.openEvent(event.id).then(onClose, onClose)}>
                <Icon name="external" size={12} />
                Open in Calendar
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </Popover>
  );
}
