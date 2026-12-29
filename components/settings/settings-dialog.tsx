"use client";

// Settings: a dialog in the middle of the window, over whatever page is open,
// always the same size so it stays put from one page to the next. A quiet
// column of pages on the left (a page picker in a narrow window) and the page
// itself on the right. The search box searches the individual settings, not
// just the page names: a result opens its page and points at the row, which
// flashes once so the eye finds it.
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import {
  flattenMatches,
  searchSettings,
  SETTINGS_PAGES,
  type SettingsEntry,
  type SettingsMatch,
  type SettingsPageId,
} from "@/lib/client/settings-nav";
import { useTasksOnly } from "../app/tasks-only";
import { Icon } from "../icons";
import { fieldClass } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Skeleton } from "../ui/skeleton";
import { clearSettingsHighlight, closeSettings, openSettings, useSettingsState } from "./store";

const FLASH_MS = 1800;
/** A page's data can arrive after it opens: look for the row for this long. */
const FIND_MS = 4000;

function PageLoading() {
  return (
    <div className="space-y-3" aria-hidden>
      <Skeleton className="h-4 w-36" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}

// Loaded when Settings opens at them, so the pages stay out of every other page's bundle.
const lazyPage = <P extends object>(load: () => Promise<ComponentType<P>>) => dynamic(load, { loading: PageLoading });
const General = lazyPage(() => import("../tasks/general-settings").then((m) => m.GeneralSettings));
const Appearance = lazyPage(() => import("./appearance-settings").then((m) => m.AppearanceSettings));
const Notifications = lazyPage(() => import("./notification-settings").then((m) => m.NotificationSettings));
const Github = lazyPage(() => import("../github/settings").then((m) => m.GithubSettings));
const Writes = lazyPage(() => import("../github/writes-settings").then((m) => m.WritesSettings));
const Close = lazyPage(() => import("../github/close-settings").then((m) => m.CloseSettings));
const Project = lazyPage(() => import("../github/project-settings").then((m) => m.ProjectSettings));
const IssueFields = lazyPage(() => import("./issue-field-settings").then((m) => m.IssueFieldSettings));
const Calendar = lazyPage(() => import("../calendar/calendar-settings").then((m) => m.CalendarSettings));
const Ai = lazyPage(() => import("../github/ai-settings").then((m) => m.AiSettingsSection));
const Desktop = lazyPage(() => import("../github/desktop-settings").then((m) => m.DesktopSettings));
const Data = lazyPage(() => import("../github/local-data-settings").then((m) => m.LocalDataSettings));

function PageBody({ id }: { id: SettingsPageId }) {
  const tasksOnly = useTasksOnly();
  switch (id) {
    case "general":
      return <General />;
    case "appearance":
      return <Appearance />;
    case "notifications":
      return <Notifications />;
    case "github":
      // Signing in, writing back, and what a close sets: all three are about the GitHub account.
      return (
        <div>
          <Github />
          <div className="mt-8 border-t border-line pt-8">
            <Writes />
          </div>
          <div className="mt-8 border-t border-line pt-8">
            <Close />
          </div>
        </div>
      );
    case "project":
      // What the project's fields are, then which of them an issue shows.
      return (
        <div>
          <Project />
          {!tasksOnly && (
            <div className="mt-8 border-t border-line pt-8">
              <IssueFields />
            </div>
          )}
        </div>
      );
    case "calendar":
      return <Calendar />;
    case "ai":
      return <Ai />;
    case "desktop":
      return <Desktop />;
    case "data":
      return <Data />;
  }
}

export function SettingsDialog({ version }: { version: string }) {
  const { open, page: pageId, highlight } = useSettingsState();
  const pathname = usePathname();

  // Going somewhere else in the app (⌘K over the dialog, a link on a page)
  // closes it, so the place asked for shows. Not the old `/settings` URLs:
  // they open the dialog and hand over to the start page behind it.
  const last = useRef(pathname);
  useEffect(() => {
    const from = last.current;
    last.current = pathname;
    if (from === pathname || from === "/" || from.startsWith("/settings")) return;
    closeSettings();
  }, [pathname]);

  return (
    <Dialog open={open} onClose={closeSettings} label="Settings" width={1000} frame="window">
      <SettingsFrame pageId={pageId} highlight={highlight} version={version} />
    </Dialog>
  );
}

function SettingsFrame({ pageId, highlight, version }: { pageId: SettingsPageId; highlight: string | null; version: string }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => searchSettings(query), [query]);
  const matches = useMemo(() => flattenMatches(groups), [groups]);
  const searching = query.trim().length > 0;

  useEffect(() => setActive(0), [query]);

  // A page starts at its top, not where the last one was scrolled to.
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [pageId, searching]);

  // The arrow keys walk past what fits: keep the active result in view. The
  // first one brings its page's heading and the count back with it.
  const activeId = searching ? matches[active]?.id : undefined;
  useEffect(() => {
    if (!activeId || !body.current) return;
    if (active === 0) body.current.scrollTop = 0;
    else body.current.querySelector(`#${CSS.escape(`setting-result-${activeId}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [active, activeId]);

  // Point at the row a search result (or a link) named. The row may render
  // after its data loads, so retry for a moment.
  useEffect(() => {
    if (!highlight || searching) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const attempt = () => {
      if (stop) return;
      const row = body.current?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(highlight)}"]`);
      if (row) {
        row.scrollIntoView({ block: "center" });
        row.classList.add("setting-flash");
        setTimeout(() => row.classList.remove("setting-flash"), FLASH_MS);
        clearSettingsHighlight();
        return;
      }
      // The row is not on the page (its prerequisite is off, say): keep the page and stop looking.
      if (Date.now() - started > FIND_MS) {
        clearSettingsHighlight();
        return;
      }
      timer = setTimeout(attempt, 100);
    };
    attempt();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [highlight, pageId, searching]);

  const go = (id: SettingsPageId, row: string | null = null) => {
    setQuery("");
    openSettings({ page: id, highlight: row });
  };
  const pick = (entry: SettingsEntry) => go(entry.page, entry.id);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // The first Escape ends the search; the dialog leaves it alone while results are open.
      if (query) setQuery("");
      return;
    }
    if (!matches.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % matches.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + matches.length) % matches.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = matches[active];
      if (entry) pick(entry);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col gap-2 border-b border-line bg-bg p-3 md:w-[224px] md:border-b-0 md:border-r">
        <label className="relative block pr-9 md:pr-0">
          <span className="sr-only">Search settings</span>
          <Icon name="search" size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-expanded={searching}
            aria-controls={searching ? "settings-results" : undefined}
            aria-autocomplete="list"
            aria-activedescendant={activeId ? `setting-result-${activeId}` : undefined}
            value={query}
            placeholder="Search settings"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            className={fieldClass("md", "w-full pl-8 pr-7")}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear Search"
              onClick={() => {
                setQuery("");
                input.current?.focus();
              }}
              className="absolute right-10 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-faint hover:bg-hover hover:text-fg md:right-1.5"
            >
              <Icon name="x" size={12} />
            </button>
          )}
        </label>

        <nav aria-label="Settings" className="hidden min-h-0 flex-1 space-y-0.5 overflow-y-auto md:block">
          {SETTINGS_PAGES.map((p) => {
            const on = !searching && pageId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => go(p.id)}
                aria-current={on ? "page" : undefined}
                className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-dsm ${
                  on ? "bg-active font-medium text-fg" : "text-muted hover:bg-hover hover:text-fg active:bg-active"
                }`}
              >
                <Icon name={p.icon} size={14} className={on ? "text-fg" : "text-faint"} />
                <span className="truncate">{p.label}</span>
              </button>
            );
          })}
        </nav>

        <select
          aria-label="Settings page"
          value={pageId}
          onChange={(e) => go(e.target.value as SettingsPageId)}
          className={fieldClass("md", "w-full md:hidden")}
        >
          {SETTINGS_PAGES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>

        <p className="hidden px-2 text-dxs tabular-nums text-faint md:block">Deska {version}</p>
      </aside>

      <div ref={body} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-7 md:pr-14">
          {searching ? <SearchResults query={query} groups={groups} active={active} onHover={setActive} onPick={pick} /> : <PageBody id={pageId} />}
        </div>
      </div>

      <button
        type="button"
        aria-label="Close Settings"
        onClick={closeSettings}
        className="absolute right-3 top-3 grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg active:bg-active"
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

function SearchResults({
  query,
  groups,
  active,
  onHover,
  onPick,
}: {
  query: string;
  groups: SettingsMatch[];
  active: number;
  onHover: (i: number) => void;
  /** A result was chosen: the search ends, its page opens and its row is pointed at. */
  onPick: (entry: SettingsEntry) => void;
}) {
  const total = groups.reduce((n, g) => n + g.entries.length, 0);
  let index = -1;
  return (
    <div id="settings-results" className="pb-6">
      <p role="status" className="mb-3 px-1 text-dxs text-faint">
        {total === 0 ? "No settings match" : `${total} ${total === 1 ? "setting" : "settings"} match`} “{query.trim()}”
      </p>
      {total === 0 ? (
        <p className="px-1 text-dsm text-muted">
          Try a word from the setting itself, such as “time zone”, “backup” or “shortcut”.
        </p>
      ) : (
        <div className="space-y-5">
          {groups.map(({ page, entries }) => (
            <section key={page.id} aria-labelledby={`settings-results-${page.id}`}>
              <h2 id={`settings-results-${page.id}`} className="mb-1.5 flex items-center gap-1.5 px-1 text-dxs font-medium uppercase tracking-wide text-faint">
                <Icon name={page.icon} size={12} />
                {page.label}
              </h2>
              <div className="space-y-0.5">
                {entries.map((entry) => {
                  index += 1;
                  // This row's own place: `index` goes on counting after it.
                  const i = index;
                  const on = i === active;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      id={`setting-result-${entry.id}`}
                      // Not on enter: a list that scrolls under a still pointer would move the choice back.
                      onMouseMove={() => {
                        if (!on) onHover(i);
                      }}
                      onClick={() => onPick(entry)}
                      className={`block w-full rounded-md px-2 py-1.5 text-left ${on ? "bg-hover" : ""}`}
                    >
                      <span className="text-dsm font-medium">{entry.label}</span>
                      <span className="block text-dxs text-muted">{entry.description}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
