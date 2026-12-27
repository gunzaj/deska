import { NextResponse } from "next/server";
import { dbDir } from "@/db";
import { localToken } from "@/lib/github/local-token";
import { fetchIssueTemplates, type IssueTemplate } from "@/lib/server/issue-templates";
import { route } from "@/lib/server/route";
import { linkRepo } from "@/lib/settings";
import { redactError } from "@/lib/sync/health";

export const dynamic = "force-dynamic";

/** The repository's issue templates (read-only). None is a normal answer: the form then has no template picker. */
export const GET = route({ auth: "viewer" }, async () => {
  const token = dbDir() ? localToken() : null;
  let templates: IssueTemplate[] = [];
  if (token) {
    try {
      templates = await fetchIssueTemplates(token, await linkRepo());
    } catch (e) {
      console.error(`issue templates: not readable: ${redactError(e)}`);
    }
  }
  return NextResponse.json({ templates });
});
