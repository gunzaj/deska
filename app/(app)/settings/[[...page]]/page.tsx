import type { Metadata } from "next";
import { SettingsRoute } from "@/components/settings/settings-route";

export const metadata: Metadata = { title: "Settings" };

/** Settings is a dialog now; its old URLs still open it (see SettingsRoute). */
export default function SettingsPage() {
  return <SettingsRoute />;
}
