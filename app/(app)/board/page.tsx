import { redirect } from "next/navigation";
import { LOCAL_OWNER } from "@/lib/local-owner";
import { getStore } from "@/lib/store";
import { localToday } from "@/lib/tasks/dates";
import { getPrefs } from "@/lib/tasks/service";
import { resolveRelease } from "@/lib/views/rows";

/** Old /board links land on the current Release board. */
export default async function Board() {
  // The viewer's own calendar day, as the client computes it (v5 4.9).
  const today = localToday(new Date(), (await getPrefs(LOCAL_OWNER)).tz ?? undefined);
  const id = resolveRelease(await getStore(), "current", today);
  redirect(id ? `/releases/${id}` : "/backlog");
}
