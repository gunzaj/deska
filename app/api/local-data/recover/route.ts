import { z } from "zod";
import { recoverDatabase } from "@/lib/backup/recover";
import { retryOpenDatabase, startDesktopServices } from "@/lib/desktop/startup";
import { localData } from "@/lib/server/local-data-http";
import { route } from "@/lib/server/route";

export const dynamic = "force-dynamic";

/**
 * After the database failed to open (D8): restore the latest backup, or start
 * empty. Only valid while the database is in the failed state; the desktop
 * shell calls it from its own dialog. `retry` is for a database that is open
 * in another process: it opens it again and never moves it aside (the other
 * two modes are refused for it).
 */
export const POST = route({ auth: "public", body: z.object({ mode: z.enum(["restore", "fresh", "retry"]) }).strict(), invalid: "invalid mode" }, ({ body }) =>
  localData<unknown>(() => (body.mode === "retry" ? retryOpenDatabase() : recoverDatabase(body.mode, () => process.env.DESKA_DESKTOP === "1" && startDesktopServices()))),
);
