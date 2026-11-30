import { lookupIssue } from "@/lib/server/lookup";
import { issueNumberParams, route } from "@/lib/server/route";

export const dynamic = "force-dynamic";

/**
 * Bring an issue the cache doesn't hold into it, by number (one closed before
 * the import window). Reads from GitHub only; POST because it writes the cache.
 */
export const POST = route({ auth: "viewer", params: issueNumberParams, invalid: "bad issue number" }, async ({ params }) => lookupIssue(params.number));
