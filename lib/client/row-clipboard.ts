// What a row is on the pasteboard and in a drag (DESIGN-PASS-2 §6): plain
// text, its address, and an HTML link with the same text, so a paste
// into a chat, a doc or an address bar each gets the form it understands.
// Several rows give one line each. Pure.
import { taskLink } from "./deska-link";
import type { ClientIssue } from "./types";

export type RowClip = {
  /** `#412 Export fails on large files`, one row per line. */
  text: string;
  /** A link per row with the same text; rows without an address are plain text. */
  html: string;
  /** The rows' addresses, for `text/uri-list`: an issue's GitHub address, a task's `deska://` link. */
  urls: string[];
};

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function issueClip(issues: readonly Pick<ClientIssue, "number" | "title" | "url">[]): RowClip {
  const line = (i: Pick<ClientIssue, "number" | "title">) => `#${i.number} ${i.title}`;
  return {
    text: issues.map(line).join("\n"),
    html: issues.map((i) => `<a href="${escapeHtml(i.url)}">${escapeHtml(line(i))}</a>`).join("<br>"),
    urls: issues.map((i) => i.url),
  };
}

/** A task is its title as text and a `deska://task/…` link that opens it again (DESIGN-PASS-2 §10). */
export function taskClip(tasks: readonly { id: string; title: string }[]): RowClip {
  return {
    text: tasks.map((t) => t.title).join("\n"),
    html: tasks.map((t) => `<a href="${escapeHtml(taskLink(t.id))}">${escapeHtml(t.title)}</a>`).join("<br>"),
    urls: tasks.map((t) => taskLink(t.id)),
  };
}

/** The minimum of DataTransfer this needs: a copy event's `clipboardData` and a drag's `dataTransfer` both have it. */
type Transfer = { setData(format: string, data: string): void };

/** Put a clip on a copy event or a drag. `text/uri-list` lines end in CRLF, as its format says. */
export function writeClip(to: Transfer, clip: RowClip): void {
  to.setData("text/plain", clip.text);
  if (clip.urls.length) to.setData("text/uri-list", clip.urls.join("\r\n"));
  to.setData("text/html", clip.html);
}

/**
 * What a drop from outside Deska says, as one line of text for Quick Add: its
 * plain text, else its first address. Null when it carries neither (files, an
 * image), or only white space.
 */
export function droppedText(from: { getData(format: string): string }): string | null {
  const plain = from.getData("text/plain").replace(/\s+/g, " ").trim();
  if (plain) return plain.slice(0, 500);
  const url = from
    .getData("text/uri-list")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#"));
  return url ? url.slice(0, 500) : null;
}
