import { describe, expect, it } from "vitest";
import type { Job } from "@/lib/ai/runner";
import { goneJob, JOB_GONE, mergeBatch, readJobPoll } from "@/lib/client/ai-poll";

// The AI job poll: what one answer of /api/ai/jobs/<id> means. The hook read
// `.job` off any answer, so the 404 of a pruned job threw on every tick.
const job = (state: Job["state"], over: Partial<Job> = {}): Job => ({
  id: "22222222-2222-4222-8222-222222222222",
  feature: "ask",
  subject: "102",
  state,
  createdAt: "2026-11-10T09:00:00.000Z",
  finishedAt: null,
  error: null,
  resultId: null,
  result: null,
  batchId: null,
  provider: "openai",
  model: "tiny-model",
  startedAt: null,
  queueMs: null,
  durationMs: null,
  providerMs: null,
  providerApiMs: null,
  ...over,
});

describe("readJobPoll", () => {
  it("hands back the job of an OK answer, whatever its state", () => {
    for (const state of ["queued", "running", "done", "error", "cancelled"] as const) {
      const j = job(state);
      expect(readJobPoll(200, { job: j })).toEqual({ kind: "job", job: j });
    }
  });

  it("says a 404 job is gone, whatever the body", () => {
    expect(readJobPoll(404, { error: "No such AI job." })).toEqual({ kind: "gone" });
    expect(readJobPoll(404, null)).toEqual({ kind: "gone" });
  });

  it("retries on any other error status", () => {
    for (const status of [400, 401, 429, 500, 502, 503]) expect(readJobPoll(status, { error: "boom" })).toEqual({ kind: "retry" });
    // An error page that still carries a job-shaped body is not an answer.
    expect(readJobPoll(500, { job: job("done") })).toEqual({ kind: "retry" });
  });

  it("retries on an OK answer without a usable job", () => {
    expect(readJobPoll(200, null)).toEqual({ kind: "retry" });
    expect(readJobPoll(200, {})).toEqual({ kind: "retry" });
    expect(readJobPoll(200, { job: null })).toEqual({ kind: "retry" });
    expect(readJobPoll(200, { job: { id: "x" } })).toEqual({ kind: "retry" });
    expect(readJobPoll(200, { job: { id: "x", state: "paused" } })).toEqual({ kind: "retry" });
    expect(readJobPoll(200, "<html>")).toEqual({ kind: "retry" });
  });
});

describe("goneJob", () => {
  it("ends a running job as failed, with a message for the user", () => {
    const running = job("running", { startedAt: "2026-11-10T09:00:01.000Z" });
    const gone = goneJob(running, "2026-11-10T09:05:00.000Z");
    expect(gone).toEqual({ ...running, state: "error", finishedAt: "2026-11-10T09:05:00.000Z", error: { code: "failed", message: JOB_GONE } });
    // The job the page still holds is left as it was.
    expect(running.state).toBe("running");
  });
});

describe("mergeBatch", () => {
  const at = "2026-11-10T09:05:00.000Z";
  const batch = (...jobs: Job[]) => new Map(jobs.map((j) => [j.id, j]));

  it("takes the server's jobs over the ones on the page", () => {
    const next = mergeBatch(batch(job("queued", { id: "a" }), job("queued", { id: "b" })), [job("done", { id: "a" }), job("running", { id: "b" })], at);
    expect([...next.values()].map((j) => [j.id, j.state])).toEqual([["a", "done"], ["b", "running"]]);
  });

  it("ends a job the server no longer has: a restart left the batch running for ever", () => {
    const running = job("running", { id: "b" });
    const next = mergeBatch(batch(job("queued", { id: "a" }), running), [], at);
    expect(next.get("b")).toEqual(goneJob(running, at));
    expect([...next.values()].every((j) => j.state === "error")).toBe(true);
  });

  it("keeps the state of a finished job that was pruned", () => {
    const done = job("done", { id: "a" });
    expect(mergeBatch(batch(done, job("running", { id: "b" })), [job("running", { id: "b" })], at).get("a")).toBe(done);
  });
});
