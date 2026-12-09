"use client";

// Settings → Notifications: which notifications reach the bell (and, from
// there, browser and macOS banners). Reminders split by whether the task links
// a GitHub issue; the watchlist digest by what is watched. A reminder for a
// task that is completed leaves the bell on its own, whatever is set here.
import { notifySettings, type NotifyKey } from "@/lib/tasks/model";
import { useTasksOnly } from "../app/tasks-only";
import { usePrefs } from "../tasks/notifications";

type Row = { key: NotifyKey; setting: string; label: string; hint: string };

const REMINDERS: Row[] = [
  { key: "tasks", setting: "notify-tasks", label: "Reminders for your own tasks", hint: "Reminders for tasks that are not linked to a GitHub issue." },
  { key: "issueTasks", setting: "notify-issue-tasks", label: "Reminders for tasks linked to GitHub issues", hint: "Reminders for tasks that link a GitHub issue." },
];

const WATCHING: Row[] = [
  { key: "watchedIssues", setting: "notify-watched-issues", label: "Watched issues", hint: "The daily digest counts changes on issues you watch." },
  { key: "watchedViews", setting: "notify-watched-views", label: "Watched views", hint: "The daily digest counts changes in views you watch." },
];

export function NotificationSettings() {
  const { prefs, setPrefs } = usePrefs();
  // Without GitHub there are no linked issues and nothing to watch: only your own tasks remind you.
  const tasksOnly = useTasksOnly();
  const on = notifySettings(prefs.notify);
  const change = (key: NotifyKey, value: boolean) => void setPrefs({ notify: { ...on, [key]: value } });
  const group = (title: string, rows: Row[], first: boolean) => (
    <div className={`space-y-2 ${first ? "" : "border-t border-line pt-3"}`}>
      <p className="text-dxs font-semibold uppercase tracking-wide text-faint">{title}</p>
      {rows.map((r) => (
        <label key={r.key} data-setting={r.setting} className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5" checked={on[r.key]} onChange={(e) => change(r.key, e.target.checked)} />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{r.label}</span>
            <span className="block text-dxs text-muted">{r.hint}</span>
          </span>
        </label>
      ))}
    </div>
  );
  return (
    <section aria-labelledby="notifications-h" className="space-y-3">
      <h2 id="notifications-h" className="text-dmd font-semibold">
        Notifications
      </h2>
      <p className="text-dsm text-muted">
        What turns up in the bell, and as a browser or macOS notification. A task you complete before its reminder never notifies you, and completing it later takes its reminders out of the bell.
      </p>
      <div className="space-y-3 rounded-lg border border-line p-4 text-dsm">
        {group("Reminders", tasksOnly ? REMINDERS.slice(0, 1) : REMINDERS, true)}
        {!tasksOnly && group("Watching", WATCHING, false)}
      </div>
    </section>
  );
}
