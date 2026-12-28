// deska:// links (DESIGN-PASS-2 §10): an address that opens the same place
// next week, from a note, a chat or a Shortcut.
//
//   deska://issue/412        the issue, in the side panel
//   deska://task/<id>        a task
//   deska://page/triage      a page of the app (deska://page/tasks/p/<id>, …)
//   deska://view/<id>        a saved view
//   deska://add?text=…       Quick Add with the text typed in; nothing is created until Enter
//
// A link comes from outside the app, so it is untrusted: only these forms are
// taken, each part is checked, and everything a link can do is a navigation
// or filling in a text field. No link creates, changes or deletes anything.
// Kept free of Electron so it can be tested. The page builds the same forms
// in lib/client/deska-link.ts (this file cannot import lib/; a test compares
// the two).

export const LINK_SCHEME = "deska";
/** Longer than any link Deska writes (500 characters for Quick Add are up to 4,500 once encoded); a longer one is not a Deska link. */
export const LINK_MAX = 5000;
/** What Quick Add takes from a link, like a drop from outside (lib/client/row-clipboard.ts). */
export const ADD_TEXT_MAX = 500;

/** The first part of a page's path: the app's sections. Anything else is not a page. */
export const LINK_PAGES = ["home", "my", "issues", "backlog", "board", "epics", "insights", "triage", "watching", "views", "releases", "teams", "tasks", "settings"] as const;

export type DeepLink =
  | { kind: "issue"; number: number }
  | { kind: "task"; id: string }
  /** A path in the app, with a list's state when the link carried one: `/triage`, `/views/v-1`, `/backlog?s=…`. */
  | { kind: "page"; path: string }
  | { kind: "add"; text: string };

const PART = /^[A-Za-z0-9_-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A list's filters and display options, as the page writes them into `?s=` (base64url). */
const STATE = /^[A-Za-z0-9_-]{1,3000}$/;

/** One line of plain text: control characters and runs of white space become one space. An emoji the cut goes through is left out: half of one makes `encodeURIComponent` throw. */
export function addText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, ADD_TEXT_MAX).replace(/[\ud800-\udbff]$/, "");
}

/** The link, or null for anything that is not exactly one of the forms above. */
export function parseDeepLink(raw: unknown): DeepLink | null {
  if (typeof raw !== "string" || raw.length > LINK_MAX) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== `${LINK_SCHEME}:` || u.username || u.password || u.port || u.hash) return null;
  if (u.pathname.includes("//")) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (!parts.every((p) => PART.test(p))) return null;
  const params = [...u.searchParams.keys()];

  switch (u.hostname) {
    case "issue": {
      if (parts.length !== 1 || params.length || !/^[1-9]\d{0,8}$/.test(parts[0]!)) return null;
      return { kind: "issue", number: Number(parts[0]) };
    }
    case "task": {
      if (parts.length !== 1 || params.length || !UUID.test(parts[0]!)) return null;
      return { kind: "task", id: parts[0]! };
    }
    case "view": {
      if (parts.length !== 1 || params.length) return null;
      return { kind: "page", path: `/views/${parts[0]}` };
    }
    case "page": {
      if (parts.length < 1 || parts.length > 5 || !(LINK_PAGES as readonly string[]).includes(parts[0]!)) return null;
      if (params.some((k) => k !== "s") || params.length > 1) return null;
      const state = u.searchParams.get("s");
      if (state != null && !STATE.test(state)) return null;
      return { kind: "page", path: `/${parts.join("/")}${state ? `?s=${state}` : ""}` };
    }
    case "add": {
      if (parts.length || params.length !== 1 || params[0] !== "text") return null;
      const text = addText(u.searchParams.get("text") ?? "");
      return text ? { kind: "add", text } : null;
    }
    default:
      return null;
  }
}

/** The first `deska://` argument of a second launch (Windows and Linux hand a link over this way). */
export function linkInArgv(argv: readonly unknown[]): string | null {
  const found = argv.find((a) => typeof a === "string" && a.startsWith(`${LINK_SCHEME}://`));
  return typeof found === "string" ? found : null;
}

/** What goes into the bundle's Info.plist (electron-builder `protocols`), so macOS knows whose links these are. */
export const LINK_PROTOCOL = { name: "Deska Link", schemes: [LINK_SCHEME] } as const;
