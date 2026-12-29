// Where a URL may go from the app window (SPEC §2.2): the app's own origin
// stays in the window; any https URL (GitHub, a meeting link on the calendar
// allowlist, or a link in an issue description) opens in the default browser;
// everything else is blocked. GitHub and meeting links need no case of their
// own: both land on "external", and `meetingUrl` stays for the calendar.
//
// The allowlist is repeated in lib/calendar/join.ts (the page decides whether
// to draw a "Join" button; main is what enforces the rule). This file cannot
// import lib/, and a test fails if the two lists ever differ.

export type NavDecision = "app" | "external" | "blocked";

/** Exact hosts, and hosts under a suffix ("*.zoom.us" = any subdomain). */
export const MEETING_HOSTS = ["meet.google.com", "teams.microsoft.com", "teams.live.com"];
export const MEETING_HOST_SUFFIXES = ["zoom.us", "webex.com"];

/** A https meeting link on the fixed allowlist (CALENDAR-SPEC §6). */
export function meetingUrl(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port !== "" && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  return MEETING_HOSTS.includes(host) || MEETING_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

export function classifyUrl(url: string, appOrigin: string): NavDecision {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "blocked";
  }
  if (u.origin === appOrigin) return "app";
  // An https link (a GitHub issue, a meeting on the calendar allowlist, an
  // external doc in an issue body) opens in the default browser, never in
  // this window. Credentials in a URL are a phishing trick, so those stay
  // blocked.
  if (u.protocol === "https:" && !u.username && !u.password) return "external";
  return "blocked";
}

/** Whether the window may open this URL in the default browser at all. */
export function opensExternally(url: string, appOrigin: string): boolean {
  return classifyUrl(url, appOrigin) === "external";
}

/** Hosts the window may load images and videos from: GitHub avatars and issue attachments. */
const GITHUB_ASSET_HOST = /^(github\.com|[a-z0-9-]+\.githubusercontent\.com)$/;

/**
 * Whether the window may make a request at all. Its own origin, in-page
 * schemes and DevTools; GitHub images and videos. Nothing else reaches the
 * network.
 */
export function requestAllowed(url: string, resourceType: string, appOrigin: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.origin === appOrigin) return true;
  // `next dev`'s hot reload (pnpm desktop:dev).
  if (u.protocol === "ws:" && `http://${u.host}` === appOrigin) return true;
  if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "devtools:") return true;
  return (resourceType === "image" || resourceType === "media") && u.protocol === "https:" && GITHUB_ASSET_HOST.test(u.hostname);
}

/**
 * Back (-1) or Forward (1) for what a mouse's side buttons arrive as when they
 * are not plain button presses: a swipe on macOS (Logi Options+ and other
 * vendor drivers send one), an app command on Windows and Linux.
 */
export function historyStepOf(kind: "swipe" | "app-command", value: string): 1 | -1 | null {
  if (kind === "swipe") return value === "left" ? -1 : value === "right" ? 1 : null;
  return value === "browser-backward" ? -1 : value === "browser-forward" ? 1 : null;
}
