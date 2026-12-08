"use client";

// The user menu at the bottom of the sidebar: appearance and colour theme, the default Team that
// every list and Insights filter by, and Settings (the GitHub connection).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { SETTINGS_LAST_PAGE_KEY, settingsHomePath } from "@/lib/client/settings-nav";
import { plainName } from "@/lib/client/format";
import { COLOR_THEMES } from "@/lib/themes";
import { Icon, type IconName } from "../icons";
import { Avatar } from "../props";
import { usePrefs } from "../tasks/notifications";
import { Popover } from "../ui/popover";
import { type Theme, useAppData, useAppTheme } from "./provider";
import { useDefaultScope } from "./team-scope";

const THEMES: { id: Theme; icon: IconName; label: string }[] = [
  { id: "system", icon: "monitor", label: "System" },
  { id: "light", icon: "sun", label: "Light" },
  { id: "dark", icon: "moon", label: "Dark" },
];

export function UserMenu() {
  const { data, viewer, avatarOf } = useAppData();
  const { theme, setTheme, colorTheme, setColorTheme } = useAppTheme();
  const router = useRouter();
  const { setPrefs } = usePrefs();
  const { defaultScope } = useDefaultScope();
  const teamName = defaultScope?.name ?? null;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const dims = data.meta.dimensions.filter((d) => !d.missing && d.options.length);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-user-menu
        className="flex h-9 w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-hover active:bg-active"
      >
        <Avatar login={viewer} url={avatarOf(viewer)} size={22} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-dsm font-medium">{viewer}</span>
          {teamName && <span className="block truncate text-dxs text-faint">{plainName(teamName) || teamName}</span>}
        </span>
        <Icon name="chevronDown" size={13} className="rotate-180 text-faint" />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} align="start" width={272}>
        <div className="space-y-4 p-3 text-dsm" role="group" aria-label="User menu">
          <div>
            <p className="mb-1.5 font-medium text-muted">Appearance</p>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-hover p-1" role="radiogroup" aria-label="Appearance">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={theme === t.id}
                  onClick={() => setTheme(t.id)}
                  className={`flex h-7 items-center justify-center gap-1.5 rounded-md text-dxs font-medium ${theme === t.id ? "bg-surface text-fg shadow-raised" : "text-muted hover:text-fg"}`}
                >
                  <Icon name={t.icon} size={12} />
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 flex items-baseline justify-between font-medium text-muted">
              Theme
              <span className="text-dxs font-normal text-faint">{COLOR_THEMES.find((t) => t.id === colorTheme)?.label}</span>
            </p>
            <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Theme">
              {COLOR_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={colorTheme === t.id}
                  aria-label={t.label}
                  title={t.label}
                  onClick={() => setColorTheme(t.id)}
                  className={`rounded-lg p-0.5 ring-2 ${colorTheme === t.id ? "ring-brand-border" : "ring-transparent hover:ring-line-field"}`}
                >
                  {/* The swatch carries the theme itself, so it is drawn with that theme's real tokens in the current appearance. */}
                  <span data-color-theme={t.id} className="flex h-7 items-center justify-center rounded-md border border-line bg-bg">
                    <span className="size-3 rounded-full bg-brand" />
                    <span className="-ml-1 size-3 rounded-full bg-brand-border ring-2 ring-bg" />
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="default-team" className="mb-1.5 block font-medium text-muted">
              My default
            </label>
            <select
              id="default-team"
              value={defaultScope?.optionId ?? ""}
              onChange={(e) => void setPrefs({ defaultTeam: e.target.value || null })}
              disabled={!dims.length}
              className="h-8 w-full rounded-md border border-line bg-field px-2 text-dsm text-fg outline-none hover:border-line-field focus:border-focus"
            >
              <option value="">No default (everything)</option>
              {dims.map((d) => (
                <optgroup key={d.id} label={d.name}>
                  {d.options.map((t) => (
                    <option key={t.id} value={t.id}>
                      {plainName(t.name) || t.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="mt-1 text-dxs text-faint">
              {dims.length ? "Lists, triage, the backlog and Insights start filtered to this value. Switch it off on a page with its chip in the filter bar." : "Map a dimension (such as a team field) in Settings to pick a default."}
            </p>
          </div>

          <div className="border-t border-line pt-2.5">
            <Link
              href="/settings"
              onClick={(e) => {
                setOpen(false);
                // A modified click opens /settings in a new tab, which redirects there itself.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                let stored: string | null = null;
                try {
                  stored = window.localStorage.getItem(SETTINGS_LAST_PAGE_KEY);
                } catch {
                  stored = null;
                }
                e.preventDefault();
                router.push(settingsHomePath(stored));
              }}
              className="flex h-7 w-full items-center gap-2 rounded-md px-1.5 text-muted hover:bg-hover active:bg-active hover:text-fg"
            >
              <Icon name="sliders" size={14} />
              Settings
            </Link>
          </div>
        </div>
      </Popover>
    </>
  );
}
