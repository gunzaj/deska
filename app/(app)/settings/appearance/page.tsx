import type { Metadata } from "next";
import { AppearanceSettings } from "@/components/settings/appearance-settings";

export const metadata: Metadata = { title: "Settings · Appearance" };

export default function AppearanceSettingsPage() {
  return <AppearanceSettings />;
}
