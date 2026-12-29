// Queued writes that end badly after the form or the page that sent them is gone.
import { expect, it } from "vitest";
import { createDraft, entryKey, lostEntries, madeNumber, type OutboxEntry } from "@/lib/client/queued";

const row = (over: Partial<OutboxEntry>): OutboxEntry => ({ id: "1", issueNodeId: "I_bug", op: "update", field: "priority", idempotencyKey: "alice:k1", status: "failed", error: "no", remote: null, next: null, ...over });

it("reports a create and an edit nobody else is waiting for", () => {
  const entries = [
    row({ id: "create", op: "create", issueNodeId: "", field: null }),
    row({ id: "edit", status: "conflict" }),
    row({ id: "waiting", status: "pending" }),
    row({ id: "old" }), // Failed before this window looked.
    row({ id: "comment", op: "comment", field: "comment" }),
    row({ id: "mine", idempotencyKey: "alice:k2" }),
  ];
  const lost = lostEntries(new Set(["create", "edit", "waiting", "comment", "mine"]), entries, (k) => k === "k2");
  expect(lost.map((e) => e.id)).toEqual(["create", "edit"]);
});

it("waits for each new issue on its own, and gives its text back", () => {
  const a = row({ id: "a", op: "create", issueNodeId: "", field: null, next: { title: "New", body: "Text", parentNodeId: "I_epic" } });
  expect(entryKey(a)).not.toBe(entryKey({ ...a, id: "b" }));
  expect(createDraft(a)).toEqual({ title: "New", body: "Text", parentNodeId: "I_epic" });
  expect(madeNumber(a)).toBeNull();
  expect(madeNumber({ ...a, result: { nodeId: "I_x", number: 7 } })).toBe(7);
});
