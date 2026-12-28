import { isRateLimit } from "@/lib/github/errors";
import type { CreateIssuePayload } from "./create";
import type { OutboxEntry, OutboxStatus } from "./queue";
import { closeSequence, createSequence } from "./mutations";

export type AuditRecord = {
  userId: string;
  issueNodeId: string;
  field: string | null;
  old: unknown;
  next: unknown;
  result: string;
};

/** Minimal GitHub surface the worker needs (real Octokit in prod, fake in tests). */
export interface WriteClient {
  readField(issueNodeId: string, field: string | null): Promise<unknown>;
  applyField(issueNodeId: string, field: string | null, next: unknown): Promise<void>;
  closeIssue(issueNodeId: string): Promise<void>;
  reopenIssue(issueNodeId: string): Promise<void>;
  /** Create the issue and return its node ID and number (W3). */
  createIssue?(payload: CreateIssuePayload): Promise<{ nodeId: string; number: number }>;
  /** Add an existing issue to the pinned project (W3). */
  addProjectItem?(issueNodeId: string): Promise<void>;
  /**
   * The issue an earlier, unconfirmed try of this create already made, or null
   * (W3). Called before a create is sent again, so a lost answer never becomes a
   * second issue. `taken` are the issues other jobs made: never this one's.
   */
  findCreatedIssue?(payload: CreateIssuePayload, since: Date, taken?: readonly string[]): Promise<{ nodeId: string; number: number } | null>;
  /** Post a comment on the issue and return its ID and link (SPEC §4.8). */
  addComment?(issueNodeId: string, body: string): Promise<PostedComment>;
  /**
   * The comment an earlier, unconfirmed try of this job already posted, or null.
   * Called before a comment is sent again, so a lost answer never posts it twice.
   */
  findComment?(issueNodeId: string, body: string, since: Date, taken?: readonly string[]): Promise<PostedComment | null>;
}

/** A comment GitHub confirmed: its REST ID and its link. */
export type PostedComment = { id: string; url: string };

/**
 * A failure that trying again cannot fix (the issue now lives in another repo,
 * the project is not the pinned one). `isRetryable` never retries it, and its
 * message reaches the user and the audit log as written.
 */
export class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryableError";
  }
}

export function isRetryable(e: unknown): boolean {
  if (e instanceof NonRetryableError) return false;
  // GraphQL errors arrive as HTTP 200 with an `errors` list and no status. Only
  // a rate limit there is transient; a validation, permission or not-found
  // error fails the same way every time, and retrying it only kept the edit
  // spinning for a minute before it failed anyway.
  const gqlErrors = (e as { errors?: { type?: string }[] } | null)?.errors;
  if (Array.isArray(gqlErrors) && gqlErrors.length) return gqlErrors.some((x) => x?.type === "RATE_LIMITED");
  const status = (e as { status?: number })?.status ?? 0;
  if (status >= 500 || status === 429) return true;
  // No HTTP status at all: a connection reset, DNS failure or timeout. Those
  // are transient, so retry rather than fail the edit permanently.
  if (status === 0) return true;
  // GitHub returns 403 for rate limits *and* for real permission problems.
  // Retrying a missing-scope 403 three times only burns rate limit, so only a
  // response that looks like throttling is retried.
  return status === 403 && isRateLimit(e);
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What one try at an entry came to (W1). `retry`: a transient failure, try later. */
export type Attempt = {
  status: Exclude<OutboxStatus, "pending"> | "retry";
  error: string | null;
  /** GitHub's value, on a conflict. */
  remote?: unknown;
  /** Whether a write was sent (counts as an attempt). */
  tried: boolean;
};

/**
 * Attempts per entry, the first included. Four tries means three retries, so
 * BACKOFF_MS' three delays (2 s, 8 s, 30 s) are all used (W1).
 */
export const MAX_ATTEMPTS = 4;

/**
 * One try at an entry: field-level stale check against a fresh read, then
 * apply. A conflict aborts without writing and reports GitHub's value. A
 * retryable failure (5xx, 429, throttled 403) reports `retry` while attempts
 * remain; the durable outbox schedules the next try instead of sleeping in
 * the request. A throw never escapes: the caller's HTTP response would
 * otherwise become an unhandled 500.
 *
 * `entry.attempts` counts tries already made; this one is `attempts + 1`.
 * `onStep` is called after each step of a multi-step job succeeds, so a crash
 * between the steps resumes at the next one (W0).
 */
export async function attemptEntry(
  entry: OutboxEntry,
  client: WriteClient,
  doneStatusOptionId: string,
  onStep?: (step: string, result?: unknown) => Promise<void>,
): Promise<Attempt> {
  if (entry.op === "create") return applyCreate(entry, client, onStep);
  if (entry.op === "comment") return applyComment(entry, client, onStep);
  // A close also sets Status (§4.8), so it needs the Done Status before its
  // first step: checked inside the steps, the issue was closed first and the
  // job failed afterwards. A close queued behind another edit, or one waiting
  // on a retry, runs with the Done Status of that moment.
  if (entry.op === "close" && !doneStatusOptionId) {
    return { status: "failed", error: "the Done Status for closing is not set in Settings; nothing was written", tried: false };
  }
  const isState = entry.op === "close" || entry.op === "reopen";
  // Label/assignee deltas commute: concurrent edits to *different* labels
  // never conflict, so deltas skip the full-set stale check.
  const isDelta = entry.next != null && typeof entry.next === "object" && "added" in (entry.next as Record<string, unknown>);

  // A close is two steps: close the issue, then move Status to Done. `entry.step`
  // is the step that finished before a crash; continue after it without closing
  // again and without treating the user's own close as a conflict.
  const closeSteps = entry.op === "close" ? closeSequence() : null;
  if (closeSteps) {
    const at = entry.step ? closeSteps.indexOf(entry.step as "close-issue" | "set-status-done") : -1;
    if (at >= 0) {
      const rest = closeSteps.slice(at + 1);
      if (!rest.length) return { status: "done", error: null, tried: true };
      return applySteps(entry, client, doneStatusOptionId, rest, onStep);
    }
  }

  let current: unknown;
  try {
    // A delta is not compared with anything (see above), so its read was two
    // GitHub calls per edit for nothing, and a failed read failed the edit.
    if (!isDelta) current = await client.readField(entry.issueNodeId, isState ? "state" : entry.field);
  } catch (e) {
    // A failed read is not evidence of a remote change: reporting it as a
    // conflict offered "Overwrite" for an edit nobody else had made. A transient
    // read failure is retried like a transient write; a permanent one fails.
    if (isRetryable(e) && entry.attempts + 1 < MAX_ATTEMPTS) return { status: "retry", error: String(e), tried: true };
    return { status: "failed", error: e instanceof NonRetryableError ? e.message : "could not read current value from GitHub", tried: false };
  }
  // A close or reopen that an earlier try already applied (it closed the issue,
  // then the Status write failed or the run was cut off): GitHub holds the
  // target state, so resume at the next step rather than report the user's own
  // change as a conflict (v5 2.2).
  if (isState && entry.attempts > 0) {
    const target = entry.op === "close" ? "closed" : "open";
    if (current === target) {
      const rest = closeSteps ? closeSteps.slice(1) : [];
      if (!rest.length) return { status: "done", error: null, tried: true };
      return applySteps(entry, client, doneStatusOptionId, rest, onStep);
    }
  }
  // A previous try may have applied the change and failed afterwards (a timeout
  // or a 502 after GitHub committed): if GitHub already holds the target value,
  // the edit is done, not a conflict with the user's own write. (State ops are
  // left to the stale check: a close that "already happened" is reported as a
  // conflict, the SPEC §4.8 behaviour.)
  if (entry.op === "update" && !isDelta && same(current, entry.next)) return { status: "done", error: null, tried: true };
  const expected = isState ? (entry.base ?? null) : entry.base;
  const stale = isState ? expected != null && !same(current, expected) : !isDelta && !same(current, expected);
  if (stale) return { status: "conflict", error: "Changed on GitHub — review before overwriting", remote: current, tried: false };
  try {
    if (entry.op === "close") {
      // SPEC §4.8: close first, then move Status to Done so the board agrees
      // with the issue state. The step is recorded after each write.
      return await applySteps(entry, client, doneStatusOptionId, closeSequence(), onStep);
    }
    if (entry.op === "reopen") {
      await client.reopenIssue(entry.issueNodeId);
      return { status: "done", error: null, tried: true };
    }
    await client.applyField(entry.issueNodeId, entry.field, entry.next);
    return { status: "done", error: null, tried: true };
  } catch (e) {
    const tries = entry.attempts + 1;
    if (isRetryable(e) && tries < MAX_ATTEMPTS) return { status: "retry", error: String(e), tried: true };
    return { status: "failed", error: e instanceof NonRetryableError ? e.message : String(e), tried: true };
  }
}

/**
 * The create job's steps (W3): create the issue, link it under its parent (when
 * the form named one), add it to the pinned project, set the mapped fields and the Type. Each finished step is recorded, so a failure
 * part-way resumes at the next one and never creates a second issue.
 */
async function applyCreate(entry: OutboxEntry, client: WriteClient, onStep?: (step: string, result?: unknown) => Promise<void>): Promise<Attempt> {
  const payload = entry.next as CreateIssuePayload;
  const steps = createSequence();
  const at = entry.step ? steps.indexOf(entry.step as (typeof steps)[number]) : -1;
  const confirmed = entry.result as { nodeId?: string } | null;
  try {
    let nodeId = confirmed?.nodeId ?? null;
    let done = at;
    if (!nodeId) {
      if (!client.createIssue) throw new NonRetryableError("this build cannot create issues");
      // An earlier try sent the create but never got an answer back: GitHub may
      // have made the issue anyway. Look for it before sending the create again.
      let created = entry.attempts > 0 ? await findEarlierCreate(entry, client, payload) : null;
      if (!created) created = await client.createIssue(payload);
      nodeId = created.nodeId;
      await onStep?.("create-issue", created);
      done = 0;
    }
    for (const step of steps.slice(Math.max(done, 0) + 1)) {
      if (step === "set-parent") {
        const parent = payload.parentNodeId;
        if (!parent) continue;
        // A try whose answer was lost may have linked it: GitHub refuses the
        // same sub-issue twice, so look before sending the link again.
        const linked = entry.attempts > 0 && (await client.readField(nodeId, "parent")) === parent;
        if (!linked) await client.applyField(nodeId, "parent", parent);
      } else if (step === "add-to-project") {
        if (!client.addProjectItem) throw new NonRetryableError("this build cannot add issues to the project");
        await client.addProjectItem(nodeId);
      } else if (step === "set-fields") {
        for (const f of payload.fields) await client.applyField(nodeId, f.field, f.next);
      } else if (step === "set-type" && payload.typeId) {
        await client.applyField(nodeId, "type", payload.typeId);
      }
      await onStep?.(step);
    }
    return { status: "done", error: null, tried: true };
  } catch (e) {
    const tries = entry.attempts + 1;
    if (isRetryable(e) && tries < MAX_ATTEMPTS) return { status: "retry", error: String(e), tried: true };
    return { status: "failed", error: e instanceof NonRetryableError ? e.message : String(e), tried: true };
  }
}

/**
 * The issue an unconfirmed earlier try made, if any. Without a way to look it up,
 * sending the create again could make a second issue, so the job fails instead.
 */
async function findEarlierCreate(entry: OutboxEntry, client: WriteClient, payload: CreateIssuePayload): Promise<{ nodeId: string; number: number } | null> {
  if (!client.findCreatedIssue || !entry.createdAt) {
    throw new NonRetryableError("an earlier try may already have created this issue; check GitHub before creating it again");
  }
  return client.findCreatedIssue(payload, new Date(entry.createdAt), entry.taken ?? []);
}

/**
 * Post a comment (SPEC §4.8). A comment only adds to the thread, so there is no
 * stale check. The posted comment is recorded as the job's step, and a try whose
 * answer was lost looks for the comment on GitHub before sending it again.
 */
async function applyComment(entry: OutboxEntry, client: WriteClient, onStep?: (step: string, result?: unknown) => Promise<void>): Promise<Attempt> {
  if (entry.step === "add-comment") return { status: "done", error: null, tried: true };
  const body = (entry.next as { body?: unknown } | null)?.body;
  try {
    if (typeof body !== "string" || !body.trim()) throw new NonRetryableError("the comment is empty; nothing was written");
    if (!client.addComment) throw new NonRetryableError("this build cannot post comments");
    let posted: PostedComment | null = null;
    if (entry.attempts > 0) {
      if (!client.findComment || !entry.createdAt) {
        throw new NonRetryableError("an earlier try may already have posted this comment; check GitHub before posting it again");
      }
      posted = await client.findComment(entry.issueNodeId, body, new Date(entry.createdAt), entry.taken ?? []);
    }
    if (!posted) posted = await client.addComment(entry.issueNodeId, body);
    await onStep?.("add-comment", posted);
    return { status: "done", error: null, tried: true };
  } catch (e) {
    const tries = entry.attempts + 1;
    if (isRetryable(e) && tries < MAX_ATTEMPTS) return { status: "retry", error: String(e), tried: true };
    return { status: "failed", error: e instanceof NonRetryableError ? e.message : String(e), tried: true };
  }
}

/** Run the remaining steps of a multi-step job, recording each after it succeeds. */
async function applySteps(
  entry: OutboxEntry,
  client: WriteClient,
  doneStatusOptionId: string,
  steps: readonly string[],
  onStep?: (step: string, result?: unknown) => Promise<void>,
): Promise<Attempt> {
  try {
    for (const step of steps) {
      if (step === "set-status-done" && !doneStatusOptionId) {
        throw new NonRetryableError("the Done Status for closing is not set in Settings");
      }
      if (step === "close-issue") await client.closeIssue(entry.issueNodeId);
      else await client.applyField(entry.issueNodeId, "status", doneStatusOptionId);
      await onStep?.(step);
    }
    return { status: "done", error: null, tried: true };
  } catch (e) {
    const tries = entry.attempts + 1;
    if (isRetryable(e) && tries < MAX_ATTEMPTS) return { status: "retry", error: String(e), tried: true };
    return { status: "failed", error: e instanceof NonRetryableError ? e.message : String(e), tried: true };
  }
}

/**
 * Process an entry to the end in-process, retrying transient failures with
 * `sleep` between tries, and record the result in `audit`. The durable outbox
 * (lib/outbox/store.ts) drives attemptEntry itself with stored backoff; this
 * stays for callers without a database (tests).
 */
export async function processEntry(
  entry: OutboxEntry,
  client: WriteClient,
  audit: AuditRecord[],
  doneStatusOptionId: string,
  sleep = (_ms: number) => Promise.resolve(),
): Promise<void> {
  for (;;) {
    const r = await attemptEntry(entry, client, doneStatusOptionId);
    if (r.tried) entry.attempts += 1;
    if (r.status === "retry") {
      await sleep(BACKOFF_MS[entry.attempts - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!);
      continue;
    }
    entry.status = r.status;
    entry.error = r.error;
    audit.push({ userId: entry.userId, issueNodeId: entry.issueNodeId, field: entry.field, old: entry.base, next: entry.next, result: r.status });
    return;
  }
}

/** Delay before the retries (W1). */
export const BACKOFF_MS = [2_000, 8_000, 30_000];
