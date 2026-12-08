// DESIGN-PASS-2 §11, Stage A: a notify-only update check, and the offer to move to Applications.
import { describe, expect, it, vi } from "vitest";
import { RELEASES_URL } from "../../desktop/about";
import {
  CHECK_EVERY_MS, EMPTY_UPDATE_STATE, LATEST_RELEASE_API, MOVE_SHEET, NOTES_MAX,
  autoCheck, autoCheckDue, checkForUpdate, compareVersions, parseRelease, parseUpdateState, parseVersion, plainNotes, sheetLink, shouldOfferMove, updateSheet,
  type FetchJson,
} from "../../desktop/update";

const RELEASE = {
  tag_name: "v1.6.0",
  name: "Deska 1.6.0",
  html_url: `${RELEASES_URL}/tag/v1.6.0`,
  draft: false,
  prerelease: false,
  body: "## What's new\n\n- **Links that last:** `deska://` links, see [the notes](https://example.com/notes).\n- Check for Updates…\n\n<!-- internal -->\n![shot](https://example.com/a.png)",
};
const answers = (status: number, json: unknown = RELEASE): FetchJson => vi.fn(async () => ({ status, json }));

describe("the version comparison", () => {
  it("reads 1.6.0, v1.6.0 and 1.6, and nothing else", () => {
    expect(parseVersion("1.6.0")).toEqual([1, 6, 0, 0]);
    expect(parseVersion(" v1.6.0 ")).toEqual([1, 6, 0, 0]);
    expect(parseVersion("1.6")).toEqual([1, 6, 0, 0]);
    for (const bad of ["", "latest", "1.6.0-beta.1", "1..6", "v", "1.6.0.0.0", 16, null, "1.6.x"]) expect(parseVersion(bad), String(bad)).toBeNull();
  });

  it("compares by number, not by text", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("v2.0.0", "1.99.99")).toBeGreaterThan(0);
    expect(compareVersions("1.5.5", "1.5.5")).toBe(0);
    expect(compareVersions("1.5", "1.5.0")).toBe(0);
    expect(compareVersions("1.5.4", "1.5.5")).toBeLessThan(0);
    // A version that cannot be read is never "newer".
    expect(compareVersions("nightly", "1.5.5")).toBe(0);
    expect(compareVersions("1.6.0-beta.1", "1.5.5")).toBe(0);
  });
});

describe("one check", () => {
  it("asks GitHub for this repository's latest release, and only that", async () => {
    const fetchJson = answers(200);
    await checkForUpdate("1.5.5", fetchJson);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(fetchJson).toHaveBeenCalledWith(LATEST_RELEASE_API);
    expect(LATEST_RELEASE_API).toBe(`${RELEASES_URL.replace("https://github.com/", "https://api.github.com/repos/")}/latest`);
  });

  it("a newer release is available; the same or an older one is not", async () => {
    expect(await checkForUpdate("1.5.5", answers(200))).toMatchObject({ kind: "available", current: "1.5.5", release: { version: "1.6.0", url: `${RELEASES_URL}/tag/v1.6.0` } });
    expect(await checkForUpdate("1.6.0", answers(200))).toEqual({ kind: "current", current: "1.6.0" });
    expect(await checkForUpdate("1.7.0", answers(200))).toEqual({ kind: "current", current: "1.7.0" });
    // No release published at all.
    expect(await checkForUpdate("1.5.5", answers(404, { message: "Not Found" }))).toEqual({ kind: "current", current: "1.5.5" });
  });

  it("a failure is an answer with a next step, never a throw and never a raw error", async () => {
    const offline: FetchJson = async () => {
      throw new Error("getaddrinfo ENOTFOUND api.github.com");
    };
    for (const a of [await checkForUpdate("1.5.5", offline), await checkForUpdate("1.5.5", answers(500, null)), await checkForUpdate("1.5.5", answers(403, {})), await checkForUpdate("1.5.5", answers(200, { tag_name: "nightly" }))]) {
      expect(a.kind).toBe("error");
      if (a.kind === "error") {
        expect(a.message).toMatch(/\. (Check|Try|Open) /);
        expect(a.message).not.toMatch(/ENOTFOUND|500|403/);
      }
    }
  });

  it("the release is checked: no draft, no pre-release, and the link stays on this repository's releases", () => {
    expect(parseRelease(RELEASE)).toMatchObject({ version: "1.6.0", name: "Deska 1.6.0" });
    expect(parseRelease({ ...RELEASE, draft: true })).toBeNull();
    expect(parseRelease({ ...RELEASE, prerelease: true })).toBeNull();
    expect(parseRelease({ ...RELEASE, tag_name: undefined })).toBeNull();
    for (const html_url of ["https://example.com/deska.dmg", "javascript:alert(1)", `${RELEASES_URL}.evil.example/x`, 7, undefined]) expect(parseRelease({ ...RELEASE, html_url })!.url).toBe(RELEASES_URL);
    expect(parseRelease({ ...RELEASE, name: "" })!.name).toBe("Deska 1.6.0");
  });
});

describe("the sheet", () => {
  it("shows the notes from the release, as plain lines, with Download and Later", async () => {
    const answer = await checkForUpdate("1.5.5", answers(200));
    const sheet = updateSheet(answer);
    expect(sheet.message).toBe("Deska 1.6.0 is available");
    expect(sheet.buttons).toEqual(["Download", "Later"]);
    expect(sheet.detail).toContain("You have 1.5.5.");
    expect(sheet.detail).toContain("What's new\n\n• Links that last: deska:// links, see the notes.\n• Check for Updates…");
    expect(sheet.detail).not.toMatch(/\*\*|##|internal|example\.com|!\[/);
    // It says what Download does.
    expect(sheet.detail).toContain("Nothing is installed for you.");
    // Download opens the release page; Later (and Esc) opens nothing.
    expect(sheetLink(answer, 0)).toBe(`${RELEASES_URL}/tag/v1.6.0`);
    expect(sheetLink(answer, sheet.cancelId)).toBeNull();
  });

  it("long notes are cut; the page has the rest", () => {
    const notes = plainNotes(`# Big\n\n${"- a change\n".repeat(400)}`);
    expect(notes.length).toBe(NOTES_MAX + 1);
    expect(notes.endsWith("…")).toBe(true);
  });

  it("up to date and a failure have their own words", () => {
    expect(updateSheet({ kind: "current", current: "1.6.0" })).toMatchObject({ message: "Deska is up to date", detail: "Deska 1.6.0 is the latest version.", buttons: ["OK"] });
    const failed = { kind: "error", current: "1.5.5", message: "Deska couldn't reach GitHub. Check your connection, then try again." } as const;
    expect(updateSheet(failed)).toMatchObject({ message: "Couldn't check for updates", buttons: ["OK", "Open Releases Page"] });
    expect(sheetLink(failed, 1)).toBe(RELEASES_URL);
    expect(sheetLink(failed, 0)).toBeNull();
    expect(sheetLink({ kind: "current", current: "1.6.0" }, 0)).toBeNull();
  });
});

describe("the automatic check", () => {
  const NOW = 1_800_000_000_000;

  it("off: no network call, whatever the state", async () => {
    const fetchJson = answers(200);
    for (const state of [EMPTY_UPDATE_STATE, { ...EMPTY_UPDATE_STATE, checkedAt: 1 }]) {
      const out = await autoCheck({ on: false, current: "1.5.5", state, now: NOW, fetchJson });
      expect(out).toEqual({ state, tell: null });
    }
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it("on: at most once a day", async () => {
    const fetchJson = answers(200);
    const first = await autoCheck({ on: true, current: "1.5.5", state: EMPTY_UPDATE_STATE, now: NOW, fetchJson });
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(first.state.checkedAt).toBe(NOW);
    // An hour later, and a minute before the day is over: nothing is fetched.
    for (const later of [NOW + 60 * 60 * 1000, NOW + CHECK_EVERY_MS - 60_000]) await autoCheck({ on: true, current: "1.5.5", state: first.state, now: later, fetchJson });
    expect(fetchJson).toHaveBeenCalledTimes(1);
    await autoCheck({ on: true, current: "1.5.5", state: first.state, now: NOW + CHECK_EVERY_MS, fetchJson });
    expect(fetchJson).toHaveBeenCalledTimes(2);
    expect(autoCheckDue(true, { ...EMPTY_UPDATE_STATE, checkedAt: NOW + 5 * CHECK_EVERY_MS }, NOW)).toBe(true);
  });

  it("tells about a version once; a failure and 'up to date' are silent", async () => {
    const first = await autoCheck({ on: true, current: "1.5.5", state: EMPTY_UPDATE_STATE, now: NOW, fetchJson: answers(200) });
    expect(first.tell).toMatchObject({ kind: "available", release: { version: "1.6.0" } });
    expect(first.state.toldVersion).toBe("1.6.0");
    const next = await autoCheck({ on: true, current: "1.5.5", state: first.state, now: NOW + CHECK_EVERY_MS, fetchJson: answers(200) });
    expect(next.tell).toBeNull();
    const newer = await autoCheck({ on: true, current: "1.5.5", state: next.state, now: NOW + 2 * CHECK_EVERY_MS, fetchJson: answers(200, { ...RELEASE, tag_name: "v1.6.1" }) });
    expect(newer.tell).toMatchObject({ release: { version: "1.6.1" } });
    expect((await autoCheck({ on: true, current: "1.6.0", state: EMPTY_UPDATE_STATE, now: NOW, fetchJson: answers(200) })).tell).toBeNull();
    const failed = await autoCheck({ on: true, current: "1.5.5", state: EMPTY_UPDATE_STATE, now: NOW, fetchJson: answers(500) });
    expect(failed).toEqual({ state: { ...EMPTY_UPDATE_STATE, checkedAt: NOW }, tell: null });
  });

  it("the stored state is checked field by field", () => {
    expect(parseUpdateState(null)).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState({ checkedAt: NOW, toldVersion: "1.6.0", moveOffered: true })).toEqual({ checkedAt: NOW, toldVersion: "1.6.0", moveOffered: true });
    expect(parseUpdateState({ checkedAt: "yesterday", toldVersion: "<script>", moveOffered: "yes" })).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState({ checkedAt: -5, toldVersion: 16 })).toEqual(EMPTY_UPDATE_STATE);
  });
});

describe("the move offer", () => {
  const base = { platform: "darwin", packaged: true, inApplications: false, state: EMPTY_UPDATE_STATE };

  it("appears for a packaged Mac app outside Applications, once", () => {
    expect(shouldOfferMove(base)).toBe(true);
    expect(shouldOfferMove({ ...base, state: { ...EMPTY_UPDATE_STATE, moveOffered: true } })).toBe(false);
  });

  it("never in Applications, in development or on another system", () => {
    expect(shouldOfferMove({ ...base, inApplications: true })).toBe(false);
    expect(shouldOfferMove({ ...base, packaged: false })).toBe(false);
    expect(shouldOfferMove({ ...base, platform: "linux" })).toBe(false);
  });

  it("asks a question with the move as the default and a way out", () => {
    expect(MOVE_SHEET.message).toBe("Move Deska to the Applications folder?");
    expect(MOVE_SHEET.buttons).toEqual(["Move to Applications", "Not Now"]);
    expect(MOVE_SHEET.cancelId).toBe(1);
  });
});
