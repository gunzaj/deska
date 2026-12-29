// Posting a comment (SPEC §4.8), apart from the box that shows it: opening
// another issue unmounts the box, and one that came back while the request was
// still running offered the same text to send a second time.
import { isUnauthorized } from "./session";

/** A comment GitHub confirmed, to show before the thread is read again. */
export type PostedComment = { id: string; url: string; body: string };
/** A comment the outbox still holds. */
export type QueuedComment = { id: string; body: string };

export type SendOutcome = { kind: "posted" | "queued" | "signed-out" } | { kind: "failed"; error: string };

/** Unsent text, by issue number. */
export const commentDrafts = new Map<number, string>();
export const queuedComments = new Map<number, QueuedComment>();
const sending = new Map<number, Promise<SendOutcome>>();
const posted = new Map<number, PostedComment | null>();

/** Longest a request is waited for; past this the outbox has the comment. */
const SEND_TIMEOUT_MS = 20_000;

/** The request running for this issue, if any. */
export const commentInFlight = (number: number): Promise<SendOutcome> | null => sending.get(number) ?? null;

/** The comment that reached GitHub and no box has shown yet (null: its ID is unknown); undefined without one. */
export function takePosted(number: number): PostedComment | null | undefined {
  const made = posted.get(number);
  posted.delete(number);
  return made;
}

/** Send a comment; while one is on its way for this issue, that one is the answer. */
export function sendComment(number: number, body: string): Promise<SendOutcome> {
  const running = sending.get(number);
  if (running) return running;
  const run = post(number, body).finally(() => sending.delete(number));
  sending.set(number, run);
  return run;
}

async function post(number: number, body: string): Promise<SendOutcome> {
  const id = crypto.randomUUID();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  let timedOut = false;
  const res = await fetch(`/api/issues/${number}/comments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body, idempotencyKey: id }),
    signal: ctrl.signal,
  }).catch(() => {
    timedOut = ctrl.signal.aborted;
    return null;
  });
  const out = (await res?.json().catch(() => null)) as { entry?: { result?: { id?: string; url?: string } | null; error?: string | null }; error?: string } | null;
  clearTimeout(timer);
  if (isUnauthorized(res)) return { kind: "signed-out" };
  if (res?.status === 201) {
    const made = out?.entry?.result;
    commentDrafts.delete(number);
    posted.set(number, made?.id ? { id: made.id, url: made.url ?? "", body } : null);
    return { kind: "posted" };
  }
  if (res?.status === 202 || timedOut) {
    // The outbox has it and sends it as soon as GitHub answers.
    commentDrafts.delete(number);
    queuedComments.set(number, { id, body });
    return { kind: "queued" };
  }
  return { kind: "failed", error: out?.error ?? out?.entry?.error ?? (res ? `HTTP ${res.status}` : "network error") };
}
