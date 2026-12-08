"use client";

// One AI job, from start to answer: POST it (the surface says how), poll it
// every 800 ms, cancel it. Every AI surface used to carry its own copy of this
// loop and the copies drifted — a poll answer in flight could put a cancelled
// job back on screen. Here one generation counter decides what may still apply.
import { problemText } from "@/lib/client/problem";
import { useCallback, useRef, useState } from "react";
import type { Job } from "@/lib/ai/runner";
import { goneJob, readJobPoll, type JobPoll } from "@/lib/client/ai-poll";
import { usePoll } from "@/lib/client/poll";

export type AiJob = {
  /** The queued or running job, or the finished one until the surface clears it. */
  job: Job | null;
  /** A start is in flight (the POST has not answered). */
  busy: boolean;
  /** What went wrong, worded for the user. */
  error: string | null;
  running: boolean;
  /** Queue a job: `begin` POSTs it and returns the job (null if it has nothing to do). */
  start: (begin: () => Promise<Job | null>) => Promise<void>;
  /** Drop the answer and its error, e.g. after acting on it. */
  clear: () => void;
  /** Stop a running job and forget everything. */
  cancel: () => void;
  /** Forget everything (a closing panel, another issue); a running job is stopped unseen. */
  reset: () => void;
};

const ACTIVE = (j: Job) => j.state === "queued" || j.state === "running";
const failed = (j: Job) => j.error?.message ?? "The job failed.";

function cancelUnseen(id: string) {
  void fetch(`/api/ai/jobs/${id}/cancel`, { method: "POST" }).catch(() => null);
}

/**
 * `onEnd` runs once per finished job — done, failed or cancelled — and is always
 * read fresh, so it sees the current issue or task. A surface that needs the
 * result reads it from `job` (it stays until `clear()`), or re-reads its stored
 * answer and clears the job itself.
 */
export function useAiJob(onEnd?: (job: Job) => void): AiJob {
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A run started before this one (or a cancel/reset) must not apply its answer.
  const gen = useRef(0);
  const end = useRef(onEnd);
  end.current = onEnd;
  const running = !!job && ACTIVE(job);
  // The id as the poll reads it: a stable callback, or every poll's answer would
  // restart the poll and fetch again at once.
  const idRef = useRef<string | null>(null);
  idRef.current = job?.id ?? null;
  const jobRef = useRef<Job | null>(null);
  jobRef.current = job;

  const settle = useCallback((next: Job) => {
    if (next.state === "cancelled") setJob(null);
    else {
      setJob(next);
      if (next.state === "error") setError(failed(next));
    }
    end.current?.(next);
  }, []);

  const start = useCallback(
    async (begin: () => Promise<Job | null>) => {
      const my = ++gen.current;
      setBusy(true);
      setError(null);
      setJob(null);
      try {
        const next = await begin();
        if (my !== gen.current) {
          // Cancelled or moved on while the job was being queued: stop it unseen.
          if (next && ACTIVE(next)) cancelUnseen(next.id);
          return;
        }
        if (!next) return;
        if (next.state === "queued" || next.state === "running") setJob(next);
        else settle(next);
      } catch (e) {
        if (my === gen.current) setError(problemText(e));
      } finally {
        if (my === gen.current) setBusy(false);
      }
    },
    [settle],
  );

  const poll = useCallback(async () => {
    const current = jobRef.current;
    if (!current) return;
    const my = gen.current;
    let answer: JobPoll;
    try {
      const res = await fetch(`/api/ai/jobs/${current.id}`, { cache: "no-store" });
      answer = readJobPoll(res.status, await res.json().catch(() => null));
    } catch {
      return; // a transient poll failure: try again next tick
    }
    // A cancel, a new run or a new subject happened while this answer was in flight.
    if (my !== gen.current) return;
    if (answer.kind === "retry") return;
    // The server lost the job (a restart, or it was pruned): it ends here as failed
    // instead of being polled, and answered 404, forever.
    const next = answer.kind === "gone" ? goneJob(current, new Date().toISOString()) : answer.job;
    if (ACTIVE(next)) setJob(next);
    else settle(next);
  }, [settle]);
  usePoll(poll, { every: 800, enabled: running });

  const clear = useCallback(() => {
    gen.current++;
    setJob(null);
    setError(null);
  }, []);

  // `cancel` and `reset` keep one identity for the hook's life: a surface puts
  // them in an effect's dependencies (reset on a new prefill), and a finished
  // job changing the callback would re-run that effect and wipe the form.
  const cancel = useCallback(() => {
    gen.current++;
    const id = idRef.current;
    setJob(null);
    setError(null);
    setBusy(false);
    if (id) cancelUnseen(id);
  }, []);

  const reset = useCallback(() => {
    gen.current++;
    const id = idRef.current;
    setJob(null);
    setError(null);
    setBusy(false);
    if (id) cancelUnseen(id);
  }, []);

  return { job, busy, error, running, start, clear, cancel, reset };
}
