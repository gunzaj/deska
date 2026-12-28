// How long the issue panel shows a thread without asking again.
import type { IssueDetail } from "./types";

const FRESH_MS = 60_000;

/** An answer without its comments or its history still shows at once, but the next visit asks again. */
export const isFresh = (hit: { at: number; detail: IssueDetail }, now = Date.now()): boolean =>
  !hit.detail.commentsError && !hit.detail.eventsError && now - hit.at < FRESH_MS;
