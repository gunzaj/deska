import { z } from "zod";
import { route } from "@/lib/server/route";
import { readColorTheme, readTheme, saveColorTheme, saveTheme } from "@/lib/settings";
import { COLOR_THEME_IDS } from "@/lib/themes";

export const dynamic = "force-dynamic";

/**
 * The appearance (`theme`: system, light or dark) and the colour theme
 * (`colorTheme`, lib/themes.ts), both ADR-001. Public like the mode switch:
 * onboarding has the theme control before there is a local user. The desktop
 * guard and the origin check still apply. Local settings only.
 */
export const GET = route({ auth: "public" }, async () => ({ theme: await readTheme(), colorTheme: await readColorTheme() }));

const body = z
  .object({ theme: z.enum(["system", "light", "dark"]).optional(), colorTheme: z.enum(COLOR_THEME_IDS).optional() })
  .strict()
  .refine((b) => b.theme !== undefined || b.colorTheme !== undefined);

export const POST = route({ auth: "public", body, invalid: "invalid theme" }, async ({ body }) => {
  if (body.theme) await saveTheme(body.theme);
  if (body.colorTheme) await saveColorTheme(body.colorTheme);
  return { theme: await readTheme(), colorTheme: await readColorTheme() };
});
