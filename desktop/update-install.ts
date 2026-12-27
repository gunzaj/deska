// Update Now (DESIGN-PASS-2 §11, Stage A+; SPEC §4.12 "Updates"): download the
// release's .dmg, check it, stage the new app beside the running one, and swap
// the two once Deska has quit. Until the swap the installed app is untouched,
// and a swap that fails puts it back. No Developer ID is involved: the check
// is GitHub's own checksum of the file plus the app's identity, version and seal.
// Main hands in how to run a command and where the bytes come from.
import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { open, rm, statfs } from "node:fs/promises";
import path from "node:path";
import { compareVersions, type ReleaseAsset, type UpdateState } from "./update";

export const APP_ID = "app.deska.desktop";
const STAGING_PREFIX = ".Deska-update-";
/** The image, the app unpacked from it, and room to spare, as a multiple of the image. */
const SPACE_FACTOR = 5;

/** A failure with words for the user. Anything else is reported in general terms. */
export class UpdateError extends Error {}

export type Run = (cmd: string, args: string[]) => Promise<string>;

/** `/Applications/Deska.app` for the executable inside it, or null when there is no bundle around it. */
export function bundleOf(exe: string): string | null {
  const m = /^(\/.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe);
  return m ? m[1]! : null;
}

/** Why this copy of Deska cannot replace itself, in words for the sheet; null when it can. */
export function installBlocker(opts: { platform: string; packaged: boolean; bundle: string | null; writable?: (p: string) => boolean }): string | null {
  if (opts.platform !== "darwin" || !opts.packaged || !opts.bundle) return "This copy of Deska can't update itself.";
  if (opts.bundle.startsWith("/Volumes/") || opts.bundle.includes("/AppTranslocation/")) return "Move Deska to the Applications folder to let it update itself.";
  const writable = opts.writable ?? canWrite;
  // Moving a folder needs the right to change it and the folder it is in.
  if (!writable(path.dirname(opts.bundle)) || !writable(opts.bundle)) return "Your account can't change the folder Deska is in, so Deska can't update itself.";
  return null;
}
function canWrite(p: string): boolean {
  try {
    accessSync(p, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** A new, private folder beside the app: on the same disk, so the swap is two renames. */
export function makeStaging(bundle: string): string {
  return mkdtempSync(path.join(path.dirname(bundle), STAGING_PREFIX));
}

/** Only a folder `makeStaging` could have made for this app: nothing else is ever removed. */
export function isStaging(dir: string, bundle: string): boolean {
  if (path.dirname(dir) !== path.dirname(bundle) || !/^\.Deska-update-[A-Za-z0-9]{6}$/.test(path.basename(dir))) return false;
  try {
    return lstatSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Removes what an update left behind: the image (put away first if it is still open), the staged or the replaced app. */
export async function clearStaging(dir: string, bundle: string, run: Run, remove: (dir: string) => Promise<void>): Promise<void> {
  if (!isStaging(dir, bundle)) return;
  await run("/usr/bin/hdiutil", ["detach", path.join(dir, "image"), "-force"]).catch(() => undefined);
  await remove(dir);
}

/** Only GitHub, over https, wherever the download was redirected to. */
export function trustedDownload(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "github.com" || u.hostname.endsWith(".githubusercontent.com"));
  } catch {
    return false;
  }
}

/** Writes the bytes to `file` and checks them against the size and the checksum GitHub gives for the release. */
export async function saveVerified(bytes: AsyncIterable<Uint8Array>, file: string, asset: ReleaseAsset, onProgress: (part: number) => void): Promise<void> {
  const wrong = () => new UpdateError("The download didn't match the release on GitHub, so it was thrown away. Try again.");
  const hash = createHash("sha256");
  let got = 0;
  const out = await open(file, "wx", 0o600);
  try {
    for await (const chunk of bytes) {
      got += chunk.byteLength;
      if (got > asset.size) throw wrong();
      hash.update(chunk);
      await out.writeFile(chunk);
      onProgress(got / asset.size);
    }
  } finally {
    await out.close();
  }
  if (got !== asset.size || hash.digest("hex") !== asset.sha256) throw wrong();
}

export type StageOptions = {
  bundle: string;
  staging: string;
  version: string;
  asset: ReleaseAsset;
  /** This Mac's system version, against the one the new app needs. */
  system: string;
  bytes: () => Promise<AsyncIterable<Uint8Array>>;
  run: Run;
  onProgress: (part: number) => void;
  freeBytes?: (dir: string) => Promise<number>;
};

const diskFree = async (dir: string) => {
  const s = await statfs(dir);
  return s.bavail * s.bsize;
};

/** Download, check, unpack, check again. Resolves with the new app, ready to swap in; the installed one has not been touched. */
export async function stageUpdate(o: StageOptions): Promise<string> {
  if ((await (o.freeBytes ?? diskFree)(o.staging)) < o.asset.size * SPACE_FACTOR) {
    throw new UpdateError(`There isn't enough free disk space. Deska needs about ${Math.ceil((o.asset.size * SPACE_FACTOR) / 1e9)} GB while it updates.`);
  }
  const image = path.join(o.staging, "Deska.dmg");
  const mount = path.join(o.staging, "image");
  const next = path.join(o.staging, "Deska.app");
  await saveVerified(await o.bytes(), image, o.asset, o.onProgress);

  mkdirSync(mount);
  await o.run("/usr/bin/hdiutil", ["attach", image, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount]);
  try {
    await o.run("/usr/bin/ditto", [path.join(mount, "Deska.app"), next]);
  } finally {
    await o.run("/usr/bin/hdiutil", ["detach", mount, "-force"]).catch(() => undefined);
  }
  await rm(image, { force: true });

  const plist = path.join(next, "Contents", "Info.plist");
  const read = async (key: string) => (await o.run("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, plist])).trim();
  if ((await read("CFBundleIdentifier")) !== APP_ID || (await read("CFBundleShortVersionString")) !== o.version) {
    throw new UpdateError("The download isn't the version of Deska it should be, so it was thrown away.");
  }
  const needs = await read("LSMinimumSystemVersion").catch(() => "");
  if (compareVersions(needs, o.system) > 0) throw new UpdateError(`Deska ${o.version} needs macOS ${needs} or later. This Mac has ${o.system}.`);
  // The seal covers every file in the app: a copy that was cut short or changed fails here.
  await o.run("/usr/bin/codesign", ["--verify", "--strict", next]);
  return next;
}

/**
 * Runs after Deska has quit, as its own process. Arguments: Deska's pid, the
 * installed app, the staged app, where the replaced app goes, the result file,
 * and what opens an app (empty: open nothing). Whatever happens, an app is left
 * in place and opened: the new one, or the one that was there.
 */
export const SWAP_SCRIPT = `
pid=$1 app=$2 next=$3 old=$4 result=$5 opener=$6
tries=0
while kill -0 "$pid" 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -gt 300 ]; then echo running > "$result"; exit 1; fi
  sleep 0.2
done
outcome=failed
if [ -d "$next" ] && [ ! -e "$old" ] && mv "$app" "$old"; then
  if [ ! -e "$app" ] && mv "$next" "$app"; then outcome=installed; else mv "$old" "$app"; fi
fi
echo "$outcome" > "$result"
if [ -n "$opener" ]; then "$opener" "$app"; fi
`;

export function swapCommand(o: { pid: number; bundle: string; staging: string; next: string; opener: string }): { cmd: string; args: string[] } {
  return { cmd: "/bin/sh", args: ["-c", SWAP_SCRIPT, "deska-update", String(o.pid), o.bundle, o.next, path.join(o.staging, "Replaced.app"), path.join(o.staging, "result"), o.opener] };
}

/** What became of the update the last run of Deska started: null when it started none. */
export function swapOutcome(state: UpdateState, current: string): "installed" | "failed" | null {
  if (!state.installing) return null;
  if (state.installing === current) return "installed";
  try {
    return readFileSync(path.join(state.staging, "result"), "utf8").trim() === "installed" ? "installed" : "failed";
  } catch {
    return "failed";
  }
}

/** A failure in words, never a raw error. */
export function installFailure(err: unknown): string {
  if (err instanceof UpdateError) return err.message;
  if ((err as NodeJS.ErrnoException | null)?.code === "ENOSPC") return "The disk is full. Free some space, then try again.";
  return "Something went wrong while Deska was preparing the update. Try again, or download it from the release page.";
}
