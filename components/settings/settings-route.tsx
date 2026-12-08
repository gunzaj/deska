"use client";

// Settings used to be pages: `/settings/ai`, plain `/settings`, and before
// that anchors such as `/settings#ai`. Bookmarks, saved tabs and links older
// builds shipped still name them, so each opens the Settings dialog at the page
// (and row) it named, over the start page.
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { isSettingsPageId, LEGACY_SETTINGS_ANCHORS, settingsPageForPath } from "@/lib/client/settings-nav";
import { replaceStep } from "../app/tab-store";
import { openSettings } from "./store";

function Opener() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    let anchor = "";
    try {
      anchor = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    } catch {
      anchor = "";
    }
    const legacy = anchor ? LEGACY_SETTINGS_ANCHORS[anchor] : undefined;
    const named = settingsPageForPath(pathname);
    if (named) openSettings({ page: named.id, highlight: params.get("highlight") });
    else if (legacy && isSettingsPageId(legacy.page)) openSettings({ page: legacy.page, highlight: legacy.highlight });
    else openSettings();
    // Replace this step instead of leaving it behind: Back should not open Settings again.
    replaceStep();
    router.replace("/");
    // Once, for the URL this was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

export function SettingsRoute() {
  return (
    <Suspense fallback={null}>
      <Opener />
    </Suspense>
  );
}
