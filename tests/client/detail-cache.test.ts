import { expect, it } from "vitest";
import { isFresh } from "@/lib/client/detail-cache";
import type { IssueDetail } from "@/lib/client/types";

const detail = (over: Partial<IssueDetail> = {}): IssueDetail => ({ number: 102, body: "", bodyHtml: null, comments: [], commentsError: null, events: [], eventsError: null, source: "github", ...over });

it("a thread is kept for a minute, one that failed to load is asked for again", () => {
  const at = 1_000_000;
  expect(isFresh({ at, detail: detail() }, at + 59_000)).toBe(true);
  expect(isFresh({ at, detail: detail() }, at + 61_000)).toBe(false);
  expect(isFresh({ at, detail: detail({ commentsError: "HTTP 502" }) }, at + 1)).toBe(false);
  expect(isFresh({ at, detail: detail({ eventsError: "HTTP 502" }) }, at + 1)).toBe(false);
  // GitHub did not answer at all: the cached description with the reason.
  expect(isFresh({ at, detail: detail({ source: "cache", commentsError: "GitHub request failed" }) }, at + 1)).toBe(false);
});
