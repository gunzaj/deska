import type { Metadata } from "next";
import { SettingsIndex } from "@/components/settings/settings-index";

export const metadata: Metadata = { title: "Settings" };

/** The bare `/settings` URL hands over to the page last opened here; see SettingsIndex. */
export default function SettingsPage() {
  return <SettingsIndex />;
}
