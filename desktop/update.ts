// Check for Updates (DESIGN-PASS-2 §11; SPEC §4.12): Deska reads the latest
// release of its own repository, compares versions and offers to install it
// (desktop/update-install.ts) or, where it can't, a link to the release page.
// Nothing is downloaded until the user chooses Update Now, and with the
// automatic check off no request is made at all. Pure: main hands in how
// to fetch, the clock and what was stored, so every rule here can be tested.
import { RELEASES_URL } from "./about";

/** GitHub's "latest release" of this repository: never a draft, never a pre-release. */
export const LATEST_RELEASE_API = "https://api.github.com/repos/gunzaj/deska/releases/latest";
/** With the automatic check on: at most this often. */
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** A sheet is not a reader: the notes are cut here, and the release page has the rest. */
export const NOTES_MAX = 1200;

/** The release's .dmg: where it is, how big it is, and GitHub's checksum of it. */
export type ReleaseAsset = { url: string; size: number; sha256: string };
/** `asset` is null when the release has no .dmg Deska can check: then only the page is offered. */
export type Release = { version: string; name: string; notes: string; url: string; asset: ReleaseAsset | null };
export type UpdateAnswer =
  | { kind: "available"; current: string; release: Release }
  | { kind: "current"; current: string }
  | { kind: "error"; current: string; message: string };

/** `1.6.0`, `v1.6.0`, `1.6`: up to four numbers. Null for anything else. */
export function parseVersion(raw: unknown): number[] | null {
  if (typeof raw !== "string") return null;
  const m = /^v?(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?$/.exec(raw.trim());
  return m ? m.slice(1).map((p) => (p === undefined ? 0 : Number(p))) : null;
}

/** Positive when `a` is newer than `b`. A version that cannot be read is never newer. */
export function compareVersions(a: unknown, b: unknown): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

/** Markdown as plain lines for a native sheet: headings and bullets keep their words, links keep their text. */
export function plainNotes(markdown: string): string {
  const text = markdown
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*[-*+][ \t]+/gm, "• ")
    .replace(/(\*\*|__|`)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > NOTES_MAX ? `${text.slice(0, NOTES_MAX).trimEnd()}…` : text;
}

const ASSET_MAX_BYTES = 2_000_000_000;

/** The one .dmg this release should have, with a checksum, from this repository's downloads; null for anything else. */
function parseAsset(raw: unknown, version: string): ReleaseAsset | null {
  if (!Array.isArray(raw)) return null;
  const a = (raw as (Record<string, unknown> | null)[]).find((x) => x?.name === `Deska-${version}-universal.dmg`);
  const sha256 = typeof a?.digest === "string" ? /^sha256:([0-9a-f]{64})$/.exec(a.digest)?.[1] : undefined;
  if (!a || !sha256 || typeof a.size !== "number" || !Number.isInteger(a.size) || a.size <= 0 || a.size > ASSET_MAX_BYTES) return null;
  if (typeof a.browser_download_url !== "string" || !a.browser_download_url.startsWith(`${RELEASES_URL}/download/`) || a.browser_download_url.length > 300) return null;
  return { url: a.browser_download_url, size: a.size, sha256 };
}

/** What GitHub answered, checked. The link is only ever a page under this repository's releases. */
export function parseRelease(raw: unknown): Release | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.draft === true || o.prerelease === true) return null;
  const parsed = parseVersion(o.tag_name);
  if (!parsed) return null;
  const version = String(o.tag_name).trim().replace(/^v/, "");
  const url = typeof o.html_url === "string" && o.html_url.startsWith(`${RELEASES_URL}/`) && o.html_url.length < 300 ? o.html_url : RELEASES_URL;
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 120) : `Deska ${version}`;
  return { version, name, notes: typeof o.body === "string" ? plainNotes(o.body) : "", url, asset: parseAsset(o.assets, version) };
}

export type FetchJson = (url: string) => Promise<{ status: number; json: unknown }>;

/** One check: ask, compare, answer. Never throws; a failure is an answer too. */
export async function checkForUpdate(current: string, fetchJson: FetchJson): Promise<UpdateAnswer> {
  const unreachable = "Deska couldn't reach GitHub. Check your connection, then try again.";
  try {
    const res = await fetchJson(LATEST_RELEASE_API);
    // No release published yet: there is nothing newer.
    if (res.status === 404) return { kind: "current", current };
    if (res.status === 403 || res.status === 429) return { kind: "error", current, message: "GitHub is limiting requests from this network right now. Try again in an hour." };
    if (res.status !== 200) return { kind: "error", current, message: unreachable };
    const release = parseRelease(res.json);
    if (!release) return { kind: "error", current, message: "GitHub's answer was not a release Deska can read. Open the Releases page to check by hand." };
    return compareVersions(release.version, current) > 0 ? { kind: "available", current, release } : { kind: "current", current };
  } catch {
    return { kind: "error", current, message: unreachable };
  }
}

export type Sheet = { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number };

/**
 * The native sheet for an answer. Button 0 is the default; `cancelId` is what
 * Esc gives. `blocker` says why this copy can't install the release itself
 * (null: it can); without a checked .dmg in the release it can't either.
 */
export function updateSheet(answer: UpdateAnswer, blocker: string | null): Sheet {
  if (answer.kind === "available") {
    const { release } = answer;
    if (canInstall(answer, blocker)) {
      return {
        message: `Deska ${release.version} is available`,
        detail: [`You have ${answer.current}.`, release.notes, `Update Now downloads ${Math.round(release.asset!.size / 1e6)} MB. Deska asks before it restarts, and your data stays.`].filter(Boolean).join("\n\n"),
        buttons: ["Update Now", "Later", "Open Release Page"],
        defaultId: 0,
        cancelId: 1,
      };
    }
    return {
      message: `Deska ${release.version} is available`,
      detail: [`You have ${answer.current}.`, release.notes, `${blocker ? `${blocker} ` : ""}Download opens the release page.`].filter(Boolean).join("\n\n"),
      buttons: ["Download", "Later"],
      defaultId: 0,
      cancelId: 1,
    };
  }
  if (answer.kind === "current") return { message: "Deska is up to date", detail: `Deska ${answer.current} is the latest version.`, buttons: ["OK"], defaultId: 0, cancelId: 0 };
  return { message: "Couldn't check for updates", detail: answer.message, buttons: ["OK", "Open Releases Page"], defaultId: 0, cancelId: 0 };
}

function canInstall(answer: UpdateAnswer, blocker: string | null): boolean {
  return answer.kind === "available" && answer.release.asset !== null && blocker === null;
}

/** The button of that sheet that installs the release. */
export function sheetInstalls(answer: UpdateAnswer, button: number, blocker: string | null): boolean {
  return canInstall(answer, blocker) && button === 0;
}

/** Which page a button of that sheet opens, if any. */
export function sheetLink(answer: UpdateAnswer, button: number, blocker: string | null): string | null {
  if (answer.kind === "available") return button === (canInstall(answer, blocker) ? 2 : 0) ? answer.release.url : null;
  if (answer.kind === "error") return button === 1 ? RELEASES_URL : null;
  return null;
}

/** The new version is ready: Deska restarts only when told to. */
export const readySheet = (version: string): Sheet => ({
  message: `Deska ${version} is ready to install`,
  detail: "Deska quits, installs it and opens again. Finish what you are typing first. If you choose Later, Check for Updates… offers it again until you quit Deska.",
  buttons: ["Restart Now", "Later"],
  defaultId: 0,
  cancelId: 1,
});
export const downloadingSheet = (version: string): Sheet => ({
  message: `Deska ${version} is downloading`,
  detail: "The Dock icon shows how far it is. Deska asks before it restarts.",
  buttons: ["OK"],
  defaultId: 0,
  cancelId: 0,
});
/** The installed version was left as it is: say so, and offer the way by hand. */
export const failedSheet = (current: string, reason: string): Sheet => ({
  message: "Couldn't install the update",
  detail: `${reason}\n\nYou still have Deska ${current}, and your data is unchanged.`,
  buttons: ["OK", "Open Releases Page"],
  defaultId: 0,
  cancelId: 0,
});

/** What Deska remembers between launches about updates and the move offer (`update-state.json`). */
export type UpdateState = {
  /** When the automatic check last ran (ms since 1970), or 0. */
  checkedAt: number;
  /** The version the automatic check last told the user about: it tells once per version. */
  toldVersion: string;
  /** "Move to Applications?" was asked. It is asked once. */
  moveOffered: boolean;
  /** The folder of an update being prepared, or "": cleared away at the next launch. */
  staging: string;
  /** The version Deska quit to install, or "": the next launch says if it didn't work. */
  installing: string;
};
export const EMPTY_UPDATE_STATE: UpdateState = { checkedAt: 0, toldVersion: "", moveOffered: false, staging: "", installing: "" };

export function parseUpdateState(raw: unknown): UpdateState {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    checkedAt: typeof o.checkedAt === "number" && Number.isFinite(o.checkedAt) && o.checkedAt > 0 ? o.checkedAt : 0,
    toldVersion: typeof o.toldVersion === "string" && parseVersion(o.toldVersion) ? o.toldVersion : "",
    moveOffered: o.moveOffered === true,
    staging: typeof o.staging === "string" && o.staging.length < 1000 ? o.staging : "",
    installing: typeof o.installing === "string" && parseVersion(o.installing) ? o.installing : "",
  };
}

/** The automatic check is due: it is on, and the last one was a day ago or more (or the clock went backwards). */
export function autoCheckDue(on: boolean, state: UpdateState, now: number): boolean {
  if (!on) return false;
  return state.checkedAt === 0 || now - state.checkedAt >= CHECK_EVERY_MS || now < state.checkedAt;
}

/**
 * The automatic check, start to finish. Off or not due: nothing is fetched and
 * the state is returned as it was. Otherwise it checks once, and says whether
 * to tell the user: only for a version it has not told them about before. A
 * failure is silent and tried again the next day.
 */
export async function autoCheck(opts: { on: boolean; current: string; state: UpdateState; now: number; fetchJson: FetchJson }): Promise<{ state: UpdateState; tell: Extract<UpdateAnswer, { kind: "available" }> | null }> {
  if (!autoCheckDue(opts.on, opts.state, opts.now)) return { state: opts.state, tell: null };
  const answer = await checkForUpdate(opts.current, opts.fetchJson);
  const state = { ...opts.state, checkedAt: opts.now };
  if (answer.kind !== "available" || answer.release.version === opts.state.toldVersion) return { state, tell: null };
  return { state: { ...state, toldVersion: answer.release.version }, tell: answer };
}

/** Offer to move to /Applications: a packaged Mac app running from somewhere else, asked once. */
export function shouldOfferMove(opts: { platform: string; packaged: boolean; inApplications: boolean; state: UpdateState }): boolean {
  return opts.platform === "darwin" && opts.packaged && !opts.inApplications && !opts.state.moveOffered;
}

export const MOVE_SHEET = {
  message: "Move Deska to the Applications folder?",
  detail: "Deska is running from outside Applications (a disk image or Downloads). In Applications it is easier to find, and a new version replaces the old one.",
  buttons: ["Move to Applications", "Not Now"],
  defaultId: 0,
  cancelId: 1,
} as const;
