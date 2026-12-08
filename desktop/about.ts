// The About panel and the build stamp (SPEC D14). Pure helpers: main.ts hands the options to macOS.

/** Where the downloads live. Check for Updates (desktop/update.ts) reads the latest one and links here; nothing is installed (§1.3). */
export const RELEASES_URL = "https://github.com/gunzaj/deska/releases";

/** What `scripts/desktop.mjs` stamps into the build (build-info.json). */
export type BuildInfo = { writes: "off" | "on" };

/** Anything other than an explicit `"on"` means off: an unstamped or damaged build never writes. */
export function parseBuildInfo(raw: unknown): BuildInfo {
  const writes = raw && typeof raw === "object" ? (raw as { writes?: unknown }).writes : undefined;
  return { writes: writes === "on" ? "on" : "off" };
}

/** The native About panel (DESIGN-PASS-2 §7.5). Releases are under Help › Release Notes. */
export function aboutPanelOptions(version: string, info: BuildInfo) {
  return {
    applicationName: "Deska",
    applicationVersion: version,
    // The build number line: Deska has one version, so it is left empty.
    version: "",
    credits: [
      "GitHub issues, sprints and personal tasks on your Mac.",
      info.writes === "off" ? "This build is read-only: it never writes to GitHub." : "GitHub writes are available in this build (off until you turn them on in Settings).",
    ].join("\n"),
  };
}
