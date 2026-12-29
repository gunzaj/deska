// The outbox (SPEC §4.8, W0): one process, one local user, one queue.
//
// - enqueue inserts a row keyed by its idempotency key (one per user action);
//   a repeat of the same action returns the existing row;
// - the edit request processes its own row right away (fast path), and a small
//   in-process loop drains what is left (retries, and rows a crash left behind);
// - a row is claimed by moving it to `sending` in a short transaction, so the
//   fast path and the drain can never write the same row twice. A crash leaves
//   the row `sending`; the next start resets it to `pending` (W0: one process,
//   so no lease or fencing token is needed);
// - the GitHub read and write happen OUTSIDE any transaction: the claim and the
//   result are short transactions, so a slow GitHub call never holds a row lock;
// - a transient failure schedules the next try (2 s, 8 s, 30 s) through
//   next_attempt_at instead of sleeping in the request;
// - a multi-step job (close = close the issue, then set Status) records the step
//   it finished, so a crash between the two resumes at the second one instead of
//   closing again or reporting the user's own close as a conflict;
// - every finished row writes an audit_log row; a done write is re-read from
//   GitHub into the cache by the caller-supplied `refresh`.
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, outbox } from "@/db/schema";
import { LOCAL_OWNER } from "@/lib/local-owner";
import type { OutboxOp, OutboxStatus } from "./queue";
import { attemptEntry, BACKOFF_MS, type Attempt, type WriteClient } from "./worker";

export type OutboxRow = {
  id: string;
  userId: string;
  issueNodeId: string;
  op: OutboxOp;
  field: string | null;
  idempotencyKey: string;
  base: unknown;
  next: unknown;
  /** GitHub's value when the edit hit a conflict. */
  remote: unknown;
  /** For a multi-step job: the last step that finished (W0). */
  step: string | null;
  /** A create job's confirmed issue (node ID and number), for a resumed W3 job. */
  result: unknown;
  status: OutboxStatus;
  attempts: number;
  error: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NewEdit = {
  userId: string;
  issueNodeId: string;
  op: OutboxOp;
  field: string | null;
  base: unknown;
  next: unknown;
  /** Unique per user action; a retried request with the same key is the same edit. */
  idempotencyKey: string;
};

export type ProcessDeps = {
  client: WriteClient;
  doneStatusOptionId: string;
  /** Re-read the issue into the cache after a successful write. */
  refresh?: (issueNodeId: string) => Promise<void>;
  /** Persist a finished step of a multi-step job before the next one starts (W0). */
  recordStep?: (id: string, step: string, result?: unknown) => Promise<void>;
  /**
   * Answer the edit request as soon as GitHub has taken the write: the cache
   * re-read and the queued followers run afterwards, off the request's clock.
   */
  background?: boolean;
};

type Raw = typeof outbox.$inferSelect;
type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

function toRow(r: Raw): OutboxRow {
  return {
    id: r.id,
    userId: r.userId ?? "",
    issueNodeId: r.issueNodeId ?? "",
    op: r.op as OutboxOp,
    field: r.field,
    idempotencyKey: r.idempotencyKey ?? "",
    base: r.baseJson ?? null,
    next: r.newJson ?? null,
    remote: r.remoteJson ?? null,
    step: r.step ?? null,
    result: r.resultJson ?? null,
    status: r.status as OutboxStatus,
    attempts: r.attempts,
    error: r.error,
    nextAttemptAt: r.nextAttemptAt?.toISOString() ?? null,
    createdAt: (r.createdAt ?? new Date(0)).toISOString(),
    updatedAt: (r.updatedAt ?? r.createdAt ?? new Date(0)).toISOString(),
  };
}

/** Insert the edit, or return the row an earlier request with the same key made. */
export async function enqueueEdit(e: NewEdit): Promise<OutboxRow> {
  const db = getDb();
  // ON CONFLICT DO UPDATE (not DO NOTHING) always returns the row, so a
  // concurrent insert can never leave the follow-up SELECT empty.
  const rows = await db
    .insert(outbox)
    .values({
      userId: e.userId,
      issueNodeId: e.issueNodeId,
      op: e.op,
      field: e.field,
      idempotencyKey: e.idempotencyKey,
      baseJson: e.base === undefined ? null : (e.base as never),
      newJson: e.next === undefined ? null : (e.next as never),
      status: "pending",
    })
    .onConflictDoUpdate({ target: outbox.idempotencyKey, set: { idempotencyKey: e.idempotencyKey } })
    .returning();
  return toRow(rows[0]!);
}

export async function getEdit(id: string): Promise<OutboxRow | null> {
  const [r] = await getDb().select().from(outbox).where(eq(outbox.id, id)).limit(1);
  return r ? toRow(r) : null;
}

/**
 * The create jobs GitHub hasn't confirmed yet (W3): the issue list shows each as
 * a pending row until the job finishes and the re-read puts the real issue in.
 */
export async function listPendingCreates(): Promise<{ id: string; title: string; status: "pending" | "sending" }[]> {
  const rows = await getDb()
    .select()
    .from(outbox)
    .where(and(eq(outbox.op, "create"), inArray(outbox.status, ["pending", "sending"])))
    .orderBy(asc(outbox.createdAt));
  return rows.map((r) => {
    const payload = (r.newJson ?? {}) as { title?: unknown };
    return { id: r.id, title: typeof payload.title === "string" ? payload.title : "Untitled issue", status: r.status as "pending" | "sending" };
  });
}

/** The local user's edits that aren't done: pending, sending, failed and conflicts, newest first. */
export async function listOpenEdits(limit = 100): Promise<OutboxRow[]> {
  const rows = await getDb()
    .select()
    .from(outbox)
    .where(sql`${outbox.status} <> 'done'`)
    .orderBy(desc(outbox.createdAt))
    .limit(limit);
  return rows.map(toRow);
}

const due = or(sql`${outbox.nextAttemptAt} IS NULL`, lte(outbox.nextAttemptAt, sql`now()`))!;

/**
 * A row is claimable only when no older unfinished row exists for the same issue
 * and field (v5 1.6): "remove X" must not take the fast path while an older
 * "add X" waits on backoff, or the retry would bring X back. Label and assignee
 * deltas skip the stale check, so order is all that protects them.
 * Create jobs are independent: they all share an empty issue node ID and no field,
 * so they neither wait on nor block anything (one create on backoff must not hold
 * every later create back).
 */
const unblocked = sql`(${outbox.op} = 'create' OR NOT EXISTS (
  SELECT 1 FROM outbox o2
  WHERE o2.issue_node_id = ${outbox.issueNodeId}
    AND o2.field IS NOT DISTINCT FROM ${outbox.field}
    AND o2.op <> 'create'
    AND o2.status IN ('pending', 'sending')
    AND (o2.created_at, o2.id) < (${outbox.createdAt}, ${outbox.id})
))`;

/** The claim: pending -> sending, in one statement, so exactly one caller gets the row. */
async function claim(id: string): Promise<Raw | null> {
  const [row] = await getDb()
    .update(outbox)
    .set({ status: "sending", updatedAt: new Date() })
    .where(and(eq(outbox.id, id), eq(outbox.status, "pending"), due, unblocked))
    .returning();
  return row ?? null;
}

/** A row `sending` for longer than this, with the process still running, was lost by its run (W0). */
export const STALE_SENDING_MS = 10 * 60_000;

/**
 * A crash or quit during a try leaves its row `sending`; the next start turns it
 * back into a pending row. Its `step` says where a multi-step job resumes. The
 * try that was cut off counts as an attempt: `attempts` is otherwise only
 * raised when a try finishes, so a first try that GitHub may already have
 * applied would look like a row never sent, and the retry would create a second
 * issue or report the user's own close as a conflict. With the count raised, the
 * worker looks at GitHub before it sends again (attemptEntry).
 *
 * With `olderThanMs`, only rows untouched for that long are recovered: the
 * worker loop uses it for a row whose result could not be recorded (a database
 * error), which would otherwise block its issue and field until a restart.
 */
export async function recoverSending(olderThanMs?: number): Promise<number> {
  const stale = olderThanMs === undefined ? undefined : lte(outbox.updatedAt, new Date(Date.now() - olderThanMs));
  const rows = await getDb()
    .update(outbox)
    .set({ status: "pending", attempts: sql`${outbox.attempts} + 1`, updatedAt: new Date() })
    .where(and(eq(outbox.status, "sending"), stale))
    .returning({ id: outbox.id });
  return rows.length;
}

/**
 * Fail every edit still waiting to be sent (SPEC §3.4, §4.8): after the GitHub
 * sign-in or the project changed or writes were turned off, a queued label change or create must not go
 * out later under another account or into another project. A row being sent
 * right now finishes, but is not tried again (runAttempt); nothing here touches
 * GitHub.
 */
export async function failPendingEdits(reason: string): Promise<number> {
  // Before the sweep: a row being sent right now is not pending yet, and must not become it afterwards.
  (globalThis as Record<symbol, Cutoff | undefined>)[CUTOFF] = { reason };
  return getDb().transaction(async (tx) => {
    const rows = await tx
      .update(outbox)
      .set({ status: "failed", error: sql`CASE WHEN ${outbox.step} IS NULL THEN ${reason}::text ELSE ${PARTLY_SENT}::text END`, nextAttemptAt: null, updatedAt: new Date() })
      .where(eq(outbox.status, "pending"))
      .returning();
    if (rows.length) {
      await tx.insert(auditLog).values(
        rows.map((r) => ({
          userId: r.userId ?? LOCAL_OWNER,
          issueNodeId: targetNodeId(toRow(r)),
          field: r.field ?? r.op,
          old: (r.baseJson ?? null) as never,
          new: (r.newJson ?? null) as never,
          result: "failed",
        })),
      );
    }
    return rows.length;
  });
}

export const SIGN_IN_CHANGED = "The GitHub sign-in changed before this was sent. Nothing was written; make the change again.";
export const WRITES_TURNED_OFF = "GitHub writes were turned off before this was sent. Nothing was written.";
export const PROJECT_CHANGED = "The project changed before this was sent. Nothing was written.";
/** For a job whose first step GitHub already has: "nothing was written" would invite a second issue. */
export const PARTLY_SENT = "GitHub writes were turned off, or the sign-in or the project changed, before this was finished. Part of it is on GitHub: check it there before doing it again.";

/** The last `failPendingEdits`. On globalThis: Next.js can load this module more than once. */
type Cutoff = { reason: string };
const CUTOFF = Symbol.for("deska.outboxCutoff");
const lastCutoff = () => (globalThis as Record<symbol, Cutoff | undefined>)[CUTOFF];

/** Persist a finished step of a multi-step job, before the next step starts (W0). */
export async function saveStep(id: string, step: string, result?: unknown): Promise<void> {
  await getDb()
    .update(outbox)
    .set({ step, ...(result === undefined ? {} : { resultJson: result as never }), updatedAt: new Date() })
    .where(and(eq(outbox.id, id), eq(outbox.status, "sending")));
}

/**
 * Record the outcome of one try: status, attempts, backoff, remote value and the
 * audit row. `status` is still `sending` (the claim's), so a row recovered by a
 * restart cannot be recorded over by the crashed run's late answer.
 */
export async function recordAttempt(tx: Tx, raw: Raw, r: Attempt): Promise<OutboxRow | null> {
  const row = toRow(raw);
  const attempts = row.attempts + (r.tried ? 1 : 0);
  const status: OutboxStatus = r.status === "retry" ? "pending" : r.status;
  const nextAttemptAt = r.status === "retry" ? new Date(Date.now() + (BACKOFF_MS[attempts - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!)) : null;
  const [saved] = await tx
    .update(outbox)
    .set({
      status,
      attempts,
      error: r.error,
      remoteJson: r.status === "conflict" ? ((r.remote ?? null) as never) : null,
      nextAttemptAt,
      updatedAt: new Date(),
    })
    .where(and(eq(outbox.id, row.id), eq(outbox.status, "sending")))
    .returning();
  if (!saved) {
    // A restarted process recovered the row and another run has it now: drop this result.
    console.warn(`outbox: dropped the result for ${row.id}; the row was recovered (${r.status})`);
    return null;
  }
  if (status !== "pending") {
    await tx.insert(auditLog).values({
      userId: row.userId,
      issueNodeId: targetNodeId(toRow(saved)),
      field: row.field ?? row.op,
      old: (row.base ?? null) as never,
      new: (row.next ?? null) as never,
      result: status,
    });
  }
  return toRow(saved);
}

/** What the other jobs of this kind made, by ID (`OutboxEntry.taken`). Only a retried create or comment looks for its own. */
async function takenBy(row: OutboxRow): Promise<string[]> {
  if (row.attempts === 0 || (row.op !== "create" && row.op !== "comment")) return [];
  const key = row.op === "create" ? "nodeId" : "id";
  const rows = await getDb()
    .select({ id: sql<string | null>`${outbox.resultJson} ->> ${key}::text` })
    .from(outbox)
    .where(and(eq(outbox.op, row.op), ne(outbox.id, row.id), isNotNull(outbox.resultJson)));
  return rows.flatMap((r) => r.id || []);
}

/**
 * One try at an already-claimed row. The GitHub read and write run with no
 * transaction open; only recording the result touches the database. A throw never
 * escapes `attemptEntry`, so the caller's HTTP response cannot become a 500.
 */
async function runAttempt(raw: Raw, deps: ProcessDeps): Promise<OutboxRow | null> {
  const row = toRow(raw);
  const taken = await takenBy(row);
  const before = lastCutoff();
  const r = await attemptEntry(
    {
      id: row.id,
      userId: row.userId,
      issueNodeId: row.issueNodeId,
      op: row.op,
      field: row.field,
      idempotencyKey: row.idempotencyKey,
      base: row.base,
      next: row.next,
      step: row.step,
      result: row.result,
      status: row.status,
      attempts: row.attempts,
      error: row.error,
      createdAt: row.createdAt,
      taken,
    },
    deps.client,
    deps.doneStatusOptionId,
    deps.recordStep ? (step, result) => deps.recordStep!(row.id, step, result) : undefined,
  );
  return getDb().transaction(async (tx) => {
    // The sign-in or the project changed during this try: a retry would go out under the new one.
    const now = lastCutoff();
    if (r.status !== "retry" || !now || now === before) return recordAttempt(tx, raw, r);
    const [at] = await tx.select({ step: outbox.step }).from(outbox).where(eq(outbox.id, row.id));
    return recordAttempt(tx, raw, { ...r, status: "failed", error: at?.step ? PARTLY_SENT : now.reason });
  });
}

/**
 * After a write, and after a conflict (SPEC §4.8: "the issue is re-read and
 * GitHub's resulting state shown"), re-read the issue so Deska shows what GitHub
 * holds now. After a failed try too: part of it may be there (a close whose
 * Status was refused, the first of two labels).
 */
async function afterDone(row: OutboxRow, deps: ProcessDeps) {
  if (row.status === "pending" || (row.status === "failed" && row.attempts === 0) || !deps.refresh) return;
  const id = targetNodeId(row);
  if (!id) return;
  // A failed re-read only delays the cache until the next sync cycle.
  for (const n of [id, ...relatedNodeIds(row)]) {
    await deps.refresh(n).catch((e) => console.error(`outbox: cache refresh failed for ${n}: ${String(e)}`));
  }
}

/**
 * Other issues a relationship write changed in the cache: a new or old parent
 * (its sub-issue count, also when an issue is created under it) and added or
 * removed sub-issues (their parent).
 * "Blocked by" is not cached, so those need no re-read.
 */
function relatedNodeIds(row: Pick<OutboxRow, "op" | "field" | "base" | "next" | "status">): string[] {
  if (row.op === "create") {
    const parent = (row.next as { parentNodeId?: unknown } | null)?.parentNodeId;
    return typeof parent === "string" && parent ? [parent] : [];
  }
  if (row.op !== "update") return [];
  const ids: unknown[] = [];
  if (row.field === "parent") ids.push(row.next, ...(row.status === "done" ? [row.base] : []));
  if (row.field === "subIssues") {
    const d = row.next as { added?: unknown[]; removed?: unknown[] } | null;
    ids.push(...(d?.added ?? []), ...(d?.removed ?? []));
  }
  return [...new Set(ids.filter((x): x is string => typeof x === "string" && x.length > 0))];
}

/** The issue a row wrote to: a create job's is the one it made (its `result`), not its empty `issueNodeId`. */
function targetNodeId(row: Pick<OutboxRow, "op" | "issueNodeId" | "result">): string {
  if (row.op !== "create") return row.issueNodeId;
  const made = (row.result as { nodeId?: unknown } | null)?.nodeId;
  return typeof made === "string" ? made : "";
}

/**
 * The fast path: the edit request processes its own row now. If another run holds
 * the row or already finished it, the current state is returned.
 */
export async function processEdit(id: string, deps: ProcessDeps): Promise<OutboxRow | null> {
  const claimed = await claim(id);
  if (!claimed) return getEdit(id);
  const out = await runAttempt(claimed, deps);
  if (!out) return getEdit(id);
  const rest = async () => {
    await afterDone(out, deps);
    await processFollowers(out, deps);
  };
  // A create that failed after GitHub made the issue (adding it to the project
  // was refused, say) is re-read before the answer: the form then shows the
  // issue, instead of leaving the user to create it a second time.
  if (deps.background && !(out.op === "create" && out.status === "failed")) {
    void rest().catch((e) => console.error(`outbox: background follow-up failed: ${e instanceof Error ? e.message : String(e)}`));
    return out;
  }
  await rest();
  return out;
}

/**
 * Once a row is finished, run the rows queued behind it for the same issue and
 * field, oldest first (v5 1.6). Without this, a queued row would sit until the
 * drain loop finds it. A create job has no followers: other creates are not
 * queued behind it (their retry windows belong to the drain loop).
 */
async function processFollowers(finished: OutboxRow, deps: ProcessDeps, limit = 10): Promise<OutboxRow[]> {
  const out: OutboxRow[] = [];
  if (finished.op === "create") return out;
  let previous = finished;
  for (let i = 0; i < limit && previous.status !== "pending"; i++) {
    const [next] = await getDb()
      .select()
      .from(outbox)
      .where(
        and(
          eq(outbox.issueNodeId, finished.issueNodeId),
          finished.field === null ? isNull(outbox.field) : eq(outbox.field, finished.field),
          ne(outbox.op, "create"),
          eq(outbox.status, "pending"),
          due,
          unblocked,
        ),
      )
      .orderBy(asc(outbox.createdAt), asc(outbox.id))
      .limit(1);
    if (!next) break;
    const claimed = await claim(next.id);
    if (!claimed) break;
    const row = await runAttempt(claimed, deps);
    if (!row) break;
    await afterDone(row, deps);
    out.push(row);
    previous = row;
  }
  return out;
}

export type DrainOptions = {
  limit?: number;
  /** Epoch ms after which no new row is started. A row already running finishes. */
  deadline?: number;
};

/**
 * Why a drain stopped: the write gate (§3.4) closed while rows still waited.
 * Those rows stay pending for whenever writes are allowed again; they are not
 * failures the user made.
 */
export type DrainPaused = { paused: string };

/**
 * Drain pending rows: retries that are due, and rows a crash left behind. The
 * in-process worker loop (lib/outbox/worker-loop.ts) calls this every few
 * seconds. `depsFor` is asked for every row, so a gate that closed mid-drain
 * is noticed: it returns `{ paused }` and the remaining rows stay pending. It
 * returns null when GitHub is not connected at all: that row fails.
 */
export async function drainOutbox(depsFor: () => Promise<ProcessDeps | null | DrainPaused>, opts: DrainOptions = {}): Promise<{ processed: OutboxRow[] }> {
  const processed: OutboxRow[] = [];
  for (let i = 0; i < (opts.limit ?? 50); i++) {
    if (opts.deadline !== undefined && Date.now() >= opts.deadline) break;
    const deps = await depsFor();
    if (deps && "paused" in deps) break;
    const [candidate] = await getDb()
      .select()
      .from(outbox)
      .where(and(eq(outbox.status, "pending"), due, unblocked))
      .orderBy(asc(outbox.createdAt), asc(outbox.id))
      .limit(1);
    if (!candidate) break;
    const claimed = await claim(candidate.id);
    if (!claimed) continue;
    if (!deps) {
      const row = await getDb().transaction(async (tx) => {
        const [saved] = await tx
          .update(outbox)
          .set({ status: "failed", error: "GitHub is not connected; connect GitHub and retry", updatedAt: new Date() })
          .where(and(eq(outbox.id, claimed.id), eq(outbox.status, "sending")))
          .returning();
        if (!saved) return null;
        await tx.insert(auditLog).values({
          userId: LOCAL_OWNER,
          issueNodeId: claimed.issueNodeId ?? "",
          field: claimed.field ?? claimed.op,
          old: (claimed.baseJson ?? null) as never,
          new: (claimed.newJson ?? null) as never,
          result: "failed",
        });
        return toRow(saved);
      });
      if (row) processed.push(row);
      continue;
    }
    const row = await runAttempt(claimed, deps);
    if (!row) continue;
    processed.push(row);
    await afterDone(row, deps);
    processed.push(...(await processFollowers(row, deps)));
  }
  return { processed };
}
