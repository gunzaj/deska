"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { EDITING_OFF } from "@/lib/client/edit";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_PROPS,
  sortOptions,
  CARD_PAGE,
  applyState,
  boardColumns,
  clearCount,
  decodeState,
  describeFilter,
  encodeState,
  groupIssues,
  runExplorer,
  sameState,
  stateOf,
  type DisplayProp,
  type ExplorerState,
  type Group,
} from "@/lib/client/explorer";
import dynamic from "next/dynamic";
import { pluralize } from "@/lib/client/format";
import { withDefaultScope } from "@/lib/client/team-scope";
import { ISSUE_LIST_KEYS } from "@/lib/client/shortcuts";
import { toggleSortKey } from "@/lib/client/sort";
import { withColumnWidth } from "@/lib/client/table-columns";
import type { ClientIssue } from "@/lib/client/types";
import { newViewId } from "@/lib/views/ids";
import { parseIssueNumber } from "@/lib/views/issue-number";
import { VIEW_LIMITS, viewSchema, type Filter, type View } from "@/lib/views/view";
import { Page } from "../app/shell";
import { connectionProblem, problemHint, useConnection } from "../app/connection";
import { useAppData, useAppSync, useAppViews } from "../app/provider";
import { peekedIssue, useOpenIssue } from "../app/open-issue";
import { AskList } from "../ai/ask";
import { Icon } from "../icons";
import { EmptyHint, Kbd } from "../props";
import { Skeleton } from "../ui/skeleton";
import { useTasks } from "../tasks/store";
import { DisplayMenu } from "./display-menu";
import { AddFilter, FilterChips } from "./filter-bar";
import { keyboardBusy } from "@/lib/client/keyboard";

// The board and @dnd-kit load when a board is first shown, not with every route (v5 3.9).
const BoardLayout = dynamic(() => import("./board").then((m) => m.BoardLayout), {
  ssr: false,
  loading: () => (
    <div role="status" aria-busy="true" aria-label="Loading board" className="flex gap-3 overflow-hidden p-4">
      {Array.from({ length: 4 }, (_, c) => (
        <div key={c} className="w-64 shrink-0 space-y-2" style={{ opacity: 1 - c * 0.12 }}>
          <Skeleton className="h-3 w-24" />
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-card" />
          ))}
        </div>
      ))}
    </div>
  ),
});
import { BulkBar } from "./bulk";
import { ListLayout, TableLayout, type Reveal, type RowSelection } from "./layouts";
import {
  boardNavRows,
  collapsedGroups,
  focusForIssue,
  focusWithPeek,
  listNavRows,
  rangeNodeIds,
  shownNodeIds,
  toggleGroup,
  visibleSelection,
} from "@/lib/client/list-nav";
import { DefaultScopeChip, useDefaultScopeApplies } from "../app/default-scope-chip";
import { useDefaultScope } from "../app/team-scope";
import { useNarrow } from "../app/use-narrow";
import { openPicker } from "../issue/field-picker";
import { setListTarget } from "@/lib/client/command-target";
import { useToast } from "../ui/toast";
import { SaveViewDialog } from "./save-view-dialog";
import { useListKeyboard } from "./use-list-keyboard";
import { useSearchDraft } from "./use-search-draft";
import { useUrlExplorerState } from "./use-url-state";
import { ViewActions } from "./view-menu";
import { buttonClass } from "../ui/button";
import Link from "next/link";
import { SettingsLink } from "../settings/settings-link";

const stateSchema = viewSchema.pick({ filters: true, sort: true, groupBy: true, layout: true, boardColumnsField: true, columns: true, columnWidths: true });

function readUrlState(raw: string | null): ExplorerState | null {
  const parsed = stateSchema.safeParse(decodeState(raw));
  return parsed.success ? (parsed.data as ExplorerState) : null;
}

/** One array for every caller that passes no `base`: a fresh `[]` per render defeated the row memo below. */
const NO_FILTERS: Filter[] = [];

export function Explorer({
  title,
  icon,
  base = NO_FILTERS,
  defaults,
  view,
  prefsKey,
  newView = false,
  headerExtra,
  summary,
  hideIds,
  emptyTitle = "No issues here",
  emptyHint,
  dropRelease,
}: {
  title: ReactNode;
  icon?: ReactNode;
  /** Locked filters that define the page (hidden from the chip bar). */
  base?: Filter[];
  defaults: ExplorerState;
  view?: View;
  /** A built-in page: its filters and display options are saved under this key (`my`, `epics`, `release`, `dimension:<id>`). */
  prefsKey?: string;
  /** The New View page: "Save View…" stays in the header instead of the Display menu. */
  newView?: boolean;
  headerExtra?: ReactNode;
  /** A band under the toolbar. A function gets the rows as filtered, so it can say what the filters did. */
  summary?: ReactNode | ((ctx: { rows: ClientIssue[]; filtered: boolean; filters: Filter[] }) => ReactNode);
  /** Issues kept out of the list (the viewer's triage snoozes, F3). */
  hideIds?: ReadonlySet<string>;
  emptyTitle?: string;
  emptyHint?: ReactNode;
  /** On a board: the Release a card dragged in from the Backlog drawer gets (W3). */
  dropRelease?: string;
}) {
  const { data } = useAppData();
  const { status: connection } = useConnection();
  const { sync, syncNow } = useAppSync();
  const { upsertView, listPrefs, saveListPref, clearListPref } = useAppViews();
  const { toast } = useToast();
  const { openCompose } = useTasks();
  const router = useRouter();
  const params = useSearchParams();
  // The issue open in the side panel (improvement 1): the row stays highlighted.
  const peeked = parseIssueNumber(params.get("issue"));
  const openIssue = useOpenIssue();
  // A built-in page opens with its saved defaults (§4.2), or the factory preset until one is saved.
  const pageSaved = prefsKey ? listPrefs[prefsKey] : undefined;
  const saved = useMemo<ExplorerState>(() => (view ? stateOf(view) : pageSaved ?? defaults), [view, pageSaved, defaults]);
  // Serialized, so a change to a page's saved defaults (Save, Reset to default) re-syncs the list.
  const savedKey = useMemo(
    () => (view ? view.id : prefsKey ? `${prefsKey}:${JSON.stringify(pageSaved ?? null)}` : JSON.stringify(defaults)),
    [view, prefsKey, pageSaved, defaults],
  );
  const [state, setState] = useUrlExplorerState<ExplorerState>({
    saved,
    savedKey,
    decode: readUrlState,
    encode: encodeState,
    same: sameState,
  });

  // Search box: debounced into a `text` filter.
  const textValue = (state.filters.find((f) => f.field === "text") as { value?: string } | undefined)?.value ?? "";
  const searchedNumber = parseIssueNumber(textValue);
  const [q, setQ] = useSearchDraft(textValue, (want) => {
    const rest = state.filters.filter((f) => f.field !== "text");
    setState({ ...state, filters: want ? [...rest, { field: "text", op: "contains", value: want }] : rest });
  });

  const pool = useMemo(() => {
    const all = base.length ? runExplorer(data.issues, base, [], data.meta) : data.issues;
    return hideIds?.size ? all.filter((i) => !hideIds.has(i.nodeId)) : all;
  }, [data, base, hideIds]);
  // "Show Failed" after a bulk edit narrows the list to those issues (W4).
  const [onlyIds, setOnlyIds] = useState<Set<string> | null>(null);
  // The viewer's default dimension value (user menu), unless the page already says something about that dimension.
  const teamScope = useDefaultScope();
  const rows = useMemo(() => {
    const filters = withDefaultScope(state.filters, base, teamScope.scope);
    const r = runExplorer(pool, filters, state.sort.length ? state.sort : [{ field: "updated", dir: "desc" }], data.meta);
    return onlyIds ? r.filter((i) => onlyIds.has(i.nodeId)) : r;
  }, [pool, state.filters, state.sort, data.meta, onlyIds, base, teamScope.scope]);
  // Everything the user can still remove to see more: their filters and the "My default" value (§4.2).
  const defaultApplies = useDefaultScopeApplies(state.filters, base);
  const clearable = clearCount(state.filters, q);
  /** Something other than the search narrows the list. */
  const narrowed = clearCount(state.filters, "") > 0 || (defaultApplies && !teamScope.off);
  const clearAll = () => {
    setQ("");
    setState({ ...state, filters: [] });
    if (defaultApplies && !teamScope.off) teamScope.setOff(true);
  };
  // Below md a table falls back to the list: a display fallback, the URL state keeps "table" (U4).
  const narrow = useNarrow();
  const layout = state.layout === "table" && narrow ? "list" : state.layout;
  const groups = useMemo(() => groupIssues(rows, layout === "list" ? state.groupBy : undefined, data.meta), [rows, state.groupBy, layout, data.meta]);
  // Collapsed groups live here, not in the list, so hidden rows are out of j/k, ⌘A and bulk edit.
  // Only the user's toggles are stored: a group collapsed by default ("Not planned") collapses whenever it shows.
  const [toggledGroups, setToggledGroups] = useState<Record<string, boolean>>({});
  const collapsed = useMemo(() => collapsedGroups(groups, toggledGroups), [groups, toggledGroups]);
  const onToggleGroup = useCallback((g: Group) => setToggledGroups((t) => toggleGroup(t, g, collapsed)), [collapsed]);
  // Cards shown per board column once "Show More" was used.
  const [boardLimits, setBoardLimits] = useState<Readonly<Record<string, number>>>({});
  // j/k walk rows as shown: down each board column in turn, or down the (grouped) list.
  // A row is a place (group + issue): grouped by Label or Assignee an issue shows more than once.
  const order = useMemo(
    // The board renders CARD_PAGE cards per column, more after "Show More": j/k walk exactly the cards shown (v5 3.10).
    () => (layout === "board" ? boardNavRows(boardColumns(rows, state.boardColumnsField ?? "status", data.meta), (key) => boardLimits[key] ?? CARD_PAGE) : listNavRows(groups, collapsed)),
    [layout, state.boardColumnsField, rows, groups, collapsed, data.meta, boardLimits],
  );
  const props = (state.columns ?? DEFAULT_PROPS) as DisplayProp[];

  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // The row the list should scroll to: set by a keyboard move and by the side
  // panel's issue, never by the mouse or a data refresh (the layouts scroll on this alone).
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const revealRow = useCallback((key: string) => setReveal((r) => ({ key, n: (r?.n ?? 0) + 1 })), []);

  // Multi-select for bulk edit (W4): list and table, writes on.
  const selectable = data.meta.writeMode && layout !== "board";
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  // The Shift+click anchor: a row key, so a range starts where the user clicked.
  const anchor = useRef<string | null>(null);
  const orderIds = useMemo(() => shownNodeIds(order), [order]);
  const toggleOne = useCallback((nodeId: string, key: string) => {
    anchor.current = key;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, []);
  const selection = useMemo<RowSelection | undefined>(
    () =>
      selectable
        ? {
            isSelected: (id) => selected.has(id),
            toggle: (i, key) => toggleOne(i.nodeId, key),
            click: (i, e, key) => {
              if (e.shiftKey) {
                e.preventDefault();
                const range = rangeNodeIds(order, anchor.current, key);
                setSelected((prev) => new Set([...prev, ...range]));
                anchor.current = key;
                return true;
              }
              if (e.metaKey || e.ctrlKey) {
                toggleOne(i.nodeId, key);
                return true;
              }
              return false;
            },
          }
        : undefined,
    [selectable, selected, toggleOne, order],
  );
  // A bulk edit acts on the selected rows still shown: a filter, search or
  // collapsed group hides rows without unticking them (they come back ticked),
  // but never lets an edit reach them.
  const selectedIssues = useMemo(() => visibleSelection(order, selected), [order, selected]);
  const searchRef = useRef<HTMLInputElement>(null);
  const open = useCallback((i: ClientIssue) => openIssue(i.number), [openIssue]);

  const clearSelection = useCallback(() => setSelected((prev) => (prev.size ? new Set() : prev)), []);
  // What the menu bar, the ⌘ shortcuts and a right-click act on (DESIGN-PASS-2 §5.2, §6).
  const focusedIssue = useMemo(() => order.find((r) => r.key === focusedKey)?.issue ?? null, [order, focusedKey]);
  useEffect(() => {
    setListTarget({ focused: focusedIssue, selected: selectable ? selectedIssues : [], focusRow: setFocusedKey, clearSelection });
  }, [focusedIssue, selectable, selectedIssues, clearSelection]);
  useEffect(() => () => setListTarget(null), []);

  useListKeyboard({
    order,
    focusedKey,
    setFocusedKey,
    searchRef,
    // With the side panel open, j/k walk through issues in it: one history step, not one per row.
    onMoved: (next) => {
      revealRow(next.key);
      if (peekedIssue() != null) openIssue(next.issue.number, { step: false });
    },
    // ⌘A / Ctrl+A selects the visible rows (W4), outside text fields.
    onChord: (e) => {
      if (!(selectable && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "a" && !keyboardBusy(e))) return false;
      e.preventDefault();
      setSelected(new Set(orderIds));
      return true;
    },
    onKey: (e, idx) => {
      if (selectable && e.key === "Escape" && selected.size && peekedIssue() == null) {
        setSelected(new Set());
        return;
      }
      const action = ISSUE_LIST_KEYS[e.key];
      if (idx < 0) return;
      if (action === "select") {
        if (!selectable) return;
        e.preventDefault();
        toggleOne(order[idx]!.issue.nodeId, order[idx]!.key);
      } else if (action === "task") {
        // Add the focused issue to tasks: quick add with it attached (§12.4).
        e.preventDefault();
        openCompose({ links: [order[idx]!.issue.number] });
      } else if (action === "open" || action === "github") {
        e.preventDefault();
        const i = order[idx]!.issue;
        if (action === "github") {
          if (!data.meta.demo) window.open(i.url, "_blank", "noopener");
        } else open(i);
      } else if (action === "assign" || action === "priority" || action === "release") {
        e.preventDefault();
        const i = order[idx]!.issue;
        if (!data.meta.writeMode) {
          toast({ message: data.meta.editOffReason ?? EDITING_OFF });
          return;
        }
        // The pickers live in the issue panel: open it, then ask for the picker.
        const field = action === "assign" ? "assignees" : action;
        // Asked before opening it: the address names the issue at once, the panel mounts later.
        const shown = peekedIssue() === i.number;
        if (!shown) openIssue(i.number);
        window.setTimeout(() => openPicker(i.nodeId, field), shown ? 0 : 150);
      }
    },
  });

  // Keep the list highlight on the issue shown in the side panel.
  const peek = params.get("issue");
  // The peeked issue the list has already scrolled to: once per issue, when its
  // row is there. Not again on each refresh, which pulled the list back to the
  // open issue whenever any issue changed.
  const revealedPeek = useRef<number | null>(null);
  useEffect(() => {
    const n = parseIssueNumber(peek);
    if (!n) {
      revealedPeek.current = null;
      return;
    }
    // Functional update: the focused row is read, not a dependency, so moving it doesn't re-run this.
    // Only an issue that just opened takes the highlight: a refresh leaves it where the pointer put it.
    const opened = revealedPeek.current !== n;
    setFocusedKey((cur) => focusWithPeek(order, cur, n, opened));
    if (!opened) return;
    const key = focusForIssue(order, null, n);
    if (!key) return;
    revealedPeek.current = n;
    revealRow(key);
  }, [peek, order, revealRow]);

  // Saving
  const [dialog, setDialog] = useState<null | "new" | "rename">(null);
  // Only a saved view or a built-in page keeps a state of its own; on /views/new "Save View" is always offered.
  const modified = (!!view || !!prefsKey) && !sameState(state, saved);
  const urlState = () => new URL(window.location.href).searchParams.get("s");
  const dropUrlState = (written: string | null) => {
    // The saved defaults now say the same, so the URL need not carry them. Unless the list was changed while they were being saved.
    const url = new URL(window.location.href);
    if (url.searchParams.get("s") !== written) return;
    url.searchParams.delete("s");
    window.history.replaceState(null, "", url);
  };
  const saveAs = async (name: string) => {
    const v: View = {
      id: newViewId(),
      name,
      ...state,
      filters: view ? state.filters : [...base, ...state.filters],
    };
    const res = await upsertView(v);
    if (!res) {
      // The dialog stays open: the name typed in it is not lost.
      toast({ message: "Could not save this view", kind: "error" });
      return;
    }
    setDialog(null);
    router.push(`/views/${res.id}`);
  };
  /** A saved view or a built-in page: both keep the current state as their own. */
  const saveCurrent = async () => {
    const written = urlState();
    if (view) {
      if (await upsertView(applyState(view, state))) dropUrlState(written);
      else toast({ message: "Could not save this view", kind: "error" });
      return;
    }
    if (!prefsKey) return;
    if (!(await saveListPref(prefsKey, state))) {
      toast({ message: "Could not save these defaults", kind: "error" });
      return;
    }
    dropUrlState(written);
    toast({ message: `Saved for ${typeof title === "string" ? title : "this page"}` });
  };
  /** Forget a built-in page's saved defaults: it opens the factory way again. */
  const resetPage = async () => {
    if (!prefsKey) return;
    const written = urlState();
    if (!(await clearListPref(prefsKey))) {
      toast({ message: "Could not reset this page", kind: "error" });
      return;
    }
    dropUrlState(written);
    toast({ message: "Reset to the default view" });
  };

  const toggleSort = (field: string, additive = false) => {
    const def = sortOptions(data.meta).find((s) => s.key === field)?.defaultDir ?? "asc";
    setState({ ...state, sort: toggleSortKey(state.sort, field, def, additive) });
  };

  const actions = (
    <>
      {headerExtra}
      <ViewActions
        view={view}
        modified={modified}
        onReset={() => setState(saved)}
        onSave={saveCurrent}
        onOpenDialog={setDialog}
        fresh={newView}
      />
    </>
  );

  const toolbar = (
    <div className="flex flex-wrap items-center gap-1.5">
      <label className="flex h-8 w-full items-center gap-1.5 rounded-md border border-line bg-field px-2 focus-within:border-focus sm:h-7 sm:w-56">
        <Icon name="search" size={13} className="text-faint" />
        <input
          ref={searchRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={VIEW_LIMITS.text}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (q) setQ("");
              else e.currentTarget.blur();
            }
            if (e.key === "ArrowDown" || e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
              if (order[0]) setFocusedKey(order[0].key);
            }
          }}
          placeholder="Search title or #number"
          aria-label="Search issues"
          data-list-search
          className="min-w-0 flex-1 bg-transparent text-dsm outline-none placeholder:text-faint"
        />
        {q ? (
          <button
            type="button"
            onClick={() => {
              setQ("");
              searchRef.current?.focus();
            }}
            aria-label="Clear Search"
            title="Clear Search"
            className="-mr-1 grid size-5 shrink-0 place-items-center rounded text-faint hover:bg-hover active:bg-active hover:text-fg"
            data-clear-search
          >
            <Icon name="x" size={12} />
          </button>
        ) : (
          <Kbd>/</Kbd>
        )}
      </label>
      {onlyIds && (
        <button type="button" onClick={() => setOnlyIds(null)} aria-label="Show All Issues Again" className="flex h-7 items-center gap-1.5 rounded-md border border-critical bg-critical-soft px-2 text-dxs font-medium text-critical">
          Failed edits ({onlyIds.size})
          <Icon name="x" size={12} />
        </button>
      )}
      <DefaultScopeChip filters={state.filters} base={base} />
      <FilterChips filters={state.filters} onChange={(f) => setState({ ...state, filters: f })} pool={pool} />
      <AddFilter filters={state.filters} onChange={(f) => setState({ ...state, filters: f })} pool={pool} />
      {/* One filter is cleared with its own ×: the button is for two or more things (DESIGN-PASS-2 §9). */}
      {clearable >= 2 && (
        <button type="button" onClick={clearAll} className="h-7 rounded-md px-2 text-dxs text-faint hover:text-fg" data-clear-all>
          Clear All ({clearable})
        </button>
      )}
      <span className="ml-auto flex items-center gap-2">
        <AskList rows={rows} />
        <span className="text-dxs tabular-nums text-faint">{pluralize(rows.length, "issue")}</span>
        <DisplayMenu state={state} onChange={setState} onSaveAsView={view || newView ? undefined : () => setDialog("new")} onResetToDefault={prefsKey && pageSaved != null ? () => void resetPage() : undefined} />
      </span>
    </div>
  );

  return (
    <Page
      title={
        <span className="flex items-center gap-1.5">
          {title}
          {modified && <span title="Unsaved changes" className="size-1.5 rounded-full bg-brand-border" />}
        </span>
      }
      icon={icon}
      actions={actions}
      toolbar={toolbar}
      summary={typeof summary === "function" ? summary({ rows, filtered: rows.length < pool.length, filters: state.filters }) : summary}
    >
      <div ref={scrollRef} className="absolute inset-0 overflow-auto">
        {(data.meta.pendingCreates?.length ?? 0) > 0 && (
          <div data-pending-creates className="sticky top-0 z-10 space-y-1 border-b border-line bg-hover px-3 py-1.5">
            {data.meta.pendingCreates!.map((p) => (
              <div key={p.id} className="flex items-center gap-2 text-dsm" data-pending-create>
                <span className="rounded-full bg-active px-1.5 py-px text-dxs font-semibold uppercase tracking-wide text-muted">{p.status === "sending" ? "creating" : "pending"}</span>
                <span className="truncate">{p.title}</span>
                <span className="text-faint">— GitHub has not confirmed it yet</span>
              </div>
            ))}
          </div>
        )}
        {rows.length === 0 && pool.length === 0 && connectionProblem(connection) ? (
          // An error is never an empty list (SPEC §3.3). With cached issues on
          // this page it is the filters that match nothing: the empty state
          // below names them and offers "Clear Filters", and the banner already
          // reports the connection.
          <div data-list-state="error">
            <EmptyHint
              icon="alert"
              title={connection!.message ?? "Can't load issues from GitHub"}
              hint={problemHint(connection!) ?? undefined}
              action={
                <SettingsLink page="github" className={buttonClass("outline", "md")}>
                  Open Settings
                </SettingsLink>
              }
            />
          </div>
        ) : rows.length === 0 && data.issues.length === 0 && sync.needsInitialImport ? (
          // Nothing is cached yet because the first import is still running: not "no issues".
          <div data-list-state="loading" role="status">
            <EmptyHint pending icon="clock" title="Importing issues from GitHub…" hint="They appear here as soon as the first import finishes." />
          </div>
        ) : rows.length === 0 ? (
          <div data-list-state="empty">
            <EmptyHint
              icon="search"
              title={state.filters.length || defaultApplies ? "No issues match these filters" : emptyTitle}
              hint={
                state.filters.length || (defaultApplies && !teamScope.off)
                  ? `Active: ${[...(defaultApplies && !teamScope.off && teamScope.defaultScope ? [`Default: ${teamScope.defaultScope.name}`] : []), ...state.filters.map((f) => describeFilter(f, data.meta, data.issues))].join(" · ")}.`
                  : emptyHint
              }
              action={
                narrowed || q || textValue ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    {/* A number that matched nothing here: the issue is hidden by the filters, or not in the cache yet (the panel looks it up). */}
                    {searchedNumber != null && (
                      <button type="button" onClick={() => openIssue(searchedNumber)} className={buttonClass("outline", "md")} data-open-searched>
                        Open #{searchedNumber}
                      </button>
                    )}
                    {narrowed ? (
                      <button type="button" onClick={clearAll} className={buttonClass("outline", "md")} data-clear-filters>
                        Clear Filters
                      </button>
                    ) : (
                      // Only the search hides the rows: taking it away is the way on.
                      <button
                        type="button"
                        onClick={() => {
                          setQ("");
                          searchRef.current?.focus();
                        }}
                        className={buttonClass("outline", "md")}
                        data-empty-clear-search
                      >
                        Clear Search
                      </button>
                    )}
                  </div>
                ) : pool.length === 0 ? (
                  // Nothing is cached for this page at all: asking GitHub again is the one thing to do.
                  <button type="button" onClick={() => void syncNow()} disabled={sync.busy} className={buttonClass("outline", "md")} data-empty-sync>
                    <Icon name="refresh" size={13} />
                    Sync Now
                  </button>
                ) : (
                  <Link href="/issues" className={buttonClass("outline", "md")} data-empty-all>
                    All Issues
                    <Kbd>G</Kbd>
                    <Kbd>I</Kbd>
                  </Link>
                )
              }
            />
          </div>
        ) : layout === "board" ? (
          <BoardLayout rows={rows} field={state.boardColumnsField ?? "status"} props={props} focusedKey={focusedKey} onFocus={setFocusedKey} onOpen={open} dropRelease={dropRelease} peeked={peeked} limits={boardLimits} setLimits={setBoardLimits} />
        ) : layout === "table" ? (
          <TableLayout
            rows={order}
            props={props}
            sort={state.sort}
            onSort={toggleSort}
            focusedKey={focusedKey}
            onFocus={setFocusedKey}
            onOpen={open}
            scrollRef={scrollRef}
            peeked={peeked}
            reveal={reveal}
            widths={state.columnWidths}
            onResize={(column, px) => setState({ ...state, columnWidths: withColumnWidth(state.columnWidths, column, px, ["id", "title", ...props]) })}
            selection={
              selection && {
                ...selection,
                all: orderIds.length > 0 && orderIds.every((id) => selected.has(id)),
                toggleAll: () => setSelected((prev) => (orderIds.every((id) => prev.has(id)) ? new Set() : new Set(orderIds))),
              }
            }
          />
        ) : (
          <ListLayout groups={groups} collapsed={collapsed} onToggleGroup={onToggleGroup} props={props} focusedKey={focusedKey} onFocus={setFocusedKey} onOpen={open} scrollRef={scrollRef} selection={selection} peeked={peeked} reveal={reveal} />
        )}
      </div>
      {selectable && selectedIssues.length > 0 && (
        <BulkBar
          selected={selectedIssues}
          onClear={() => setSelected(new Set())}
          onShowFailed={(ids) => {
            setOnlyIds(new Set(ids));
            setSelected(new Set(ids));
          }}
        />
      )}
      <SaveViewDialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog === "rename" ? "Rename View" : view ? "Duplicate View" : "Save as View"}
        initialName={dialog === "rename" ? (view?.name ?? "") : view ? `${view.name} (copy)` : typeof title === "string" ? title : ""}
        onSave={async (name) => {
          if (dialog === "rename" && view) {
            if (await upsertView({ ...view, name })) setDialog(null);
            else toast({ message: "Could not rename this view", kind: "error" });
          } else await saveAs(name);
        }}
      />
    </Page>
  );
}
