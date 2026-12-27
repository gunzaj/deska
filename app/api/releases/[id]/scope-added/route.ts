import { z } from "zod";
import { idParams, route } from "@/lib/server/route";
import { scopeHistory } from "@/lib/server/changes";
import { isIsoDate } from "@/lib/tasks/dates";

export const dynamic = "force-dynamic";

const query = z.object({
  since: z.string().refine(isIsoDate, "since must be YYYY-MM-DD"),
  /** Status option IDs that count as done (§4.5), comma-separated; absent when there are none. */
  done: z.string().max(2000).optional(),
});

/**
 * Issues whose Release was set to this one on or after `since` (F2: scope added
 * after the Release started). The client keeps those still in the Release.
 * With when it happened, and when an issue's Status became one that counts as
 * done, for the sprint replay (§4.5). From one such Status to another is not finishing again.
 * GET /api/releases/<iteration id>/scope-added?since=YYYY-MM-DD[&done=<option id>,…]
 */
export const GET = route({ auth: "viewer", params: idParams, query, invalid: "since must be YYYY-MM-DD" }, async ({ params, query: { since, done } }) => {
  const { added, done: finished } = await scopeHistory(params.id, new Date(`${since}T00:00:00Z`), (done ?? "").split(",").filter(Boolean));
  return { since, nodeIds: added.map((a) => a.nodeId), added, done: finished };
});
