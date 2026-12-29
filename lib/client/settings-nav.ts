// Settings is a dialog split into pages: this list is what its column, its
// search and the ⌘K palette read from. An entry names one control or group of
// controls on a page; its `id` is also the `data-setting` mark on that row, so
// a search result can open the page and point at the thing it found.
// Everything here is plain data, so it is testable without React.

export type SettingsPageId = "general" | "appearance" | "notifications" | "github" | "project" | "calendar" | "ai" | "desktop" | "data";

/** The icons a settings page may use (a subset of `IconName`, kept here to stay free of JSX). */
export type SettingsPageIcon = "sliders" | "sun" | "bell" | "git" | "layers" | "calendar" | "zap" | "monitor" | "box";

export type SettingsPage = {
  id: SettingsPageId;
  /** What the column calls it. */
  label: string;
  /** The URL the page had before Settings became a dialog; it still opens the dialog there. */
  path: string;
  icon: SettingsPageIcon;
  /** Extra words the search matches, beyond the label. */
  keywords: string;
};

export type SettingsEntry = {
  id: string;
  page: SettingsPageId;
  label: string;
  /** The line under the label, worded as the page words it. */
  description: string;
  keywords?: string;
};

export type SettingsMatch = { page: SettingsPage; entries: SettingsEntry[] };

export const DEFAULT_SETTINGS_PAGE: SettingsPageId = "general";

/** General is also the fallback: `/settings` with no remembered page. */
const GENERAL: SettingsPage = {
  id: "general",
  label: "General",
  path: "/settings/general",
  icon: "sliders",
  keywords: "time zone start page version about app",
};

export const SETTINGS_PAGES: SettingsPage[] = [
  GENERAL,
  { id: "appearance", label: "Appearance", path: "/settings/appearance", icon: "sun", keywords: "theme dark light mode colour color accent team default scope" },
  { id: "notifications", label: "Notifications", path: "/settings/notifications", icon: "bell", keywords: "reminders bell alerts watching watched digest mute personal tasks github issues views" },
  { id: "github", label: "GitHub", path: "/settings/github", icon: "git", keywords: "token sign in login cli writes closing disconnect connection repository" },
  { id: "project", label: "Project and fields", path: "/settings/project", icon: "layers", keywords: "repository project fields mapping status priority sprint dimension reload" },
  { id: "calendar", label: "Calendar", path: "/settings/calendar", icon: "calendar", keywords: "meetings events week working hours declined connect macos" },
  { id: "ai", label: "AI", path: "/settings/ai", icon: "zap", keywords: "assistant provider claude openai model effort transcription ramble" },
  { id: "desktop", label: "Desktop", path: "/settings/desktop", icon: "monitor", keywords: "shortcut notifications dock login app icon window" },
  { id: "data", label: "Data", path: "/settings/data", icon: "box", keywords: "backup export import reset local cache storage" },
];

/** Where Settings remembers the page it had open last (General before that). */
export const SETTINGS_LAST_PAGE_KEY = "deska.settings.page";

export const SETTINGS_ENTRIES: SettingsEntry[] = [
  // General
  { id: "account", page: "general", label: "Account", description: "The GitHub account Deska reads as.", keywords: "user login me signed in profile avatar" },
  { id: "time-zone", page: "general", label: "Time zone", description: "Dates, reminders and relative dates use this zone.", keywords: "clock timezone country region" },
  { id: "start-page", page: "general", label: "Start page", description: "The page Deska opens on.", keywords: "home startup launch my issues today" },

  // Appearance
  { id: "appearance-mode", page: "appearance", label: "Appearance", description: "System follows the Mac's light or dark setting.", keywords: "theme dark light mode night" },
  { id: "appearance-accent", page: "appearance", label: "Accent colour", description: "The colour of links, the New button and selection. Mac Accent follows System Settings.", keywords: "theme color green blue brand tint mac system" },
  { id: "default-scope", page: "appearance", label: "My default", description: "Lists, triage, the backlog and Insights start filtered to this value.", keywords: "team dimension filter scope" },

  // Notifications
  { id: "notify-tasks", page: "notifications", label: "Reminders for your own tasks", description: "Reminders for tasks that are not linked to a GitHub issue.", keywords: "personal private reminder due alert mute" },
  { id: "notify-issue-tasks", page: "notifications", label: "Reminders for tasks linked to GitHub issues", description: "Reminders for tasks that link a GitHub issue.", keywords: "issue ticket reminder due alert mute" },
  { id: "notify-watched-issues", page: "notifications", label: "Watched issues", description: "The daily digest counts changes on issues you watch.", keywords: "watching watchlist digest tickets changes" },
  { id: "notify-watched-views", page: "notifications", label: "Watched views", description: "The daily digest counts changes in views you watch.", keywords: "watching watchlist digest saved views changes" },

  // GitHub
  { id: "github-signin", page: "github", label: "Sign-in source", description: "The token Deska uses, who owns it and what it can do.", keywords: "account auth owner scopes expiry connection" },
  { id: "github-check", page: "github", label: "Check Connection", description: "Ask GitHub again whether the token works.", keywords: "recheck refresh status" },
  { id: "github-cli", page: "github", label: "Use GitHub CLI login", description: "Sign in with the GitHub CLI instead of a pasted token.", keywords: "gh command line oauth" },
  { id: "github-token", page: "github", label: "Replace Token", description: "Paste a new token, or switch from the CLI login to a token.", keywords: "paste personal access pat guide create" },
  { id: "github-disconnect", page: "github", label: "Disconnect GitHub", description: "Delete the token from this Mac. Cached data and tasks stay.", keywords: "sign out logout remove" },
  { id: "github-writes", page: "github", label: "GitHub writes", description: "Write changes you make in Deska back to GitHub.", keywords: "read only edit write mode sync" },
  { id: "github-close-status", page: "github", label: "Done Status for closing", description: "The Status option a close sets on the project.", keywords: "done closed column close issue" },

  // Project
  { id: "project-target", page: "project", label: "Repository and project", description: "What Deska reads, with the pinned node ID.", keywords: "org project number repo" },
  { id: "project-change", page: "project", label: "Change Project", description: "Pick another repository and project.", keywords: "switch repo repository" },
  { id: "project-fields", page: "project", label: "Field mapping", description: "Which project field is Status, Priority, Sprint and the rest.", keywords: "status priority sprint dimension map fields" },
  { id: "project-reload", page: "project", label: "Reload Fields", description: "Read the project's fields from GitHub again.", keywords: "refresh rename missing remap" },
  { id: "issue-fields", page: "project", label: "Fields in the issue panel", description: "The fields an issue shows above its description.", keywords: "hide show milestone labels type release priority assignees properties visible" },

  // Calendar
  { id: "calendar-connect", page: "calendar", label: "Connect Calendars", description: "Let Deska read the calendars in Calendar.app.", keywords: "macos permission access google icloud exchange" },
  { id: "calendar-show", page: "calendar", label: "Calendars to show", description: "Which calendars appear next to your tasks.", keywords: "hide show accounts subscribed" },
  { id: "calendar-hide-declined", page: "calendar", label: "Hide declined events", description: "Leave out meetings you said no to.", keywords: "declined no rsvp" },
  { id: "calendar-week-start", page: "calendar", label: "Week starts on", description: "Monday or Sunday in the planner and calendar.", keywords: "monday sunday week first day" },
  { id: "calendar-working-hours", page: "calendar", label: "Working hours", description: "The range the day grid opens on.", keywords: "start end day work hours" },
  { id: "calendar-disconnect", page: "calendar", label: "Disconnect Calendars", description: "Stop reading calendars. macOS permission stays.", keywords: "turn off remove" },

  // AI
  { id: "ai-provider", page: "ai", label: "AI provider", description: "Claude Code, an OpenAI-compatible endpoint, or off.", keywords: "claude openai local ollama model assistant" },
  { id: "ai-base-url", page: "ai", label: "Base URL", description: "The OpenAI-compatible endpoint Deska talks to.", keywords: "endpoint url server host" },
  { id: "ai-model", page: "ai", label: "Model", description: "The model for suggestions, or a custom name.", keywords: "sonnet opus haiku gpt custom" },
  { id: "ai-effort", page: "ai", label: "Effort", description: "How hard Claude Code works on a request.", keywords: "claude thinking level" },
  { id: "ai-key", page: "ai", label: "API key", description: "The key for the endpoint, kept in the macOS keychain.", keywords: "token secret password openai" },
  { id: "ai-timeout", page: "ai", label: "Timeout", description: "How long Deska waits for an answer.", keywords: "seconds limit wait" },
  { id: "ai-extra", page: "ai", label: "Extra instructions", description: "Text added to every prompt.", keywords: "prompt conventions labels context" },
  { id: "ai-test", page: "ai", label: "Test Connection", description: "Check the provider before AI assist turns on.", keywords: "verify save test" },
  { id: "ai-transcription", page: "ai", label: "Transcription (Ramble)", description: "How a voice note is turned into text.", keywords: "ramble voice audio whisper local dictation" },
  { id: "ai-sends", page: "ai", label: "What is sent, per feature", description: "Exactly what each AI feature sends, and what is never sent.", keywords: "privacy data sent features" },

  // Desktop
  { id: "desktop-shortcut", page: "desktop", label: "Quick add shortcut", description: "Opens a small task window from any app.", keywords: "hotkey global shortcut quick add" },
  { id: "desktop-notifications", page: "desktop", label: "Reminder notifications", description: "Reminders as macOS notifications with Complete and Snooze.", keywords: "remind alert notify macos" },
  { id: "desktop-dock-badge", page: "desktop", label: "Dock badge", description: "The number of tasks overdue or due today.", keywords: "badge count dock icon" },
  { id: "desktop-notification-test", page: "desktop", label: "Send Test Notification", description: "Check that macOS shows Deska's notifications.", keywords: "test notification settings blocked allow" },
  { id: "desktop-menu-bar", page: "desktop", label: "Show Deska in the menu bar", description: "An icon with today's count, first tasks, Quick Add and Sync Now.", keywords: "menu bar icon tray status item" },
  { id: "desktop-backups", page: "desktop", label: "Backups", description: "Show the daily backups in Finder.", keywords: "backup finder folder restore" },
  { id: "desktop-login", page: "desktop", label: "Open Deska when I log in", description: "Start in the background so sync and reminders keep running.", keywords: "launch at login startup" },
  { id: "desktop-updates", page: "desktop", label: "Updates", description: "Check for a new version. Nothing is downloaded until you choose Update Now.", keywords: "update version release check for updates automatic new latest" },
  { id: "desktop-icon", page: "desktop", label: "App icon", description: "The icon in the Dock and the app switcher.", keywords: "icon green coral dark tinted appearance" },

  // Data
  { id: "data-backups", page: "data", label: "Backups", description: "Automatic daily backups, and Back up now.", keywords: "backup save restore daily" },
  { id: "data-mirror", page: "data", label: "Second folder", description: "Copy every backup to iCloud Drive, Dropbox or a disk.", keywords: "mirror folder copy external drive" },
  { id: "data-export", page: "data", label: "Export", description: "Write all local data to a JSON file.", keywords: "download file json transfer" },
  { id: "data-import", page: "data", label: "Import", description: "Merge a Deska export back in.", keywords: "upload restore merge json" },
  { id: "data-reset-cache", page: "data", label: "Reset GitHub cache", description: "Delete the copied GitHub data and import it again.", keywords: "clear cache reimport refresh" },
  { id: "data-reset-all", page: "data", label: "Reset Everything", description: "Delete all local data and start onboarding again.", keywords: "wipe delete factory start over" },
];

const PAGE_BY_ID = new Map(SETTINGS_PAGES.map((p) => [p.id, p]));

export function isSettingsPageId(v: unknown): v is SettingsPageId {
  return typeof v === "string" && PAGE_BY_ID.has(v as SettingsPageId);
}

/** The page an old settings URL names, or null for `/settings` itself and anything else. */
export function settingsPageForPath(pathname: string): SettingsPage | null {
  return SETTINGS_PAGES.find((p) => p.path === pathname) ?? null;
}

/** Old `/settings#ai`-style links: the page they now live on, and the row to point at. */
export const LEGACY_SETTINGS_ANCHORS: Record<string, { page: SettingsPageId; highlight?: string }> = {
  general: { page: "general" },
  "general-h": { page: "general" },
  token: { page: "github", highlight: "github-signin" },
  "github-settings": { page: "github" },
  writes: { page: "github", highlight: "github-writes" },
  "writes-settings": { page: "github", highlight: "github-writes" },
  close: { page: "github", highlight: "github-close-status" },
  "close-settings": { page: "github", highlight: "github-close-status" },
  mapping: { page: "project" },
  "mapping-settings": { page: "project" },
  calendar: { page: "calendar" },
  "calendar-h": { page: "calendar" },
  ai: { page: "ai" },
  "ai-settings": { page: "ai" },
  "desktop-h": { page: "desktop" },
  "local-data": { page: "data" },
  "local-data-settings": { page: "data" },
};

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Settings that match every word of `query`, grouped by page in column order,
 * best label match first. An empty query matches nothing (the column keeps its
 * normal list instead).
 */
export function searchSettings(query: string, entries: SettingsEntry[] = SETTINGS_ENTRIES): SettingsMatch[] {
  const q = normalize(query);
  if (!q) return [];
  const terms = q.split(" ");
  const scored: { entry: SettingsEntry; score: number }[] = [];
  for (const entry of entries) {
    const label = normalize(entry.label);
    // The setting itself, not its page: "calendar" should not list every
    // setting on the Calendar page just because the page is called that. The
    // column already lists the pages, and ⌘K carries them.
    const haystack = `${label} ${normalize(entry.description)} ${normalize(entry.keywords ?? "")}`;
    if (!terms.every((t) => haystack.includes(t))) continue;
    // A label that starts with the query beats one that only contains it, which
    // beats a match in the description or the keywords.
    const score = label.startsWith(q) ? 0 : label.includes(q) ? 1 : terms.every((t) => label.includes(t)) ? 2 : 3;
    scored.push({ entry, score });
  }
  const groups: SettingsMatch[] = [];
  for (const page of SETTINGS_PAGES) {
    const hits = scored.filter((s) => s.entry.page === page.id).sort((a, b) => a.score - b.score);
    if (hits.length) groups.push({ page, entries: hits.map((h) => h.entry) });
  }
  return groups;
}

/** Every entry in the order the search lists them: the keyboard walks this list. */
export function flattenMatches(groups: SettingsMatch[]): SettingsEntry[] {
  return groups.flatMap((g) => g.entries);
}
