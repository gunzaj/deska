// Glue between the durable outbox (store.ts), GitHub and the cache (W1).
import { createHash } from "node:crypto";
import { GitHubWriteClient } from "@/lib/github/write-client";
import { localToken } from "@/lib/github/local-token";
import type { ProjectFieldMap } from "@/lib/sync/field-map";
import { readCloseDoneStatus, requireTarget } from "@/lib/settings";
import { getStore, invalidateReadCache } from "@/lib/store";
import { importIssueFromGitHub } from "@/lib/sync/issue-import";
import type { ReadModel } from "@/lib/sync/read-model";
import { WRITE_MESSAGES, writeGate } from "@/lib/writes/gate";
import { saveStep, type DrainPaused, type ProcessDeps } from "./store";

/**
 * The Done Status chosen in Settings (SPEC §4.8, W2) must be one of the
 * discovered Status options: a project need not have an option called "Done", so
 * closing an issue would otherwise set Status to an empty or stale ID. Closing is
 * refused with the reason until one is chosen.
 */
export async function doneStatusOption(store: ReadModel): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const id = await readCloseDoneStatus();
  const ref = store.projectFieldMap().status;
  const status = ref ? store.fields.get(ref.id) : undefined;
  if (!id) return { ok: false, reason: "Choose a Done Status for closing in Settings → Project and fields" };
  if (!status?.options.some((o) => o.id === id)) {
    return { ok: false, reason: "The Done Status chosen for closing is no longer a Status option — choose one in Settings → Project and fields" };
  }
  return { ok: true, id };
}

/**
 * Re-read one issue and its project item from GitHub with the acting user's
 * token and write them to the cache. A change bumps sync.generation, so every
 * client picks it up; the next edit then compares against fresh data instead
 * of reporting a false conflict.
 */
export async function refreshIssue(token: string, issueNodeId: string): Promise<void> {
  // Same repository check and cache epoch as a lookup: a relationship target
  // from another repository, or a project change mid-flight, must not land.
  await importIssueFromGitHub(token, issueNodeId, "deska");
}

/** What the outbox needs to write as this user: the stored project (§2.4), its node ID pinned. */
export async function depsFor(token: string, doneStatusOptionId: string, fields: ProjectFieldMap): Promise<ProcessDeps> {
  const target = await requireTarget();
  const gate = await writeGate();
  return {
    client: writeClientFor(token, fields, target, gate),
    doneStatusOptionId,
    refresh: async (id) => {
      await refreshIssue(token, id);
      invalidateReadCache();
    },
    recordStep: (id, step, result) => saveStep(id, step, result),
    background: true,
  };
}

/**
 * One write client per token and project, kept for a few minutes: it holds the
 * project's field metadata and the issue -> project item IDs, which a fresh
 * client would fetch again on every edit. The gate is still checked on every
 * call (a client is never handed out while writes are off), and the short life
 * picks up renamed fields or options.
 */
const CLIENT_TTL_MS = 5 * 60_000;
let kept: { key: string; at: number; client: GitHubWriteClient } | null = null;
function writeClientFor(token: string, fields: ProjectFieldMap, target: Awaited<ReturnType<typeof requireTarget>>, gate: Awaited<ReturnType<typeof writeGate>>): GitHubWriteClient {
  if (!gate.allowed) return new GitHubWriteClient(token, fields, target, gate); // throws, as before
  const key = JSON.stringify([createHash("sha256").update(token).digest("hex"), target, fields]);
  if (kept && kept.key === key && Date.now() - kept.at < CLIENT_TTL_MS) return kept.client;
  const client = new GitHubWriteClient(token, fields, target, gate);
  kept = { key, at: Date.now(), client };
  return client;
}

/**
 * The outbox's dependencies for the current token and cache, or null when there
 * is nothing to write with (no token, no project, writes gated off). The worker
 * loop calls the gate first and does not drain while writes are off.
 */
export async function currentDeps(): Promise<ProcessDeps | null | DrainPaused> {
  const token = localToken();
  if (!token) return null;
  // The gate is checked for every row (SPEC §3.4): it can close between two
  // rows of one drain, and a row must then stay pending, not be sent.
  const gate = await writeGate();
  if (!gate.allowed) return { paused: gate.reason ?? WRITE_MESSAGES.settingOff };
  const store = await getStore();
  const done = await doneStatusOption(store);
  const target = await requireTarget().catch(() => null);
  if (!target) return null;
  return depsFor(token, done.ok ? done.id : "", store.projectFieldMap());
}
