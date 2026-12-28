// S1: the "Sync Now" throttle and lock; no cron entry on /api/sync-now.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/session", () => ({ getViewerLogin: async () => "alice" }));
import type { CycleSource } from "@/lib/sync/cycle";
import { getSyncKv } from "@/lib/sync/runtime";
import { MemoryStore } from "@/lib/sync/store-memory";
import { attemptedWithin, syncNowMinIntervalMs, triggerSync, triggerSyncResolved } from "@/lib/sync/trigger";
import { withSyncLock } from "@/lib/sync/lock";
import { MapKv } from "@/lib/sync/poll";

function fakeSource() {
  return {
    checkChanges: vi.fn(async () => ({ kind: "not-modified" as const })),
    scanProjectItems: vi.fn(async () => ({ items: [], nextCursor: null, total: 0 })),
  } satisfies CycleSource;
}

describe("triggerSync", () => {
  beforeEach(async () => {
    // After the initial import: polls only run from a cursor (S2).
    (await getSyncKv()).set("issues.since", "2026-10-01T00:00:00Z");
  });

  afterEach(async () => {
    (await getSyncKv()).set("sync.lastAttemptAt", "");
  });

  it("resolves the target and fields only while it holds the lock", async () => {
    // A project change twice in a row: resolve before the lock could read the
    // repository the previous holder had already replaced.
    let lockFreeDuringResolve: boolean | null = null;
    const outcome = await triggerSyncResolved(
      async () => {
        lockFreeDuringResolve = (await withSyncLock(async () => undefined)).ran;
        return { source: fakeSource(), store: new MemoryStore() };
      },
      { manual: false },
    );
    expect(lockFreeDuringResolve).toBe(false);
    expect(outcome.kind).toBe("ran");
  });

  it("idles without a project, and calls nothing", async () => {
    const resolve = vi.fn(async () => null);
    expect(await triggerSyncResolved(resolve, { manual: false })).toEqual({ kind: "idle", reason: "no-project" });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("Sync now twice within 5 s calls the source once", async () => {
    const source = fakeSource();
    const store = new MemoryStore();
    const first = await triggerSync(source, store, { manual: true });
    expect(first.kind).toBe("ran");
    const second = await triggerSync(source, store, { manual: true });
    expect(second).toMatchObject({ kind: "skipped", skipped: "too-soon" });
    expect(source.checkChanges).toHaveBeenCalledTimes(1);
  });

  it("forces the scans on Sync now only when the last scan is over a minute old", async () => {
    const source = fakeSource();
    const store = new MemoryStore();
    const kv = await getSyncKv();
    kv.set("project.lastScan", new Date(Date.now() - 10_000).toISOString());
    await triggerSync(source, store, { manual: true });
    expect(source.scanProjectItems).not.toHaveBeenCalled();

    kv.set("sync.lastAttemptAt", "");
    kv.set("project.lastScan", new Date(Date.now() - 61_000).toISOString());
    await triggerSync(source, store, { manual: true });
    expect(source.scanProjectItems).toHaveBeenCalledTimes(1);
  });

  it("a stopped cycle ends after the page it is on, and the next one resumes there", async () => {
    const kv = await getSyncKv();
    kv.set("project.lastScan", "");
    const stop = new AbortController();
    const cursors: (string | null)[] = [];
    const source = {
      ...fakeSource(),
      scanProjectItems: vi.fn(async (cursor: string | null) => {
        cursors.push(cursor);
        stop.abort();
        const next = Number(cursor ?? 0) + 1;
        return { items: [], nextCursor: next < 3 ? String(next) : null, total: 0 };
      }),
    };
    await expect(triggerSync(source, new MemoryStore(), { manual: false, signal: stop.signal })).rejects.toThrow("sync stopped");
    expect(cursors).toEqual([null]);
    expect((await triggerSync(source, new MemoryStore(), { manual: false })).kind).toBe("ran");
    expect(cursors).toEqual([null, "1", "2"]);
  });

  it("does not throttle the sync loop", async () => {
    const source = fakeSource();
    const store = new MemoryStore();
    await triggerSync(source, store, { manual: false });
    const again = await triggerSync(source, store, { manual: false });
    expect(again.kind).toBe("ran");
    expect(source.checkChanges).toHaveBeenCalledTimes(2);
  });

  it("skips while another cycle holds the lock, without calling GitHub", async () => {
    let release!: () => void;
    const slow = fakeSource();
    slow.checkChanges.mockImplementation(() => new Promise((r) => (release = () => r({ kind: "not-modified" }))));
    const store = new MemoryStore();
    const running = triggerSync(slow, store, { manual: false });
    await vi.waitFor(() => expect(slow.checkChanges).toHaveBeenCalled());
    const other = fakeSource();
    expect(await triggerSync(other, store, { manual: false })).toMatchObject({ kind: "skipped", skipped: "sync-in-progress" });
    expect(other.checkChanges).not.toHaveBeenCalled();
    release();
    expect((await running).kind).toBe("ran");
  });

  it("parses SYNC_NOW_MIN_INTERVAL_MS with a 5 s default (one local user, D5)", () => {
    expect(syncNowMinIntervalMs(undefined)).toBe(5_000);
    expect(syncNowMinIntervalMs("")).toBe(5_000);
    expect(syncNowMinIntervalMs("abc")).toBe(5_000);
    expect(syncNowMinIntervalMs("30000")).toBe(30_000);
  });

  it("attemptedWithin ignores a missing or corrupt timestamp", () => {
    const kv = new MapKv();
    expect(attemptedWithin(kv, 30_000)).toBe(false);
    kv.set("sync.lastAttemptAt", "garbage");
    expect(attemptedWithin(kv, 30_000)).toBe(false);
    kv.set("sync.lastAttemptAt", new Date(Date.now() - 5_000).toISOString());
    expect(attemptedWithin(kv, 30_000)).toBe(true);
    // Stored while the clock was ahead: not "just now" until it catches up.
    kv.set("sync.lastAttemptAt", new Date(Date.now() + 3600_000).toISOString());
    expect(attemptedWithin(kv, 30_000)).toBe(false);
  });
});

describe("/api/sync-now has no cron entry (SPEC §2.5)", () => {
  it("exports only the POST handler", async () => {
    const mod = await import("@/app/api/sync-now/route");
    expect(Object.keys(mod)).toEqual(["POST"]);
  });
});
