// One issue at a time, straight from GitHub into the cache (a lookup of an
// issue the import window missed, or the re-read after a write). Both paths
// have the same two rules, so they live here once:
//
// - only an issue from the repository the cache is for may land: a parent or
//   sub-issue from another repository would arrive with another repo's labels
//   and milestone and take over `issueByNumber`;
// - the import may only land in the cache it started against. "Change
//   project", a remap and "Reset GitHub cache" run with the sync paused but
//   the GitHub call is outside that lock, so they bump a cache epoch, and an
//   import whose epoch moved is dropped instead of writing old-repository rows
//   into the new cache.
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { issues } from "@/db/schema";
import { requireTarget } from "@/lib/settings";
import { invalidateReadCache } from "@/lib/store";
import type { ChangeSource } from "./changes";
import { importFull } from "./import";
import { currentFieldMap } from "./runtime";
import { GitHubSource } from "./source-github";
import { PostgresStore } from "./store-postgres";
import { partialSnapshot } from "./types";

const EPOCH = Symbol.for("deska.githubCacheEpoch");
type Slot = { value: number };
const slot: Slot = (globalThis as unknown as Record<symbol, Slot | undefined>)[EPOCH] ?? { value: 0 };
(globalThis as unknown as Record<symbol, Slot>)[EPOCH] = slot;

/** The cache generation a single-issue import is about to read GitHub for. */
export function githubCacheEpoch(): number {
  return slot.value;
}

/**
 * The cache this process will import into is about to change under a running
 * single-issue import. Bumped while the sync is paused (the import does not
 * hold the lock), by "Change project", a remap and "Reset GitHub cache".
 */
export function bumpGithubCacheEpoch(): void {
  slot.value += 1;
}

export type IssueImport = { imported: true } | { imported: false; reason: "not-found" | "skipped" };

/**
 * Read issue `nodeId` and its project item from GitHub and write them to the
 * cache, unless the repository is not the cached one (`skipped`) or GitHub
 * has no such issue (`not-found`).
 */
export async function importIssueFromGitHub(token: string, nodeId: string, source: ChangeSource = "sync"): Promise<IssueImport> {
  const epoch = githubCacheEpoch();
  const store = new PostgresStore();
  const github = new GitHubSource(token, store, await currentFieldMap(store), await requireTarget());
  const node = (await github.fetchNodes([nodeId])).get(nodeId);
  if (!node || node.kind !== "issue") return { imported: false, reason: "not-found" };
  if (node.repo.toLowerCase() !== github.repoName.toLowerCase()) return { imported: false, reason: "skipped" };
  const item = await github.fetchProjectItem(nodeId);
  // The project, its mapping or the whole cache changed while GitHub was
  // answering: what was read belongs to the old one.
  if (githubCacheEpoch() !== epoch) return { imported: false, reason: "skipped" };
  const db = getDb();
  // A row that already left the cache (aged out) is as unknown to the user as none.
  const known = (await db.select({ id: issues.id }).from(issues).where(and(eq(issues.ghNodeId, nodeId), eq(issues.deleted, false)))).length > 0;
  await importFull(partialSnapshot({ issues: [node.issue], projectItems: item ? [item] : [] }), store, { source });
  // A row the user asked for by number stays out of the nightly age-out: it
  // was fetched on demand, not as part of the import window (lib/sync/reconcile.ts).
  if (!known) await db.update(issues).set({ origin: "lookup" }).where(eq(issues.ghNodeId, nodeId));
  invalidateReadCache();
  return { imported: true };
}
