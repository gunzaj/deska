import "./globals.css";
import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { InputModality } from "@/components/app/input-modality";
import { WindowActive } from "@/components/app/window-active";
import { accentStyle } from "@/lib/accent";
import { readColorTheme, readMacAccent, readTheme } from "@/lib/settings";

export const metadata: Metadata = {
  title: { default: "Deska", template: "%s · Deska" },
  description: "Fast triage, backlog and release planning on top of GitHub issues",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#151719" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every page renders per request, so the stored theme (ADR-001) is on <html>
  // from the first byte: no pre-paint script, no flash, and it survives a
  // relaunch (the window's origin, and with it localStorage, changes each time).
  await connection();
  const [theme, colorTheme, macAccent] = await Promise.all([readTheme(), readColorTheme(), readMacAccent()]);
  // The Mac app draws its own title bar (DESIGN-PASS-2 §5.1). Its pages come from
  // the app's own server on the same machine, so the server knows the frame.
  const desktop = process.env.DESKA_DESKTOP === "1" && process.platform === "darwin" ? "mac" : undefined;
  return (
    <html
      lang="en"
      data-theme={theme === "system" ? undefined : theme}
      data-color-theme={colorTheme === "default" ? undefined : colorTheme}
      // The Mac's accent (D-02): known here so the page can tell a change, and drawn here when the "mac" theme is on.
      data-mac-accent={macAccent ?? undefined}
      style={colorTheme === "mac" ? accentStyle(macAccent) : undefined}
      data-desktop={desktop}
    >
      <body>
        <WindowActive />
        <InputModality />
        {children}
      </body>
    </html>
  );
}
