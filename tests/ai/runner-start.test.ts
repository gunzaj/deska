// SPEC §4.9: starting jobs never leaves an orphan. When the readiness check
// throws (settings unreadable), no job is queued; a batch starts all its jobs
// or none, so a failed start answered with 503 has nothing running behind it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import type { AiTask } from "@/lib/ai/prompt";

const settings = vi.hoisted(() => ({ fail: false, on: false, recheck: null as Promise<void> | null, reads: 0 }));
vi.mock("@/lib/settings", () => ({
  readAiSettings: async () => {
    if (settings.fail) throw new Error("database unavailable");
    if (settings.reads++ > 0) await settings.recheck; // the first read starts the job, the next is its turn
    return settings.on ? { provider: "claude-code", model: "m", baseUrl: "", extraInstructions: "" } : { provider: "off" };
  },
  readAiVerified: async () => (settings.on ? verifyId({ ...DEFAULT_AI_SETTINGS, provider: "claude-code", model: "m", baseUrl: "" }) : null),
}));
const askModel = vi.hoisted(() => vi.fn(async () => ({ ok: true as const, output: { status: "todo" }, costUsd: null, timings: { durationMs: null, apiMs: null } })));
vi.mock("@/lib/ai/provider", () => ({ askModel }));
vi.mock("@/lib/ai/results", () => ({ saveResult: async () => null }));

const { DEFAULT_AI_SETTINGS, verifyId } = await import("@/lib/ai/types");
const { activeJobs, cancelJob, getJob, idle, jobsOfBatch, resetJobs, startJob, startJobs } = await import("@/lib/ai/runner");

const task = (subject: string): AiTask => ({
  feature: "issue-triage",
  subjectKind: "issue",
  subject,
  subjectVersion: "2026-01-01T00:00:00Z",
  instructions: "Suggest a status for the issue in the data block.",
  data: [{ label: "issue", text: "Title: Crash on save" }],
  schema: z.object({ status: z.string() }),
  schemaName: "triage",
});

beforeEach(() => {
  resetJobs();
  Object.assign(settings, { fail: false, on: false, recheck: null, reads: 0 });
  askModel.mockClear();
});

describe("starting jobs", () => {
  it("a readiness check that throws leaves no queued job behind", async () => {
    settings.fail = true;
    await expect(startJob(task("1"))).rejects.toThrow("database unavailable");
    expect(activeJobs()).toEqual([]);
  });

  it("a batch is all or nothing: one failed check queues none of it", async () => {
    settings.fail = true;
    await expect(startJobs([task("1"), task("2"), task("3")], { batchId: "b1" })).rejects.toThrow();
    expect(activeJobs()).toEqual([]);
  });

  it("a batch shares one id and one readiness answer", async () => {
    const jobs = await startJobs([task("1"), task("2")], { batchId: "b2" });
    expect(jobs.map((j) => [j.batchId, j.state, j.error?.code])).toEqual([
      ["b2", "error", "off"],
      ["b2", "error", "off"],
    ]);
  });
});

describe("a job that leaves the queue", () => {
  it("stays cancelled when Cancel comes while its settings are read again, and sends nothing", async () => {
    settings.on = true;
    let release = () => {};
    settings.recheck = new Promise((r) => (release = r));
    const { id } = await startJob(task("1"));
    await new Promise((r) => setTimeout(r)); // the job's turn has come: it waits for the settings
    expect(cancelJob(id)?.state).toBe("cancelled");
    release();
    await idle();
    expect(getJob(id)).toMatchObject({ state: "cancelled", error: { code: "cancelled" } });
    expect(askModel).not.toHaveBeenCalled();
  });

  it("a full batch is still there for a page that polls again only after it finished", async () => {
    settings.on = true;
    // The biggest batch (the triage queue, Tidy Inbox) is 200; a hidden window does not poll.
    await startJobs(Array.from({ length: 200 }, (_, i) => task(String(i))), { batchId: "big" });
    await idle();
    expect(jobsOfBatch("big").filter((j) => j.state === "done")).toHaveLength(200);
  });
});
