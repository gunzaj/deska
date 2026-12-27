// SPEC §4.12 "Updates": what happens between Update Now and the new version. The
// macOS tools are stood in for; the files, the checks and the swap script are
// real, and all of them live in a throwaway folder. Paths outside it are only
// ever given to `isStaging`, which removes nothing.
// The whole way on a real Mac is in tests/electron/update.spec.ts.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_UPDATE_STATE } from "../../desktop/update";
import {
  APP_ID, UpdateError, bundleOf, clearStaging, installBlocker, installFailure, isStaging, makeStaging, saveVerified, stageUpdate, swapCommand, swapOutcome, trustedDownload,
  type Run, type StageOptions,
} from "../../desktop/update-install";

let dir: string;
let bundle: string;
const IMAGE = Buffer.from("the new Deska, packed");
const asset = { url: "https://github.com/x", size: IMAGE.length, sha256: createHash("sha256").update(IMAGE).digest("hex") };
async function* bytes(...parts: Uint8Array[]) {
  yield* parts;
}
const makeApp = (at: string, version: string) => {
  mkdirSync(path.join(at, "Contents"), { recursive: true });
  writeFileSync(path.join(at, "Contents", "version"), version);
};
const versionOf = (at: string) => readFileSync(path.join(at, "Contents", "version"), "utf8");

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "deska-update-test-"));
  bundle = path.join(dir, "Deska.app");
  makeApp(bundle, "old");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("whether this copy can replace itself", () => {
  const ok = { platform: "darwin", packaged: true, bundle: "/Applications/Deska.app", writable: () => true };
  it("a packaged app in a folder the user can change", () => {
    expect(bundleOf("/Applications/Deska.app/Contents/MacOS/Deska")).toBe("/Applications/Deska.app");
    expect(bundleOf("/usr/bin/electron")).toBeNull();
    expect(installBlocker(ok)).toBeNull();
  });
  it("not from a disk image or a translocated copy, without the right to, or in development", () => {
    expect(installBlocker({ ...ok, bundle: "/Volumes/Deska/Deska.app" })).toContain("Applications folder");
    expect(installBlocker({ ...ok, bundle: "/private/var/folders/x/AppTranslocation/1/d/Deska.app" })).toContain("Applications folder");
    expect(installBlocker({ ...ok, writable: (p) => p !== "/Applications" })).toContain("Your account can't change");
    expect(installBlocker({ ...ok, packaged: false })).not.toBeNull();
    expect(installBlocker({ ...ok, platform: "linux" })).not.toBeNull();
    expect(installBlocker({ ...ok, bundle: null })).not.toBeNull();
  });
});

describe("the download", () => {
  it("only GitHub, over https", () => {
    expect(trustedDownload("https://github.com/a/b")).toBe(true);
    expect(trustedDownload("https://release-assets.githubusercontent.com/x?sig=1")).toBe(true);
    for (const bad of ["http://github.com/a", "https://github.com.example.com/a", "https://evilgithubusercontent.com/a", "file:///tmp/x", "nonsense"]) expect(trustedDownload(bad), bad).toBe(false);
  });
  it("is kept when size and checksum match, and reports how far it is", async () => {
    const file = path.join(dir, "a.dmg");
    const parts: number[] = [];
    await saveVerified(bytes(IMAGE.subarray(0, 5), IMAGE.subarray(5)), file, asset, (p) => parts.push(p));
    expect(readFileSync(file).equals(IMAGE)).toBe(true);
    expect(parts).toEqual([5 / IMAGE.length, 1]);
  });
  it("cut short, too long or changed is refused", async () => {
    const changed = Buffer.from(IMAGE);
    changed[0] = 0;
    for (const [i, bad] of [IMAGE.subarray(1), Buffer.concat([IMAGE, IMAGE]), changed].entries())
      await expect(saveVerified(bytes(bad), path.join(dir, `${i}.dmg`), asset, () => {})).rejects.toThrow(UpdateError);
  });
});

/** hdiutil, ditto, PlistBuddy and codesign, as far as this needs them. */
function tools(over: { id?: string; version?: string; needs?: string; badSeal?: boolean; dittoFails?: boolean } = {}) {
  const calls: string[] = [];
  const run: Run = vi.fn(async (cmd, args) => {
    const name = path.basename(cmd);
    calls.push(name === "hdiutil" ? `${name} ${args[0]}` : name);
    if (name === "hdiutil" && args[0] === "attach") makeApp(path.join(args.at(-1)!, "Deska.app"), "new");
    if (name === "ditto") {
      if (over.dittoFails) throw new Error("ditto: No such file");
      cpSync(args[0]!, args[1]!, { recursive: true });
    }
    if (name === "PlistBuddy") {
      const key = args[1]!.replace("Print :", "");
      const values: Record<string, string> = { CFBundleIdentifier: over.id ?? APP_ID, CFBundleShortVersionString: over.version ?? "1.6.3", LSMinimumSystemVersion: over.needs ?? "12.0" };
      return `${values[key]}\n`;
    }
    if (name === "codesign" && over.badSeal) throw new Error("a sealed resource is missing or invalid");
    return "";
  });
  return { run, calls };
}

describe("staging", () => {
  const stage = (run: Run, over: Partial<StageOptions> = {}) => {
    const staging = makeStaging(bundle);
    return { staging, done: stageUpdate({ bundle, staging, version: "1.6.3", asset, system: "15.1", bytes: async () => bytes(IMAGE), run, onProgress: () => {}, freeBytes: async () => 1e12, ...over }) };
  };

  it("unpacks and checks the new app beside the installed one, which stays as it is", async () => {
    const { run, calls } = tools();
    const { staging, done } = stage(run);
    const next = await done;
    expect(versionOf(next)).toBe("new");
    expect(path.dirname(staging)).toBe(path.dirname(bundle));
    expect(calls).toEqual(["hdiutil attach", "ditto", "hdiutil detach", "PlistBuddy", "PlistBuddy", "PlistBuddy", "codesign"]);
    expect(existsSync(path.join(staging, "Deska.dmg"))).toBe(false);
    expect(versionOf(bundle)).toBe("old");
  });
  it("another app, another version, a broken seal or a too old macOS is refused", async () => {
    await expect(stage(tools({ id: "com.example.other" }).run).done).rejects.toThrow("isn't the version of Deska");
    await expect(stage(tools({ version: "1.6.2" }).run).done).rejects.toThrow("isn't the version of Deska");
    await expect(stage(tools({ badSeal: true }).run).done).rejects.toThrow("sealed resource");
    await expect(stage(tools({ needs: "16.0" }).run).done).rejects.toThrow("needs macOS 16.0 or later. This Mac has 15.1.");
    expect(versionOf(bundle)).toBe("old");
  });
  it("a wrong download is never opened, and a failed copy still closes the image", async () => {
    const wrong = tools();
    await expect(stage(wrong.run, { bytes: async () => bytes(Buffer.from("something else")) }).done).rejects.toThrow("didn't match");
    expect(wrong.calls).toEqual([]);
    const broken = tools({ dittoFails: true });
    await expect(stage(broken.run).done).rejects.toThrow("ditto");
    expect(broken.calls.at(-1)).toBe("hdiutil detach");
  });
  it("too little disk space is said before anything is downloaded", async () => {
    const get = vi.fn(async () => bytes(IMAGE));
    await expect(stage(tools().run, { bytes: get, freeBytes: async () => 10 }).done).rejects.toThrow("enough free disk space");
    expect(get).not.toHaveBeenCalled();
  });
  it("only a folder it made beside this app counts as a staging folder", () => {
    const other = path.join(dir, "Documents");
    mkdirSync(path.join(other, ".Deska-update-abc123"), { recursive: true });
    const link = path.join(dir, ".Deska-update-link00");
    symlinkSync(other, link);
    const staging = makeStaging(bundle);
    expect(isStaging(staging, bundle)).toBe(true);
    // Asked only: nothing here is handed to the function that removes.
    for (const no of ["", "/", "/Applications", dir, bundle, other, path.join(other, ".Deska-update-abc123"), link, `${staging}/..`, `${staging}/x`]) expect(isStaging(no, bundle), no).toBe(false);
  });
  it("clearing up removes that folder, and leaves a folder with another name", async () => {
    const { run } = tools();
    const staging = makeStaging(bundle);
    const mine = path.join(dir, "Documents");
    mkdirSync(mine);
    const remove = vi.fn(async (d: string) => rmSync(d, { recursive: true, force: true }));
    await clearStaging(mine, bundle, run, remove);
    expect(remove).not.toHaveBeenCalled();
    await clearStaging(staging, bundle, run, remove);
    expect(remove.mock.calls).toEqual([[staging]]);
    expect(readdirSync(dir).sort()).toEqual(["Deska.app", "Documents"]);
  });
  it("failures are told in words, never as a raw error", () => {
    expect(installFailure(new UpdateError("Said so."))).toBe("Said so.");
    expect(installFailure(Object.assign(new Error("ENOSPC: x"), { code: "ENOSPC" }))).toContain("disk is full");
    expect(installFailure(new Error("Command failed: /usr/bin/ditto /x"))).not.toContain("ditto");
  });
});

describe("the swap", () => {
  /** The pid of a process that has ended. */
  const gone = () => spawnSync("/bin/sh", ["-c", "exit 0"]).pid;
  const setUp = () => {
    const staging = makeStaging(bundle);
    const next = path.join(staging, "Deska.app");
    makeApp(next, "new");
    const opened = path.join(dir, "opened");
    const opener = path.join(dir, "open.sh");
    writeFileSync(opener, `#!/bin/sh\necho "$1" >> "${opened}"\n`, { mode: 0o755 });
    return { staging, next, opened, opener };
  };
  const state = (staging: string) => ({ ...EMPTY_UPDATE_STATE, staging, installing: "1.6.3" });

  it("puts the new app in place, keeps the old one aside and opens the app", () => {
    const { staging, next, opened, opener } = setUp();
    const { cmd, args } = swapCommand({ pid: gone(), bundle, staging, next, opener });
    expect(spawnSync(cmd, args).status).toBe(0);
    expect(versionOf(bundle)).toBe("new");
    expect(versionOf(path.join(staging, "Replaced.app"))).toBe("old");
    expect(readFileSync(opened, "utf8").trim()).toBe(bundle);
    expect(swapOutcome(state(staging), "1.6.2")).toBe("installed");
  });
  it("waits until Deska has quit", async () => {
    const { staging, next, opener } = setUp();
    const deska = spawn("/bin/sh", ["-c", "sleep 1"]);
    const { cmd, args } = swapCommand({ pid: deska.pid!, bundle, staging, next, opener });
    const swap = spawn(cmd, args);
    const ended = new Promise((r) => swap.on("exit", r));
    await new Promise((r) => setTimeout(r, 400));
    expect(versionOf(bundle)).toBe("old");
    await ended;
    expect(versionOf(bundle)).toBe("new");
  });
  it("puts the old app back, and opens it, when the new one can't be moved in", () => {
    const { staging, next, opened, opener } = setUp();
    // An `mv` that refuses the new app only: the old one was already moved aside.
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "mv"), `#!/bin/sh\n[ "$1" = "${next}" ] && exit 1\nexec /bin/mv "$@"\n`, { mode: 0o755 });
    const { cmd, args } = swapCommand({ pid: gone(), bundle, staging, next, opener });
    spawnSync(cmd, args, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    expect(versionOf(bundle)).toBe("old");
    expect(readFileSync(opened, "utf8").trim()).toBe(bundle);
    expect(swapOutcome(state(staging), "1.6.2")).toBe("failed");
  });
  it("touches nothing when the staged app is missing", () => {
    const { staging, next, opened, opener } = setUp();
    renameSync(next, path.join(dir, "elsewhere"));
    const { cmd, args } = swapCommand({ pid: gone(), bundle, staging, next, opener });
    spawnSync(cmd, args);
    expect(versionOf(bundle)).toBe("old");
    expect(existsSync(opened)).toBe(true);
    expect(swapOutcome(state(staging), "1.6.2")).toBe("failed");
  });
  it("the outcome: none without an update, the running version counts, no answer is a failure", () => {
    expect(swapOutcome(EMPTY_UPDATE_STATE, "1.6.2")).toBeNull();
    expect(swapOutcome(state("/nowhere"), "1.6.3")).toBe("installed");
    expect(swapOutcome(state("/nowhere"), "1.6.2")).toBe("failed");
  });
});
