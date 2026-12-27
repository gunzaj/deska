"use client";

// Settings → Desktop (SPEC §4.6, D12): the quick-add shortcut, native reminder
// notifications, launch at login and the Dock badge. The settings live in the
// main process (window.deska.desktop); outside the desktop app this renders
// nothing.
import { useEffect, useState } from "react";
import { APP_ICONS, DEFAULT_APP_ICON, type DesktopPrefs, type DesktopState } from "@/desktop/bridge";
import type { UpdateAnswer } from "@/desktop/update";
import { acceleratorFromKey, prettyAccelerator } from "@/lib/client/accelerator";
import { buttonClass } from "../ui/button";

export function DesktopSettings() {
  // null until we know: the preload bridge exists only in the desktop app, and
  // branching on `window` during render would not match the server's HTML.
  const [present, setPresent] = useState<boolean | null>(null);
  const [state, setState] = useState<DesktopState | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [update, setUpdate] = useState<UpdateAnswer | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const bridge = window.deska?.desktop;
    setPresent(!!bridge);
    if (bridge) void bridge.get().then(setState, () => setState(null));
  }, []);
  if (present === false) {
    return (
      <section aria-labelledby="desktop-h" className="space-y-3">
        <h2 id="desktop-h" className="text-dmd font-semibold">
          Desktop
        </h2>
        <p className="text-dsm text-muted">Shortcuts, notifications, the Dock badge and launching at login are set in the Deska desktop app.</p>
      </section>
    );
  }
  if (!state) return null;

  const change = async (patch: Partial<DesktopPrefs>) => {
    setMessage(null);
    try {
      const r = await window.deska!.desktop.set(patch);
      setState(r.state);
      if (r.error) setMessage({ kind: "error", text: r.error });
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof Error ? e.message : "Could not save." });
    }
  };

  const checkForUpdates = async () => {
    setChecking(true);
    try {
      // Main shows the answer in a sheet; this line keeps it on the page afterwards.
      const answer = await window.deska?.desktop.checkForUpdates?.();
      if (answer) setUpdate(answer);
    } catch {
      setUpdate({ kind: "error", current: "", message: "Couldn't check for updates. Try again." });
    } finally {
      setChecking(false);
    }
  };

  const { prefs } = state;
  return (
    <section aria-labelledby="desktop-h" className="space-y-3">
      <h2 id="desktop-h" className="text-dmd font-semibold">
        Desktop
      </h2>
      <div className="space-y-3 rounded-lg border border-line p-4 text-dsm">
        <div data-setting="desktop-shortcut" className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">Quick add shortcut</p>
            <p className="text-dxs text-muted">Opens a small window from any app. Enter saves, Esc closes.</p>
          </div>
          <button
            type="button"
            aria-label={capturing ? "Press the new shortcut" : `Quick add shortcut: ${prettyAccelerator(prefs.shortcut)}. Change`}
            data-testid="shortcut-capture"
            onClick={() => setCapturing(true)}
            onBlur={() => setCapturing(false)}
            onKeyDown={(e) => {
              if (!capturing) return;
              e.preventDefault();
              if (e.key === "Escape") return setCapturing(false);
              const acc = acceleratorFromKey(e);
              if (!acc) return;
              setCapturing(false);
              void change({ shortcut: acc });
            }}
            className={buttonClass({ variant: "outline", size: "md", className: "min-w-32" })}
          >
            {capturing ? "Press keys…" : prettyAccelerator(prefs.shortcut)}
          </button>
          {prefs.shortcut && (
            <button type="button" onClick={() => void change({ shortcut: "" })} className="inline-flex h-8 items-center rounded-md px-2 text-muted hover:bg-hover active:bg-active">
              Off
            </button>
          )}
        </div>
        {prefs.shortcut && !state.shortcutActive && <p className="text-dxs text-critical">This shortcut could not be registered; another app may be using it.</p>}
        <Toggle
          setting="desktop-notifications"
          label="Reminder notifications"
          hint={state.notificationsSupported ? "Reminders appear as macOS notifications with Complete, Snooze 1 Hour and Tomorrow. If macOS blocks them, the bell in the sidebar still shows every reminder." : "Notifications are not available here. The bell in the sidebar still shows every reminder."}
          checked={prefs.notifications}
          disabled={!state.notificationsSupported}
          onChange={(v) => void change({ notifications: v })}
        />
        <div data-setting="desktop-notification-test" className="flex flex-wrap items-center gap-2 pl-7">
          <button
            type="button"
            disabled={!state.notificationsSupported}
            onClick={() =>
              void window.deska?.desktop.testNotification?.().then(
                (shown) => setMessage(shown ? { kind: "ok", text: "Sent. If nothing appeared, macOS is blocking Deska's notifications." } : { kind: "error", text: "Notifications are not available here." }),
                () => setMessage({ kind: "error", text: "Could not send a notification." }),
              )
            }
            className={buttonClass({ variant: "outline", size: "sm" })}
          >
            Send Test Notification
          </button>
          <button type="button" onClick={() => void window.deska?.desktop.reveal?.("notifications")} className={buttonClass({ variant: "outline", size: "sm" })}>
            Open Notification Settings…
          </button>
        </div>
        <Toggle setting="desktop-dock-badge" label="Dock badge" hint="Shows the number of tasks overdue or due today." checked={prefs.dockBadge} onChange={(v) => void change({ dockBadge: v })} />
        <Toggle
          setting="desktop-menu-bar"
          label="Show Deska in the menu bar"
          hint="An icon with the same number, today's first tasks (click one to complete it), Quick Add and Sync Now."
          checked={prefs.menuBarIcon}
          onChange={(v) => void change({ menuBarIcon: v })}
        />
        <Toggle
          setting="desktop-login"
          label="Open Deska when I log in"
          hint={state.canLaunchAtLogin ? "Starts in the background so sync and reminders keep running." : "Only available in the installed app."}
          checked={prefs.launchAtLogin}
          disabled={!state.canLaunchAtLogin}
          onChange={(v) => void change({ launchAtLogin: v })}
        />
        {state.loginNeedsApproval && (
          <div role="status" data-setting="desktop-login-approval" className="flex flex-wrap items-center gap-2 rounded-md bg-banner-warning px-3 py-2 text-warning">
            <span className="min-w-0 flex-1">Waiting for your approval in System Settings.</span>
            <button type="button" onClick={() => void window.deska?.desktop.reveal?.("login-items")} className={buttonClass({ variant: "outline", size: "sm" })}>
              Open Login Items…
            </button>
          </div>
        )}
        <div data-setting="desktop-updates" className="space-y-3 border-t border-line pt-3">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">Updates</p>
              <p role="status" data-update-status className={`text-dxs ${update?.kind === "error" ? "text-critical" : "text-muted"}`}>
                {update ? updateLine(update) : "Deska tells you when a new version is out, and installs it only when you choose Update Now."}
              </p>
            </div>
            <button type="button" disabled={checking} onClick={() => void checkForUpdates()} className={buttonClass({ variant: "outline", size: "sm" })}>
              Check for Updates…
            </button>
          </div>
          <Toggle
            setting="desktop-auto-update"
            label="Check for updates automatically"
            hint="At most once a day, by asking GitHub for Deska's latest release. While this is off, Deska never asks."
            checked={prefs.autoUpdateCheck === true}
            onChange={(v) => void change({ autoUpdateCheck: v })}
          />
        </div>
        <div data-setting="desktop-backups" className="flex items-center gap-3 border-t border-line pt-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">Backups</p>
            <p className="text-dxs text-muted">Deska keeps daily backups on this Mac. Settings › Data has the rest.</p>
          </div>
          <button type="button" onClick={() => void window.deska?.desktop.reveal?.("backups")} className={buttonClass({ variant: "outline", size: "sm" })}>
            Show in Finder
          </button>
        </div>
        <div role="group" aria-labelledby="app-icon-h" data-setting="desktop-icon" className="space-y-2 border-t border-line pt-3">
          <div>
            <p id="app-icon-h" className="font-medium">App icon</p>
            <p className="text-dxs text-muted">Shown in the Dock and the app switcher while Deska runs. Deska green follows Dark Mode; Finder always shows it.</p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {APP_ICONS.map((icon) => {
              const selected = prefs.appIcon === icon.id;
              return (
                <button
                  key={icon.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={icon.id === DEFAULT_APP_ICON ? `${icon.name} (default)` : icon.name}
                  data-app-icon={icon.id}
                  onClick={() => void change({ appIcon: icon.id })}
                  className={`flex flex-col items-center gap-1 rounded-lg p-2 outline-none hover:bg-hover active:bg-active focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${selected ? "ring-2 ring-[var(--brand)]" : ""}`}
                >
                  <img src={`/app-icons/${icon.id}-128.png`} width={64} height={64} alt="" />
                  <span className="text-center text-dxs">{icon.name}</span>
                  {icon.id === DEFAULT_APP_ICON && <span className="text-dxs text-muted">Default</span>}
                </button>
              );
            })}
          </div>
        </div>
        <p className="text-dxs text-muted">Closing the window keeps Deska running so sync and reminders continue. Quit with ⌘Q.</p>
        {message && (
          <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-critical" : "text-muted"}>
            {message.text}
          </p>
        )}
      </div>
    </section>
  );
}

/** The last answer of Check for Updates, in one line. */
function updateLine(answer: UpdateAnswer): string {
  if (answer.kind === "available") return `Deska ${answer.release.version} is available. You have ${answer.current}.`;
  if (answer.kind === "current") return `Deska ${answer.current} is the latest version.`;
  return answer.message;
}

function Toggle({ setting, label, hint, checked, disabled, onChange }: { setting: string; label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label data-setting={setting} className="flex items-start gap-3">
      <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        <span className="block text-dxs text-muted">{hint}</span>
      </span>
    </label>
  );
}
