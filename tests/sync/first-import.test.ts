// The first import's seams that need no database: which cursor it leaves behind.
import { describe, expect, it } from "vitest";
import { runFirstImport } from "@/lib/sync/first-import";
import { MapKv } from "@/lib/sync/poll";
import { MemoryStore } from "@/lib/sync/store-memory";
import { fakeGitHub } from "./fake-github";

describe("the cursor the first import leaves", () => {
  const SERVER = "2026-10-20T12:00:00.000Z";
  async function importAt(local: string) {
    const kv = new MapKv();
    const source = fakeGitHub().importSource();
    await runFirstImport({ ...source, issuesPage: async (...args) => ({ ...(await source.issuesPage(...args)), serverTime: SERVER }) }, new MemoryStore(), kv, { now: () => new Date(local) });
    return kv.get("issues.since");
  }

  it("goes by GitHub's clock when this Mac's runs ahead, so no change falls between the two", async () => {
    expect(await importAt("2026-10-21T12:00:00.000Z")).toBe("2026-10-20T11:50:00.000Z");
  });

  it("stays at the import's own start when that is earlier", async () => {
    expect(await importAt("2026-10-20T11:00:00.000Z")).toBe("2026-10-20T10:50:00.000Z");
  });
});
