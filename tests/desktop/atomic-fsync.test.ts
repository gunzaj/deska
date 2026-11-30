// writeAtomic must survive a power cut: the temp file is fsynced before the
// rename, and the directory after it. A plain write() only reaches the page
// cache, so a crash could leave an empty prefs or token file behind.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const synced = vi.hoisted(() => [] as number[]);
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    fsyncSync: (fd: number) => {
      synced.push(fd);
      return actual.fsyncSync(fd);
    },
  };
});

const { writeAtomic } = await import("../../desktop/atomic");

let dir: string;
beforeEach(() => {
  synced.length = 0;
  dir = mkdtempSync(path.join(os.tmpdir(), "deska-fsync-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("writeAtomic durability", () => {
  it("fsyncs the new file and then its directory", () => {
    const f = path.join(dir, "token.bin");
    writeFileSync(f, "old");
    writeAtomic(f, Buffer.from("ciphertext"));
    expect(readFileSync(f, "utf8")).toBe("ciphertext");
    // Once for the temp file before the rename, once for the directory after it.
    expect(synced.length).toBe(2);
  });
});
