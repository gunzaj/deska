import { z } from "zod";
import { HttpError, route } from "@/lib/server/route";
import { isCompleteDate, isTimeZone, zonedToUtc } from "@/lib/tasks/dates";
import { taskRepo } from "@/lib/tasks/repo";

export const dynamic = "force-dynamic";

const query = z.union([
  z.object({ projectId: z.string().uuid().toLowerCase() }).strict(),
  z.object({ today: z.string().refine(isCompleteDate), tz: z.string().max(100).refine(isTimeZone) }).strict(),
]);

export const GET = route({ auth: "viewer", query, invalid: "invalid progress query" }, async ({ owner, query, req }) => {
  if (req.nextUrl.searchParams.size !== Object.keys(query).length) throw new HttpError(400, "invalid progress query");
  if ("projectId" in query) return { done: await taskRepo().doneCount(owner, query) };
  const { today, tz } = query;
  const start = zonedToUtc(today, "00:00", tz);
  const end = zonedToUtc(today, "24:00", tz);
  return { done: await taskRepo().doneCount(owner, { today, start, end }) };
});
