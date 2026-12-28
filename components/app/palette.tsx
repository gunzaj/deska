"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { runCommand } from "@/lib/client/commands";
import { issueLink } from "@/lib/client/deska-link";
import { encodeState, primaryDimension, sprintOn } from "@/lib/client/explorer";
import { SETTINGS_PAGES } from "@/lib/client/settings-nav";
import { openSettings } from "../settings/store";
import { plainName } from "@/lib/client/format";
import { COLOR_THEMES } from "@/lib/themes";
import { parseIssueNumber } from "@/lib/views/issue-number";
import { PRESETS } from "@/lib/client/presets";
import { isPaletteKey, mergeTaskHits, needsGithub, searchTasks } from "@/lib/client/palette";
import { openCreateIssue } from "../issue/create-issue";
import { matchesCommand, searchIssues } from "@/lib/client/search";
import type { ClientIssue } from "@/lib/client/types";
import type { SearchHit, Task } from "@/lib/tasks/model";
import { useCells } from "../explorer/cells";
import { Icon, type IconName } from "../icons";
import { Kbd, OptionDot } from "../props";
import { openTask } from "../tasks/open-task";
import { useTasks } from "../tasks/store";
import { Dialog } from "../ui/dialog";
import { PEEK_PARAM, recentIssues, useOpenIssue } from "./open-issue";
import { useOpenIssueInTab } from "./tabs";
import { useApp } from "./provider";
import { CUSTOMIZE_SIDEBAR_EVENT } from "./sidebar-customize";
import { useTasksOnly } from "./tasks-only";

type Item = {
  id: string;
  section: string;
  label: string;
  icon: ReactNode;
  hint?: ReactNode;
  keywords?: string;
  issue?: ClientIssue;
  task?: Task;
  /** Where a task's words were found, when not in its title. */
  taskIn?: SearchHit["in"];
  run: (opts: { meta: boolean; shift: boolean; alt: boolean }) => void;
};

export const PALETTE_EVENT = "deska:palette";
export const HELP_EVENT = "deska:help";

function IssueLine({ issue }: { issue: ClientIssue }) {
  const c = useCells();
  return (
    <>
      {c.status(issue)}
      <span className="w-14 shrink-0">{c.id(issue)}</span>
      <span className={`min-w-0 flex-1 truncate ${issue.state === "closed" ? "text-muted" : ""}`}>{issue.title}</span>
      <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
        {c.priority(issue)}
        {c.release(issue)}
      </span>
    </>
  );
}

function TaskLine({ task, where }: { task: Task; where?: SearchHit["in"] }) {
  return (
    <>
      <Icon name="circleCheck" size={15} className="text-faint" />
      <span className={`min-w-0 flex-1 truncate ${task.completedAt ? "text-muted line-through" : ""}`}>{task.title}</span>
      {where && where !== "title" && <span className="shrink-0 text-dxs text-faint">in {where === "comment" ? "a comment" : "description"}</span>}
    </>
  );
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [recent, setRecent] = useState<number[]>([]);
  // The issue open when the palette opened (in the side panel, or as the page): it gets actions of its own.
  const [target, setTarget] = useState<{ n: number } | null>(null);

  useEffect(() => {
    const show = () => {
      setQ("");
      setRecent(recentIssues());
      const here = new URL(window.location.href);
      const issue = parseIssueNumber(here.searchParams.get(PEEK_PARAM)) ?? parseIssueNumber(/^\/issues\/(\d+)$/.exec(here.pathname)?.[1] ?? null);
      setTarget(issue !== null ? { n: issue } : null);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteKey(e, /Mac|iPhone|iPad/.test(navigator.platform))) {
        e.preventDefault();
        if (open) setOpen(false);
        else show();
      }
    };
    window.addEventListener(PALETTE_EVENT, show);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(PALETTE_EVENT, show);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Only while it is open: the body searches every issue and task, and a closed
  // palette should cost nothing on the next render of the app shell.
  return (
    <Dialog open={open} onClose={() => setOpen(false)} label="Command Palette" width={640} instant>
      {open && <PaletteBody q={q} onQuery={setQ} recent={recent} target={target} onClose={() => setOpen(false)} />}
    </Dialog>
  );
}

type BodyProps = {
  q: string;
  onQuery: (q: string) => void;
  recent: number[];
  target: { n: number } | null;
  onClose: () => void;
};

function PaletteBody({ q, onQuery, recent, target, onClose }: BodyProps) {
  const app = useApp();
  const { data, views, syncNow, setTheme, theme, setColorTheme, colorTheme, byNumber } = app;
  const { openCompose, tasks } = useTasks();
  const tasksOnly = useTasksOnly();
  const router = useRouter();
  const openIssue = useOpenIssue();
  const openInTab = useOpenIssueInTab();
  // The highlighted row by item id, not by position: task results arrive after
  // the issue and command rows, and a position would then point at another item
  // under the user's finger when Enter is pressed.
  const [activeId, setActiveId] = useState<string | null>(null);
  // What the server found in task descriptions and comments for the query it answered.
  const [remote, setRemote] = useState<{ q: string; hits: SearchHit[] }>({ q: "", hits: [] });
  const listRef = useRef<HTMLDivElement>(null);
  // Unique per instance, so two palettes don't share option ids.
  const listboxId = useId();

  // Task descriptions and comments live on the server: ask once typing pauses.
  useEffect(() => {
    const query = q.trim();
    if (!query) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/tasks/search?q=${encodeURIComponent(query)}`, { signal: ctl.signal, cache: "no-store" })
        .then((res) => (res.ok ? (res.json() as Promise<{ hits: SearchHit[] }>) : null))
        .then((body) => body && setRemote({ q: query, hits: body.hits }))
        .catch(() => {
          // Aborted by the next keystroke, or offline: the title matches stay.
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [q]);

  const go = useCallback((href: string) => () => router.push(href), [router]);
  const ico = (name: IconName) => <Icon name={name} size={15} className="text-faint" />;

  const commands = useMemo<Item[]>(() => {
    const { meta } = data;
    const cur = meta.releases.find((r) => r.id === meta.currentReleaseId);
    const next = meta.releases.find((r) => r.id === meta.nextReleaseId);
    const nav: Item[] = [
      { id: "nav:home", section: "Go to", label: "Home", keywords: "start overview dashboard cockpit today", icon: ico("home"), hint: <Kbd>G H</Kbd>, run: go("/home") },
      { id: "nav:triage", section: "Go to", label: "Triage", keywords: "inbox untriaged", icon: ico("inbox"), hint: <Kbd>G T</Kbd>, run: go("/triage") },
      { id: "nav:watching", section: "Go to", label: "Watching", keywords: "starred follow changes watchlist", icon: ico("star"), run: go("/watching") },
      { id: "nav:my", section: "Go to", label: "My Issues", icon: ico("user"), hint: <Kbd>G M</Kbd>, run: go("/my") },
      { id: "nav:tasks", section: "Go to", label: "Tasks Inbox", keywords: "todo to-do my tasks", icon: ico("inbox"), hint: <Kbd>G D</Kbd>, run: go("/tasks") },
      { id: "nav:all-tasks", section: "Go to", label: "All Tasks", keywords: "open tasks todo projects", icon: ico("list"), run: go("/tasks/all") },
      { id: "nav:today", section: "Go to", label: "Tasks Due Today", keywords: "todo today overdue", icon: ico("star"), run: go("/tasks/today") },
      { id: "nav:upcoming", section: "Go to", label: "Upcoming Tasks", keywords: "todo week schedule", icon: ico("calendar"), run: go("/tasks/upcoming") },
      { id: "nav:completed", section: "Go to", label: "Completed Tasks", keywords: "todo done finished history", icon: ico("circleCheck"), run: go("/tasks/completed") },
      { id: "nav:all", section: "Go to", label: "All Issues", icon: ico("layers"), hint: <Kbd>G I</Kbd>, run: go("/issues") },
      { id: "nav:backlog", section: "Go to", label: "Backlog", icon: ico("list"), hint: <Kbd>G B</Kbd>, run: go("/backlog") },
      ...(cur ? [{ id: "nav:cur", section: "Go to", label: `Current Release · ${cur.title}`, keywords: "board sprint", icon: ico("calendar"), hint: <Kbd>G R</Kbd>, run: go(`/releases/${cur.id}`) }] : []),
      ...(next ? [{ id: "nav:next", section: "Go to", label: `Next Release · ${next.title}`, keywords: "upcoming", icon: ico("calendar"), run: go(`/releases/${next.id}`) }] : []),
      { id: "nav:plan", section: "Go to", label: "Release Planning", keywords: "plan carry-over load capacity next release", icon: ico("rocket"), run: go("/releases/plan") },
      { id: "nav:releases", section: "Go to", label: "Releases", keywords: "overview iterations sprints", icon: ico("rocket"), run: go("/releases") },
      { id: "nav:epics", section: "Go to", label: "Epics", keywords: "parent sub-issues", icon: ico("epic"), hint: <Kbd>G E</Kbd>, run: go("/epics") },
      { id: "nav:insights", section: "Go to", label: "Insights", keywords: "stats health dashboard charts", icon: ico("chart"), run: go("/insights") },
      { id: "nav:stale", section: "Go to", label: "Stale Issues", keywords: "triage old", icon: ico("clock"), run: go("/triage?tab=stale") },
      { id: "nav:views", section: "Go to", label: "All Views", icon: ico("eye"), hint: <Kbd>G V</Kbd>, run: go("/views") },
      { id: "nav:newview", section: "Go to", label: "New View", keywords: "create filter", icon: ico("plus"), run: go("/views/new") },
    ];
    const viewItems: Item[] = views.map((v) => ({
      id: `view:${v.id}`,
      section: "Views",
      label: v.name,
      keywords: "view",
      icon: ico(v.layout === "board" ? "board" : v.layout === "table" ? "table" : "list"),
      run: go(`/views/${v.id}`),
    }));
    const dim = primaryDimension(meta);
    const teams: Item[] = (dim?.options ?? []).map((t) => ({
      id: `dim:${t.id}`,
      section: dim!.name,
      label: plainName(t.name) || t.name,
      keywords: dim!.name.toLowerCase(),
      icon: <OptionDot color={t.color} />,
      run: go(`/teams/${t.id}`),
    }));
    const releases: Item[] = [...meta.releases].reverse().map((r) => ({
      id: `rel:${r.id}`,
      section: "Releases",
      label: `Release ${r.title}`,
      keywords: "release iteration sprint",
      icon: ico("calendar"),
      hint: r.id === meta.currentReleaseId ? <span className="text-dxs text-brand-text">current</span> : undefined,
      run: go(`/releases/${r.id}`),
    }));
    // Under the system's appearance, the other one than the Mac shows now.
    const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const actions: Item[] = [
      { id: "act:sync", section: "Actions", label: "Sync Now", keywords: "refresh github update", icon: ico("refresh"), run: () => void syncNow() },
      {
        id: "act:theme",
        section: "Actions",
        label: dark ? "Switch to Light Appearance" : "Switch to Dark Appearance",
        keywords: "theme appearance mode dark light",
        icon: ico(dark ? "sun" : "moon"),
        run: () => setTheme(dark ? "light" : "dark"),
      },
      { id: "act:system", section: "Actions", label: "Use System Appearance", keywords: "theme appearance auto", icon: ico("monitor"), run: () => setTheme("system") },
      ...COLOR_THEMES.filter((t) => t.id !== colorTheme).map(
        (t): Item => ({ id: `act:color-theme:${t.id}`, section: "Actions", label: `Accent: ${t.label}`, keywords: "theme colour color colors palette appearance", icon: ico("sun"), run: () => setColorTheme(t.id) }),
      ),
      { id: "act:sidebar-rail", section: "Actions", label: "Collapse or Expand Sidebar", keywords: "icons only rail narrow wide navigation", icon: ico("sidebar"), run: () => runCommand("sidebar.collapse") },
      { id: "act:sidebar-hide", section: "Actions", label: "Hide or Show Sidebar", keywords: "navigation full width", icon: ico("sidebar"), run: () => runCommand("sidebar.toggle") },
      { id: "act:sidebar", section: "Actions", label: "Customize Sidebar…", keywords: "hide show reorder sections navigation", icon: ico("sliders"), run: () => window.dispatchEvent(new CustomEvent(CUSTOMIZE_SIDEBAR_EVENT)) },
      { id: "act:home", section: "Actions", label: "Customize Home", keywords: "hide show reorder panels dashboard", icon: ico("sliders"), run: () => router.push("/home?customize=1") },
      { id: "act:task", section: "Actions", label: "New Task", keywords: "add new todo to-do create quick", icon: ico("plus"), hint: <Kbd>Q</Kbd>, run: () => openCompose() },
      { id: "act:help", section: "Actions", label: "Keyboard Shortcuts", keywords: "help keys hotkeys", icon: ico("keyboard"), hint: <Kbd>?</Kbd>, run: () => window.dispatchEvent(new CustomEvent(HELP_EVENT)) },
      { id: "act:pagelink", section: "Actions", label: "Copy Link to This Page", keywords: "share url deska link address", icon: ico("link"), run: () => runCommand("page.copyLink") },
      { id: "act:newissue", section: "Actions", label: "New Issue…", keywords: "create new issue file report bug", icon: ico("plus"), run: () => openCreateIssue() },
      {
        id: "act:github",
        section: "Actions",
        label: "Open Repository on GitHub",
        keywords: "github repo issues",
        icon: ico("external"),
        run: () => window.open(`https://github.com/${meta.repo}/issues`, "_blank", "noopener"),
      },
    ];
    // Settings pages, so ⌘K → "calendar" or "backup" reaches them from anywhere.
    const settings: Item[] = SETTINGS_PAGES.map((p) => ({
      id: `settings:${p.id}`,
      section: "Settings",
      label: p.label,
      keywords: `settings preferences ${p.keywords}`,
      icon: ico(p.icon),
      run: () => openSettings({ page: p.id }),
    }));
    // Sprint features show only with a mapped Sprint field (§4.1).
    const sprints = sprintOn(meta);
    const sprintNav = new Set(["nav:backlog", "nav:cur", "nav:next", "nav:plan", "nav:releases"]);
    const all = [...nav.filter((n) => sprints || !sprintNav.has(n.id)), ...viewItems, ...actions, ...teams, ...(sprints ? releases : []), ...settings];
    return tasksOnly ? all.filter((c) => !needsGithub(c.id)) : all;
  }, [data, tasksOnly, views, theme, colorTheme, openCompose, go, setTheme, setColorTheme, syncNow, router]);

  const targetActions = useMemo<Item[]>(() => {
    if (!target || tasksOnly) return [];
    const url = byNumber.get(target.n)?.url;
    if (!url) return [];
    const section = "This issue";
    return [
      { id: "tgt:task", section, label: `Add #${target.n} to Tasks`, keywords: "task todo", icon: ico("plus"), run: () => openCompose({ links: [target.n] }) },
      // Two addresses, never the window's own (127.0.0.1 on a port that changes at every launch): one opens Deska again, one is for everybody else.
      { id: "tgt:deska", section, label: `Copy Deska Link to #${target.n}`, keywords: "share url deska link", icon: ico("link"), run: () => void navigator.clipboard?.writeText(issueLink(target.n)) },
      { id: "tgt:copy", section, label: `Copy GitHub Link to #${target.n}`, keywords: "share url github", icon: ico("link"), run: () => void navigator.clipboard?.writeText(url) },
      { id: "tgt:gh", section, label: `Open #${target.n} on GitHub`, keywords: "external", icon: ico("external"), run: () => { if (!data.meta.demo) window.open(url, "_blank", "noopener"); } },
    ];
  }, [target, tasksOnly, byNumber, openCompose, data.meta.demo]);

  const items = useMemo<Item[]>(() => {
    const query = q.trim();
    const issueItem = (i: ClientIssue, section: string): Item => ({
      id: `issue:${i.nodeId}`,
      section,
      label: i.title,
      icon: null,
      issue: i,
      // ⌘ opens a background tab (⌘⇧ switches to it); ⌥ opens it on GitHub.
      run: ({ meta, shift, alt }) => {
        if (alt) {
          if (!data.meta.demo) window.open(i.url, "_blank", "noopener");
          return;
        }
        if (meta) {
          openInTab(i.number, shift);
          return;
        }
        openIssue(i.number);
      },
    });
    if (!query) {
      const rec = (tasksOnly ? [] : recent)
        .map((n) => byNumber.get(n))
        .filter((i): i is ClientIssue => !!i)
        .slice(0, 5)
        .map((i) => issueItem(i, "Recent issues"));
      return [...targetActions, ...rec, ...commands.filter((c) => c.section === "Go to" || c.section === "Actions")];
    }
    const taskItems: Item[] = mergeTaskHits(searchTasks(tasks, query, 5), remote.q === query ? remote.hits : [], 6).map(({ task: t, in: where }) => ({
      id: `task:${t.id}`,
      section: "Tasks",
      label: t.title,
      icon: null,
      task: t,
      taskIn: where,
      run: () => openTask(t.id),
    }));
    // The open issue's own actions are found by typing too ("copy link"), first.
    const cmds = [...targetActions, ...commands].filter((c) => matchesCommand(c.label, c.keywords ?? "", query)).slice(0, 10);
    if (tasksOnly) return [...cmds, ...taskItems];
    const issues = searchIssues(data.issues, query, 8).map((i) => issueItem(i, "Issues"));
    const searchAll: Item = {
      id: "search-all",
      section: "Issues",
      label: `Search all issues for “${query}”`,
      icon: ico("search"),
      run: () =>
        router.push(`/issues?s=${encodeState({ ...PRESETS.all, filters: [{ field: "text", op: "contains", value: query }] })}`),
    };
    // A bare number most likely means "go to issue"; otherwise commands first.
    const n = parseIssueNumber(query);
    if (n === null) return [...cmds, ...issues, ...taskItems, searchAll];
    // A number the cache doesn't hold (closed before the import window): the
    // panel fetches it from GitHub when it opens. Sample data is not on GitHub.
    const lookup: Item[] =
      !data.meta.demo && !byNumber.has(n)
        ? [{ id: `lookup:${n}`, section: "Issues", label: `Look up #${n} on GitHub`, keywords: "", icon: ico("search"), run: ({ meta, shift }) => (meta ? openInTab(n, shift) : openIssue(n)) }]
        : [];
    return [...issues, ...lookup, ...cmds, ...taskItems, searchAll];
    // openIssue and router are used above: without them the memo keeps a stale
    // openIssue after a client-side navigation.
  }, [q, tasksOnly, commands, data.issues, data.meta.demo, recent, byNumber, tasks, remote, targetActions, openIssue, openInTab, router]);

  const active = items.length ? Math.max(0, items.findIndex((it) => it.id === activeId)) : 0;

  useEffect(() => setActiveId(null), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const run = (it: Item | undefined, mods: { meta?: boolean; shift?: boolean; alt?: boolean } = {}) => {
    if (!it) return;
    onClose();
    it.run({ meta: !!mods.meta, shift: !!mods.shift, alt: !!mods.alt });
  };
  const mods = (e: React.KeyboardEvent | React.MouseEvent) => ({ meta: e.metaKey || e.ctrlKey, shift: e.shiftKey, alt: e.altKey });

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Icon name="search" size={16} className="text-faint" />
        <input
          autoFocus
          value={q}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            // The keys of an input method (Enter takes its word) are not the list's.
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
              e.preventDefault();
              setActiveId(items[Math.min(active + 1, items.length - 1)]?.id ?? null);
            } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
              e.preventDefault();
              setActiveId(items[Math.max(active - 1, 0)]?.id ?? null);
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(items[active], mods(e));
            }
          }}
          role="combobox"
          data-dialog-escape
          aria-expanded
          aria-controls={listboxId}
          aria-activedescendant={items[active] ? `${listboxId}-${active}` : undefined}
          placeholder={tasksOnly ? "Search tasks, jump to a page, run a command…" : "Search issues by title or #number, jump to a page, run a command…"}
          aria-label="Search commands and issues"
          className="h-12 min-w-0 flex-1 bg-transparent text-dmd outline-none placeholder:text-faint"
        />
        <Kbd>esc</Kbd>
      </div>
      <div id={listboxId} ref={listRef} role="listbox" aria-label="Results" className="max-h-[min(60vh,460px)] overflow-y-auto p-1.5">
        {items.length === 0 && <p className="px-3 py-6 text-center text-faint">No results</p>}
        {items.map((it, idx) => {
          const showSection = it.section !== items[idx - 1]?.section;
          const on = it.id === items[active]?.id;
          return (
            <div key={it.id}>
              {showSection && (
                <p role="presentation" className="px-2.5 pb-1 pt-2.5 text-dxs font-semibold uppercase tracking-wider text-faint">
                  {it.section}
                </p>
              )}
              <button
                type="button"
                role="option"
                id={`${listboxId}-${idx}`}
                aria-selected={on}
                data-idx={idx}
                onMouseMove={() => {
                  if (!on) setActiveId(it.id);
                }}
                onClick={(e) => run(it, mods(e))}
                onAuxClick={(e) => {
                  if (e.button !== 1 || !it.issue) return;
                  e.preventDefault();
                  run(it, { meta: true, shift: e.shiftKey });
                }}
                className={`relative flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-dmd transition-colors ${on ? "bg-brand-soft text-fg before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-brand-text" : "text-muted hover:text-fg"}`}
              >
                {it.issue ? (
                  <IssueLine issue={it.issue} />
                ) : it.task ? (
                  <TaskLine task={it.task} where={it.taskIn} />
                ) : (
                  <>
                    <span className="grid w-4 place-items-center">{it.icon}</span>
                    <span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {it.hint}
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-3 border-t border-line px-3 py-2 text-dxs text-faint">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> navigate
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd> open
        </span>
        <span className="flex items-center gap-1">
          <Kbd>⌘</Kbd>
          <Kbd>↵</Kbd> open in new tab
        </span>
        <span className="flex items-center gap-1">
          <Kbd>⌥</Kbd>
          <Kbd>↵</Kbd> open in GitHub
        </span>
      </div>
    </>
  );
}
