"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { keyboardBusy } from "@/lib/client/keyboard";
import { FILTER_EVENT } from "../explorer/filter-bar";
import { RELATION_MENU, requestRelation, type RelationMode } from "../issue/relationships";
import { ISSUE_LIST_HELP, TASK_LIST_HELP } from "@/lib/client/shortcuts";
import { Kbd } from "../props";
import { useTasks } from "../tasks/store";
import { Dialog } from "../ui/dialog";
import { HELP_EVENT, PALETTE_EVENT } from "./palette";
import { useAppData } from "./provider";

const GROUPS: { title: string; keys: [string[], string][] }[] = [
  {
    title: "General",
    keys: [
      [["⌘", "K"], "Command palette: search issues, pages, actions"],
      [["?"], "Show keyboard shortcuts"],
      [["Q"], "Quick add a task"],
      [["⌘", "Z"], "Undo the last action (⌘ ⇧ Z does it again)"],
      [["⌘", "F"], "Search this list"],
      [["⌃", "⌘", "S"], "Show or hide the sidebar"],
      [["Esc"], "Close dialog / clear search"],
    ],
  },
  {
    title: "Navigation",
    keys: [
      [["G", "H"], "Home"],
      [["G", "T"], "Triage"],
      [["G", "M"], "My issues"],
      [["G", "D"], "Tasks inbox"],
      [["G", "I"], "All issues"],
      [["G", "B"], "Backlog"],
      [["G", "R"], "Current release"],
      [["G", "E"], "Epics"],
      [["G", "V"], "Views"],
    ],
  },
  {
    title: "Tabs",
    keys: [
      [["⌘", "click"], "Open an issue or page in a background tab (also middle-click)"],
      [["⌘", "⇧", "click"], "Open in a new tab and switch to it"],
      [["⌘", "T"], "New tab (desktop app)"],
      [["⌘", "W"], "Close tab"],
      [["⌘", "⇧", "T"], "Reopen closed tab"],
      [["⌘", "1", "–", "9"], "Go to tab"],
      [["⌘", "⇧", "[ ]"], "Previous / next tab"],
      [["⌘", "[ ]"], "Back / forward in the tab (also ⌘← / ⌘→ and the mouse's back / forward buttons)"],
    ],
  },
  {
    title: "Issue lists",
    keys: ISSUE_LIST_HELP.map((h): [string[], string] => [h.keys, h.label]),
  },
  {
    // The Issue menu's shortcuts: they act on the ticked rows, else the open issue, else the focused row.
    title: "Focused, selected or open issue",
    keys: [
      [["⌘", "↵"], "Open in a new tab"],
      [["⌘", "⇧", "O"], "Open on GitHub"],
      [["⌘", "⇧", "A"], "Add to Tasks"],
      [["⌘", "⇧", "M"], "Move to sprint"],
      [["⌘", "C"], "Copy the row: text, GitHub address and link"],
      [["⌘", "⌥", "C"], "Copy link"],
      [["⌘", "⇧", "C"], "Copy number"],
      [["⌘", "⇧", "W"], "Watch, or stop watching"],
      [["⌘", "⇧", "I"], "Suggest labels and priority (when AI assist is on)"],
    ],
  },
  {
    title: "Open issue: relationships",
    keys: RELATION_MENU.map(({ keys, mode }): [string[], string] => [
      keys,
      mode === "parent" ? "Change or remove parent" : mode === "blockedBy" ? "Mark as blocked by" : mode === "blocking" ? "Mark as blocking" : "Add relates to",
    ]),
  },
  {
    title: "Triage mode",
    keys: [
      [["1", "–", "4"], "Set Priority (1 is the highest)"],
      [["T"], "First mapped dimension (e.g. a team field)"],
      [["R"], "Release"],
      [["A"], "Assign"],
      [["S"], "Next issue"],
      [["←"], "Previous issue"],
      [["I"], "AI suggestion (when AI assist is on)"],
      [["Z"], "Snooze until a date"],
      [["Esc"], "Exit triage"],
    ],
  },
  {
    title: "Task lists",
    keys: [...TASK_LIST_HELP.map((h): [string[], string] => [h.keys, h.label]), [["⌘", "↵"], "Complete the focused or open task"], [["⌘", "⌫"], "Delete the focused or open task (Undo brings it back)"], [["Right-click"], "The row's menu"]],
  },
];

/** App-wide keys: G-then-X navigation, ? for help, F for filter. */
export function GlobalShortcuts() {
  const router = useRouter();
  const { data } = useAppData();
  const { openCompose } = useTasks();
  const [help, setHelp] = useState(false);
  const pendingG = useRef<number>(0);
  const pendingB = useRef<number>(0);

  useEffect(() => {
    const show = () => setHelp(true);
    window.addEventListener(HELP_EVENT, show);
    // The relationship keys act on the open issue: only while its section is on screen.
    const relationsShown = () => document.querySelector("[data-relationships]") != null;
    const onKey = (e: KeyboardEvent) => {
      // ⌥⇧P: change or remove the parent. By code, since ⌥ changes the character on a Mac.
      if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === "KeyP" && !keyboardBusy(e) && relationsShown()) {
        e.preventDefault();
        requestRelation("parent");
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Shift" || keyboardBusy(e)) return;
      const k = e.key.toLowerCase();
      if (Date.now() - pendingG.current < 1200) {
        const cur = data.meta.currentReleaseId;
        const dest: Record<string, string | null> = {
          h: "/home",
          t: "/triage",
          e: "/epics",
          m: "/my",
          d: "/tasks",
          i: "/issues",
          b: "/backlog",
          r: cur ? `/releases/${cur}` : null,
          v: "/views",
        };
        // Only a real destination is consumed: otherwise G then an unrelated key
        // (say X) swallowed the key and the list shortcut never ran.
        if (dest[k]) {
          pendingG.current = 0;
          // The second key belongs to the chord. Without this, list shortcuts
          // saw it too: G T on a focused row opened quick add as well as Triage.
          e.preventDefault();
          e.stopPropagation();
          router.push(dest[k]!);
          return;
        }
        pendingG.current = 0;
      }
      if (k === "g") {
        pendingG.current = Date.now();
        return;
      }
      if (Date.now() - pendingB.current < 1200) {
        pendingB.current = 0;
        const mode = ({ b: "blockedBy", x: "blocking", r: "relatesTo" } as Record<string, RelationMode>)[k];
        if (mode) {
          // Claimed like G's second key: X and R are list shortcuts too.
          e.preventDefault();
          e.stopPropagation();
          requestRelation(mode);
          return;
        }
      }
      if (k === "b" && relationsShown()) {
        pendingB.current = Date.now();
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
      } else if (k === "q") {
        e.preventDefault();
        openCompose();
      } else if (k === "f") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent(FILTER_EVENT));
      }
    };
    // Capture phase, so a chord's second key is claimed before the page's own handlers see it.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener(HELP_EVENT, show);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [router, data.meta.currentReleaseId, openCompose]);

  return (
    <Dialog open={help} onClose={() => setHelp(false)} label="Keyboard shortcuts" width={560} instant>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-dmd font-semibold">Keyboard shortcuts</p>
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(PALETTE_EVENT))} className="text-dxs text-faint hover:text-fg">
          Open palette
        </button>
      </div>
      <div className="grid gap-x-8 gap-y-5 p-4 sm:grid-cols-2">
        {GROUPS.map((g) => (
          <section key={g.title} className={g.title === "Issue lists" || g.title === "Task lists" || g.title === "Triage mode" ? "sm:col-span-2" : ""}>
            <h3 className="mb-1.5 text-dxs font-semibold text-faint">{g.title}</h3>
            <ul className={g.title === "Issue lists" || g.title === "Task lists" || g.title === "Triage mode" ? "grid gap-x-8 sm:grid-cols-2" : ""}>
              {g.keys.map(([keys, label]) => (
                <li key={label} className="flex min-h-8 items-center justify-between gap-3 py-1">
                  <span className="min-w-0 text-muted">{label}</span>
                  <span className="flex shrink-0 gap-1">
                    {keys.map((k, i) => (
                      <Kbd key={i}>{k}</Kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
