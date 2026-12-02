import type { Metadata } from "next";
import { CloseSettings } from "@/components/github/close-settings";
import { GithubSettings } from "@/components/github/settings";
import { WritesSettings } from "@/components/github/writes-settings";

export const metadata: Metadata = { title: "Settings · GitHub" };

/** Signing in, writing back, and what a close sets: all three are about the GitHub account. */
export default function GithubSettingsPage() {
  return (
    <div>
      <GithubSettings />
      <div className="mt-8 border-t border-line pt-8">
        <WritesSettings />
      </div>
      <div className="mt-8 border-t border-line pt-8">
        <CloseSettings />
      </div>
    </div>
  );
}
