// A nearly full disk can take part of a write and report no error: one
// `writeSync` then leaves a cut-off file that looks like a good backup.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("node:fs", async (orig) => {
  const real = await orig<typeof import("node:fs")>();
  const writeSync = (fd: number, data: string) => real.writeSync(fd, data.slice(0, Math.ceil(data.length / 2)));
  return { ...real, writeSync, default: { ...real, writeSync } };
});

const { getDb } = await import("@/db");
const { readBackup, writeBackup } = await import("@/lib/backup/files");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "deska-short-"));
  process.env.DESKA_BACKUP_DIR = dir;
});
afterEach(() => {
  delete process.env.DESKA_BACKUP_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("a write the disk takes only in part", () => {
  it("is finished, so the backup can be read", async () => {
    await getDb().execute(sql`INSERT INTO tasks (creator_login, title) VALUES ('local', 'Keep me')`);
    const info = await writeBackup("daily");
    expect(readBackup(info!.name).tables.tasks!.map((r) => r.title)).toEqual(["Keep me"]);
  });
});
