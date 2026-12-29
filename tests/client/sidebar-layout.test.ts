import { describe, expect, it, vi } from "vitest";
import { setItemHidden } from "@/lib/client/sidebar-items";
import type { SidebarLayout } from "@/lib/tasks/model";

const saved: { sidebar: SidebarLayout | null }[] = [];
let sidebar: SidebarLayout | null = null;
vi.mock("@/components/tasks/notifications", () => ({ usePrefs: () => ({ prefs: { sidebar }, setPrefs: (p: { sidebar: SidebarLayout | null }) => saved.push(p) }) }));

import { useSidebarLayout } from "@/components/app/sidebar-customize";

describe("saving hidden sidebar items", () => {
  it("an Undo pressed later keeps the stars, the order and the sections changed since the hide", () => {
    sidebar = { order: [], hidden: [], favorites: ["/home"] };
    const atHide = useSidebarLayout();
    const now: SidebarLayout = { order: ["views", "tasks"], hidden: ["labels"], favorites: ["/home", "/epics"], items: { tasks: ["/tasks/today", "/tasks"] }, hiddenItems: ["/issues", "/backlog"] };
    void atHide.saveHiddenItems(setItemHidden(now, "/issues", false, () => true), now);
    expect(saved.at(-1)).toEqual({ sidebar: { ...now, hiddenItems: ["/backlog"] } });
  });
});
