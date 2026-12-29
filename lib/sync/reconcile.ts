// Nightly reconcile (SPEC §3; IMPROVEMENTS S6). The polls and scans
// only ever add and update: a deleted or transferred issue stayed "open" in the
// cache forever, closed issues never aged out, and metadata changes (renamed
// labels, removed options, new iterations) only arrived with the next import.
//
// Callers hold the sync lock (withLockedSyncKv). Postgres only: without a
// database there is no shared cache to reconcile.
import {
  and,
  eq,
  inArray,
  isNotNull,
  lt,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { getDb } from "@/db";
import { issues, taskLinks } from "@/db/schema";
import { rateLimitAware } from "./cycle";
import { importFull, type ImportStore, type StoreStats } from "./import";
import { writeTx } from "./pg-batch";
import { isRateLimited, type Kv } from "./poll";
import type { FetchedNode } from "./source-github";
import { partialSnapshot, type FullSnapshot } from "./types";

/** Run at most this often: the sync service checks on launch and on every cycle. */
export const RECONCILE_INTERVAL_MS = 24 * 3600_000;

export interface ReconcileSource {
  /** Project fields with options and iterations, issue types, labels, milestones, and the assignable users. */
  fetchMetadata(): Promise<
    Pick<
      FullSnapshot,
      "projectId" | "fields" | "issueTypes" | "labels" | "milestones"
    > &
      Partial<Pick<FullSnapshot, "ghUsers">>
  >;
  /** Node IDs of every open issue in the repo. */
  listOpenNodeIds(): Promise<{ issues: string[] }>;
  /** Issues by node ID; null when GitHub can't resolve the node (deleted). */
  fetchNodes(ids: string[]): Promise<Map<string, FetchedNode | null>>;
  /**
   * GitHub's sub-issue counts (§4.4) by node ID. Optional: a source without it
   * leaves the stored counts alone.
   */
  fetchSubSummaries?(ids: string[]): Promise<Map<string, { subTotal: number | null; subCompleted: number | null }>>;
  /** `owner/name` of the synced repo, to tell a transferred issue. */
  readonly repoName: string;
}

export type ReconcileResult = {
  metadata: StoreStats | null;
  /** Cached open items GitHub no longer lists as open, re-fetched by node ID. */
  refetched: number;
  deleted: number;
  transferred: number;
  agedOut: number;
  /** Stopped early because GitHub rate limited us; the next run continues. */
  rateLimited: boolean;
};

/** A reconcile that threw is not tried again sooner than this. */
export const RECONCILE_RETRY_MS = 3600_000;

export function reconcileDue(kv: Kv, nowMs = Date.now()): boolean {
  // A run that failed (not a rate limit: that has its own wait) would otherwise
  // be due again on every cycle, a minute later, and fail the same way.
  const failed = Date.parse(kv.get("reconcile.failedAt") ?? "");
  if (Number.isFinite(failed) && nowMs - failed >= 0 && nowMs - failed < RECONCILE_RETRY_MS) return false;
  const last = Date.parse(kv.get("reconcile.lastRun") ?? "");
  // A last run ahead of now is from when the clock was wrong: due.
  return !Number.isFinite(last) || last > nowMs || nowMs - last >= RECONCILE_INTERVAL_MS;
}

/**
 * 1. Re-fetch metadata and upsert it. Options and iterations GitHub no longer
 *    returns are marked missing, never deleted.
 * 2. Every cached open issue missing from GitHub's open list is fetched by
 *    node ID: gone → deleted, in another repo → transferred (both marked
 *    deleted), otherwise its new state is upserted (it was closed).
 * 3. Issues closed before the import window are marked deleted
 *    (aged out), unless a task links them or they are the parent of a cached
 *    open issue.
 * Every step only writes what changed, so a second run writes nothing.
 */
export async function reconcile(
  source: ReconcileSource,
  store: ImportStore,
  kv: Kv,
  opts: { closedCutoff: string; now?: Date },
): Promise<ReconcileResult> {
  const now = opts.now ?? new Date();
  const result: ReconcileResult = {
    metadata: null,
    refetched: 0,
    deleted: 0,
    transferred: 0,
    agedOut: 0,
    rateLimited: false,
  };
  const limited = () => isRateLimited(kv, now.getTime());

  if (limited()) return { ...result, rateLimited: true };
  const meta = await rateLimitAware(kv, () => source.fetchMetadata());
  if (!meta) return { ...result, rateLimited: true };
  result.metadata = await importFull(partialSnapshot(meta), store);

  const open = await rateLimitAware(kv, () => source.listOpenNodeIds());
  if (!open) return { ...result, rateLimited: true };
  const db = getDb();
  const cachedIssues = await db
    .select({ nodeId: issues.ghNodeId })
    .from(issues)
    .where(
      and(
        eq(issues.state, "open"),
        eq(issues.deleted, false),
        isNotNull(issues.ghNodeId),
      ),
    );
  const openOnGitHub = new Set(open.issues);
  const stale = cachedIssues
    .map((r) => r.nodeId!)
    .filter((id) => !openOnGitHub.has(id));
  // An empty list next to a cache full of open issues is a token or config
  // problem, not a repo with nothing open: re-fetching everything one by one
  // would burn the budget for nothing.
  const suspicious = openOnGitHub.size === 0 && stale.length > 0;
  if (stale.length && !suspicious) {
    const fetched = await rateLimitAware(kv, () => source.fetchNodes(stale));
    if (!fetched) return { ...result, rateLimited: true };
    result.refetched = stale.length;
    const gone: { nodeId: string; reason: "deleted" | "transferred" }[] = [];
    const closedIssues: FullSnapshot["issues"] = [];
    const repo = source.repoName.toLowerCase();
    for (const id of stale) {
      const node = fetched.get(id) ?? null;
      if (!node) gone.push({ nodeId: id, reason: "deleted" });
      else if (node.repo.toLowerCase() !== repo)
        gone.push({ nodeId: id, reason: "transferred" });
      else closedIssues.push(node.issue);
    }
    if (closedIssues.length)
      await importFull(partialSnapshot({ issues: closedIssues }), store);
    for (const reason of ["deleted", "transferred"] as const) {
      const ids = gone.filter((g) => g.reason === reason).map((g) => g.nodeId);
      const n = await markDeleted(ids, reason);
      if (reason === "deleted") result.deleted = n;
      else result.transferred = n;
    }
  } else if (suspicious) {
    console.warn(
      `reconcile: GitHub lists no open issues but ${stale.length} are cached open; skipping the deletion check`,
    );
  }

  if (source.fetchSubSummaries) {
    const done = await rateLimitAware(kv, () => refreshSubSummaries(source.fetchSubSummaries!.bind(source)));
    if (done === null) return { ...result, rateLimited: true };
  }

  result.agedOut = await ageOut(opts.closedCutoff);
  return result;
}

/**
 * Re-read the sub-issue counts of every cached open issue and of every cached
 * parent: a child added to or removed from a parent, or closed while Deska was
 * closed, doesn't show up in the poll. Writes only counts that changed.
 */
async function refreshSubSummaries(fetch: NonNullable<ReconcileSource["fetchSubSummaries"]>): Promise<number> {
  const db = getDb();
  const parents = db.select({ id: issues.parentIssueId }).from(issues).where(and(eq(issues.deleted, false), isNotNull(issues.parentIssueId)));
  const rows = await db
    .select({ id: issues.id, nodeId: issues.ghNodeId, total: issues.subTotal, completed: issues.subCompleted })
    .from(issues)
    .where(and(eq(issues.deleted, false), isNotNull(issues.ghNodeId), or(eq(issues.state, "open"), sql`${issues.id} IN (${parents})`)));
  let written = 0;
  for (const batch of chunk(rows, 100)) {
    const found = await fetch(batch.map((r) => r.nodeId!));
    const stale = batch.filter((r) => {
      const f = found.get(r.nodeId!);
      return f && (f.subTotal !== r.total || f.subCompleted !== r.completed);
    });
    if (!stale.length) continue;
    written += await writeTx(
      db,
      async (tx) => {
        for (const r of stale) {
          const f = found.get(r.nodeId!)!;
          await tx
            .update(issues)
            .set({ subTotal: f.subTotal, subCompleted: f.subCompleted, subSummaryAt: f.subTotal == null ? null : new Date() })
            .where(eq(issues.id, r.id));
        }
        return stale.length;
      },
      (n) => n > 0,
    );
  }
  return written;
}

/** Split a list so an IN list stays under Postgres' bind-parameter limit. */
function* chunk<T>(rows: T[], size = 5_000): Generator<T[]> {
  for (let i = 0; i < rows.length; i += size) yield rows.slice(i, i + size);
}

/** Mark these issue node IDs deleted (only rows not deleted yet). */
async function markDeleted(
  nodeIds: string[],
  reason: "deleted" | "transferred",
): Promise<number> {
  if (!nodeIds.length) return 0;
  const db = getDb();
  let total = 0;
  for (const batch of chunk(nodeIds)) {
    total += await writeTx(
      db,
      async (tx) => {
        const a = await tx
          .update(issues)
          .set({ deleted: true, deletedReason: reason })
          .where(
            and(inArray(issues.ghNodeId, batch), eq(issues.deleted, false)),
          )
          .returning({ id: issues.id });
        return a.length;
      },
      (n) => n > 0,
    );
  }
  return total;
}

/**
 * Issues closed before `cutoff` leave the read model, except
 * ones a task links, parents of a cached open issue, and issues fetched by
 * number because the user asked for them (`origin = "lookup"`: the age-out
 * bounds the import window, not what was looked up on purpose). Rows are kept
 * (with deleted_reason "aged-out"), so a link or the detail panel still
 * resolves them, and a later poll that sees them change brings them back.
 */
async function ageOut(cutoff: string): Promise<number> {
  const db = getDb();
  const before = new Date(cutoff);
  const linked = db.select({ id: taskLinks.targetNodeId }).from(taskLinks);
  const openParents = db
    .select({ id: issues.parentIssueId })
    .from(issues)
    .where(
      and(
        eq(issues.state, "open"),
        eq(issues.deleted, false),
        isNotNull(issues.parentIssueId),
      ),
    );
  // Select first, so a run with nothing to do sends no UPDATE.
  const issueIds = await db
    .select({ id: issues.id })
    .from(issues)
    .where(
      and(
        eq(issues.deleted, false),
        eq(issues.origin, "github"),
        eq(issues.state, "closed"),
        lt(issues.closedAt, before),
        or(
          sql`${issues.ghNodeId} IS NULL`,
          notInArray(issues.ghNodeId, linked),
        ),
        sql`${issues.id} NOT IN (${openParents})`,
      ),
    );
  if (!issueIds.length) return 0;
  return writeTx(
    db,
    async (tx) => {
      let n = 0;
      for (const batch of chunk(issueIds)) {
        n += (
          await tx
            .update(issues)
            .set({ deleted: true, deletedReason: "aged-out" })
            .where(
              and(
                inArray(
                  issues.id,
                  batch.map((r) => r.id),
                ),
                eq(issues.deleted, false),
              ),
            )
            .returning({ id: issues.id })
        ).length;
      }
      return n;
    },
    (n) => n > 0,
  );
}
