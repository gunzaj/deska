import type { Metadata } from "next";
import { LocalDataSettings } from "@/components/github/local-data-settings";

export const metadata: Metadata = { title: "Settings · Data" };

export default function DataSettingsPage() {
  return <LocalDataSettings />;
}
