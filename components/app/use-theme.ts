"use client";

import { useCallback, useEffect, useState } from "react";
import { ACCENT_TOKENS, accentTokens, parseAccent } from "@/lib/accent";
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

/** The Mac's accent the server knew when it rendered the page (D-02), or null. */
function renderedMacAccent(): string | null {
  if (typeof document === "undefined") return null;
  return parseAccent(document.documentElement.getAttribute("data-mac-accent"));
}

/**
 * The "mac" colour theme is the base palette with the accent tokens derived
 * from the Mac's accent set on `<html>`. Any other theme, or no known accent,
 * has none of them set.
 */
export function applyMacAccent(el: HTMLElement, on: boolean, accent: string | null): void {
  const tokens = on ? accentTokens(accent) : null;
  for (const t of ACCENT_TOKENS) {
    if (tokens) el.style.setProperty(t, tokens[t]);
    else el.style.removeProperty(t);
  }
  if (accent) el.setAttribute("data-mac-accent", accent);
  else el.removeAttribute("data-mac-accent");
}

type ThemeBody = { theme: Theme } | { colorTheme: ColorTheme } | { macAccent: string | null };
let saving: Promise<void> = Promise.resolve();

/**
 * Saves one after another, in the order they were made: clicking through the
 * swatches sends several, and the server must keep the last one picked, not
 * the one whose request happened to finish last.
 */
export function saveTheme(body: ThemeBody, send: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  saving = saving.then(() =>
    send("/api/settings/theme", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then(
      () => undefined,
      () => undefined, // a cosmetic setting is never worth an error
    ),
  );
  return saving;
}

const save = (body: ThemeBody) => void saveTheme(body);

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

  const [macAccent, setMacAccent] = useState<string | null>(renderedMacAccent);

  const setColorTheme = useCallback(
    (t: ColorTheme) => {
      setColorThemeState(t);
      apply("data-color-theme", t === "default" ? null : t);
      applyMacAccent(document.documentElement, t === "mac", macAccent);
      save({ colorTheme: t });
    },
    [macAccent],
  );

  // The desktop app knows the Mac's accent and says when it changes (System
  // Settings › Appearance). A new one is drawn at once and saved, so the next
  // page comes from the server already in it. A browser has no bridge: the
  // "mac" theme is then the base palette.
  useEffect(() => {
    const bridge = window.deska?.accent;
    if (!bridge) return;
    let live = true;
    const take = (raw: unknown) => {
      const next = parseAccent(raw);
      if (!live || next === renderedMacAccent()) return;
      setMacAccent(next);
      applyMacAccent(document.documentElement, renderedColorTheme() === "mac", next);
      save({ macAccent: next });
    };
    void bridge.get().then(take, () => undefined);
    const off = bridge.onChange(take);
    return () => {
      live = false;
      off();
    };
  }, []);

  return { theme, setTheme, colorTheme, setColorTheme, macAccent };
}
