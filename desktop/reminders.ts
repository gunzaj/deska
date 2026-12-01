// A reminder's native banner (SPEC §12.6). The in-app bell is the real list;
// this only shows a notification, and routes its buttons back through an app
// event so a test can press one without macOS.
import { Notification } from "electron";
import type { ReminderAction, ReminderItem } from "./bridge";
import { actionAt, reminderOptions } from "./reminder-notification";

type BannerDeps = {
  /** Prefs may be off, and the platform may not support notifications. */
  enabled: () => boolean;
  /** Open the task in the main window. */
  showTask: (taskId: string) => void;
  /** Press a banner button: main re-emits it as `deska:reminder-action`. */
  onAction: (item: ReminderItem, action: ReminderAction) => void;
  log: (msg: string) => void;
};

export function reminderBanner({ enabled, showTask, onAction, log }: BannerDeps): (items: ReminderItem[]) => void {
  const shown = new Set<Notification>();
  return (items) => {
    if (!enabled() || !Notification.isSupported()) return;
    for (const item of items) {
      const n = new Notification(reminderOptions(item));
      shown.add(n);
      const done = () => shown.delete(n);
      n.on("click", () => {
        showTask(item.taskId);
        done();
      });
      n.on("action", (_e, index) => {
        const action = actionAt(index);
        // Routed through an app event so tests can press a button without macOS.
        if (action) onAction(item, action);
        done();
      });
      n.on("close", done);
      n.show();
      // The task's id, never its title: tests read this, and titles are the user's.
      log(`reminder notification shown for task ${item.taskId}`);
    }
  };
}
