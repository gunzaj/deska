// Bulk edit (IMPROVEMENTS W4): one change applied to many issues, one outbox
// row per issue. Pure, so the per-issue edits and wording are unit-tested.
import { needsBulkConfirm } from "../outbox/queue";
import { dimFieldId, isDimKey } from "../sync/field-map";
import type { EditField } from "./edit";
import type { ClientIssue, DimKey } from "./types";

export type BulkSetField = "status" | "priority" | "release" | DimKey;

export type BulkChange =
  /** `fieldLabel`: a dimension's name (fixed fields have their own). */
  | { kind: "set"; field: BulkSetField; value: string | null; valueLabel: string; fieldLabel?: string }
  | { kind: "label"; op: "add" | "remove"; id: string; name: string }
  | { kind: "assignee"; op: "add" | "remove"; login: string };

const FIELD_LABEL: Record<Exclude<BulkSetField, DimKey>, string> = { status: "Status", priority: "Priority", release: "Release" };
const labelOf = (c: { field: BulkSetField; fieldLabel?: string }) => c.fieldLabel ?? (isDimKey(c.field) ? "field" : FIELD_LABEL[c.field as Exclude<BulkSetField, DimKey>]);

function current(issue: ClientIssue, field: BulkSetField): string | null {
  if (isDimKey(field)) return issue.dims[dimFieldId(field)]?.id ?? null;
  return field === "status" ? issue.statusId : field === "priority" ? issue.priorityId : issue.releaseId;
}

/** The edit `change` means for one issue, or null when it already holds it. */
export function bulkEdit(issue: ClientIssue, change: BulkChange): { field: EditField; next: unknown } | null {
  switch (change.kind) {
    case "set":
      return current(issue, change.field) === change.value ? null : { field: change.field, next: change.value };
    case "label": {
      const has = issue.labelIds.includes(change.id);
      if (change.op === "add") return has ? null : { field: "labels", next: { added: [change.id], removed: [] } };
      return has ? { field: "labels", next: { added: [], removed: [change.id] } } : null;
    }
    case "assignee": {
      const has = issue.assignees.some((a) => a.toLowerCase() === change.login.toLowerCase());
      if (change.op === "add") return has ? null : { field: "assignees", next: { added: [change.login], removed: [] } };
      return has ? { field: "assignees", next: { added: [], removed: [change.login] } } : null;
    }
  }
}

/** "Set Priority to HIGH", "Add label “ui”", "Unassign bob". */
export function describeChange(change: BulkChange): string {
  switch (change.kind) {
    case "set":
      return change.value == null ? `Clear ${labelOf(change)}` : `Set ${labelOf(change)} to ${change.valueLabel}`;
    case "label":
      return `${change.op === "add" ? "Add" : "Remove"} label “${change.name}”`;
    case "assignee":
      return `${change.op === "add" ? "Assign" : "Unassign"} ${change.login}`;
  }
}

/** Over 50 issues needs a confirmation stating the count and the change (SPEC §5). */
export function bulkConfirmText(change: BulkChange, count: number): string | null {
  return needsBulkConfirm(count) ? `${describeChange(change)} on ${count} issues?` : null;
}

/** Issues a Shift+click selects: everything between the anchor and the clicked row, in display order. */
export function rangeIds(order: string[], anchor: string | null, clicked: string): string[] {
  const a = anchor ? order.indexOf(anchor) : -1;
  const b = order.indexOf(clicked);
  if (b < 0) return [];
  if (a < 0) return [clicked];
  const [from, to] = a < b ? [a, b] : [b, a];
  return order.slice(from, to + 1);
}

/**
 * Bulk edits the server queued (HTTP 202) finish later, in the outbox. The bar
 * used to count them as done and never heard how they ended, so a queued edit
 * that failed vanished without a word. A tally waits for every queued edit and
 * then reports once: `track()` per edit sent, `close()` after the last one was
 * sent; `onSettled` gets the ones that failed and how many were saved.
 */
export function lateTally<T>(onSettled: (failed: { item: T; error: string | null }[], saved: number) => void) {
  let waiting = 0;
  let closed = false;
  let reported = false;
  let saved = 0;
  const failed: { item: T; error: string | null }[] = [];
  const check = () => {
    if (!closed || waiting > 0 || reported || (!failed.length && !saved)) return;
    reported = true;
    onSettled(failed, saved);
  };
  return {
    /**
     * One edit about to be sent: pass `onLater` to it, and call `notQueued()`
     * when it did not come back "pending" (it then counts for nothing).
     */
    track(item: T) {
      waiting++;
      let called = false;
      const finish = () => {
        if (called) return false;
        called = true;
        waiting--;
        return true;
      };
      return {
        onLater(outcome: "done" | "conflict" | "failed", error: string | null) {
          if (!finish()) return;
          if (outcome === "done") saved++;
          else failed.push({ item, error });
          check();
        },
        notQueued() {
          if (finish()) check();
        },
      };
    },
    close() {
      closed = true;
      check();
    },
  };
}

/** "Set Status to To do: 3 done, 2 still saving to GitHub". */
export function queuedText(what: string, done: number, queued: number): string {
  return `${what}: ${done ? `${done} done, ` : ""}${queued} still saving to GitHub`;
}

/** The late report: "… 2 of 4 couldn't be saved (#100, #101): reason", or that all were saved. */
export function lateText(what: string, failed: { number: number; error: string | null }[], saved: number): string {
  if (!failed.length) return `${what}: ${saved} saved to GitHub`;
  const list = failed
    .slice(0, 5)
    .map((f) => `#${f.number}`)
    .join(", ");
  const raw = failed.find((f) => f.error)?.error;
  const reason = raw && raw.length > 160 ? `${raw.slice(0, 159)}…` : raw;
  return `${what}: ${failed.length} of ${failed.length + saved} couldn't be saved (${list}${failed.length > 5 ? ", …" : ""})${reason ? `: ${reason}` : ""}`;
}
