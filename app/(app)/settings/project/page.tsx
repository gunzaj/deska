import type { Metadata } from "next";
import { ProjectSettings } from "@/components/github/project-settings";

export const metadata: Metadata = { title: "Settings · Project and fields" };

export default function ProjectSettingsPage() {
  return <ProjectSettings />;
}
