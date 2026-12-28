// What one poll of /api/ai/jobs/<id> means for the page. The route answers 404
// for a job the server no longer holds (jobs live in memory: a restart or the
// pruning of old jobs makes one vanish), and the hook used to read `.job` off
// that answer and throw on every tick with the spinner stuck.
import type { Job, JobState } from "@/lib/ai/runner";

export type JobPoll =
  /** The job as the server has it now. */
  | { kind: "job"; job: Job }
  /** The server no longer has the job: it will never finish. */
  | { kind: "gone" }
  /** No usable answer this time (an error status, a body without a job): ask again next tick. */
  | { kind: "retry" };

export const JOB_GONE = "This request is no longer running. Try again.";

const STATES: readonly JobState[] = ["queued", "running", "done", "error", "cancelled"];

function isJob(x: unknown): x is Job {
  if (!x || typeof x !== "object") return false;
  const j = x as { id?: unknown; state?: unknown };
  return typeof j.id === "string" && STATES.includes(j.state as JobState);
}

/** Reads a poll answer: the HTTP status and the parsed body (null when it was not JSON). */
export function readJobPoll(status: number, body: unknown): JobPoll {
  if (status === 404) return { kind: "gone" };
  if (status < 200 || status > 299) return { kind: "retry" };
  const job = (body as { job?: unknown } | null)?.job;
  return isJob(job) ? { kind: "job", job } : { kind: "retry" };
}

/** A job the server lost, as the failed job the page shows in its place. */
export function goneJob(job: Job, now: string): Job {
  return { ...job, state: "error", finishedAt: job.finishedAt ?? now, error: { code: "failed", message: JOB_GONE } };
}

/**
 * A batch's jobs after one poll, kept by the `key` the page looks them up with.
 * The server names every job it still holds: one that was waiting and is missing
 * is gone (a restart), so it ends here instead of running for ever, while one
 * that had ended was only pruned and stays as the page saw it.
 */
export function mergeBatch(jobs: ReadonlyMap<string, Job>, batchId: string, answer: Job[], now: string, key: "id" | "subject"): Map<string, Job> {
  const next = new Map(jobs);
  const held = new Set(answer.map((j) => j.id));
  for (const [k, job] of jobs) {
    if (job.batchId === batchId && !held.has(job.id) && (job.state === "queued" || job.state === "running")) next.set(k, goneJob(job, now));
  }
  for (const job of answer) next.set(job[key], job);
  return next;
}
