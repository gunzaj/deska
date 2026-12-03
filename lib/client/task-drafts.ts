// Text typed in the task panel that the task doesn't hold yet: a title or
// description still on its way to the server (or refused by it), an unsent
// comment, a comment being edited, a sub-task line. Kept in memory, like the
// issue comment box's draft: it survives closing the panel and moving between
// pages and tabs, not a relaunch.

export type TaskDraftField = "title" | "description" | "comment" | "comment-edit" | "subtask";

/** Oldest drafts go first once this many are held (a deleted task's draft is never asked for again). */
export const TASK_DRAFTS_MAX = 200;

const drafts = new Map<string, string>();
const keyOf = (taskId: string, field: TaskDraftField) => `${taskId}\n${field}`;

export function getTaskDraft(taskId: string, field: TaskDraftField): string | undefined {
  return drafts.get(keyOf(taskId, field));
}

/** Keep `text` as the draft; `null` or an empty string forgets it. */
export function setTaskDraft(taskId: string, field: TaskDraftField, text: string | null): void {
  const key = keyOf(taskId, field);
  drafts.delete(key);
  if (!text) return;
  drafts.set(key, text);
  while (drafts.size > TASK_DRAFTS_MAX) drafts.delete(drafts.keys().next().value as string);
}

/** Forget `text` only if it is still the draft: a save that landed must not drop what was typed since. */
export function settleTaskDraft(taskId: string, field: TaskDraftField, text: string): void {
  if (drafts.get(keyOf(taskId, field)) === text) drafts.delete(keyOf(taskId, field));
}

export function resetTaskDrafts(): void {
  drafts.clear();
}
