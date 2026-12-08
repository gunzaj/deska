import type { Metadata } from "next";
import { QuickAddWindow } from "@/components/tasks/quick-add-window";
import { addText } from "@/lib/client/deska-link";

export const metadata: Metadata = { title: "Quick add" };
export const dynamic = "force-dynamic";

/**
 * The floating quick-add window (SPEC §4.6, D12), opened by the global
 * shortcut from any app. No sidebar or app data: just the input.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ text?: string | string[] }> }) {
  // `?text=`: what a `deska://add` link carries (DESIGN-PASS-2 §10). It is typed into the field and nothing else.
  const { text } = await searchParams;
  return <QuickAddWindow text={typeof text === "string" ? addText(text) : ""} />;
}
