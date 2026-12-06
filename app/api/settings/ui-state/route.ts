import { z } from "zod";
import { parseUiState } from "@/lib/client/ui-state";
import { route } from "@/lib/server/route";
import { readUiState, saveUiState } from "@/lib/settings";

export const dynamic = "force-dynamic";

const body = z
  .object({
    recent: z.array(z.number().int().positive()).max(50),
    settingsPage: z.string().max(40).nullable(),
    homeTab: z.string().max(40).nullable(),
    sidebarHidden: z.boolean(),
  })
  .partial()
  .strict();

/**
 * Where the window was (DESIGN-PASS-2 §7.8): recent issues, the last Settings
 * and Home tab, the sidebar. A change to some of them; the rest stay. Local
 * setting only (ADR-001: `localStorage` is emptied on every launch).
 */
export const POST = route({ auth: "viewer", body, invalid: "invalid state" }, async ({ body }) => {
  const next = parseUiState({ ...(await readUiState()), ...body });
  await saveUiState(next);
  return { ok: true };
});
