import type { Metadata } from "next";
import { DesktopSettings } from "@/components/github/desktop-settings";

export const metadata: Metadata = { title: "Settings · Desktop" };

export default function DesktopSettingsPage() {
  return <DesktopSettings />;
}
