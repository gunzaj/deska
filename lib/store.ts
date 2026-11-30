import { dbDir } from "@/db";
import { buildAllowsWrites } from "./config";
import { ReadModel } from "./sync/read-model";
import { readGeneration } from "./sync/generation";
import { readMapping } from "./settings";
import { readSnapshot } from "./sync/store-postgres";

/**
 * How often an instance asks Postgres whether the cache changed: one cheap
 * read of `sync.generation` (S5). The old blind 30 s TTL re-read the whole
 * cache (~14 queries, every issue) whether anything had changed or not.
 */
export const GENERATION_CHECK_MS = 5_000;

type Cached = { store: ReadModel; generation: string; checkedAt: number };
/**
 * On globalThis, like the other singletons: Next loads a server module into
 * more than one bundle, and the routes' copy must be the one the sync service
 * and the outbox invalidate. A module-level variable here meant
 * `invalidateReadCache()` from another copy cleared nothing.
 */
const READ_CACHE = Symbol.for("deska.readCache");
type ReadCache = {
  cached: Cached | null;
  /** One check/hydration at a time: concurrent requests share it. */
  inflight: Promise<Cached> | null;
  /**
   * Bumped by invalidateReadCache, so a hydration that started before an
   * invalidation cannot store its result afterwards.
   */
  epoch: number;
};
const rc: ReadCache = ((globalThis as unknown as Record<symbol, ReadCache | undefined>)[READ_CACHE] ??= { cached: null, inflight: null, epoch: 0 });

async function hydrate(): Promise<ReadModel> {
  return ReadModel.fromSnapshot(await readSnapshot());
}

/** Reuse the hydrated store while the generation is unchanged, else re-read. */
async function check(): Promise<Cached> {
  const mine = rc.epoch;
  // Read the generation before the snapshot: a sync landing in between makes
  // the stored generation older than the data, which only costs one extra
  // hydration later, never stale data under a new generation.
  const generation = await readGeneration();
  if (rc.cached && rc.cached.generation === generation && mine === rc.epoch) {
    rc.cached.checkedAt = Date.now();
    return rc.cached;
  }
  const next: Cached = { store: await hydrate(), generation, checkedAt: Date.now() };
  if (mine === rc.epoch) rc.cached = next;
  return next;
}

/**
 * The store pages read, with the sync generation it was built from (the data
 * APIs put it in their ETag).
 *
 * The Postgres cache the sync loop writes is what pages read (the desktop app's
 * embedded database, SPEC §2.1). The fixture-backed demo
 * store is only ever returned when explicitly opted into — previously a cold
 * or empty sync store silently served synthetic issues to real users.
 */
export async function getStoreWithGeneration(): Promise<{ store: ReadModel; generation: string }> {
  const served = await readModel();
  // The confirmed field mapping (§4.1) travels with the model: Status,
  // Priority, Sprint and the dimensions resolve by the stored field IDs.
  served.store.mapping = await readMapping();
  return served;
}

async function readModel(): Promise<{ store: ReadModel; generation: string }> {
  if (dbDir()) {
    if (rc.cached && Date.now() - rc.cached.checkedAt < GENERATION_CHECK_MS) return rc.cached;
    if (!rc.inflight) {
      const p: Promise<Cached> = check().finally(() => {
        // A failed read is not cached: the next request tries again.
        if (rc.inflight === p) rc.inflight = null;
      });
      rc.inflight = p;
    }
    return rc.inflight;
  }
  if (demoEnabled()) {
    if (buildAllowsWrites()) {
      // Fixture node IDs are not real issues. Writing them through the outbox
      // would push mutations against arbitrary GitHub IDs, so refuse outright.
      throw new Error(
        "Refusing to serve fixtures with DESKA_WRITES=on: demo data is not writable. " +
          "Configure DESKA_DB_DIR for a writable deployment.",
      );
    }
    const { getDemoStore } = await import("./demo/store");
    return { store: await getDemoStore(), generation: await readGeneration() };
  }
  throw new Error(
    "No data source configured: set DESKA_DB_DIR, or DEMO=1 to run on fixtures. " +
      "Refusing to render fabricated issues.",
  );
}

export async function getStore(): Promise<ReadModel> {
  return (await getStoreWithGeneration()).store;
}

/**
 * Fixtures are for local dev and tests only. Previously the fallback triggered
 * automatically whenever the sync store was empty, so a cold production start
 * showed real users invented issues. Now it needs an explicit opt-in, or the
 * absence of a database outside production.
 */
export function demoEnabled(): boolean {
  if (process.env.DEMO === "1") return true;
  return !dbDir() && process.env.NODE_ENV !== "production";
}

/** Drop the hydrated snapshot (used by tests and after a manual sync). */
export function invalidateReadCache(): void {
  rc.cached = null;
  rc.inflight = null;
  rc.epoch++;
}