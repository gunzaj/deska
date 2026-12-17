"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { groupId, rowKey, type NavRow } from "@/lib/client/list-nav";
import { ROW_H } from "@/lib/density";
import { DEFAULT_PROPS, dimensionLabel, type DisplayProp, type Group } from "@/lib/client/explorer";
import { clampWidth, columnWidth, handleStep, type ColumnWidths, type TableColumn } from "@/lib/client/table-columns";
import { isDimKey } from "@/lib/sync/field-map";
import { VIEW_LIMITS } from "@/lib/views/view";
import type { ClientIssue, DimKey } from "@/lib/client/types";
import { Icon } from "../icons";
import { Avatar, OptionDot, PriorityIcon, StatusIcon } from "../props";
import { useAppData } from "../app/provider";
import { useCells } from "./cells";

const GROUP_H = 36;

type Flat = { kind: "group"; group: Group; collapsed: boolean } | { kind: "issue"; issue: ClientIssue; key: string };

function useViewport(ref: React.RefObject<HTMLElement | null>) {
  const [vp, setVp] = useState({ top: 0, height: 800 });
  const stop = useRef<(() => void) | null>(null);
  const watch = useCallback(() => {
    const el = ref.current;
    if (!el) return null;
    const update = () => setVp({ top: el.scrollTop, height: el.clientHeight });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [ref]);
  // Before paint, so the first frame shows the right rows.
  useLayoutEffect(() => {
    stop.current = watch();
    return () => {
      stop.current?.();
      stop.current = null;
    };
  }, [watch]);
  // The scroller is an ancestor: when React re-runs effects (development's
  // double mount), its ref is attached again only after this component's layout
  // effect, which then found no element and never listened. The window of
  // rendered rows stayed at the top and a scrolled list was blank.
  useEffect(() => {
    if (!stop.current) stop.current = watch();
  }, [watch]);
  return vp;
}

function GroupHeader({ group, collapsed, onToggle }: { group: Group; collapsed: boolean; onToggle: () => void }) {
  const { data, option } = useAppData();
  const { meta } = data;
  let icon: ReactNode = null;
  if (group.field === "status") icon = <StatusIcon option={option("status", group.key)} total={meta.fields.status.length} />;
  else if (group.field === "priority") icon = <PriorityIcon option={option("priority", group.key)} total={meta.fields.priority.length} />;
  else if (group.field === "assignee") icon = group.key === "∅" ? <Icon name="user" size={14} className="text-faint" /> : <Avatar login={group.label} size={16} />;
  else if (group.field === "release") icon = <Icon name="calendar" size={14} className="text-faint" />;
  else if (group.field === "parent") icon = <Icon name="epic" size={14} className="text-violet" />;
  else if (group.color !== undefined) icon = <OptionDot color={group.color} />;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      className="flex h-full w-full items-center gap-2 border-b border-line bg-bg/70 px-4 text-left text-dsm font-semibold hover:bg-hover active:bg-active"
    >
      <Icon name="chevronRight" size={13} className={`text-faint transition-transform ${collapsed ? "" : "rotate-90"}`} />
      {icon}
      <span className="truncate">{group.label}</span>
      <span className="font-normal tabular-nums text-faint">{group.rows.length}</span>
      {group.field === "release" && group.key === meta.currentReleaseId && (
        <span className="rounded-full bg-brand-soft px-1.5 text-dxs font-semibold text-brand-text">Current</span>
      )}
    </button>
  );
}

/**
 * Multi-select for bulk edit (W4): a checkbox per row, Shift+click selects a
 * range, ⌘/Ctrl+click toggles. `click` returns true when it handled the
 * click as a selection, so the row doesn't open.
 */
export type RowSelection = {
  isSelected: (nodeId: string) => boolean;
  /** `key`: the row's place (an issue can show in several groups), the anchor of a Shift+click range. */
  toggle: (issue: ClientIssue, key: string) => void;
  click: (issue: ClientIssue, e: React.MouseEvent, key: string) => boolean;
};

function SelectBox({ issue, rowKey, selection }: { issue: ClientIssue; rowKey: string; selection: RowSelection }) {
  const on = selection.isSelected(issue.nodeId);
  return (
    <input
      type="checkbox"
      aria-label={`Select #${issue.number}`}
      checked={on}
      onChange={() => selection.toggle(issue, rowKey)}
      onClick={(e) => e.stopPropagation()}
      className={`size-3.5 shrink-0 accent-brand ${on ? "" : "opacity-40 group-hover:opacity-100 focus:opacity-100"}`}
    />
  );
}

/**
 * One list row. Memoized: with stable callbacks (`onOpen` and `onFocus` take the
 * issue, so the parent passes one function for every row) only the rows whose
 * issue, focus or selection changed re-render (v5 3.4).
 */
export const IssueRow = memo(function IssueRow({
  issue,
  props,
  focused,
  onOpen,
  onFocus,
  selection,
  tabbable,
  rowKey,
  peeked = false,
}: {
  issue: ClientIssue;
  props: DisplayProp[];
  focused: boolean;
  /** This issue is open in the side panel (improvement 1). */
  peeked?: boolean;
  onOpen: (issue: ClientIssue) => void;
  /** Gets `rowKey` (else the node ID). */
  onFocus: (key: string) => void;
  selection?: RowSelection;
  /** Roving focus (U2): the one row in the list that Tab reaches. */
  tabbable?: boolean;
  /** This row's place in the list, when the issue can show more than once. */
  rowKey?: string;
}) {
  const c = useCells();
  const has = (p: DisplayProp) => props.includes(p);
  const picked = selection?.isSelected(issue.nodeId) ?? false;
  const key = rowKey ?? issue.nodeId;
  return (
    <div
      tabIndex={tabbable ? 0 : -1}
      aria-current={focused ? "true" : undefined}
      data-focused={focused ? "" : undefined}
      data-issue={issue.number}
      data-tab-issue={issue.number}
      data-tab-title-only
      data-row-id={issue.nodeId}
      data-row-key={key}
      data-peek-row
      data-peeked={peeked ? "" : undefined}
      data-picked={picked ? "" : undefined}
      // Drags out as text, address and link (RowMenus sets the formats).
      draggable
      onClick={(e) => {
        if (selection?.click(issue, e, key)) return;
        onOpen(issue);
      }}
      onMouseMove={() => {
        if (!focused) onFocus(key);
      }}
      onFocus={() => onFocus(key)}
      className={`group relative flex h-full cursor-default items-center gap-2.5 border-b border-line-soft px-4 text-dsm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${peeked ? "" : picked ? "bg-brand-soft" : focused ? "bg-hover" : ""}`}
    >
      {focused && <span aria-hidden data-focus-bar className="absolute inset-y-0 left-0 w-0.5 bg-brand" />}
      {selection && <SelectBox issue={issue} rowKey={key} selection={selection} />}
      {has("priority") && c.priority(issue)}
      {has("id") && <span className="w-[3.75rem] shrink-0" data-tab-title>{c.id(issue)}</span>}
      {has("status") && c.status(issue)}
      <span className={`min-w-0 flex-1 truncate font-medium ${issue.state === "closed" ? "text-muted" : ""}`}>
        <span data-peek-title data-tab-title>{issue.title}</span>
      </span>
      {has("subissues") && c.subissues(issue)}
      <span className="hidden min-w-0 shrink items-center gap-1.5 lg:flex">
        {has("labels") && c.labels(issue)}
        {has("parent") && c.parent(issue)}
        {c.dims(issue, props)}
        {has("type") && c.type(issue)}
        {has("milestone") && c.milestone(issue)}
      </span>
      {has("release") && <span className="hidden md:inline-flex">{c.release(issue)}</span>}
      {has("created") && <span className="hidden md:inline">{c.created(issue)}</span>}
      {has("assignee") && c.assignee(issue)}
      {has("updated") && c.updated(issue)}
    </div>
  );
});

/**
 * Keep DOM focus on the focused row while focus is inside the list, so j/k
 * (which move the focused row) move the keyboard focus too (U2).
 */
/** A request to scroll a row into view: made by a keyboard move or the side panel, never by the mouse. */
export type Reveal = { key: string; n: number };

function useRovingFocus(container: React.RefObject<HTMLElement | null>, focusedKey: string | null) {
  useEffect(() => {
    const root = container.current;
    if (!root || !focusedKey || !root.contains(document.activeElement)) return;
    const el = root.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(focusedKey)}"]`);
    if (el && el !== document.activeElement) el.focus({ preventScroll: true });
  }, [container, focusedKey]);
}

export function ListLayout({
  groups,
  collapsed,
  onToggleGroup,
  props = DEFAULT_PROPS,
  focusedKey,
  onFocus,
  onOpen,
  scrollRef,
  selection,
  peeked = null,
  reveal = null,
}: {
  groups: Group[];
  /** Collapsed groups (`groupId`). The explorer owns them, so j/k, ⌘A and bulk edit skip hidden rows. */
  collapsed: ReadonlySet<string>;
  onToggleGroup: (g: Group) => void;
  props?: DisplayProp[];
  /** The focused row's place (`rowKey(group, nodeId)`). */
  focusedKey: string | null;
  onFocus: (key: string) => void;
  onOpen: (i: ClientIssue) => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  selection?: RowSelection;
  /** The issue open in the side panel (improvement 1). */
  peeked?: number | null;
  /** The row to bring into view; a new object asks again. */
  reveal?: Reveal | null;
}) {
  const grouped = !(groups.length === 1 && groups[0]!.key === "all");
  const flat = useMemo<Flat[]>(() => {
    const out: Flat[] = [];
    for (const g of groups) {
      const isCollapsed = collapsed.has(groupId(g));
      if (grouped) out.push({ kind: "group", group: g, collapsed: isCollapsed });
      if (!isCollapsed) for (const i of g.rows) out.push({ kind: "issue", issue: i, key: rowKey(g.key, i.nodeId) });
    }
    return out;
  }, [groups, collapsed, grouped]);
  const tops = useMemo(() => {
    const t: number[] = [];
    let y = 0;
    for (const f of flat) {
      t.push(y);
      y += f.kind === "group" ? GROUP_H : ROW_H;
    }
    t.push(y);
    return t;
  }, [flat]);
  const total = tops[tops.length - 1] ?? 0;
  const vp = useViewport(scrollRef);
  const list = useRef<HTMLDivElement>(null);
  // Roving focus (U2): Tab reaches one row, the focused one or else the first.
  const tabId = useMemo(() => {
    const issues = flat.filter((f): f is Extract<Flat, { kind: "issue" }> => f.kind === "issue");
    return issues.find((f) => f.key === focusedKey)?.key ?? issues[0]?.key ?? null;
  }, [flat, focusedKey]);
  useRovingFocus(list, focusedKey);

  // Binary search the first visible item, then render a small overscan window.
  let lo = 0;
  let hi = flat.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid + 1]! <= vp.top) lo = mid + 1;
    else hi = mid;
  }
  const start = Math.max(0, lo - 8);
  let end = lo;
  while (end < flat.length && tops[end]! < vp.top + vp.height) end++;
  end = Math.min(flat.length, end + 8);

  // Bring a row into view when the explorer asks (a j/k move, the issue opened
  // in the side panel), and only then. Run on every focus or data change, this
  // scrolled the list under the mouse: hovering a row near the top edge pulled
  // the list up a row per mouse move, and each refresh jumped back to the row
  // last hovered.
  const shown = useRef({ flat, tops });
  shown.current = { flat, tops };
  useEffect(() => {
    if (!reveal) return;
    const { flat, tops } = shown.current;
    const idx = flat.findIndex((f) => f.kind === "issue" && f.key === reveal.key);
    const el = scrollRef.current;
    if (idx < 0 || !el) return;
    const top = tops[idx]!;
    const bottom = top + ROW_H;
    if (top < el.scrollTop + GROUP_H) el.scrollTop = Math.max(0, top - GROUP_H);
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  }, [reveal, scrollRef]);

  return (
    <div ref={list} role="list" aria-label="Issues" style={{ height: total, position: "relative" }}>
      {flat.slice(start, end).map((f, k) => {
        const idx = start + k;
        const style = { position: "absolute" as const, top: tops[idx], left: 0, right: 0, height: f.kind === "group" ? GROUP_H : ROW_H };
        return f.kind === "group" ? (
          <div key={`g:${f.group.key}`} role="listitem" style={style}>
            <GroupHeader
              group={f.group}
              collapsed={f.collapsed}
              onToggle={() => onToggleGroup(f.group)}
            />
          </div>
        ) : (
          <div key={`i:${f.key}`} role="listitem" style={style}>
            <IssueRow
              issue={f.issue}
              rowKey={f.key}
              props={props}
              focused={f.key === focusedKey}
              tabbable={f.key === tabId}
              onOpen={onOpen}
              onFocus={onFocus}
              selection={selection}
              peeked={f.issue.number === peeked}
            />
          </div>
        );
      })}
    </div>
  );
}

// The board lives in ./board.tsx (drag and drop, W3).

// ---------------- Table ----------------

type FixedProp = Exclude<DisplayProp, DimKey>;
const SORTABLE: Partial<Record<FixedProp, string>> = {
  id: "number", status: "status", priority: "priority", release: "release", created: "created", updated: "updated", subissues: "progress",
};
const LABEL: Record<FixedProp, string> = {
  id: "ID", status: "Status", priority: "Priority", release: "Release", type: "Type", labels: "Labels",
  parent: "Epic", subissues: "Progress", milestone: "Milestone", assignee: "Assignee", created: "Created", updated: "Updated",
};

/**
 * The right edge of a column header: drag it, or focus it and press ← → (Home
 * and End for the narrowest and the widest), and double-click or Enter puts the
 * standard width back. The table follows the pointer; the view takes the width
 * once, when the drag ends.
 */
function ColumnHandle({
  column,
  label,
  width,
  onLive,
  onCommit,
}: {
  column: TableColumn;
  label: string;
  width: number;
  onLive: (px: number | null) => void;
  onCommit: (px: number | null) => void;
}) {
  const from = useRef<{ x: number; width: number } | null>(null);
  // The title stretches to fill the table, so a drag starts from what is on screen, not from the stored width.
  const drawn = (el: HTMLElement) => Math.round(el.parentElement?.getBoundingClientRect().width ?? width);
  const at = (e: React.PointerEvent) => clampWidth(from.current!.width + e.clientX - from.current!.x);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label} column`}
      aria-valuenow={width}
      aria-valuemin={VIEW_LIMITS.columnWidth.min}
      aria-valuemax={VIEW_LIMITS.columnWidth.max}
      aria-valuetext={`${width} pixels`}
      tabIndex={0}
      data-column-handle={column}
      title="Drag to resize. Double-click to reset."
      className="group/handle absolute inset-y-0 -right-1 z-10 flex w-2 cursor-col-resize touch-none justify-center outline-none"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, width: drawn(e.currentTarget) };
      }}
      onPointerMove={(e) => {
        if (from.current) onLive(at(e));
      }}
      onPointerUp={(e) => {
        if (!from.current) return;
        const moved = e.clientX !== from.current.x;
        const px = at(e);
        from.current = null;
        if (moved) onCommit(px);
        else onLive(null);
      }}
      onPointerCancel={() => {
        from.current = null;
        onLive(null);
      }}
      onDoubleClick={() => onCommit(null)}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const next = e.key === "Enter" ? null : handleStep(e.key, drawn(e.currentTarget));
        if (e.key !== "Enter" && next == null) return;
        e.preventDefault();
        e.stopPropagation();
        onCommit(next);
      }}
    >
      <span aria-hidden className="h-full w-px bg-transparent transition-colors group-hover/handle:bg-line-field group-focus-visible/handle:w-0.5 group-focus-visible/handle:bg-focus group-active/handle:bg-brand" />
    </div>
  );
}

export function TableLayout({
  rows,
  props = DEFAULT_PROPS,
  sort,
  onSort,
  focusedKey,
  onFocus,
  onOpen,
  scrollRef,
  selection,
  peeked = null,
  reveal = null,
  widths,
  onResize,
}: {
  rows: NavRow[];
  props?: DisplayProp[];
  sort: { field: string; dir: "asc" | "desc" }[];
  onSort: (field: string, additive?: boolean) => void;
  /** The columns this view resized, and what a finished drag reports (`null`: back to the standard width). */
  widths?: ColumnWidths;
  onResize?: (column: TableColumn, px: number | null) => void;
  focusedKey: string | null;
  onFocus: (key: string) => void;
  onOpen: (i: ClientIssue) => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  selection?: RowSelection & { all: boolean; toggleAll: () => void };
  /** The issue open in the side panel (improvement 1). */
  peeked?: number | null;
  /** The row to bring into view; a new object asks again. */
  reveal?: Reveal | null;
}) {
  const c = useCells();
  const { meta } = useAppData().data;
  const vp = useViewport(scrollRef);
  const cols = props.filter((p) => p !== "id");
  const SEL = selection ? 32 : 0;
  // A drag in progress: the table follows it, the view hears about it once.
  const [live, setLive] = useState<{ column: TableColumn; px: number } | null>(null);
  const colW = (p: TableColumn) => (live?.column === p ? live.px : columnWidth(p, widths));
  // The title takes the room that is left until someone gives it a width.
  const titleFixed = live?.column === "title" || widths?.title != null;
  const width = SEL + colW("id") + colW("title") + cols.reduce((s, p) => s + colW(p), 0);
  const handle = (p: TableColumn, label: string) =>
    onResize && (
      <ColumnHandle
        column={p}
        label={label}
        width={colW(p)}
        onLive={(px) => setLive(px == null ? null : { column: p, px })}
        onCommit={(px) => {
          setLive(null);
          onResize(p, px);
        }}
      />
    );
  const titleStyle = titleFixed ? { width: colW("title") } : { minWidth: colW("title") };
  const labelOf = (p: DisplayProp) => (isDimKey(p) ? dimensionLabel(meta, p) : LABEL[p]);
  const HEAD = 34;
  const start = Math.max(0, Math.floor((vp.top - HEAD) / ROW_H) - 8);
  const end = Math.min(rows.length, Math.ceil((vp.top + vp.height) / ROW_H) + 8);
  const body = useRef<HTMLDivElement>(null);
  const tabId = rows.find((r) => r.key === focusedKey)?.key ?? rows[0]?.key ?? null;
  useRovingFocus(body, focusedKey);

  // Only when the explorer asks (a j/k move, the side panel's issue): see ListLayout.
  const shown = useRef(rows);
  shown.current = rows;
  useEffect(() => {
    if (!reveal) return;
    const idx = shown.current.findIndex((r) => r.key === reveal.key);
    const el = scrollRef.current;
    if (idx < 0 || !el) return;
    const top = HEAD + idx * ROW_H;
    if (top < el.scrollTop + HEAD) el.scrollTop = top - HEAD;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
  }, [reveal, scrollRef]);

  const cell = (p: DisplayProp, i: ClientIssue): ReactNode => {
    if (isDimKey(p)) return c.dim(p, i) ?? <span className="text-faint">—</span>;
    switch (p) {
      case "status":
        return (
          <span className="flex min-w-0 items-center gap-1.5">
            {c.status(i)}
            <span className="truncate text-muted">{i.state === "closed" ? "Closed" : (i.statusName ?? "—")}</span>
          </span>
        );
      case "priority":
        return (
          <span className="flex min-w-0 items-center gap-1.5">
            {c.priority(i)}
            <span className="truncate text-muted">{i.priorityName ?? "—"}</span>
          </span>
        );
      case "assignee":
        return i.assignees.length ? (
          <span className="flex min-w-0 items-center gap-1.5">
            {c.assignee(i)}
            <span className="truncate text-muted">{i.assignees.join(", ")}</span>
          </span>
        ) : (
          <span className="text-faint">—</span>
        );
      case "labels":
        return c.labels(i, 3);
      case "id":
        return c.id(i);
      default:
        return (c[p] as (x: ClientIssue) => ReactNode)(i) ?? <span className="text-faint">—</span>;
    }
  };

  const head = (p: DisplayProp | "title") => {
    const key = p === "title" ? "title" : isDimKey(p) ? p : SORTABLE[p];
    const label = p === "title" ? "Title" : labelOf(p);
    const at = key ? sort.findIndex((s) => s.field === key) : -1;
    const active = at >= 0;
    const dir = active ? sort[at]!.dir : null;
    return key ? (
      <button
        type="button"
        onClick={(e) => onSort(key, e.shiftKey)}
        title="Click to sort, Shift-click to add a sort key"
        aria-label={active ? `${label}, sort ${at + 1}${sort.length > 1 ? ` of ${sort.length}` : ""}, ${dir === "asc" ? "ascending" : "descending"}` : `Sort by ${label}`}
        className={`flex items-center gap-1 hover:text-fg ${active ? "text-fg" : ""}`}
      >
        {label}
        {active && <Icon name="chevronDown" size={12} className={dir === "asc" ? "rotate-180" : ""} />}
        {active && sort.length > 1 && <span className="text-d2xs text-faint">{at + 1}</span>}
      </button>
    ) : (
      label
    );
  };

  return (
    <div style={{ width: Math.max(width, 0), minWidth: "100%" }} role="table">
      <div role="row" className="sticky top-0 z-10 flex border-b border-line bg-surface text-dxs font-semibold text-faint" style={{ height: HEAD }}>
        {selection && (
          <div role="columnheader" className="flex w-8 shrink-0 items-center justify-end">
            <input type="checkbox" aria-label="Select all visible issues" checked={selection.all} onChange={selection.toggleAll} className="size-3.5 accent-brand" />
          </div>
        )}
        <div role="columnheader" data-column="id" className="relative flex shrink-0 items-center pl-4" style={{ width: colW("id") }}>
          {head("id")}
          {handle("id", "ID")}
        </div>
        <div role="columnheader" data-column="title" className={`relative flex items-center px-2 ${titleFixed ? "shrink-0" : "flex-1"}`} style={titleStyle}>
          {head("title")}
          {handle("title", "Title")}
        </div>
        {cols.map((p) => (
          <div key={p} role="columnheader" data-column={p} className="relative flex shrink-0 items-center px-2" style={{ width: colW(p) }}>
            <span className="min-w-0 truncate">{head(p)}</span>
            {handle(p, labelOf(p))}
          </div>
        ))}
      </div>
      <div ref={body} role="rowgroup" style={{ height: rows.length * ROW_H, position: "relative" }}>
        {rows.slice(start, end).map(({ key, issue: i }, k) => {
          const idx = start + k;
          const focused = key === focusedKey;
          const picked = selection?.isSelected(i.nodeId) ?? false;
          return (
            <div
              key={key}
              role="row"
              tabIndex={key === tabId ? 0 : -1}
              aria-current={focused ? "true" : undefined}
              data-focused={focused ? "" : undefined}
              onFocus={() => onFocus(key)}
              data-issue={i.number}
              data-tab-issue={i.number}
              data-tab-title-only
              data-row-id={i.nodeId}
              data-row-key={key}
              data-peek-row
              data-peeked={i.number === peeked ? "" : undefined}
              data-picked={picked ? "" : undefined}
              draggable
              onClick={(e) => {
                if (selection?.click(i, e, key)) return;
                onOpen(i);
              }}
              onMouseMove={() => {
        if (!focused) onFocus(key);
      }}
              className={`group absolute left-0 right-0 flex items-center border-b border-line-soft text-dsm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${i.number === peeked ? "" : picked ? "bg-brand-soft" : focused ? "bg-hover" : ""}`}
              style={{ top: idx * ROW_H, height: ROW_H }}
            >
              {focused && <span aria-hidden data-focus-bar className="absolute inset-y-0 left-0 w-0.5 bg-brand" />}
              {selection && (
                <div role="cell" className="flex w-8 shrink-0 items-center justify-end">
                  <SelectBox issue={i} rowKey={key} selection={selection} />
                </div>
              )}
              <div role="cell" className="shrink-0 overflow-hidden pl-4" style={{ width: colW("id") }}>
                <span data-tab-title>{c.id(i)}</span>
              </div>
              <div role="cell" className={`truncate px-2 text-dsm font-medium ${titleFixed ? "shrink-0" : "flex-1"} ${i.state === "closed" ? "text-muted" : ""}`} style={titleStyle}>
                <span data-peek-title data-tab-title>{i.title}</span>
              </div>
              {cols.map((p) => (
                <div key={p} role="cell" className="flex shrink-0 items-center overflow-hidden px-2" style={{ width: colW(p) }}>
                  {cell(p, i)}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
