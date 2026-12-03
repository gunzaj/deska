"use client";

import { useCallback, useState } from "react";
import { isColorTheme, type ColorTheme } from "@/lib/themes";

export type Theme = "system" | "light" | "dark";
export type { ColorTheme } from "@/lib/themes";

/** An attribute on `<html>`, absent for the default value ("system", "default"). */
function apply(attr: "data-theme" | "data-color-theme", value: string | null) {
  const el = document.documentElement;
  if (value === null) el.removeAttribute(attr);
  else el.setAttribute(attr, value);
}

/** What the server rendered on `<html>` (ADR-001): the stored appearance, or none for "system". */
function renderedTheme(): Theme {
  if (typeof document === "undefined") return "system";
  const t = document.documentElement.getAttribute("data-theme");
  return t === "light" || t === "dark" ? t : "system";
}

/** The same for the colour theme: none is "default". */
function renderedColorTheme(): ColorTheme {
  if (typeof document === "undefined") return "default";
  const t = document.documentElement.getAttribute("data-color-theme");
  return isColorTheme(t) ? t : "default";
}

function save(body: { theme: Theme } | { colorTheme: ColorTheme }) {
  void fetch("/api/settings/theme", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    /* a cosmetic setting is never worth an error */
  });
}

/**
 * The appearance (system, light, dark) and the colour theme, stored in the
 * app's settings (ADR-001): `localStorage` is emptied on every launch because
 * the window's port changes. A change shows at once; the save runs in the
 * background and a failure is ignored.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(renderedTheme);
  const [colorTheme, setColorThemeState] = useState<ColorTheme>(renderedColorTheme);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    apply("data-theme", t === "system" ? null : t);
    save({ theme: t });
  }, []);

  const setColorTheme = useCallback((t: ColorTheme) => {
    setColorThemeState(t);
    apply("data-color-theme", t === "default" ? null : t);
    save({ colorTheme: t });
  }, []);

  return { theme, setTheme, colorTheme, setColorTheme };
}
