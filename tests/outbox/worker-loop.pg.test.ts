// The worker loop's drain (SPEC §4.8, W0), with GitHub faked.
// Runs on an in-memory PGlite database.
import { beforeEach, expect, it, vi } from "vitest";
import { resetTables } from "../setup/db";
import type { ProcessDeps } from "@/lib/outbox/store";

const deps = vi.hoisted(() => ({ next: [] as unknown[] }));
vi.mock("@/lib/outbox/runtime", () => ({ currentDeps: async () => deps.next.shift() ?? null }));

const { drainNow } = await import("@/lib/outbox/worker-loop");
const { enqueueEdit, listOpenEdits } = await import("@/lib/outbox/store");

const client = (applied: string[]): ProcessDeps => ({
  client: { readField: async () => null, applyField: async (id) => void applied.push(id), closeIssue: async () => {}, reopenIssue: async () => {} },
  doneStatusOptionId: "",
});

beforeEach(async () => {
  await resetTables();
  for (const n of [1, 2, 3]) await enqueueEdit({ userId: "alice", issueNodeId: `I_${n}`, op: "update", field: "priority", base: null, next: "b0000003", idempotencyKey: `alice:loop-${n}` });
});

it("reads the gate again for every row: writes switched off mid-pass leave the rest pending", async () => {
  const applied: string[] = [];
  deps.next = [client(applied), { paused: "GitHub writes are off in Settings" }];
  expect(await drainNow()).toBe(1);
  expect(applied).toEqual(["I_1"]);
  expect((await listOpenEdits()).map((e) => e.status)).toEqual(["pending", "pending"]);
});

it("sends each row with the sign-in of that moment", async () => {
  const before: string[] = [];
  const after: string[] = [];
  deps.next = [client(before), client(after), client(after)];
  await drainNow();
  expect([before, after]).toEqual([["I_1"], ["I_2", "I_3"]]);
});

it("with nothing to write with, rows wait instead of failing", async () => {
  deps.next = [null];
  expect(await drainNow()).toBe(0);
  expect((await listOpenEdits()).every((e) => e.status === "pending")).toBe(true);
});
