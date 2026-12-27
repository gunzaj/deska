// Update Now on a real Mac (SPEC §4.12 "Updates"): a copy of the packaged app,
// in a throwaway folder, updates itself from a disk image made here, and the
// new one starts on the same data. GitHub's answer, the download and the
// buttons are handed in.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { expect, test } from "@playwright/test";
import { launch, mockGitHub, packagedApp, root, type MockGitHub } from "./harness";

const NEW = "99.0.0";
const plist = (app: string) => path.join(app, "Contents", "Info.plist");
const versionOf = (app: string) => execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", plist(app)], { encoding: "utf8" }).trim();
const leftovers = (dir: string) => readdirSync(dir).filter((f) => f.startsWith(".Deska-update-"));

test.describe("Update Now", () => {
  test.skip(process.platform !== "darwin" || !packagedApp(), "needs the packaged Mac app");
  test.describe.configure({ timeout: 420_000 });

  let dir: string;
  let github: MockGitHub;
  let installed: string;
  test.beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "deska-update-"));
    github = await mockGitHub();
    installed = path.join(dir, "apps", "Deska.app");
    mkdirSync(path.dirname(installed));
    execFileSync("ditto", [path.resolve(packagedApp()!, "../../.."), installed]);
  });
  test.afterEach(async () => {
    await github.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const release = (size: number, sha256: string) =>
    JSON.stringify({
      tag_name: `v${NEW}`, name: `Deska ${NEW}`, html_url: `https://github.com/gunzaj/deska/releases/tag/v${NEW}`, body: "", draft: false, prerelease: false,
      assets: [{ name: `Deska-${NEW}-universal.dmg`, size, digest: `sha256:${sha256}`, browser_download_url: `https://github.com/gunzaj/deska/releases/download/v${NEW}/Deska-${NEW}-universal.dmg` }],
    });
  const start = (env: Record<string, string>) => launch(path.join(dir, "profile"), github, { exe: path.join(installed, "Contents", "MacOS", "Deska"), env });

  test("downloads, checks, restarts into the new version and clears up after itself", async () => {
    const image = path.join(dir, "new.dmg");
    const source = path.join(dir, "image");
    const next = path.join(source, "Deska.app");
    mkdirSync(source);
    execFileSync("ditto", [installed, next]);
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :CFBundleShortVersionString ${NEW}`, plist(next)]);
    execFileSync("codesign", ["--force", "--sign", "-", "--options", "runtime", "--entitlements", path.join(root, "desktop", "assets", "entitlements.mac.plist"), next]);
    execFileSync("hdiutil", ["create", "-volname", "Deska", "-srcfolder", source, "-format", "UDRO", image]);
    const hash = createHash("sha256");
    await pipeline(createReadStream(image), hash);

    expect(versionOf(installed)).not.toBe(NEW);
    // Button 0 each time: Update Now, then Restart Now.
    const first = await start({ DESKA_TEST_RELEASE: release(statSync(image).size, hash.digest("hex")), DESKA_TEST_UPDATE_DMG: image, DESKA_TEST_UPDATE_ANSWER: "0" });
    const closed = first.app.waitForEvent("close", { timeout: 240_000 });
    await first.win.evaluate(() => void window.deska!.desktop.checkForUpdates!());
    await closed;
    expect(first.logs()).toContain(`Deska ${NEW} is ready to install`);
    await expect.poll(() => existsSync(plist(installed)) && versionOf(installed), { timeout: 30_000 }).toBe(NEW);
    execFileSync("codesign", ["--verify", "--strict", installed]);

    const second = await start({});
    try {
      await expect.poll(() => second.logs(), { timeout: 30_000 }).toContain("update: installed");
      await expect.poll(() => leftovers(path.dirname(installed)), { timeout: 30_000 }).toEqual([]);
    } finally {
      await second.app.close();
    }
  });

  test("a download that doesn't match the release changes nothing", async () => {
    const wrong = path.join(root, "package.json");
    const { app, win, logs } = await start({ DESKA_TEST_RELEASE: release(statSync(wrong).size, "0".repeat(64)), DESKA_TEST_UPDATE_DMG: wrong, DESKA_TEST_UPDATE_ANSWER: "0" });
    try {
      const old = versionOf(installed);
      await win.evaluate(() => void window.deska!.desktop.checkForUpdates!());
      await expect.poll(logs, { timeout: 30_000 }).toContain("Couldn't install the update");
      expect(versionOf(installed)).toBe(old);
      expect(leftovers(path.dirname(installed))).toEqual([]);
      expect(await win.evaluate(() => document.readyState)).toBe("complete");
    } finally {
      await app.close();
    }
  });
});
