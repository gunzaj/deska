// Reminders and the Dock badge while the window is closed (SPEC §4.6, D12).
//
// The in-app bell fires reminders when the page polls, which stops when the
// window closes. This service does it from the server process instead: every
// 30 s it fires what is due, hands the *new* reminder notifications to the
// Electron main process (which shows them natively), and reports the count
// for the Dock badge. Firing stays idempotent (dedupe keys), so it does not
// matter whether the page or this timer got there first: a notification is
// handed over once, whoever created it.
import type { ReminderItem, TodaySummary, TrayTask } from "../../desktop/bridge";
import { LOCAL_OWNER } from "../local-owner";
import { readSyncState } from "../sync/runtime";
import { archivedTest } from "../tasks/archived";
import { localToday } from "../tasks/dates";
import { mutedTopics } from "../tasks/model";
import { fireReminders } from "../tasks/notify";
import { taskRepo } from "../tasks/repo";
import { listTasks } from "../tasks/service";
import { onTasksChanged } from "./events";
import { reminderContext } from "./reminder-context";

/** Well inside the 60 s the spec allows between a reminder coming due and its notification. */
export const TICK_MS = 30_000;
/** A task edit refreshes the badge after this pause, so a burst of edits costs one count. */
const BADGE_DEBOUNCE_MS = 400;

export type { ReminderItem };
export type MainMessage = { type: "reminders"; items: ReminderItem[] } | { type: "badge"; count: number } | { type: "today"; summary: TodaySummary };

/** The menu bar icon's menu lists this many tasks. */
export const TODAY_TASKS = 5;

export type ReminderState = {
  /** Only reminders created from here on are handed over: older ones were shown by an earlier run. */
  since: number;
  delivered: Set<string>;
  badge: number | null;
  /** The last today summary sent, as text: an unchanged one is not sent again. */
  today?: string;
};

export const newReminderState = (now = new Date()): ReminderState => ({ since: now.getTime(), delivered: new Set(), badge: null });

/** The zone "today" is read in: the person's setting, else this Mac's. */
async function zone(): Promise<string> {
  const tz = (await taskRepo().prefs(LOCAL_OWNER)).tz;
  return tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
}

/**
 * One pass: fire due reminders, return the reminder notifications not yet
 * handed to main, and the badge count if it changed. Pure over the repo, so
 * the tests run it on the in-memory one with a chosen clock.
 */
export async function reminderTick(state: ReminderState, now = new Date(), tz?: string): Promise<{ items: ReminderItem[]; badge: number | null }> {
  await fireReminders(now, LOCAL_OWNER);
  // What Settings → Notifications turned off raises no banner either.
  const { list } = await taskRepo().notifications(LOCAL_OWNER, 50, mutedTopics((await taskRepo().prefs(LOCAL_OWNER)).notify));
  const items: ReminderItem[] = [];
  const missed = new Map<string, string>();
  for (const n of list) {
    if (n.kind !== "reminder" || !n.taskId || n.readAt || state.delivered.has(n.id)) continue;
    if (Date.parse(n.createdAt) < state.since) continue;
    state.delivered.add(n.id);
    items.push({ notificationId: n.id, taskId: n.taskId, title: n.title });
    if (n.missedAt) missed.set(n.id, n.missedAt);
  }
  // Oldest first, so several at once appear in the order they came due.
  items.reverse();
  if (items.length) await addContext(items, missed, now, tz ?? (await zone()));
  return { items, badge: await badgeChange(state, now, tz) };
}

/** Each notification's body: the day it was missed (`missed`: by notification, when it should have come), when the task is due, its linked issue, its project. A task that is gone gets none. */
async function addContext(items: ReminderItem[], missed: ReadonlyMap<string, string>, now: Date, tz: string): Promise<void> {
  const today = localToday(now, tz);
  const { tasks, projects } = await listTasks(LOCAL_OWNER);
  for (const item of items) {
    const task = tasks.find((t) => t.id === item.taskId);
    if (!task) continue;
    const project = task.projectId ? (projects.find((p) => p.id === task.projectId)?.name ?? null) : null;
    if (task.recurrence && task.dueDate) item.occurrence = task.dueDate;
    const at = missed.get(item.notificationId);
    item.context = reminderContext(task, project, today, at ? localToday(new Date(at), tz) : null);
  }
}

/**
 * What the menu bar icon's menu lists: the open tasks that are overdue or due
 * today (the Dock badge's rule), overdue first, then by time, the first five.
 */
export async function todaySummary(now = new Date(), tz?: string): Promise<TodaySummary> {
  const today = localToday(now, tz ?? (await zone()));
  const { tasks, projects } = await listTasks(LOCAL_OWNER);
  const isArchived = archivedTest(tasks, projects);
  const due = tasks.filter((t) => !t.completedAt && t.dueDate && t.dueDate <= today && !isArchived(t));
  // All-day tasks after the timed ones of the same day.
  const key = (t: (typeof due)[number]) => `${t.dueDate} ${t.dueTime ?? "99:99"}`;
  due.sort((a, b) => key(a).localeCompare(key(b)));
  const list: TrayTask[] = due.slice(0, TODAY_TASKS).map((t) => ({ id: t.id, title: t.title, time: t.dueDate === today ? t.dueTime : null, overdue: t.dueDate! < today }));
  let syncedAt: string | null = null;
  try {
    syncedAt = (await readSyncState()).lastSync;
  } catch {
    // No database (the preview) or no sync yet: the menu says so.
  }
  return { tasks: list, syncedAt };
}

/** The today summary when it differs from the last one sent; null when unchanged. */
export async function todayChange(state: ReminderState, now = new Date(), tz?: string): Promise<TodaySummary | null> {
  const summary = await todaySummary(now, tz);
  const text = JSON.stringify(summary);
  if (text === state.today) return null;
  state.today = text;
  return summary;
}

/** The Dock count when it differs from the last one sent; null when unchanged. */
export async function badgeChange(state: ReminderState, now = new Date(), tz?: string): Promise<number | null> {
  const count = await taskRepo().dueCount(LOCAL_OWNER, localToday(now, tz ?? (await zone())));
  if (count === state.badge) return null;
  state.badge = count;
  return count;
}

// --- wiring ----------------------------------------------------------------

/** Where the server entry registers its line to the main process (desktop/server-entry.ts). */
const MAIN = Symbol.for("deska.mainChannel");
const SERVICE = Symbol.for("deska.reminderService");

const toMain = (msg: MainMessage) => (globalThis as Record<symbol, ((m: MainMessage) => void) | undefined>)[MAIN]?.(msg);

/** Start the 30 s loop once per process. Needs an open database. */
export function startReminderService(): void {
  const g = globalThis as Record<symbol, unknown>;
  if (g[SERVICE]) return;
  const state = newReminderState();
  g[SERVICE] = state;
  let running = false;
  const send = (items: ReminderItem[], badge: number | null, today: TodaySummary | null = null) => {
    if (items.length) toMain({ type: "reminders", items });
    if (badge !== null) toMain({ type: "badge", count: badge });
    if (today) toMain({ type: "today", summary: today });
  };
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await reminderTick(state);
      send(r.items, r.badge, await todayChange(state));
    } catch (e) {
      console.error(`deska: reminder check failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(() => void tick(), TICK_MS).unref?.();

  let pending: ReturnType<typeof setTimeout> | null = null;
  onTasksChanged(() => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      Promise.all([badgeChange(state), todayChange(state)])
        .then(([count, today]) => send([], count, today))
        .catch(() => undefined);
    }, BADGE_DEBOUNCE_MS);
    pending.unref?.();
  });
}
