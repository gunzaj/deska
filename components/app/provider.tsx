"use client";

import { problemText } from "@/lib/client/problem";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ClientData, ClientIssue, ClientOption, ClientRelease, DimKey, SingleSelectKey, WireData, WireIssue } from "@/lib/client/types";
import { preloadAppFetches } from "@/lib/client/preload";
import type { RelativeRelease } from "@/lib/views/engine";
import type { TaskView, TaskViewDraft } from "@/lib/tasks/views";
import type { ListPrefs, ListState } from "@/lib/views/list-prefs";
import type { View } from "@/lib/views/view";
import { isUnauthorized } from "@/lib/client/session";
import { ToastProvider } from "../ui/toast";
import { Loading } from "./loading";
import { useIssueData, withViewer } from "./use-issue-data";
import { useSyncStatus, type SyncState } from "./use-sync-status";
import { useTheme, type ColorTheme, type Theme } from "./use-theme";
import { useViews } from "./use-views";

export type { ColorTheme, Theme } from "./use-theme";

/** Issue rows and everything derived from them; changes only when the data does. */
type DataCtx = {
  data: ClientData;
  viewer: string;
  byNumber: Map<number, ClientIssue>;
  byNodeId: Map<string, ClientIssue>;
  /** An option of Status, Priority or a mapped dimension (`dim:<fieldId>`). */
  option: (field: SingleSelectKey | DimKey, id: string | null | undefined) => ClientOption | null;
  release: (id: string | null | undefined) => ClientRelease | null;
  resolveRelease: (which: RelativeRelease) => string | null;
  avatarOf: (login: string) => string | null;
  labelColor: (id: string) => string | null;
  typeColor: (id: string | null | undefined) => string | null;
  refresh: () => Promise<void>;
  /**
   * Optimistic issue edits (W2). `overlayIssue` lays wire keys over the
   * loaded row (kept across refreshes until cleared); `clearOverlay` drops
   * them; `commitIssue` writes them into the loaded row itself.
   */
  wireIssue: (nodeId: string) => WireIssue | undefined;
  overlayIssue: (nodeId: string, patch: Partial<WireIssue>) => void;
  clearOverlay: (nodeId: string, keys: string[]) => void;
  commitIssue: (nodeId: string, patch: Partial<WireIssue>) => void;
};

/** The sync chip's state. It changes every few seconds; rows must not re-render for it. */
type SyncCtx = {
  sync: SyncState;
  syncNow: () => Promise<void>;
  /** When set, the last background refresh failed; the data is from this time (ms). */
  staleSince: number | null;
};

type ViewsCtx = {
  /** Read the views and the lists' defaults again, after an import. */
  reloadViews: () => Promise<void>;
  views: View[];
  upsertView: (v: View) => Promise<View | null>;
  removeView: (id: string) => Promise<boolean>;
  /** Undo a view delete (U1). */
  restoreView: (id: string) => Promise<View | null>;
  /** Saved task views (item 12). */
  taskViews: TaskView[];
  upsertTaskView: (v: TaskViewDraft) => Promise<TaskView | null>;
  removeTaskView: (id: string) => Promise<boolean>;
  /** The built-in lists' own filters and display options, by page key (§4.2). */
  listPrefs: ListPrefs;
  saveListPref: (key: string, state: ListState) => Promise<boolean>;
  clearListPref: (key?: string) => Promise<boolean>;
};

type ThemeCtx = { theme: Theme; setTheme: (t: Theme) => void; colorTheme: ColorTheme; setColorTheme: (t: ColorTheme) => void; /** The Mac's accent as `#rrggbb`, or null where it is not known (a browser). */ macAccent: string | null };

/** Everything in one object. Prefer the narrow hooks: this one re-renders on every change. */
type Ctx = DataCtx & SyncCtx & ViewsCtx & ThemeCtx;

// Four contexts instead of one big value (v5 3.2): a sync-status poll, a view
// save or a theme change no longer re-renders every row, card and sidebar item.
const DataContext = createContext<DataCtx | null>(null);
const SyncContext = createContext<SyncCtx | null>(null);
const ViewsContext = createContext<ViewsCtx | null>(null);
const ThemeContext = createContext<ThemeCtx | null>(null);

function need<T>(c: T | null, name: string): T {
  if (!c) throw new Error(`${name} outside AppProvider`);
  return c;
}

export const useAppData = (): DataCtx => need(useContext(DataContext), "useAppData");
export const useAppSync = (): SyncCtx => need(useContext(SyncContext), "useAppSync");
export const useAppViews = (): ViewsCtx => need(useContext(ViewsContext), "useAppViews");
export const useAppTheme = (): ThemeCtx => need(useContext(ThemeContext), "useAppTheme");

/** All four, merged. Re-renders when any of them changes; use the narrow hooks where it matters. */
export function useApp(): Ctx {
  const d = useAppData();
  const s = useAppSync();
  const v = useAppViews();
  const t = useAppTheme();
  return useMemo(() => ({ ...d, ...s, ...v, ...t }), [d, s, v, t]);
}

export function AppProvider({ viewer, listPrefs = {}, children }: { viewer: string; listPrefs?: ListPrefs; children: ReactNode }) {
  const [wire, setWire] = useState<WireData | null>(null);
  const [views, setViews] = useState<View[] | null>(null);
  const [taskViews, setTaskViews] = useState<TaskView[] | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The mount load and the "Try Again" button can overlap: only the newest wins.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const my = ++loadSeq.current;
    setLoadError(null);
    try {
      // /api/data: default cache mode, so the browser revalidates with the ETag
      // and an unchanged cache costs a 304 (S5).
      const [d, v, t] = await Promise.all([fetch("/api/data"), fetch("/api/views", { cache: "no-store" }), fetch("/api/views?kind=tasks", { cache: "no-store" })]);
      if (isUnauthorized(d) || isUnauthorized(v) || isUnauthorized(t)) return;
      if (!d.ok || !v.ok || !t.ok) {
        const failed = !d.ok ? d : !v.ok ? v : t;
        const body = await failed.json().catch(() => null);
        throw new Error(body?.error ?? `HTTP ${failed.status}`);
      }
      const [wire, views, taskViews] = await Promise.all([d.json(), v.json(), t.json()]);
      if (my !== loadSeq.current) return;
      setWire(withViewer(wire, viewer));
      setEtag(d.headers.get("etag"));
      setViews(views);
      setTaskViews(taskViews);
    } catch (e) {
      if (my === loadSeq.current) setLoadError(problemText(e));
    }
  }, [viewer]);
  useEffect(() => {
    // Alongside the issue payload, not after it (v5 3.9).
    preloadAppFetches();
    void load();
  }, [load]);

  if (!wire || !views || !taskViews) return <Loading viewer={viewer} error={loadError} retry={() => void load()} />;
  return (
    <Loaded viewer={viewer} initialWire={wire} initialViews={views} initialTaskViews={taskViews} initialEtag={etag} initialListPrefs={listPrefs}>
      {children}
    </Loaded>
  );
}

function Loaded({
  viewer,
  initialWire,
  initialViews,
  initialTaskViews,
  initialEtag,
  initialListPrefs,
  children,
}: {
  viewer: string;
  initialWire: WireData;
  initialViews: View[];
  initialTaskViews: TaskView[];
  initialEtag: string | null;
  initialListPrefs: ListPrefs;
  children: ReactNode;
}) {
  const { data, refresh, staleSince, wireIssue, overlayIssue, clearOverlay, commitIssue } = useIssueData(viewer, initialWire, initialEtag);
  const { sync, syncNow } = useSyncStatus(refresh);
  const { reloadViews, views, upsertView, removeView, restoreView, taskViews, upsertTaskView, removeTaskView, listPrefs, saveListPref, clearListPref } = useViews(
    initialViews,
    initialTaskViews,
    initialListPrefs,
  );
  const { theme, setTheme, colorTheme, setColorTheme, macAccent } = useTheme();

  const dataValue = useMemo<DataCtx>(() => {
    const { meta, issues } = data;
    const byNumber = new Map(issues.map((i) => [i.number, i]));
    const byNodeId = new Map(issues.map((i) => [i.nodeId, i]));
    const opts = new Map<string, ClientOption>();
    for (const [k, list] of Object.entries(meta.fields)) for (const o of list) opts.set(`${k}:${o.id}`, o);
    for (const d of meta.dimensions) for (const o of d.options) opts.set(`${d.key}:${o.id}`, o);
    const rel = new Map(meta.releases.map((r) => [r.id, r]));
    const avatars = new Map(meta.users.map((u) => [u.login.toLowerCase(), u.avatarUrl]));
    const labelColors = new Map(meta.labels.map((l) => [l.id, l.color]));
    const typeColors = new Map(meta.issueTypes.map((t) => [t.id, t.color]));
    return {
      data,
      viewer: meta.viewer,
      byNumber,
      byNodeId,
      option: (field, id) => (id ? (opts.get(`${field}:${id}`) ?? null) : null),
      release: (id) => (id ? (rel.get(id) ?? null) : null),
      resolveRelease: (which) =>
        which === "current" ? meta.currentReleaseId : which === "next" ? meta.nextReleaseId : meta.previousReleaseId,
      avatarOf: (login) => avatars.get(login.toLowerCase()) ?? null,
      labelColor: (id) => labelColors.get(id) ?? null,
      typeColor: (id) => (id ? (typeColors.get(id) ?? null) : null),
      refresh,
      wireIssue,
      overlayIssue,
      clearOverlay,
      commitIssue,
    };
  }, [data, refresh, wireIssue, overlayIssue, clearOverlay, commitIssue]);
  const syncValue = useMemo<SyncCtx>(() => ({ sync, syncNow, staleSince }), [sync, syncNow, staleSince]);
  const viewsValue = useMemo<ViewsCtx>(
    () => ({ reloadViews, views, upsertView, removeView, restoreView, taskViews, upsertTaskView, removeTaskView, listPrefs, saveListPref, clearListPref }),
    [reloadViews, views, upsertView, removeView, restoreView, taskViews, upsertTaskView, removeTaskView, listPrefs, saveListPref, clearListPref],
  );
  const themeValue = useMemo<ThemeCtx>(() => ({ theme, setTheme, colorTheme, setColorTheme, macAccent }), [theme, setTheme, colorTheme, setColorTheme, macAccent]);

  return (
    <DataContext.Provider value={dataValue}>
      <SyncContext.Provider value={syncValue}>
        <ViewsContext.Provider value={viewsValue}>
          <ThemeContext.Provider value={themeValue}>
            <ToastProvider>{children}</ToastProvider>
          </ThemeContext.Provider>
        </ViewsContext.Provider>
      </SyncContext.Provider>
    </DataContext.Provider>
  );
}
