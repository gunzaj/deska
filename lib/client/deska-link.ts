// The `deska://` address of a place in the app (DESIGN-PASS-2 §10): what
// "Copy Deska Link" and "Copy Link to This Page" put on the pasteboard, and
// what a dragged task carries. The main process reads these back
// (desktop/deep-link.ts, which cannot be imported from here; a test checks
// that it takes every link this file writes).
import { parseIssueNumber } from "../views/issue-number";

/** The app's sections, as desktop/deep-link.ts lists them. */
export const LINK_PAGES = ["home", "my", "issues", "backlog", "board", "epics", "insights", "triage", "watching", "views", "releases", "teams", "tasks", "settings"] as const;

const PART = /^[A-Za-z0-9_-]{1,100}$/;
const STATE = /^[A-Za-z0-9_-]{1,3000}$/;

/** What Quick Add takes from a link, as desktop/deep-link.ts cuts it: one line, 500 characters. */
export const ADD_TEXT_MAX = 500;
export function addText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, ADD_TEXT_MAX);
}

export const issueLink = (number: number): string => `deska://issue/${number}`;
export const taskLink = (id: string): string => `deska://task/${id}`;
export const viewLink = (id: string): string => `deska://view/${id}`;
/** Quick Add with this text typed in. Nothing is created until the user presses Enter there. */
export const addLink = (text: string): string => `deska://add?text=${encodeURIComponent(text)}`;

/**
 * The link to where the window is: its path, and a list's filters when the URL
 * carries them (`?s=`). An open side panel is not part of the page; the issue
 * and the task have links of their own. Null where there is nothing to come
 * back to (onboarding, the Quick Add panel, a new view not saved yet).
 */
export function pageLink(pathname: string, search = ""): string | null {
  const parts = pathname.split("/").filter(Boolean);
  if (!parts.length) return "deska://page/home";
  if (parts.length > 5 || !(LINK_PAGES as readonly string[]).includes(parts[0]!) || !parts.every((p) => PART.test(p))) return null;
  if (parts[0] === "issues" && parts.length === 2) {
    const n = parseIssueNumber(parts[1]);
    return n ? issueLink(n) : null;
  }
  if (parts[0] === "views" && parts.length === 2) return parts[1] === "new" ? null : viewLink(parts[1]!);
  const state = new URLSearchParams(search).get("s");
  return `deska://page/${parts.join("/")}${state && STATE.test(state) ? `?s=${state}` : ""}`;
}
