import { NextResponse } from "next/server";
import { dbDir } from "@/db";
import { localToken } from "@/lib/github/local-token";
import type { IssueRow, ReadModel } from "@/lib/sync/read-model";
import { linkRepo } from "@/lib/settings";
import { getStore } from "@/lib/store";
import { githubTarget } from "@/lib/github/url";
import { HttpError } from "./route";

export type IssueTargetContext = {
  store: ReadModel;
  issue: IssueRow;
  /** The repository and number the cached issue actually lives in. */
  target: { repo: string; number: number };
  token: string;
};

/**
 * The live-from-GitHub routes for one issue (relationships, sub-issues) repeat
 * the same four steps: find it in the cache, 404 when it is not there, answer
 * from the cache when no token is set (sample data, not connected), and turn
 * whatever GitHub throws into a 502. `away` answers without a token; `fn` gets
 * the token and the issue's own repository, so a synced link to another
 * repository reads the right issue.
 */
export async function withIssueTarget(
  number: number,
  away: (store: ReadModel, issue: IssueRow) => NextResponse | Promise<NextResponse>,
  fn: (ctx: IssueTargetContext) => Promise<NextResponse>,
): Promise<NextResponse> {
  const store = await getStore();
  const issue = store.issueByNumber(number);
  if (!issue) throw new HttpError(404, "not found");
  const token = dbDir() ? localToken() : null;
  if (!token) return away(store, issue);
  const target = githubTarget(issue.url, number, await linkRepo());
  try {
    return await fn({ store, issue, target, token });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, "GitHub request failed");
  }
}
