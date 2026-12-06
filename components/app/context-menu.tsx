"use client";

// Right-click menus (DESIGN-PASS-2 §6). The desktop app shows a native menu at
// the pointer; a browser shows the same items in the page. Either way the
// caller gets the item that was chosen and runs it: it knows which rows the
// menu was for.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { shortcutFor } from "@/desktop/menu-state";
import { isSeparator, type RowMenuEntry, type RowMenuItem, type RowMenuPick } from "@/desktop/row-menus";
import { acceleratorText } from "@/lib/client/commands";
import { Icon } from "../icons";
import { Popover } from "../ui/popover";

/** Show a menu at the pointer. Resolves with the choice, or null when the menu was dismissed. */
export type ShowMenu = (at: { clientX: number; clientY: number }, items: RowMenuItem[], label?: string) => Promise<RowMenuPick | null>;

const Ctx = createContext<ShowMenu | null>(null);
const none: ShowMenu = async () => null;

/** Outside the provider (tests rendering a piece of the app) there is no menu. */
export function useContextMenu(): ShowMenu {
  return useContext(Ctx) ?? none;
}

type Open = { seq: number; x: number; y: number; items: RowMenuItem[]; label: string };

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const seq = useRef(0);
  /** The open menu's promise, and where the keyboard was before it opened. */
  const pending = useRef<{ resolve: (p: RowMenuPick | null) => void; focus: HTMLElement | null } | null>(null);

  const settle = useCallback((pick: RowMenuPick | null) => {
    const p = pending.current;
    pending.current = null;
    setOpen(null);
    if (!p) return;
    // Back to the row the menu was opened on: what was chosen acts there, and the keyboard carries on from it.
    if (p.focus?.isConnected) p.focus.focus({ preventScroll: true });
    p.resolve(pick);
  }, []);

  const show = useCallback<ShowMenu>(
    (at, items, label = "Actions") => {
      const native = window.deska?.contextMenu;
      if (native) return native.show(items).catch(() => null);
      return new Promise((resolve) => {
        pending.current?.resolve(null);
        pending.current = { resolve, focus: document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null };
        setOpen({ seq: ++seq.current, x: at.clientX, y: at.clientY, items, label });
      });
    },
    [],
  );

  return (
    <Ctx.Provider value={show}>
      {children}
      {/* The popover opens beside an element: this one sits under the pointer. */}
      <span ref={anchor} aria-hidden className="pointer-events-none fixed size-0" style={{ left: open?.x ?? 0, top: open?.y ?? 0 }} />
      <Popover key={open?.seq ?? 0} anchor={anchor} open={open != null} onClose={() => settle(null)} label={open?.label ?? "Actions"} width={248}>
        {open && <MenuList items={open.items} label={open.label} onPick={settle} />}
      </Popover>
    </Ctx.Provider>
  );
}

const ITEM = "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-dsm outline-none";
const itemClass = (enabled: boolean) => `${ITEM} ${enabled ? "hover:bg-hover focus-visible:bg-hover active:bg-active" : "cursor-default text-faint"}`;

/** The menu in the page: ↑ and ↓ move, ↩ chooses, a submenu opens in place. */
function MenuList({ items, label, onPick }: { items: RowMenuItem[]; label: string; onPick: (p: RowMenuPick) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [mac, setMac] = useState(false);
  const enabledItems = () => [...(root.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? [])];
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    enabledItems()[0]?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const list = enabledItems();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
    if (to === null || !list.length) return;
    e.preventDefault();
    list[(to + list.length) % list.length]!.focus();
  };

  const choose = (i: RowMenuEntry) => onPick({ command: i.command, ...(i.arg !== undefined && { arg: i.arg }) });
  const keys = (i: RowMenuEntry) => {
    const s = i.arg === undefined && !i.submenu ? shortcutFor(i.command) : undefined;
    // ⌃⌘ shortcuts exist on a Mac only.
    if (!s || (!mac && s.accelerator.includes("Ctrl+Cmd"))) return null;
    // Shown as the menu bar shows it, and named for a screen reader the way ARIA names keys.
    return { text: acceleratorText(s.accelerator, mac), aria: s.accelerator.replace("CmdOrCtrl", mac ? "Meta" : "Control").replace("Cmd", "Meta").replace("Ctrl", "Control") };
  };

  return (
    <div ref={root} role="menu" aria-label={label} data-context-menu className="overflow-y-auto p-1" onKeyDown={onKeyDown}>
      {items.map((i, at) => {
        if (isSeparator(i)) return <div key={at} role="separator" className="mx-1 my-1 h-px bg-[var(--border-soft)]" />;
        const enabled = i.enabled !== false;
        if (!i.submenu) {
          const shortcut = keys(i);
          return (
            <button key={at} type="button" role="menuitem" aria-disabled={!enabled || undefined} aria-keyshortcuts={shortcut?.aria} data-command={i.command} onClick={() => enabled && choose(i)} className={itemClass(enabled)}>
              <span className="min-w-0 flex-1 truncate">{i.label}</span>
              {shortcut && (
                <span aria-hidden className="shrink-0 text-dxs text-faint">
                  {shortcut.text}
                </span>
              )}
            </button>
          );
        }
        const isOpen = expanded === at;
        const choice = i.submenu.some((s) => s.checked !== undefined);
        return (
          <div key={at}>
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              aria-disabled={!enabled || undefined}
              data-command={i.command}
              onClick={() => enabled && setExpanded(isOpen ? null : at)}
              className={itemClass(enabled)}
            >
              <span className="min-w-0 flex-1 truncate">{i.label}</span>
              <Icon name="chevronRight" size={12} className={`shrink-0 text-faint transition-transform ${isOpen ? "rotate-90" : ""}`} />
            </button>
            {isOpen && (
              <div role="menu" aria-label={i.label} className="mb-1 ml-3 border-l border-line-soft pl-1">
                {i.submenu.map((s, n) => {
                  const on = s.enabled !== false;
                  return (
                    <button
                      key={n}
                      type="button"
                      // One of them is ticked (the task's project): the group is a choice of one.
                      role={choice ? "menuitemradio" : "menuitem"}
                      aria-checked={choice ? Boolean(s.checked) : undefined}
                      aria-disabled={!on || undefined}
                      data-command={s.command}
                      data-arg={s.arg}
                      onClick={() => on && choose(s)}
                      className={itemClass(on)}
                    >
                      <span className="min-w-0 flex-1 truncate">{s.label}</span>
                      {s.checked && <Icon name="check" size={12} className="shrink-0 text-faint" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
