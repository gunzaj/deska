// How a fired reminder looks as a native notification (SPEC §4.6): the title
// of the task, its context, and three buttons. Pure, so the mapping from a button to what
// it does has a unit test; main wires it to Electron's Notification.
import type { ReminderAction, ReminderItem } from "./bridge";

/** Button order is the macOS action order: the index Electron reports. */
export const REMINDER_ACTIONS: { action: ReminderAction; text: string }[] = [
  { action: "complete", text: "Complete" },
  { action: "snooze1h", text: "Snooze 1 Hour" },
  { action: "tomorrow", text: "Tomorrow" },
];

export function reminderOptions(item: ReminderItem) {
  return {
    title: item.title.slice(0, 200) || "Reminder",
    // macOS already names the app: the body is what the task is about ("Overdue since Saturday · #398 · Q1 Planning").
    body: (item.context ?? "").slice(0, 200),
    actions: REMINDER_ACTIONS.map((a) => ({ type: "button" as const, text: a.text })),
    closeButtonText: "Dismiss",
  };
}

/** The action behind button `index`, or null for an index that is not one of ours. */
export function actionAt(index: number): ReminderAction | null {
  return REMINDER_ACTIONS[index]?.action ?? null;
}

/** The local API call an action makes (path and body); marking the notification read follows separately. */
export function actionRequest(action: ReminderAction, taskId: string, occurrence?: string): { method: "PATCH" | "POST"; path: string; body: unknown } {
  const id = encodeURIComponent(taskId);
  if (action === "complete") return { method: "PATCH", path: `/api/tasks/${id}`, body: { completed: true, ...(occurrence ? { occurrence } : {}) } };
  return { method: "POST", path: `/api/tasks/${id}/snooze`, body: { for: action === "snooze1h" ? "1h" : "tomorrow" } };
}

/**
 * No banner for a reminder while Deska is the front app with Today open: the
 * task is on screen already, and the bell has the reminder either way.
 */
export function todayInFront(focused: boolean, url: string | null | undefined): boolean {
  if (!focused || !url || !URL.canParse(url)) return false;
  return new URL(url).pathname === "/tasks/today";
}
