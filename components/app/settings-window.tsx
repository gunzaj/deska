"use client";

// Settings is its own window in the desktop app (DESIGN-PASS-2 §7.9, D-09).
// The main window hands anything under /settings to it; the Settings window
// hands every other page back. In a browser there is one window and Settings
// stays a page in it.
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { replaceStep } from "./tab-store";

const Ctx = createContext(false);

/** True in the desktop app's Settings window (the server says so, from the window's user agent). */
export const useInSettingsWindow = () => useContext(Ctx);

export function SettingsWindowProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const isSettingsPath = (path: string) => path === "/settings" || path.startsWith("/settings/") || path.startsWith("/settings?") || path.startsWith("/settings#");

/** The in-app address a click is about to open, or null (another site, a download, a new tab, not a link). */
function linkTarget(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!a || a.target === "_blank" || a.hasAttribute("download")) return null;
  const url = new URL(a.href, window.location.href);
  return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : null;
}

/**
 * Open a Settings page: in the desktop app's main window that is the Settings
 * window; everywhere else it is a page to go to.
 */
export function openSettingsPage(path: string, go: (path: string) => void, inSettingsWindow: boolean): void {
  const bridge = typeof window === "undefined" ? undefined : window.deska?.settings;
  if (bridge && !inSettingsWindow) void bridge.open(path);
  else go(path);
}

/** `openSettingsPage` with this window's router. */
export function useOpenSettings(): (path?: string) => void {
  const router = useRouter();
  const inSettingsWindow = useInSettingsWindow();
  return (path = "/settings") => openSettingsPage(path, (p) => router.push(p), inSettingsWindow);
}

/**
 * The main window's side: a link to Settings opens the Settings window, and a
 * page the Settings window sends here is opened. A /settings address loaded
 * here directly (a tab restored from an older build) still shows Settings as a
 * page, as a browser does: nothing is lost, and nothing bounces.
 */
export function MainWindowLinks() {
  const router = useRouter();

  useEffect(() => {
    const bridge = window.deska?.settings;
    if (!bridge) return;
    const onClick = (e: MouseEvent) => {
      const target = linkTarget(e);
      if (!target || !isSettingsPath(target)) return;
      e.preventDefault();
      e.stopPropagation();
      void bridge.open(target);
    };
    // Capture: before the link's own handler starts a navigation.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => window.deska?.onNavigate?.((to) => router.push(to)), [router]);

  return null;
}

/**
 * The Settings window's side: it shows Settings and nothing else. A link to
 * any other page of the app opens in the main window, and a Settings page
 * asked for from the main window (a "Open Settings" link there) is shown here.
 */
export function SettingsWindowLinks() {
  const router = useRouter();
  const path = usePathname();
  /** The last Settings page shown: where this window stays when asked for something else. */
  const last = useRef("/settings");

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = linkTarget(e);
      if (!target || isSettingsPath(target)) return;
      e.preventDefault();
      e.stopPropagation();
      void window.deska?.settings?.openInMain(target);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => window.deska?.onNavigate?.((to) => isSettingsPath(to) && router.push(to)), [router]);

  useEffect(() => {
    if (isSettingsPath(path)) {
      last.current = path;
      return;
    }
    void window.deska?.settings?.openInMain(`${path}${window.location.search}${window.location.hash}`);
    replaceStep();
    router.replace(last.current);
  }, [path, router]);

  return null;
}
