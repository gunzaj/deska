"use client";

// Settings → Appearance: light or dark, the accent colour, and the default
// value (such as a team) every list starts filtered to. These were the user
// menu at the foot of the sidebar until the sidebar became navigation only
// (DESIGN-PASS-2 §9).
import { plainName } from "@/lib/client/format";
import { accentStyle } from "@/lib/accent";
import { COLOR_THEMES } from "@/lib/themes";
import { Icon, type IconName } from "../icons";
import { type Theme, useAppData, useAppTheme } from "../app/provider";
import { useDefaultScope } from "../app/team-scope";
import { usePrefs } from "../tasks/notifications";
import { fieldClass } from "../ui/button";

const THEMES: { id: Theme; icon: IconName; label: string }[] = [
  { id: "system", icon: "monitor", label: "System" },
  { id: "light", icon: "sun", label: "Light" },
  { id: "dark", icon: "moon", label: "Dark" },
];

export function AppearanceSettings() {
  const { data } = useAppData();
  const { theme, setTheme, colorTheme, setColorTheme, macAccent } = useAppTheme();
  const { setPrefs } = usePrefs();
  const { defaultScope } = useDefaultScope();
  const dims = data.meta.dimensions.filter((d) => !d.missing && d.options.length);

  return (
    <section aria-labelledby="appearance-h" className="space-y-3">
      <h2 id="appearance-h" className="text-dmd font-semibold">
        Appearance
      </h2>
      <div className="space-y-2 rounded-lg border border-line p-4 text-dsm">
        <div data-setting="appearance-mode" className="flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Appearance</span>
            <span className="block text-dxs text-muted">System follows the Mac&apos;s light or dark setting.</span>
          </span>
          <div className="grid w-56 grid-cols-3 gap-1 rounded-lg bg-hover p-1" role="radiogroup" aria-label="Appearance">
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

        <div data-setting="appearance-accent" className="flex flex-wrap items-start gap-3 border-t border-line pt-2">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Accent colour</span>
            <span className="block text-dxs text-muted">
              The colour of links, the New button and selection. <span data-accent-name>{COLOR_THEMES.find((t) => t.id === colorTheme)?.label}</span>
              {colorTheme === "mac" && <span data-accent-note>{macAccent ? ": follows System Settings › Appearance." : ": Deska green here. The Mac app follows System Settings › Appearance."}</span>}
            </span>
          </span>
          <div className="grid w-56 grid-cols-5 gap-1.5" role="radiogroup" aria-label="Accent colour">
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
                <span data-color-theme={t.id} style={t.id === "mac" ? accentStyle(macAccent) : undefined} className="flex h-7 items-center justify-center rounded-md border border-line bg-bg">
                  <span className="size-3 rounded-full bg-brand" />
                  <span className="-ml-1 size-3 rounded-full bg-brand-border ring-2 ring-bg" />
                </span>
              </button>
            ))}
          </div>
        </div>

        <label data-setting="default-scope" className="flex flex-wrap items-center gap-3 border-t border-line pt-2">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">My default</span>
            <span className="block text-dxs text-muted">
              {dims.length ? "Lists, triage, the backlog and Insights start filtered to this value. Switch it off on a page with its chip in the filter bar." : "Map a dimension (such as a team field) in Settings › Project and fields to pick a default."}
            </span>
          </span>
          <select
            id="default-team"
            value={defaultScope?.optionId ?? ""}
            onChange={(e) => void setPrefs({ defaultTeam: e.target.value || null })}
            disabled={!dims.length}
            aria-label="My default"
            className={fieldClass("md", "w-56")}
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
        </label>
      </div>
    </section>
  );
}
