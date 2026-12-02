import type { Metadata } from "next";
import { GeneralSettings } from "@/components/tasks/general-settings";

export const metadata: Metadata = { title: "Settings · General" };

export default function GeneralSettingsPage() {
  return <GeneralSettings />;
}
