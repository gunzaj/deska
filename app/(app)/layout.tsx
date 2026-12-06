import { redirect } from "next/navigation";
import { getViewerLogin } from "@/lib/session";
import { headers } from "next/headers";
import { isSettingsWindow } from "@/desktop/settings-window";
import { readListPrefs, readTabs, readTasksOnly, readUiState } from "@/lib/settings";
import { TasksOnlyProvider } from "@/components/app/tasks-only";
import { desktopGuard } from "@/lib/desktop/guard";
import { needsFirstImport, needsProjectSetup } from "@/lib/server/project-setup";
import { AppProvider } from "@/components/app/provider";
import { AppShell } from "@/components/app/shell";

export const dynamic = "force-dynamic";

/**
 * Everything that needs the local user: the owner of the connected GitHub
 * token (SPEC §2.3). Without one, onboarding; in the desktop app without a
 * chosen project and field mapping, onboarding step 2; until the first import
 * from GitHub finished, its progress screen. The layout only checks that;
 * the browser loads issue rows and views from /api/data and /api/views once,
 * then filters locally across client-side navigation.
 *
 * Awaiting the data here instead overflowed the call stack in development:
 * React's dev-only async debug tracking records values a server component
 * awaits, and the full issue cache (thousands of rows) is too large for it.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewerLogin();
  if (!viewer) redirect("/onboarding");
  // "Tasks only": the user skipped GitHub, so no project setup or import is needed.
  const tasksOnly = desktopGuard() !== null && (await readTasksOnly());
  // Onboarding step 2 (D4): the desktop app needs a project and a field mapping first.
  if (!tasksOnly && desktopGuard() && (await needsProjectSetup())) redirect("/onboarding?step=2");
  // The first import (D5): its progress, never a half-filled list.
  if (!tasksOnly && desktopGuard() && (await needsFirstImport())) redirect("/importing");

  // Tabs come back after a relaunch in the desktop app only: the browser preview and e2e start fresh.
  const persistTabs = desktopGuard() !== null;
  const savedTabs = persistTabs ? await readTabs() : null;
  // The same for where the window was: recent issues, the last Settings and Home tab, the sidebar.
  const savedUi = persistTabs ? await readUiState() : null;
  // The desktop app's Settings window says so in its user agent: it gets the Settings frame, not the app's.
  const settingsWindow = isSettingsWindow((await headers()).get("user-agent"));
  // The built-in lists' saved filters and display options, so a page opens with them on the first frame.
  const listPrefs = await readListPrefs();

  return (
    <TasksOnlyProvider value={tasksOnly}>
      <AppProvider viewer={viewer} listPrefs={listPrefs}>
        <AppShell savedTabs={savedTabs} persistTabs={persistTabs} savedUi={savedUi} settingsWindow={settingsWindow}>
          {children}
        </AppShell>
      </AppProvider>
    </TasksOnlyProvider>
  );
}
