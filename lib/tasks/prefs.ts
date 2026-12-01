// Notifications and preferences (§12.6). Reminders fire here, next to the read
// they deliver into, and the daily watch digest rides along.
import { fireWatchDigest } from "../watch/digest";
import { fireReminders } from "./notify";
import type { AppNotification, Prefs } from "./model";
import { taskRepo } from "./repo";

/**
 * Fire due reminders, then return the latest notifications. `meLogin` is the
 * GitHub login a watched view's `me` means.
 */
export async function notificationsFor(me: string, now = new Date(), meLogin = ""): Promise<{ list: AppNotification[]; unread: number }> {
  await fireReminders(now, me);
  // The daily watchlist digest (F6). A failure here must never cost the person their notifications.
  await fireWatchDigest(me, now, meLogin).catch((e) => console.error(`deska: watch digest failed: ${String(e)}`));
  return taskRepo().notifications(me, 50);
}

export async function markNotificationsRead(me: string, ids: string[] | "all"): Promise<void> {
  await taskRepo().markRead(me, ids);
}

export async function getPrefs(me: string): Promise<Prefs> {
  return taskRepo().prefs(me);
}

export async function setPrefs(me: string, p: Partial<Prefs>): Promise<Prefs> {
  return taskRepo().setPrefs(me, p);
}
