import { beforeEach, describe, expect, it } from "vitest";
import { getStore } from "@/lib/store";
import type { FieldChange } from "@/lib/sync/changes";
import { collectWatchChanges } from "@/lib/watch/changes";
import { addWatch, removeWatch } from "@/lib/watch/repo";

// F6: a watcher may only read change history for the items they watch. The set of
// issues a watch covers is computed on the server; the client cannot widen it by
// sending extra node IDs.

const LOGIN = "watch-changes-user";
const WATCHED = "I_watched";
const OTHER = "I_other";

async function change(nodeId: string, at: string, field: FieldChange["field"] = "status") {
  (await getStore()).fieldChanges.push({ issueNodeId: nodeId, field, oldValue: "a", newValue: "b", observedAt: at, source: "sync" });
}

describe("collectWatchChanges (F6)", () => {
  beforeEach(async () => {
    (await getStore()).fieldChanges.length = 0;
    await removeWatch(LOGIN, "issue", WATCHED);
    await removeWatch(LOGIN, "issue", OTHER);
  });

  it("ignores node IDs the client sends for an issue watch", async () => {
    await addWatch(LOGIN, "issue", WATCHED, new Date("2026-10-13T08:00:00Z"));
    await change(WATCHED, "2026-10-13T09:00:00Z");
    await change(OTHER, "2026-10-13T09:30:00Z");

    // The client claims its watch covers both issues (raw JSON the type no longer allows).
    const items = [{ kind: "issue", targetId: WATCHED, nodeIds: [WATCHED, OTHER] }] as unknown as Parameters<typeof collectWatchChanges>[1];
    const got = await collectWatchChanges(LOGIN, items);
    expect(Object.keys(got)).toEqual([`issue:${WATCHED}`]);
    expect(got[`issue:${WATCHED}`]!.map((c) => c.issueNodeId)).toEqual([WATCHED]);
  });

  it("ignores watches that are not the login's", async () => {
    const got = await collectWatchChanges(LOGIN, [{ kind: "issue", targetId: OTHER }]);
    expect(got).toEqual({});
  });

  // History keeps every single-select field, so a Status move is written twice:
  // as `status` and as `dim:<Status field>`. Only what the page lists may count.
  it("leaves out changes of fields that are not mapped dimensions", async () => {
    const dim = (await getStore()).projectFieldMap().dimensions[0]!;
    await addWatch(LOGIN, "issue", WATCHED, new Date("2026-10-13T08:00:00Z"));
    await change(WATCHED, "2026-10-13T09:00:00Z");
    await change(WATCHED, "2026-10-13T09:00:00Z", "dim:F_not_mapped");
    await change(WATCHED, "2026-10-13T10:00:00Z", `dim:${dim.id}`);
    const got = await collectWatchChanges(LOGIN, [{ kind: "issue", targetId: WATCHED }]);
    expect(got[`issue:${WATCHED}`]!.map((c) => c.field).sort()).toEqual([`dim:${dim.id}`, "status"]);
  });
});
