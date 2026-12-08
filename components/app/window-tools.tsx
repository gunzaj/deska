"use client";

// The window's own tools (DESIGN-PASS-2 §9): the one New button and search, at
// the top right of every page. They used to sit in the sidebar, which is for
// navigation now. The bell sits at the top left, before Back and Forward
// (TitlebarCluster in tabs.tsx); here only on a narrow screen, whose tab strip
// is hidden.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { shortcutFor } from "@/desktop/menu-state";
import { acceleratorText } from "@/lib/client/commands";
import { EDITING_OFF } from "@/lib/client/edit";
import { Icon } from "../icons";
import { openCreateIssue } from "../issue/create-issue";
import { Kbd } from "../props";
import { NotificationBell } from "../tasks/notifications";
import { NewLabelDialog, ProjectDialog } from "../tasks/organize";
import { RambleDialog } from "../tasks/ramble";
import { useTasks } from "../tasks/store";
import { SaveTaskViewDialog } from "../tasks/task-views";
import { btn } from "../ui/button";
import { Popover } from "../ui/popover";
import { PALETTE_EVENT } from "./palette";
import { useAppData } from "./provider";
import { useTasksOnly } from "./tasks-only";

export function openPalette() {
  window.dispatchEvent(new CustomEvent(PALETTE_EVENT));
}

/** What the New menu can make. The dialogs it opens live here, so they are there whatever the sidebar shows. */
type NewKind = "project" | "label" | "taskView" | "ramble";
type NewItem = { id: string; label: string; keys?: string | null; disabled?: string | null; run: () => void } | "separator";

/**
 * One New button (D-11): a click makes a task, the arrow beside it lists
 * everything else that can be made. The only filled button on a page.
 */
function NewButton() {
  const { openCompose } = useTasks();
  const { data } = useAppData();
  const { meta } = data;
  const tasksOnly = useTasksOnly();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<NewKind | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // Read after mount: the server render knows neither the app nor the keyboard.
  const [keys, setKeys] = useState<{ task: string; issue: string | null }>({ task: "Q", issue: null });
  useEffect(() => {
    if (!window.deska) return;
    // ⌘N and ⇧⌘N belong to the menu bar: a browser keeps them for its own windows.
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    setKeys({ task: acceleratorText(shortcutFor("task.new")!.accelerator, mac), issue: acceleratorText(shortcutFor("issue.new")!.accelerator, mac) });
  }, []);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus({ preventScroll: true });
  }, [open]);

  const items: NewItem[] = [
    { id: "task", label: "New Task", keys: keys.task, run: () => openCompose() },
    ...(tasksOnly ? [] : [{ id: "issue", label: "New Issue…", keys: keys.issue, disabled: meta.writeMode ? null : (meta.editOffReason ?? EDITING_OFF), run: () => openCreateIssue() }]),
    { id: "ramble", label: "Ramble…", run: () => setKind("ramble") },
    "separator",
    { id: "project", label: "New Project…", run: () => setKind("project") },
    { id: "label", label: "New Label…", run: () => setKind("label") },
    { id: "task-view", label: "New Task View…", run: () => setKind("taskView") },
    ...(tasksOnly ? [] : [{ id: "view", label: "New View", run: () => router.push("/views/new") }]),
  ];

  const onKeyDown = (e: KeyboardEvent) => {
    const list = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
    if (to === null || !list.length) return;
    e.preventDefault();
    list[(to + list.length) % list.length]!.focus();
  };

  return (
    <>
      <div ref={anchor} className="flex shrink-0" data-new>
        <button type="button" onClick={() => openCompose()} aria-label="New Task" title={`New Task (${keys.task})`} data-new-button className={`${btn.primary} rounded-r-none pr-2`}>
          <Icon name="plus" size={14} />
          <span>New</span>
        </button>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label="New…"
          title="New Issue, Project, Label or View"
          aria-haspopup="menu"
          aria-expanded={open}
          data-new-menu-button
          className={`${btn.primary} rounded-l-none border-l border-[color-mix(in_srgb,var(--brand-on)_22%,transparent)] px-1`}
        >
          <Icon name="chevronDown" size={12} />
        </button>
      </div>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label="New" width={224}>
        <div ref={menu} role="menu" aria-label="New" data-new-menu className="p-1" onKeyDown={onKeyDown}>
          {items.map((i, at) =>
            i === "separator" ? (
              <div key={at} role="separator" className="mx-1 my-1 h-px bg-[var(--border-soft)]" />
            ) : (
              <button
                key={i.id}
                type="button"
                role="menuitem"
                aria-disabled={i.disabled ? true : undefined}
                title={i.disabled ?? undefined}
                data-new-item={i.id}
                onClick={() => {
                  if (i.disabled) return;
                  setOpen(false);
                  i.run();
                }}
                className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-dsm outline-none ${i.disabled ? "cursor-default text-faint" : "hover:bg-hover focus-visible:bg-hover active:bg-active"}`}
              >
                <span className="min-w-0 flex-1 truncate">{i.label}</span>
                {i.keys && (
                  <span aria-hidden className="shrink-0 text-dxs text-faint">
                    {i.keys}
                  </span>
                )}
              </button>
            ),
          )}
        </div>
      </Popover>
      <ProjectDialog open={kind === "project"} onClose={() => setKind(null)} />
      <NewLabelDialog open={kind === "label"} onClose={() => setKind(null)} />
      <SaveTaskViewDialog open={kind === "taskView"} onClose={() => setKind(null)} />
      <RambleDialog open={kind === "ramble"} onClose={() => setKind(null)} />
    </>
  );
}

/** Search for the whole app: opens the command palette, as ⌘K does. */
function SearchButton() {
  return (
    <button type="button" onClick={openPalette} aria-label="Search" title="Search or jump to… (⌘K)" data-search-button className={`${btn.ghost} gap-2 px-2`}>
      <Icon name="search" size={14} />
      <span className="hidden lg:inline">Search</span>
      <span className="hidden lg:inline">
        <Kbd>⌘K</Kbd>
      </span>
    </button>
  );
}

export function WindowTools({ className = "" }: { className?: string }) {
  return (
    <div className={`flex shrink-0 items-center gap-1 ${className}`} data-window-tools data-window-drag>
      <NewButton />
      <SearchButton />
      <div className="md:hidden">
        <NotificationBell />
      </div>
    </div>
  );
}
