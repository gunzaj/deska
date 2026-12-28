"use client";

import { useEffect, useState } from "react";
import { resolveSidebar, type SidebarLayout, type SidebarSection } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { Dialog } from "../ui/dialog";
import { usePrefs } from "../tasks/notifications";

/** Fired by the ⌘K palette to open the dialog from anywhere. */
export const CUSTOMIZE_SIDEBAR_EVENT = "deska:customize-sidebar";

export const SECTION_LABELS: Record<SidebarSection, string> = {
  tasks: "Tasks",
  projects: "Projects",
  labels: "Labels",
  workspace: "GitHub",
  views: "Views",
  teams: "First dimension",
};

/** The viewer's sidebar sections in their order, with saves that persist to prefs. */
export function useSidebarLayout() {
  const { prefs, setPrefs } = usePrefs();
  const layout = prefs.sidebar;
  const sections = resolveSidebar(layout);
  // Favorites and the order of the items are not this dialog's to change: a save or a Reset here keeps them.
  const kept = { ...(layout?.favorites && { favorites: layout.favorites }), ...(layout?.items && { items: layout.items }) };
  // Pages hidden one by one stay hidden through a change of sections; Reset shows them again.
  const gone = layout?.hiddenItems?.length ? { hiddenItems: layout.hiddenItems } : {};
  const save = (next: { id: SidebarSection; hidden: boolean }[] | null) =>
    setPrefs({
      sidebar: next
        ? { order: next.map((s) => s.id), hidden: next.filter((s) => s.hidden).map((s) => s.id), ...kept, ...gone }
        : Object.keys(kept).length
          ? { order: [], hidden: [], ...kept }
          : null,
    });
  /** Save the favorites and the item order (sidebar-items.ts); the sections stay as they are. */
  const saveItems = (change: Pick<SidebarLayout, "favorites" | "items">) =>
    setPrefs({ sidebar: { order: layout?.order ?? [], hidden: layout?.hidden ?? [], ...(change.favorites && { favorites: change.favorites }), ...(change.items && { items: change.items }), ...gone } });
  /**
   * Save which single items are hidden (right-click › Hide from Sidebar); everything else stays as it is
   * in `now`, which an Undo pressed later passes: this layout is the one from when its toast was made.
   */
  const saveHiddenItems = (hiddenItems: string[], now = layout) =>
    setPrefs({ sidebar: { ...now, order: now?.order ?? [], hidden: now?.hidden ?? [], hiddenItems: hiddenItems.length ? hiddenItems : undefined } });
  return { layout, sections, save, saveItems, saveHiddenItems };
}

/** Show, hide and reorder sidebar sections. Changes apply as you make them. */
export function CustomizeSidebarDialog({
  open,
  onClose,
  hiddenItems = [],
  onShowItem,
}: {
  open: boolean;
  onClose: () => void;
  /** Pages and projects hidden one by one, with the names the sidebar shows them under. */
  hiddenItems?: { key: string; label: string }[];
  onShowItem?: (key: string) => void;
}) {
  const { sections, save } = useSidebarLayout();
  const [rows, setRows] = useState(sections);
  useEffect(() => {
    if (open) setRows(sections);
    // Seed from prefs each time the dialog opens; edits go straight back to
    // prefs, so a later change to `sections` must not reset the rows mid-edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const apply = (next: typeof rows) => {
    setRows(next);
    void save(next);
  };
  /** Swap a section with its neighbour. */
  const move = (id: SidebarSection, by: -1 | 1) => {
    const i = rows.findIndex((r) => r.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j]!, next[i]!];
    apply(next);
  };
  const toggle = (id: SidebarSection) => apply(rows.map((r) => (r.id === id ? { ...r, hidden: !r.hidden } : r)));
  const reset = () => {
    setRows(resolveSidebar(null));
    void save(null);
  };

  return (
    <Dialog open={open} onClose={onClose} label="Customize Sidebar" width={380}>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-dmd font-semibold">Customize Sidebar</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover active:bg-active hover:text-fg">
          <Icon name="x" size={14} />
        </button>
      </div>
      <ul className="px-2 py-2" aria-label="Sidebar sections">
        {rows.map((r, at) => (
          <li key={r.id} className="flex h-8 items-center gap-2 rounded-md px-2 hover:bg-hover active:bg-active">
            <label className="flex min-w-0 flex-1 items-center gap-2 text-dsm">
              <input type="checkbox" checked={!r.hidden} onChange={() => toggle(r.id)} aria-label={`Show ${SECTION_LABELS[r.id]}`} />
              <span className={`truncate ${r.hidden ? "text-faint" : "text-fg"}`}>{SECTION_LABELS[r.id]}</span>
            </label>
            <button
              type="button"
              onClick={() => move(r.id, -1)}
              disabled={at === 0}
              aria-label={`Move ${SECTION_LABELS[r.id]} up`}
              className="grid size-6 place-items-center rounded text-faint hover:bg-active hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Icon name="chevronDown" size={13} className="rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => move(r.id, 1)}
              disabled={at === rows.length - 1}
              aria-label={`Move ${SECTION_LABELS[r.id]} down`}
              className="grid size-6 place-items-center rounded text-faint hover:bg-active hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Icon name="chevronDown" size={13} />
            </button>
          </li>
        ))}
      </ul>
      {hiddenItems.length > 0 && (
        <div className="border-t border-line px-2 py-2">
          <h3 className="px-2 pb-1 text-dxs font-semibold text-muted">Hidden pages</h3>
          <ul aria-label="Hidden pages">
            {hiddenItems.map((i) => (
              <li key={i.key} className="flex h-8 items-center gap-2 rounded-md px-2 text-dsm">
                <span className="min-w-0 flex-1 truncate text-faint">{i.label}</span>
                <button type="button" onClick={() => onShowItem?.(i.key)} aria-label={`Show ${i.label}`} className="rounded px-1.5 py-0.5 text-dxs text-muted hover:bg-hover active:bg-active hover:text-fg">
                  Show
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-dxs text-faint">
        <span>Hidden pages stay reachable from ⌘K.</span>
        <button type="button" onClick={reset} className="rounded px-1.5 py-0.5 text-muted hover:bg-hover active:bg-active hover:text-fg">
          Reset
        </button>
      </div>
    </Dialog>
  );
}
