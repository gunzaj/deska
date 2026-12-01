// S2 against Postgres: sync:full seeds the cursors so the app can take over.
// Runs on an in-memory PGlite database (tests/setup/db.ts).
import { beforeAll, describe, expect, it } from "vitest";
import { resetTables } from "../setup/db";
import { getDb } from "@/db";
import { syncState } from "@/db/schema";
import { syncFull } from "@/lib/sync/initial";
import { PostgresStore } from "@/lib/sync/store-postgres";
import { fixtureSnapshot } from "../fixtures/github";

describe("sync:full --db (Postgres)", () => {
  beforeAll(async () => {
    await resetTables();
  });

  it("leaves issues.since and project.lastScan set, and is idempotent", async () => {
    const snapshot = fixtureSnapshot();
    const res = await syncFull(snapshot, new PostgresStore(), { waitMs: 0 });
    expect(res.ran).toBe(true);
    if (!res.ran) return;
    expect(res.value.first.inserted).toBeGreaterThan(0);
    expect(res.value.second).toMatchObject({ inserted: 0, updated: 0 });

    // Read the table, not the process cache: a seed run is a separate process.
    const rows = new Map((await getDb().select().from(syncState)).map((r) => [r.key, r.value]));
    const newest = snapshot.issues.map((i) => i.updatedAt).sort().at(-1);
    expect(rows.get("issues.since")).toBe(newest);
    expect(Date.parse(rows.get("project.lastScan") ?? "")).not.toBeNaN();
    expect(rows.has("prs.lastScan")).toBe(false);
    expect(Date.parse(rows.get("sync.lastSync") ?? "")).not.toBeNaN();
  });
});
