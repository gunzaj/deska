// Posting a comment while the reader moves between issues (SPEC §4.8).
import { afterEach, expect, it, vi } from "vitest";
import { commentDrafts, commentInFlight, queuedComments, sendComment, takePosted } from "@/lib/client/comment-send";

afterEach(() => {
  vi.unstubAllGlobals();
  commentDrafts.clear();
  queuedComments.clear();
});

const answer = (status: number, json: unknown) => new Response(JSON.stringify(json), { status });

it("a comment on its way is not sent again, and its draft goes once GitHub has it", async () => {
  let land = (_r: Response) => {};
  const fetch = vi.fn(() => new Promise<Response>((r) => (land = r)));
  vi.stubGlobal("fetch", fetch);
  commentDrafts.set(102, "Hello");
  const first = sendComment(102, "Hello");
  // Another issue and back: the new box finds the request instead of offering the text.
  expect(commentInFlight(102)).toBe(first);
  expect(sendComment(102, "Hello")).toBe(first);
  expect(commentInFlight(103)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  land(answer(201, { entry: { result: { id: "9", url: "u" } } }));
  expect(await first).toEqual({ kind: "posted" });
  expect(commentDrafts.has(102)).toBe(false);
  expect(commentInFlight(102)).toBeNull();
  expect(takePosted(102)).toEqual({ id: "9", url: "u", body: "Hello" });
  expect(takePosted(102)).toBeUndefined();
});

it("a refused comment keeps its draft; a queued one is watched", async () => {
  commentDrafts.set(102, "Hello");
  vi.stubGlobal("fetch", async () => answer(502, { entry: { error: "issue is locked" } }));
  expect(await sendComment(102, "Hello")).toEqual({ kind: "failed", error: "issue is locked" });
  expect(commentDrafts.get(102)).toBe("Hello");
  vi.stubGlobal("fetch", async () => answer(202, {}));
  expect(await sendComment(102, "Hello")).toEqual({ kind: "queued" });
  expect(commentDrafts.has(102)).toBe(false);
  expect(queuedComments.get(102)?.body).toBe("Hello");
});
