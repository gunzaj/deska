import { Suspense, type ReactNode } from "react";
import { SettingsShell } from "@/components/settings/settings-shell";
// Read at build time on the server; the shell ships only the version string.
import pkg from "@/package.json";

/** The settings frame is shared by every settings page, so the column and the search keep their place between them. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <SettingsShell version={pkg.version}>{children}</SettingsShell>
    </Suspense>
  );
}
