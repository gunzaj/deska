"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons";
import { registerSurface } from "./focus-trap";
import { usePresence } from "./presence";

/**
 * Open popovers and dialogs, innermost last. Escape closes only the top one,
 * whichever element has focus (a popover's trigger stays focused inside a dialog).
 */
const layers: object[] = [];

/** Registers an open layer; `isTop()` says whether it should handle Escape. */
export function useLayer(open: boolean): () => boolean {
  const me = useRef({}).current;
  useEffect(() => {
    if (!open) return;
    layers.push(me);
    return () => {
      const i = layers.lastIndexOf(me);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [open, me]);
  return useCallback(() => layers[layers.length - 1] === me, [me]);
}

/**
 * A popover opened from inside another one (the time and repeat pickers in the
 * due date's popover) is a portal of its own, outside the outer panel in the
 * page. Its panel names every popover around it (`data-popover-within`), so a
 * click or a focus move into it does not count as leaving them. The names are
 * on the element from the start: a field in the inner panel takes the focus
 * while it mounts, before any effect could register it.
 */
const Nest = createContext("");

/** The corner of a popover that touches its trigger: where it grows from and shrinks to. */
export function popoverOrigin(above: boolean, align: "start" | "end"): string {
  return `${above ? "bottom" : "top"} ${align === "end" ? "right" : "left"}`;
}

/**
 * Floating panel anchored to a trigger, rendered in a portal so overflow on
 * scroll containers never clips it. Flips above / shifts left near edges.
 * After closing it fades out where it was: a still copy of its content
 * (`usePresence`), inert and click-through, and no longer a dialog. Escape,
 * outside clicks and focus are already the page's.
 */
export function Popover({
  anchor,
  open,
  onClose,
  children,
  align = "start",
  width,
  label = "Options",
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: "start" | "end";
  width?: number;
  /** The panel's accessible name: it is a dialog, and a dialog needs one. */
  label?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number; above: boolean } | null>(null);
  const isTop = useLayer(open);
  // Callers pass inline handlers; a ref keeps the listeners below from re-subscribing every render.
  const close = useRef(onClose);
  close.current = onClose;
  const id = useId();
  const around = useContext(Nest);
  const { mounted, closing } = usePresence(open, "--dur-1", panel);

  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    const p = panel.current;
    if (!a || !p) return;
    const w = p.offsetWidth;
    const h = p.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = align === "end" ? a.right - w : a.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const below = vh - a.bottom - 12;
    const above = a.top - 12;
    const flip = h > below && above > below;
    const maxH = Math.max(160, flip ? above : below);
    const top = flip ? Math.max(8, a.top - 4 - Math.min(h, maxH)) : a.bottom + 4;
    setPos({ top, left, maxH, above: flip });
  }, [anchor, align]);

  useLayoutEffect(() => {
    if (!open) {
      // It keeps its place while it fades out.
      if (!mounted) setPos(null);
      return;
    }
    place();
  }, [open, mounted, place]);

  useEffect(() => {
    if (!open) return;
    const within = (t: Node) => Boolean((t instanceof Element ? t : t.parentElement)?.closest(`[data-popover-within~="${id}"]`));
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t) || within(t)) return;
      close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && isTop()) {
        e.stopPropagation();
        close.current();
        anchor.current?.focus();
      }
    };
    // Tab out of the panel closes it; it must not stay open behind the focus.
    // Focus dropping to nothing — the row under it was replaced (the field
    // picker becoming the value picker), or the window lost focus — is not a
    // Tab out, and closing on it would shut the panel the user is using.
    const panelEl = panel.current;
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (!next || panelEl?.contains(next) || anchor.current?.contains(next) || within(next)) return;
      close.current();
    };
    panelEl?.addEventListener("focusout", onFocusOut);
    const ro = new ResizeObserver(place);
    if (panel.current) ro.observe(panel.current);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      panelEl?.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", place);
    };
  }, [open, anchor, place, isTop, id]);

  // Focus moved into the panel (its search field) on open. When the panel goes
  // away with focus still inside, hand it back to the trigger, not to <body>.
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  useEffect(() => {
    if (!open) return;
    // The trigger as it was on open: some callers clear their anchor as they close.
    const opener = anchorRef.current.current;
    const unregister = registerSurface(panel.current, opener ? [opener] : []);
    return () => {
      unregister();
      const at = document.activeElement;
      if (opener?.isConnected && (!at || at === document.body)) opener.focus({ preventScroll: true });
    };
  }, [open]);

  if (!mounted || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={panel}
      role={closing ? undefined : "dialog"}
      aria-label={closing ? undefined : label}
      aria-hidden={closing || undefined}
      inert={closing}
      data-popover=""
      data-closing={closing ? "" : undefined}
      data-popover-within={around || undefined}
      className={`${closing ? "anim-pop-out" : "anim-pop"} fixed z-50 flex flex-col overflow-hidden rounded-xl bg-popover shadow-pop`}
      // Until it is placed the panel is transparent, not `visibility: hidden`:
      // a hidden input can't take focus, so `autoFocus` inside would be lost.
      style={{
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        width,
        maxHeight: pos?.maxH,
        // It grows out of its trigger (DESIGN-PASS-2 §8.5), from whichever side that is.
        transformOrigin: popoverOrigin(pos?.above ?? false, align),
        ["--pop-y" as string]: pos?.above ? "4px" : undefined,
        opacity: pos ? undefined : 0,
        pointerEvents: pos && !closing ? undefined : "none",
      }}
    >
      <Nest.Provider value={`${around} ${id}`.trim()}>{closing ? null : children}</Nest.Provider>
    </div>,
    document.body,
  );
}

export type PickItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  hint?: ReactNode;
  checked?: boolean;
  section?: string;
};

/**
 * Searchable list used by filter pickers, the display menu and quick menus.
 * Arrow keys move, Enter/Space toggles, typing filters. With `onSearch` the
 * caller filters `items` itself (e.g. a ranked search) and gets the query.
 */
export function PickList({
  items,
  onPick,
  multi = false,
  placeholder = "Search…",
  autoFocus = true,
  emptyText = "No matches",
  footer,
  onSearch,
}: {
  items: PickItem[];
  onPick: (id: string) => void;
  multi?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  emptyText?: string;
  footer?: ReactNode;
  onSearch?: (q: string) => void;
}) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const needle = q.trim().toLowerCase();
  const shown = needle && !onSearch ? items.filter((i) => i.label.toLowerCase().includes(needle) || i.id.toLowerCase() === needle) : items;
  const capped = shown.slice(0, 300);

  useEffect(() => setActive(0), [needle]);
  // Also runs on mount, so a reopened picker doesn't keep the last query.
  const onSearchRef = useRef(onSearch);
  useEffect(() => {
    onSearchRef.current = onSearch;
  });
  useEffect(() => onSearchRef.current?.(q), [q]);
  useEffect(() => {
    list.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Icon name="search" size={13} className="text-faint" />
        <input
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={capped[active] ? `${listId}-${capped[active]!.id}` : undefined}
          className="h-9 min-w-0 flex-1 bg-transparent text-dsm outline-none placeholder:text-faint"
          onKeyDown={(e) => {
            // The keys of an input method (Enter takes its word) are not the list's.
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, capped.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const it = capped[Math.min(active, capped.length - 1)];
              if (it) onPick(it.id);
            }
          }}
        />
      </div>
      <div ref={list} id={listId} role="listbox" aria-label={placeholder} aria-multiselectable={multi} className="min-h-0 flex-1 overflow-y-auto p-1">
        {capped.length === 0 && (
          <p role="presentation" className="px-2 py-3 text-center text-faint">
            {emptyText}
          </p>
        )}
        {capped.map((it, idx) => {
          const prev = capped[idx - 1];
          return (
            <div key={it.id} role="presentation">
              {it.section && it.section !== prev?.section && (
                <p role="presentation" className="px-2 pb-1 pt-2 text-dxs font-semibold text-faint">
                  {it.section}
                </p>
              )}
              <button
                type="button"
                role="option"
                id={`${listId}-${it.id}`}
                aria-selected={it.checked ?? false}
                data-idx={idx}
                onMouseEnter={() => setActive(idx)}
                // Keep the caret in the search field, so the next pick can be typed straight away.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPick(it.id)}
                className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-dsm transition-colors ${idx === active ? "bg-hover" : ""}`}
              >
                {multi && (
                  <span
                    className={`grid size-3.5 shrink-0 place-items-center rounded border ${
                      it.checked ? "border-brand-border bg-brand text-brand-on" : "border-line-field"
                    }`}
                  >
                    {it.checked && <Icon name="check" size={10} strokeWidth={3} />}
                  </span>
                )}
                {it.icon && <span className="grid w-4 shrink-0 place-items-center">{it.icon}</span>}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {it.hint != null && <span className="shrink-0 text-dxs tabular-nums text-faint">{it.hint}</span>}
                {!multi && it.checked && <Icon name="check" size={13} className="text-brand-text" />}
              </button>
            </div>
          );
        })}
        {shown.length > capped.length && <p className="px-2 py-1.5 text-dxs text-faint">Keep typing to narrow {shown.length - capped.length} more…</p>}
      </div>
      {footer && <div className="border-t border-line p-1">{footer}</div>}
    </div>
  );
}

/** Kept here so the 30 files that import `btn` with a picker keep one import. */
export { btn } from "./button";
