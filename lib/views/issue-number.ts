/**
 * The issue number a search box, URL parameter or typed reference means, or
 * null. One parser for all of them, so `#12`, `12` and `#012` all mean 12 and
 * `#0`, `0x10` and `1e3` mean nothing — the same rule as the server's
 * `issueNumberParams` (lib/server/route.ts). A number with a leading zero is
 * still the issue it names, never a different one.
 */
export function parseIssueNumber(raw: string | null | undefined): number | null {
  if (typeof raw !== "string") return null;
  const m = /^#?(\d{1,9})$/.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}
