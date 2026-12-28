// What the outbox still holds, as the browser follows it (SPEC §4.8). Pure, so
// it's unit-tested without React.

/** A row of GET /api/outbox. */
export type OutboxEntry = { id: string; issueNodeId: string; op: string; field: string | null; idempotencyKey?: string; status: string; error: string | null; remote: unknown; next: unknown; result?: unknown };

/** Still with the outbox: waiting for a try, or being sent right now. */
export const inFlight = (e: OutboxEntry) => e.status === "pending" || e.status === "sending";

export const fieldKey = (nodeId: string, field: string) => `${nodeId}:${field}`;

/** What a row is waited for as: its issue's field, or the one issue it creates. */
export const entryKey = (e: OutboxEntry) => (e.op === "create" ? `create:${e.id}` : fieldKey(e.issueNodeId, e.field ?? "state"));

/** The key the browser gave the row; the server puts `<login>:` before it. */
export const clientKey = (e: OutboxEntry) => e.idempotencyKey?.slice(e.idempotencyKey.indexOf(":") + 1) ?? "";

/**
 * Rows that were waiting at the last look and have ended badly since, which
 * nobody else reports: an issue being created, and an edit from before a
 * reload. `mine` says a row's own form or edit is still there to report it; a
 * comment's box always does.
 */
export function lostEntries(waiting: ReadonlySet<string>, entries: OutboxEntry[], mine: (clientKey: string) => boolean): OutboxEntry[] {
  return entries.filter((e) => waiting.has(e.id) && !inFlight(e) && e.status !== "done" && e.op !== "comment" && !mine(clientKey(e)));
}

/** What a create job was asked to make. */
export type CreateDraft = { title: string; body: string; parentNodeId?: string };
export function createDraft(e: OutboxEntry): CreateDraft {
  const next = (e.next ?? {}) as { title?: string; body?: string; parentNodeId?: string | null };
  return { title: next.title ?? "", body: next.body ?? "", parentNodeId: next.parentNodeId ?? undefined };
}

/** The issue a create job made before it failed, or null. */
export const madeNumber = (e: OutboxEntry): number | null => (e.result as { number?: number } | null | undefined)?.number ?? null;

/** What to say when the issue was created but a later step of the job failed. */
export function createdWithProblem(number: number, error: string | null | undefined): string {
  return `Created #${number}, but not everything was set${error ? `: ${error}` : "."} Open the issue to finish it.`;
}
