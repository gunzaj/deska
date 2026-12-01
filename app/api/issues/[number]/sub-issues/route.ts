import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, issueNumberParams, route } from "@/lib/server/route";
import { withIssueTarget } from "@/lib/server/issue-target";
import { fetchSubIssuesPage } from "@/lib/server/sub-issues";
import { currentTarget, linkRepo } from "@/lib/settings";
import type { IssueRow, ReadModel } from "@/lib/sync/read-model";

export const dynamic = "force-dynamic";

/** The cached children as one page: what the panel shows without a token. */
function cachedPage(store: ReadModel, parent: IssueRow, repo: string) {
  const items = [...store.issues.values()]
    .filter((i) => i.parentNodeId === parent.nodeId)
    .sort((a, b) => a.number - b.number)
    .map((i) => ({
      nodeId: i.nodeId,
      number: i.number,
      title: i.title,
      state: (i.state === "open" ? "open" : "closed") as "open" | "closed",
      stateReason: i.stateReason,
      url: i.url,
      repo,
      statusOptionId: store.itemForIssue(i.nodeId)?.statusOpt ?? null,
    }));
  return { items, total: parent.subTotal ?? items.length, nextCursor: null, cached: true as const };
}

/**
 * One page of an issue's direct children, live from GitHub (§4.4). Without a
 * token, or on demo data, the cached children come back as a single page: the
 * panel then says how many of GitHub's total it could show.
 */
export const GET = route(
  {
    auth: "viewer",
    params: issueNumberParams,
    query: z.object({ after: z.string().max(200).optional() }),
    invalid: "bad request",
  },
  async ({ params, query }) =>
    withIssueTarget(
      params.number,
      async (store, parent) => NextResponse.json(cachedPage(store, parent, await linkRepo())),
      async ({ store, issue, target, token }) => {
        try {
          const settings = await currentTarget();
          const page = await fetchSubIssuesPage(token, target.repo, target.number, query.after ?? null, {
            projectId: settings?.projectId ?? null,
            statusFieldId: store.projectFieldMap().status?.id ?? null,
          });
          if (!page) throw new HttpError(404, "not found");
          return NextResponse.json(page, { headers: { "cache-control": "private, max-age=30" } });
        } catch (e) {
          if (e instanceof HttpError) throw e;
          // GitHub unreachable or refusing: the cached children are better than
          // nothing on the first page; a later page has no cached answer.
          if (!query.after) return NextResponse.json(cachedPage(store, issue, await linkRepo()));
          throw new HttpError(502, "GitHub request failed");
        }
      },
    ),
);
