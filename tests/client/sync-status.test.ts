import { describe, expect, it } from "vitest";
import { withStatus, type SyncState } from "@/components/app/use-sync-status";

const status = { lastSync: "2030-01-10T09:00:00.000Z", rateLimited: false, rateLimitedUntil: null, needsInitialImport: false, lastAttemptAt: "2030-01-10T09:00:00.000Z", lastError: null, consecutiveFailures: 0 };
const failed: SyncState = { ...status, busy: false, error: "Sync request failed — check your connection.", notice: null };

describe("sync chip status", () => {
  it("a sync that worked since clears the error of a failed Sync Now", () => {
    expect(withStatus(failed, { ...status, lastSync: "2030-01-10T09:02:00.000Z", lastAttemptAt: "2030-01-10T09:02:00.000Z" }).error).toBeNull();
  });

  it("the error stays while nothing has synced since, also when another attempt failed", () => {
    expect(withStatus(failed, status)).toBe(failed);
    expect(withStatus(failed, { ...status, lastAttemptAt: "2030-01-10T09:02:00.000Z", consecutiveFailures: 1 }).error).toBe(failed.error);
  });
});
