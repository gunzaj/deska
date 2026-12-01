import { NextResponse } from "next/server";
import { editSchema, submitEdit } from "@/lib/outbox/edit";
import { HttpError, issueNumberParams, route } from "@/lib/server/route";

export const dynamic = "force-dynamic";

/**
 * Edit one field of an issue (W1): Status, Priority, a dimension, Release,
 * Type, milestone, labels/assignees (as { added, removed } deltas) or state.
 * The edit goes through the durable outbox and is processed right away:
 * 200 done, 202 pending (retry scheduled), 409 conflict (with GitHub's value),
 * 502 failed, 422 when closing isn't configured. The issue is re-read into the
 * cache in the background once the write lands, so the answer does not wait for
 * GitHub to hand the issue back.
 */
export const POST = route(
  { auth: "write", params: issueNumberParams, body: editSchema, invalid: "invalid edit" },
  async ({ viewer, token, store, params, body }) => {
    const issue = store.issueByNumber(params.number);
    if (!issue) throw new HttpError(404, "issue not found in cache");
    const r = await submitEdit({ viewer, token, store, issueNodeId: issue.nodeId, body });
    return NextResponse.json(r.body, { status: r.status });
  },
);
