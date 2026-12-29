// What a reminder's native notification says under the task's title
// (DESIGN-PASS-2 §7.4): when it is due, its linked issue, its project. macOS
// names the app itself, so the body never does.
const DAY_MS = 86_400_000;
const utc = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
const weekday = (ymd: string) => new Date(utc(ymd)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
const shortDate = (ymd: string) => new Date(utc(ymd)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** "Overdue since Saturday", "Due today at 14:00", "Due tomorrow", "Due 17 Oct"; null without a date. */
export function dueLine(dueDate: string | null, dueTime: string | null, today: string): string | null {
  if (!dueDate) return null;
  const days = Math.round((utc(dueDate) - utc(today)) / DAY_MS);
  if (days < -6) return `Overdue since ${shortDate(dueDate)}`;
  if (days < -1) return `Overdue since ${weekday(dueDate)}`;
  if (days === -1) return "Overdue since yesterday";
  const at = dueTime ? ` at ${dueTime}` : "";
  if (days === 0) return `Due today${at}`;
  if (days === 1) return `Due tomorrow${at}`;
  return `Due ${shortDate(dueDate)}${at}`;
}

/** `missed`: the day a reminder should have come, when Deska was closed for more than a day. */
export function reminderContext(task: { dueDate: string | null; dueTime: string | null; links: readonly { number: number }[] }, project: string | null, today: string, missed: string | null = null): string {
  const issue = task.links[0];
  return [missed ? `Missed reminder from ${shortDate(missed)}` : null, dueLine(task.dueDate, task.dueTime, today), issue ? `#${issue.number}` : null, project].filter(Boolean).join(" · ");
}
