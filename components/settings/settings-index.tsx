"use client";

// `/settings` on its own: the last settings page opened here, or General.
// Old `/settings#ai`-style links (bookmarks, and links older builds shipped)
// still land on the right page.
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  LEGACY_SETTINGS_ANCHORS,
  SETTINGS_LAST_PAGE_KEY,
  settingsHomePath,
} from "@/lib/client/settings-nav";
import { Skeleton } from "../ui/skeleton";
import { replaceStep } from "../app/tab-store";

export function SettingsIndex() {
  const router = useRouter();
  useEffect(() => {
    let anchor = "";
    try {
      anchor = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    } catch {
      anchor = "";
    }
    const legacy = anchor ? LEGACY_SETTINGS_ANCHORS[anchor] : undefined;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(SETTINGS_LAST_PAGE_KEY);
    } catch {
      stored = null;
    }
    const href = legacy
      ? `${settingsHomePath(legacy.page)}${legacy.highlight ? `?highlight=${legacy.highlight}` : ""}`
      : settingsHomePath(stored);
    // Replace the /settings step instead of leaving it behind: Back should
    // leave Settings, not bounce through the redirect again.
    replaceStep();
    router.replace(href);
  }, [router]);

  // The column is already there; the page itself is one navigation away.
  return (
    <div className="space-y-3 px-1" aria-hidden>
      <Skeleton className="h-4 w-36" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}
