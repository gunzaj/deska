import { NextResponse } from "next/server";
import { HttpError, issueNumberParams, route } from "@/lib/server/route";
import { withIssueTarget } from "@/lib/server/issue-target";
import { fetchRelations, type Relations } from "@/lib/server/relationships";

export const dynamic = "force-dynamic";

/**
 * An issue's "Blocked by", "Blocking" and "Relates to" issues, live from GitHub. Without a
 * token, or on demo data, both lists are empty and `cached` says why.
 */
export const GET = route(
  { auth: "viewer", params: issueNumberParams, invalid: "bad request" },
  async ({ params }) =>
    withIssueTarget(
      params.number,
      () => NextResponse.json({ blockedBy: [], blocking: [], relatesTo: [], cached: true } satisfies Relations),
      async ({ target, token }) => {
        const rel = await fetchRelations(token, target.repo, target.number);
        if (!rel) throw new HttpError(404, "not found");
        return NextResponse.json(rel, { headers: { "cache-control": "no-store" } });
      },
    ),
);
