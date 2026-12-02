import type { Metadata } from "next";
import { AiSettingsSection } from "@/components/github/ai-settings";

export const metadata: Metadata = { title: "Settings · AI" };

export default function AiSettingsPage() {
  return <AiSettingsSection />;
}
