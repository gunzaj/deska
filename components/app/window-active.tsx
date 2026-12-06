"use client";

import { useEffect } from "react";

/**
 * Says on `<html>` whether this is the key window (DESIGN-PASS-2 §5.1):
 * `data-window-active="false"` while another window or app is in front, and
 * the styles in app/styles/window.css turn selections grey. The desktop app
 * says so from the BrowserWindow's own focus and blur; a browser tab uses the
 * window's.
 */
export function WindowActive() {
  useEffect(() => {
    const set = (active: boolean) => document.documentElement.setAttribute("data-window-active", String(active));
    set(document.hasFocus());
    const off = window.deska?.onWindowActive?.(set);
    if (off) return off;
    const focus = () => set(true);
    const blur = () => set(false);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return null;
}
