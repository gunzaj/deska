import { z } from "zod";
import { parseAccent } from "@/lib/accent";
import { route } from "@/lib/server/route";
import { readColorTheme, readMacAccent, readTheme, saveColorTheme, saveMacAccent, saveTheme } from "@/lib/settings";
import { COLOR_THEME_IDS } from "@/lib/themes";

export const dynamic = "force-dynamic";

const state = async () => ({ theme: await readTheme(), colorTheme: await readColorTheme(), macAccent: await readMacAccent() });

/**
 * The appearance (`theme`: system, light or dark), the colour theme
 * (`colorTheme`, lib/themes.ts) and the Mac's accent colour as the desktop app
 * reports it (`macAccent`, `#rrggbb` or null; D-02), all ADR-001. Public like
 * the mode switch: onboarding has the theme control before there is a local
 * user. The desktop guard and the origin check still apply. Local settings only.
 */
export const GET = route({ auth: "public" }, state);

const body = z
  .object({
    theme: z.enum(["system", "light", "dark"]).optional(),
    colorTheme: z.enum(COLOR_THEME_IDS).optional(),
    macAccent: z
      .string()
      .max(9)
      .refine((v) => parseAccent(v) !== null)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((b) => b.theme !== undefined || b.colorTheme !== undefined || b.macAccent !== undefined);

export const POST = route({ auth: "public", body, invalid: "invalid theme" }, async ({ body }) => {
  if (body.theme) await saveTheme(body.theme);
  if (body.colorTheme) await saveColorTheme(body.colorTheme);
  if (body.macAccent !== undefined) await saveMacAccent(body.macAccent);
  return state();
});
