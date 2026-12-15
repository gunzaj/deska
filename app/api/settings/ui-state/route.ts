import { z } from "zod";
import { SIDEBAR } from "@/lib/client/sidebar-size";
import { HIDDEN_FIELDS_MAX, ISSUE_FIELD, parseUiState } from "@/lib/client/ui-state";
import { route } from "@/lib/server/route";
import { readUiState, saveUiState } from "@/lib/settings";

export const dynamic = "force-dynamic";

const body = z
  .object({
    recent: z.array(z.number().int().positive()).max(50),
    settingsPage: z.string().max(40).nullable(),
    homeTab: z.string().max(40).nullable(),
    compactTasks: z.boolean(),
    hideDailyProgress: z.boolean(),
    progressProjects: z.array(z.string().regex(/^[a-z0-9-]{1,64}$/i)).max(500),
    hiddenIssueFields: z.array(z.string().regex(ISSUE_FIELD)).max(HIDDEN_FIELDS_MAX),
    sidebarHidden: z.boolean(),
    sidebarCollapsed: z.boolean(),
    sidebarWidth: z.number().int().min(SIDEBAR.min).max(SIDEBAR.max).nullable(),
  })
  .partial()
  .strict();

/**
 * Where the window was (DESIGN-PASS-2 §7.8): recent issues, the last Settings
 * and Home tab, the sidebar (shown, its width, icons only). A change to some of them; the rest stay. Local
 * setting only (ADR-001: `localStorage` is emptied on every launch).
 */
export const POST = route({ auth: "viewer", body, invalid: "invalid state" }, async ({ body }) => {
  const next = parseUiState({ ...(await readUiState()), ...body });
  await saveUiState(next);
  return { ok: true };
});
