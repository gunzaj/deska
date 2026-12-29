"use client";

// Settings → Calendar (CALENDAR-SPEC §3.1): the one permission click, the
// calendars to show, and the drawing rules. Reading stays on this Mac; prefs
// are one `app_settings` value and travel with backups.
import { problemText } from "@/lib/client/problem";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CalendarInfo } from "@/lib/calendar/types";
import { Icon } from "../icons";
import { fieldClass } from "../ui/button";
import { buttonClass } from "../ui/button";
import { connectCalendars, readCalendarSettings, saveCalendarSettings, type CalendarSettingsView } from "./use-calendar";

const field = fieldClass("md");

/**
 * One end of the working hours. Saved with Enter or when the field is left:
 * while "17" is being typed the field reads 01:00, which is no end of a day.
 */
function WorkHour({ value, label, onSave }: { value: string; label: string; /** False when the time is refused: the field goes back to the saved one. */ onSave: (time: string) => boolean }) {
  const [draft, setDraft] = useState(value);
  // What the field last saved or was given. Its answer must not replace a time typed since.
  const settled = useRef(value);
  useEffect(() => {
    const before = settled.current;
    settled.current = value;
    setDraft((d) => (d === before ? value : d));
  }, [value]);
  const commit = () => {
    if (!draft || (draft !== value && !onSave(draft))) setDraft(value);
    else settled.current = draft;
  };
  return <input type="time" value={draft} aria-label={label} className={field} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />;
}

export function CalendarSettings() {
  const [view, setView] = useState<CalendarSettingsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [openSettings, setOpenSettings] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await readCalendarSettings());
    } catch (e) {
      setMessage({ kind: "error", text: problemText(e) });
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ kind: "ok", text });
    } catch (e) {
      setMessage({ kind: "error", text: problemText(e) });
    } finally {
      setBusy(false);
    }
  }

  const save = (patch: Parameters<typeof saveCalendarSettings>[0]) =>
    run(async () => {
      const { prefs } = await saveCalendarSettings(patch);
      setView((v) => (v ? { ...v, prefs } : v));
    });

  /** The server keeps the old hours when they are inverted: say so instead. */
  const saveHours = (hours: { workStart: string; workEnd: string }): boolean => {
    const ok = hours.workStart < hours.workEnd;
    if (ok) void save(hours);
    else setMessage({ kind: "error", text: "The work day must end after it starts." });
    return ok;
  };

  const grouped = useMemo(() => {
    const groups = new Map<string, CalendarInfo[]>();
    for (const c of view?.calendars ?? []) {
      const key = c.source || "Calendars";
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    return [...groups.entries()];
  }, [view]);

  const status = view?.status;
  const prefs = view?.prefs;
  const granted = status === "fullAccess";
  // Reading was on, but macOS asks again (after an update) or gave write-only access.
  const lostAccess = prefs?.enabled === true && !granted;
  const denied = status === "denied" || status === "restricted";
  const unavailable = status === "unavailable";

  return (
    <section aria-labelledby="calendar-h" className="space-y-3" data-calendar-settings>
      <h2 id="calendar-h" className="text-dmd font-semibold">
        Calendar
      </h2>
      <div className="space-y-3 rounded-lg border border-line p-4 text-dsm">
        {unavailable ? (
          <p className="text-muted">Calendar access needs the Deska desktop app.</p>
        ) : denied ? (
          <div className="space-y-2">
            <p className="font-medium">Deska can’t read your calendars</p>
            <p className="text-dxs text-muted">macOS has not given Deska access to Calendars.</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const bridge = window.deska?.calendar;
                if (bridge) void bridge.openSettings();
                setOpenSettings(true);
              }}
              className={buttonClass("outline", "md")}>
              Open System Settings
            </button>
            {openSettings && (
              <p className="text-dxs text-faint">Open System Settings → Privacy &amp; Security → Calendars and allow Deska, then come back to Settings.</p>
            )}
          </div>
        ) : !prefs?.enabled || !granted ? (
          <div data-setting="calendar-connect" className="space-y-2">
            <p className="font-medium">Meetings next to your tasks</p>
            <p className="text-dxs text-muted">
              {lostAccess
                ? "macOS needs to allow Calendars for Deska again; this can happen after an update. Your calendar choices are kept."
                : "Deska reads the calendars already in Calendar.app (Google, iCloud, Exchange). Nothing is uploaded and no event is stored."}
            </p>
            <button
              type="button"
              disabled={busy}
              data-calendar-settings-connect
              onClick={() =>
                void run(async () => {
                  const answer = await connectCalendars();
                  await load();
                  if (answer === "denied" || answer === "restricted") return "macOS did not allow access.";
                  if (answer === "notDetermined") return "Allow Calendars for Deska in System Settings, then try again.";
                  if (answer === "writeOnly") return "Deska has write-only access. Choose Full Access for Deska in System Settings → Privacy & Security → Calendars.";
                  if (answer !== "fullAccess") return "Deska could not reach macOS Calendar. Try again.";
                  return "Calendars connected.";
                })
              }
              className={buttonClass("primary", "md")}
            >
              Connect Calendars
            </button>
          </div>
        ) : (
          <>
            <div data-setting="calendar-show" className="space-y-1.5">
              <p className="font-medium">Calendars to show</p>
              {grouped.length === 0 ? (
                <p className="text-dxs text-muted">Calendar.app has no calendars Deska can read.</p>
              ) : (
                grouped.map(([source, calendars]) => (
                  <fieldset key={source} className="space-y-1">
                    <legend className="text-dxs font-medium uppercase tracking-wide text-faint">{source}</legend>
                    {calendars.map((c) => (
                      <label key={c.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={prefs.calendarIds.includes(c.id)}
                          // One save at a time: each sends the whole list.
                          disabled={busy}
                          onChange={() => void save({ calendarIds: prefs.calendarIds.includes(c.id) ? prefs.calendarIds.filter((id) => id !== c.id) : [...prefs.calendarIds, c.id] })}
                          aria-label={`Show ${c.title}`}
                        />
                        <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
                        <span className="min-w-0 truncate">{c.title}</span>
                        {c.subscribed && <span className="text-dxs text-faint">subscribed</span>}
                      </label>
                    ))}
                  </fieldset>
                ))
              )}
              <p className="text-dxs text-faint">Subscribed holiday and birthday calendars start turned off.</p>
            </div>

            <div className="space-y-2 border-t border-line pt-2">
              <label data-setting="calendar-hide-declined" className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Hide declined events</span>
                  <span className="block text-dxs text-muted">Leave out meetings you said no to.</span>
                </span>
                <input type="checkbox" checked={prefs.hideDeclined} onChange={(e) => void save({ hideDeclined: e.target.checked })} aria-label="Hide declined events" />
              </label>
              <label data-setting="calendar-week-start" className="flex items-center gap-3 border-t border-line-soft pt-2">
                <span className="min-w-0 flex-1 font-medium">Week starts on</span>
                <select value={prefs.weekStart} onChange={(e) => void save({ weekStart: e.target.value === "sunday" ? "sunday" : "monday" })} aria-label="Week starts on" className={field}>
                  <option value="monday">Monday</option>
                  <option value="sunday">Sunday</option>
                </select>
              </label>
              <div data-setting="calendar-working-hours" className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Working hours</span>
                  <span className="block text-dxs text-muted">The grid opens on this range and grows for earlier or later meetings.</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <WorkHour value={prefs.workStart} label="Work day starts" onSave={(t) => saveHours({ workStart: t, workEnd: prefs.workEnd })} />
                  <span className="text-faint">–</span>
                  <WorkHour value={prefs.workEnd} label="Work day ends" onSave={(t) => saveHours({ workStart: prefs.workStart, workEnd: t })} />
                </span>
              </div>
            </div>

            <div data-setting="calendar-disconnect" className="flex items-center justify-between gap-3 border-t border-line pt-2">
              <p className="text-dxs text-faint">Calendar choices belong to this Mac; a backup from another Mac drops unknown ones.</p>
              <button type="button" disabled={busy} onClick={() => void save({ enabled: false, calendarIds: [] })} className="shrink-0 rounded px-1.5 py-0.5 text-dxs text-muted hover:bg-hover active:bg-active hover:text-fg">
                Disconnect
              </button>
            </div>
          </>
        )}
        {message && <p className={message.kind === "error" ? "text-dxs text-critical" : "text-dxs text-muted"} data-calendar-settings-message>{message.text}</p>}
        {granted && !prefs?.enabled && <p className="text-dxs text-faint">macOS access is already allowed; connecting only turns reading on.</p>}
      </div>
      {granted && <p className="flex items-center gap-1.5 text-dxs text-faint"><Icon name="calendar" size={12} /> After an update, macOS may ask again because the app is signed ad hoc.</p>}
    </section>
  );
}
