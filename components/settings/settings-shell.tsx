"use client";

// Settings' frame: the quiet column of pages on the left and the page itself on
// the right (or, on a phone, a page picker). The search box at the top searches
// the individual settings, not just the page names: a result opens its page and
// points at the row, which flashes once so the eye finds it.
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  flattenMatches,
  searchSettings,
  SETTINGS_PAGES,
  settingsEntryHref,
  settingsPageForPath,
  type SettingsEntry,
  type SettingsMatch,
} from "@/lib/client/settings-nav";
import { setUiState, uiState } from "@/lib/client/ui-state";
import { Icon } from "../icons";
import { useInSettingsWindow } from "../app/settings-window";
import { Page } from "../app/shell";
import { keepStep } from "../app/tab-store";
import { fieldClass } from "../ui/button";

const HIGHLIGHT = "highlight";
const FLASH_MS = 1800;
/** A page's data can arrive after the navigation: look for the row for this long. */
const FIND_MS = 4000;

export function SettingsShell({ version, children }: { version: string; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const focus = params.get(HIGHLIGHT);
  const page = settingsPageForPath(pathname);

  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const groups = useMemo(() => searchSettings(query), [query]);
  const matches = useMemo(() => flattenMatches(groups), [groups]);
  const searching = query.trim().length > 0;

  // Plain /settings goes to the last page opened here (see settings-index), after a relaunch too.
  useEffect(() => {
    if (page && uiState().settingsPage !== page.id) setUiState({ settingsPage: page.id });
  }, [page]);

  // The desktop app's Settings window (D-09) is as tall as the tab it shows.
  const windowed = useInSettingsWindow();
  const frame = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!windowed || !frame.current || !body.current) return;
    const tabs = frame.current;
    const content = body.current;
    let last = 0;
    const fit = () => {
      const want = Math.ceil(tabs.offsetHeight + content.offsetHeight);
      if (want === last) return;
      last = want;
      void window.deska?.settings?.resize(want);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(content);
    return () => ro.disconnect();
  }, [windowed]);
  useEffect(() => {
    if (windowed) document.title = page ? `${page.label}` : "Settings";
  }, [windowed, page]);

  // Opening a page ends the search, so the page shows instead of the results.
  useEffect(() => {
    setQuery("");
    setActive(0);
  }, [pathname]);

  useEffect(() => setActive(0), [query]);

  // Point at the row a search result named. The row may render after its data
  // loads, so retry for a moment; then take the parameter out of the URL.
  useEffect(() => {
    if (!focus) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const clear = () => {
      const next = new URLSearchParams(params.toString());
      next.delete(HIGHLIGHT);
      const qs = next.toString();
      // Keep this history step: the marker was this navigation's, not a page of its own.
      keepStep();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    };
    const attempt = () => {
      if (stop) return;
      const row = document.querySelector<HTMLElement>(`[data-setting="${CSS.escape(focus)}"]`);
      if (row) {
        row.scrollIntoView({ block: "center" });
        row.classList.add("setting-flash");
        setTimeout(() => row.classList.remove("setting-flash"), FLASH_MS);
        clear();
        return;
      }
      if (Date.now() - started > FIND_MS) {
        // The row is not on the page (its prerequisite is off, say): keep the
        // page it opened and drop the marker, instead of retrying on reload.
        clear();
        return;
      }
      timer = setTimeout(attempt, 100);
    };
    attempt();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [focus, pathname, router, params]);

  const open = (entry: SettingsEntry) => {
    setQuery("");
    router.push(settingsEntryHref(entry));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (query) {
        e.stopPropagation();
        setQuery("");
      }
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
      if (entry) open(entry);
    }
  };

  const search = (
    <label className="relative block">
      <span className="sr-only">Search settings</span>
      <Icon name="search" size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
      <input
        ref={input}
        type="search"
        value={query}
        placeholder="Search settings"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        className={fieldClass("md", "w-full pl-8 pr-7 [&::-webkit-search-cancel-button]:hidden")}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            input.current?.focus();
          }}
          className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
        >
          <Icon name="x" size={12} />
        </button>
      )}
    </label>
  );
  const content = searching ? <SearchResults query={query} groups={groups} active={active} onHover={setActive} onPick={() => setQuery("")} /> : children;

  // Its own window: the pages are tabs along the top, as in a Mac settings window, and the window fits the tab.
  if (windowed) {
    return (
      <>
        <div ref={frame} className="shrink-0 border-b border-line bg-bg px-3 pb-2 pt-2" data-settings-tabs>
          <nav aria-label="Settings" className="flex items-stretch justify-center gap-1">
            {SETTINGS_PAGES.map((p) => {
              const on = page?.id === p.id;
              return (
                <Link
                  key={p.id}
                  href={p.path}
                  aria-current={on ? "page" : undefined}
                  className={`flex min-w-[76px] flex-col items-center gap-1 rounded-md px-2 py-1.5 text-dxs ${on ? "bg-active font-medium text-fg" : "text-muted hover:bg-hover hover:text-fg active:bg-active"}`}
                >
                  <Icon name={p.icon} size={18} className={on ? "text-brand" : "text-faint"} />
                  <span className="whitespace-nowrap">{p.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <div ref={body} className="px-6 pb-6 pt-4">
            <div className="mb-4 flex items-center gap-3">
              <div className="w-56">{search}</div>
              <span className="ml-auto text-dxs tabular-nums text-faint">Deska {version}</span>
            </div>
            {content}
          </div>
        </div>
      </>
    );
  }

  return (
    <Page title="Settings" actions={<span className="text-dxs tabular-nums text-faint">Deska {version}</span>}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-4 md:flex-row md:gap-8 md:px-6 md:py-6">
        <aside className="md:w-[196px] md:shrink-0">
          <div className="space-y-2 md:sticky md:top-0 md:py-1">
            {search}

            <nav aria-label="Settings" className="hidden space-y-0.5 md:block">
              {SETTINGS_PAGES.map((p) => {
                const on = page?.id === p.id;
                return (
                  <Link
                    key={p.id}
                    href={p.path}
                    aria-current={on ? "page" : undefined}
                    className={`flex h-7 items-center gap-2 rounded-md px-2 text-dsm ${
                      on ? "bg-active font-medium text-fg" : "text-muted hover:bg-hover hover:text-fg active:bg-active"
                    }`}
                  >
                    <Icon name={p.icon} size={14} className={on ? "text-fg" : "text-faint"} />
                    <span className="truncate">{p.label}</span>
                  </Link>
                );
              })}
            </nav>

            <select
              aria-label="Settings page"
              value={page?.id ?? ""}
              onChange={(e) => router.push(SETTINGS_PAGES.find((p) => p.id === e.target.value)?.path ?? "/settings/general")}
              className={fieldClass("md", "w-full md:hidden")}
            >
              {!page && <option value="">Choose a page…</option>}
              {SETTINGS_PAGES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </aside>

        <div className="min-w-0 flex-1 md:max-w-2xl">
          {content}
        </div>
      </div>
    </Page>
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
  /** A result was clicked: the search ends, so the page (and the row) can show. */
  onPick: () => void;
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
                    <Link
                      key={entry.id}
                      id={`setting-result-${entry.id}`}
                      href={settingsEntryHref(entry)}
                      onMouseEnter={() => onHover(i)}
                      onClick={(e) => {
                        // A result on the page already open changes no path, so
                        // nothing else would end the search. A modified click
                        // opens a tab and leaves this one as it is.
                        if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) onPick();
                      }}
                      className={`block rounded-md px-2 py-1.5 ${on ? "bg-hover" : ""}`}
                    >
                      <span className="text-dsm font-medium">{entry.label}</span>
                      <span className="block text-dxs text-muted">{entry.description}</span>
                    </Link>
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
