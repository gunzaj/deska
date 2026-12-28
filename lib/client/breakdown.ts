// The rows of the Break Down dialog (SPEC §4.8): pure rules, unit-tested without React.
import { ISSUE_TITLE_MAX, issueTitle } from "../issue-text";

/** Most tickets one breakdown creates. */
export const MAX_ROWS = 30;

export type TicketRow = {
  /** Its idempotency key: the same ticket sent twice is one issue. */
  id: string;
  title: string;
  body: string;
  /** Written by a model and not touched since. */
  suggested: boolean;
  error: string | null;
};

export const newRow = (over: Partial<TicketRow> = {}): TicketRow => ({ id: crypto.randomUUID(), title: "", body: "", suggested: false, error: null, ...over });

const BULLET = /^\s*(?:(?:[-*+•–]|\d{1,3}[.)])\s+)?(?:\[[ xX]\]\s+)?/;

/** One title per line of a pasted list, without its bullets, numbers or checkboxes. */
export function titlesFrom(text: string): string[] {
  return text
    .split(/\r\n?|\n/)
    .map((line) => issueTitle(line.replace(BULLET, "")).slice(0, ISSUE_TITLE_MAX))
    .filter(Boolean);
}

const blank = (r: TicketRow) => !r.title.trim() && !r.body.trim();

/**
 * Put a pasted list in place of the row it was pasted into, when that row is
 * still empty; after it otherwise. The rows already there stay: `left` is how
 * many lines found no room.
 */
export function pasteRows(rows: TicketRow[], at: string, titles: string[]): { rows: TicketRow[]; left: number } {
  const i = rows.findIndex((r) => r.id === at);
  if (i < 0) return { rows, left: 0 };
  const keep = rows[i]!.title.trim() ? [rows[i]!] : [];
  const room = MAX_ROWS - (rows.length - 1 + keep.length);
  const made = titles.slice(0, room).map((title) => newRow({ title }));
  if (!keep.length && made[0]) made[0].body = rows[i]!.body;
  return { rows: [...rows.slice(0, i), ...keep, ...made, ...rows.slice(i + 1)], left: titles.length - made.length };
}

/** A new suggestion replaces the last one's untouched rows and the empty ones; what the user wrote stays, first. */
export function withSuggestions(rows: TicketRow[], tickets: { title: string; description: string }[]): TicketRow[] {
  const mine = rows.filter((r) => !r.suggested && !blank(r));
  const taken = new Set(mine.map((r) => titleKey(r.title)));
  const made = tickets.filter((t) => !taken.has(titleKey(t.title))).map((t) => newRow({ title: issueTitle(t.title), body: t.description.trim(), suggested: true }));
  const out = [...mine, ...made].slice(0, MAX_ROWS);
  return out.length ? out : [newRow()];
}

const titleKey = (title: string) => issueTitle(title).toLowerCase();

/** Rows that will be created: those with a title. */
export const readyRows = (rows: TicketRow[]) => rows.filter((r) => r.title.trim());

/**
 * Why the rows can't be created as they are, or null. Two tickets with one title
 * are refused: it is a slip, and a create whose answer was lost is found again on
 * GitHub by its title and text.
 */
export function rowsProblem(rows: TicketRow[]): string | null {
  if (rows.some((r) => !r.title.trim() && r.body.trim())) return "A ticket with a description needs a title too.";
  const seen = new Set<string>();
  for (const r of readyRows(rows)) {
    const key = titleKey(r.title);
    if (seen.has(key)) return `Two tickets are called “${issueTitle(r.title)}”. Change one of them.`;
    seen.add(key);
  }
  return null;
}
