// An issue's title and description as text (SPEC §4.8): GitHub's limits, and one
// way to compare them. Pure, so the browser, the outbox and the write client
// agree on what "the same text" is.

/** GitHub's own limits. */
export const ISSUE_TITLE_MAX = 256;
export const ISSUE_BODY_MAX = 65_536;

/** A title is one line. */
export const issueTitle = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * A description as it is compared and sent. github.com saves CRLF line endings
 * and other clients save LF, and blank lines at either end come and go: none of
 * that is a change someone made. Leading spaces of the first line stay (they
 * mean something in Markdown).
 */
export const issueBody = (text: string | null | undefined): string =>
  (text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .trimEnd();
