import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_BREAKDOWN_NOTE } from "@/lib/ai/breakdown";
import { startBreakdown } from "@/lib/ai/breakdown-service";
import { HttpError, issueNumberParams, route, storeUnavailable } from "@/lib/server/route";

export const dynamic = "force-dynamic";

/** Suggests sub-issues for this issue (SPEC §4.9); runs only when the user asks, and creates nothing. */
export const POST = route(
  { auth: "viewer", params: issueNumberParams, body: z.object({ note: z.string().trim().max(MAX_BREAKDOWN_NOTE).optional() }).strict(), invalid: "That note is not valid." },
  async ({ params, body }) => {
    const job = await startBreakdown(params.number, body.note ?? "").catch((e: unknown) => {
      throw storeUnavailable("/api/issues/[number]/breakdown", e);
    });
    if (!job) throw new HttpError(404, "not found");
    return NextResponse.json({ job });
  },
);
