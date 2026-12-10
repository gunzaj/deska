// Notifications and preferences (§12.6). Reminders fire here, next to the read
// they deliver into, and the daily watch digest rides along.
import { clearDigestCheck, fireWatchDigest } from "../watch/digest";
import { fireReminders } from "./notify";
import { mutedTopics, type AppNotification, type Prefs } from "./model";
import { taskRepo } from "./repo";

/**
 * Fire due reminders, then return the latest notifications. `meLogin` is the
 * GitHub login a watched view's `me` means.
 */
export async function notificationsFor(me: string, now = new Date(), meLogin = ""): Promise<{ list: AppNotification[]; unread: number }> {
  await fireReminders(now, me);
  // The daily watchlist digest (F6). A failure here must never cost the person their notifications.
  await fireWatchDigest(me, now, meLogin).catch((e) => console.error(`deska: watch digest failed: ${String(e)}`));
  const repo = taskRepo();
  return repo.notifications(me, 50, mutedTopics((await repo.prefs(me)).notify));
}

export async function markNotificationsRead(me: string, ids: string[] | "all"): Promise<void> {
  await taskRepo().markRead(me, ids);
}

export async function getPrefs(me: string): Promise<Prefs> {
  return taskRepo().prefs(me);
}

export async function setPrefs(me: string, p: Partial<Prefs>): Promise<Prefs> {
  // Watch kinds turned back on count from the next poll, not after the digest's 10-minute pause.
  if (p.notify !== undefined) clearDigestCheck(me);
  return taskRepo().setPrefs(me, p);
}
