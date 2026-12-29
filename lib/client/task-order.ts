// Manual order of a task list, by `position`. Pure, so drops are unit-tested.
import type { Task } from "../tasks/model";

/**
 * The position that puts `movedId` after every other task of `group`, or null
 * when it already is last (nothing to do). `group` is in display order.
 */
export function endPosition(group: readonly Pick<Task, "id" | "position">[], movedId: string): number | null {
  const rest = group.filter((t) => t.id !== movedId);
  const last = rest[rest.length - 1];
  const moved = group.find((t) => t.id === movedId);
  if (moved && (!last || group.indexOf(moved) > group.length - 2)) return null;
  return last ? last.position + 1 : 0;
}

/**
 * The row to focus once the row of `id` is gone from the page: the next one
 * that is still there, else the one above; `id` itself when it only moved to
 * another group. Null when the list is empty. Both lists are in display order.
 */
export function rowAfterLeaving(before: readonly string[], after: readonly string[], id: string): string | null {
  const left = new Set(after);
  if (left.has(id)) return id;
  const at = before.indexOf(id);
  return before.slice(at + 1).find((x) => left.has(x)) ?? before.slice(0, Math.max(at, 0)).reverse().find((x) => left.has(x)) ?? null;
}
