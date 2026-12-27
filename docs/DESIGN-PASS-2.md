# Deska design pass 2: a Mac app, not a website in a window

Status: **being built**, started 2026-12-06 on the maintainer's go-ahead, with every decision in §1 at its default. `docs/PROGRESS.md` says which milestones are done; built behaviour is in `docs/SPEC.md` §4.12.
Scope: how Deska looks, moves and behaves as a macOS app. It adds no product features: where a screen's behaviour is unclear, `docs/SPEC.md` decides.

**Relationship to the other design docs**
- `docs/UI-PASS.md` is the first pass (tokens, density, rows, cards). This document builds on it and **reverses three of its rules**. They are listed in §1 (D-07, D-12) and in §5, so the two documents cannot drift.
- `docs/HOME-SPEC.md` / SPEC §4.10 describe today's Home. DP1 below changes the top of Home (the tile row goes), so SPEC §4.10 is updated in that PR.
- When a milestone lands, the behaviour it describes moves into `docs/SPEC.md` (§4 and Part 5), as HOME-SPEC did. After that, this file is history.

**Where the rules come from.** Seven public design guides were reviewed against the running app (v1.5.5, demo dataset) and the code:
- a general interface-craft guide
- two front-end design guides
- a motion and interaction guide
- a platform human-interface guide
- two macOS app-behaviour guides

Where two or more guides raised the same point, it is marked **[n guides]**. Guides written for native apps were adapted: Deska is Electron + Next.js, so every rule below is something Electron or CSS can actually do.

A clickable prototype of the end state exists, on a private canvas not in this repository. It has five screens:
1. Home
2. Menus and right-click
3. Today in an inactive window
4. Desktop integration (Dock, menu bar, Quick Add)
5. Settings › Desktop

`docs/SPEC.md` §0.2 applies to every milestone:
- fictional data only (`acme/widgets`)
- one test per behaviour
- mocks only for GitHub
- `SPEC.md` is updated when behaviour it describes changes

---

## 0. The problem, in one table

| What users hit | Evidence (code at `main`, v1.5.5) | Why it matters |
|---|---|---|
| The keyboard focus ring is nearly invisible | `--focus: light-dark(#8fb6ffba, …)` in `app/styles/tokens.css:38` measures **1.66:1** on white; the minimum for a focus indicator is 3:1 | Keyboard users lose their place. Deska is keyboard-first |
| The Sprint bar looks full at 0 % done | `components/pages/home-panels.tsx:309` draws every Status segment, To do included, in colour | The one progress number on Home reads backwards |
| The font changes from Mac to Mac | `--font-sans` starts with `"Inter"` (`tokens.css:148`), which is never loaded; `letter-spacing: -0.04px` (`app/globals.css:16`) is tuned for it | Two users see two different apps. The tracking is wrong for the system font most of them get |
| Reload and Developer Tools ship to users | `{ role: "viewMenu" }` in `desktop/main.ts:114` | ⌘R silently throws away unsaved drafts |
| Right-click does nothing | No `context-menu` handler anywhere in `desktop/` | Misspellings are underlined but can't be fixed. No Look Up, no Share, no row actions |
| The menu bar is four menus | `desktop/main.ts:110-126`: app, Edit, View, Go (Back/Forward), Window | Nothing in the app can be found or learned from the menus |
| "Copy link to this page" stops working | `components/app/palette.tsx:226` copies `window.location.href`, a `127.0.0.1` address with a fresh port each launch (UI-PASS §3) | A pasted link is dead after the next restart |
| The window forgets its size and place | `desktop/main.ts:282`: always 1280×840, centred | Every launch starts with rearranging the window **[3 guides]** |
| The Undo toast expires behind other windows | `components/ui/toast.tsx:75,97`: plain `setTimeout`, runs while hidden | The only undo for a completed task is gone before the user is back |
| Emoji in list group headers | Group headers print raw option names ("📋 To do"). Home already strips them (`lib/client/format.ts:53`) | One concept, two spellings |
| Closing the window destroys it | `window-all-closed` keeps the app running, but `activate` builds a new window (`desktop/main.ts:628`) | Scroll position, open panels and tabs reset on every reopen |
| Quick Add yanks the whole app forward | `app.focus({ steal: true })` in `openQuickAdd` (`desktop/main.ts:430`); the window is destroyed on close | Capturing a thought interrupts the app you were in, and half-typed text is lost |
| Task completion waits, bounces, then jumps | `deska-check-pop` 320 ms with an overshoot curve (`app/globals.css:75,103`); the row leaves after it | The most-repeated action in the app feels slow |
| Home says the same thing four times | Tiles, panel headers and sidebar counts all repeat "18 days left" and "1 needs triage" (`components/pages/home.tsx:197`) | The page that should answer "what needs me?" makes users read it four times **[3 guides]** |
| Green means four things | Primary button, selection, Sprint chip and "Nothing overdue" all use the brand green | Success, action and a zero count look identical **[3 guides]** |

---

## 1. Decisions to review

Each is the default until the maintainer says otherwise. Marked **[Default]** where it appears below.

| # | Question | Options | Default and why |
|---|---|---|---|
| D-01 | Font | A distinctive brand font, or the system font | **System font** (`-apple-system, system-ui`). Deska sits beside Mail, Calendar and Finder all day. Personality goes into one signature moment (task completion, §5) instead |
| D-02 | Accent colour | Deska green, or follow the Mac's accent setting | **Follow the Mac** by default. Deska green and the existing colour themes stay as choices in Settings › Appearance |
| D-03 | Capitalisation | Title Case everywhere, or sentence case everywhere | **Title Case** for menus, buttons, window titles and notification actions ("Snooze 1 Hour"). **Sentence case** for descriptions, messages, empty states and errors |
| D-04 | In-app Light/Dark setting | Remove it (platform guidance), or keep it | **Keep it, System is the default**, and make it also drive native menus, alerts and the title bar (`nativeTheme.themeSource`) |
| D-05 | Dock badge | Notifications only (platform guidance), or task count | **Keep the count of overdue + due today.** It is the to-do app convention, and it can already be turned off (`dockBadge` pref) |
| D-06 | Minimum click target | 44 px, or Mac density | **24 px minimum, 28 px default** for row-level controls. 32 px on the narrow drawer (UI-PASS §8 stands) |
| D-07 | Motion on keyboard actions | Keep UI-PASS §5's colour fade on rows, or make it instant | **Instant for keyboard, fade for pointer hover only** (§5.1). This reverses part of UI-PASS §5 |
| D-08 | Home tile row | Keep the five tiles, or one line of counts | **One line of clickable counts** (DP1). This changes a shipped H1 decision, so it needs an explicit yes |
| D-09 | Settings | A page inside the main window, or its own window | ~~Its own window, opened with ⌘,, tabs along the top.~~ **Changed for 1.6, on feedback:** a dialog in the middle of the main window, opened with ⌘,, with the pages in a column on its left (SPEC §4.1) |
| D-10 | Menu bar icon | None, optional, or always on | **Optional, off by default** (Settings › Desktop) |
| D-11 | New button | Separate "Add task" and "Create issue", or one New button | **One New button**: ⌘N task, ⇧⌘N issue, with a menu for the second |
| D-12 | Easing curve | Keep `--ease-out: cubic-bezier(0.2, 0, 0, 1)`, or change it | **`cubic-bezier(0.23, 1, 0.32, 1)` for enter and exit.** The current curve starts flat, so short animations feel late. Reverses UI-PASS §5's table |
| D-13 | Updates and signing (DP8) | Out of scope (SPEC §1.3), notify-only check, or full auto-update | **Stage A (notify only) now; Stage B (signing, notarisation, auto-install) only once there is a Developer ID.** Stage A does not install anything, so SPEC §1.3 needs only a one-line clarification |
| D-14 | Two colour themes named after real brands (`app/styles/themes.css`) | Keep, or rename | **Rename to neutral names** in DP0. SPEC §0.2 forbids real organisation and product names in tracked files |

---

## 2. Plan at a glance

One milestone per PR, in this order. DP0 is safe to ship alone. DP2 to DP4 together are where Deska starts behaving like a Mac app.

| # | Milestone | Job it does for the user | Size | Suggested version |
|---|---|---|---|---|
| DP0 | Fix the visible bugs | "Let me trust what I see and not lose work" | S | 1.5.6 |
| DP1 | Home says each fact once | "Tell me what needs me, once" | M | 1.6.0 |
| DP2 | The window and the menu bar | "Let me find every command where Mac apps keep them" | M | 1.6.0 |
| DP3 | Right-click, drag and copy | "Let me act on what I'm pointing at, and move it to other apps" | M | 1.6.1 |
| DP4 | Deska on the desktop | "Let me capture and check tasks without switching apps" | M | 1.6.1 |
| DP5 | Motion that keeps up with the keyboard | "Make it feel instant" | S | 1.6.2 |
| DP6 | Visual system and words | "Make it calm and consistent" | L | 1.7.0 |
| DP7 | Links that last | "Let me link to anything in Deska from my notes" | S | 1.7.0 |
| DP8 | Updates and distribution | "Let me install and update without warnings" | Stage A S, Stage B M | 1.7.x |

**Prioritisation (RICE).**
- Reach is the share of sessions that hit the change (1–10).
- Impact is 0.25–3.
- Confidence is how sure we are of the impact.
- Effort is person-weeks.
- Score = R × I × C ÷ E.

| # | Reach | Impact | Confidence | Effort | Score |
|---|---|---|---|---|---|
| DP0 | 10 | 2 | 90 % | 1 | **18.0** |
| DP5 | 10 | 1 | 80 % | 0.5 | **16.0** |
| DP2 | 8 | 2 | 80 % | 1.5 | **8.5** |
| DP1 | 9 | 2 | 70 % | 1.5 | **8.4** |
| DP3 | 7 | 2 | 80 % | 1.5 | **7.5** |
| DP7 | 4 | 1 | 70 % | 0.5 | **5.6** |
| DP4 | 6 | 2 | 70 % | 2 | **4.2** |
| DP6 | 9 | 1 | 60 % | 3 | **1.8** |
| DP8 | 5 | 2 | 50 % (Stage B blocked) | 2 | **2.5** |

The order in the first table follows dependencies, not only the score:
- DP2's menu bar is where DP3 and DP4 register their commands.
- DP5 is cheap, so it can ride along with any milestone.

---

## 3. DP0: Fix the visible bugs

**Job.** When I use Deska every day, I want what I see to be true and nothing to silently throw away my work, so that I can trust it.

**Scope (each line is one behaviour with one test).**

1. **Focus ring ≥ 3:1** against the surface it sits on, in both themes.
   - `--focus` becomes the Mac's keyboard-focus colour: CSS `Highlight` / `AccentColor`, falling back to a solid `#0a64d6` / `#4d9bff`. No alpha.
   - One ring everywhere: `2px solid var(--focus)`, offset 1 px (UI-PASS §5 rule kept).
   - Test: `tests/client/colors.test.ts` asserts the contrast of `--focus` against `--surface` and `--canvas` in light and dark.
2. **Sprint bar fill = done only.**
   - The bar is a neutral track. Only Done fills it (in `--ok`, see DP6).
   - In review and In progress show as a thin second layer or in the legend only, never as the main fill.
   - Each legend entry carries its status glyph, so colour is never the only signal.
   - Test: with 0 done, the filled width is 0. With 11 of 29 done, it is 38 % ± 1.
3. **System font.**
   - `--font-sans: -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", sans-serif` (emoji fonts kept).
   - The global `letter-spacing: -0.04px` is removed. The system font carries its own optical tracking.
   - Test: computed `font-family` on `body` does not contain `Inter`.
4. **No Reload or Developer Tools in a packaged build.**
   - The View menu is built by hand: sidebar, density, theme, full screen (DP2 fills it in).
   - Reload and Toggle Developer Tools appear only when `!app.isPackaged`.
   - Test: the menu template built with `isPackaged = true` has no `reload`, `forceReload` or `toggleDevTools` role.
5. **Text-field context menu.**
   - Right-click in any editable field shows:
     - spelling suggestions (`params.dictionarySuggestions`)
     - Learn Spelling
     - Look Up "…"
     - Cut, Copy, Paste
     - Select All
   - On selected non-editable text: Copy and Look Up.
   - Built in the main process from Electron's `context-menu` event. Row menus come in DP3.
   - Test: a unit test of the template builder for each of the three cases (misspelled word, plain field, selection).
6. **"Copy link to this page" never copies a local address.**
   - On an issue: copy the GitHub URL, as the issue panel already does (`components/issue/detail.tsx:389`).
   - On any other page: hide the action until DP7 adds `deska://` links.
   - Test: the palette has no copy action on `/tasks`. On an issue, the clipboard holds `https://github.com/acme/widgets/issues/<n>`.
7. **The window remembers its size, position and maximised/full-screen state.**
   - Saved on `resize`/`move` (debounced 500 ms) and on close, with the desktop prefs (`desktop/prefs.ts`).
   - On launch, the saved bounds are clamped to a display that still exists; otherwise centred at 1280×840.
   - Test: prefs round-trip. A saved rectangle on a missing display falls back to the primary display.
8. **The Undo toast pauses while Deska is hidden or not focused**, and resumes with its remaining time when the user comes back.
   - Test: with `document.hidden` true, a 5 s toast is still there after 6 s, and dismisses 5 s after focus returns.
9. **No emoji in group headers.** Every list and board group header uses the same strip as Home (`lib/client/format.ts:53`).
   - Test: a group named "📋 To do" renders "To do".
10. **The Insights tooltip appears where it stays.**
    - Its position is measured before first paint (`useLayoutEffect`), and it fades in place.
    - Test: the tooltip's `left` on its first frame equals its `left` 200 ms later.
11. **Increase Contrast and Reduce Transparency.**
    - `@media (prefers-contrast: more)`:
      - `--line` and `--line-soft` step up to the next-darker border token
      - `--text-muted` meets 7:1
      - the focus ring goes to 3 px
    - `@media (prefers-reduced-transparency: reduce)`: every translucent surface (the sidebar after DP2, popovers, the Quick Add panel) becomes its solid token.
    - Tested in Playwright with `emulateMedia`.
12. **Rename the two brand-named colour themes** (D-14).
    - Rename in `app/styles/themes.css`, with a settings migration that maps the stored old id to the new id.
    - Test: a stored old id loads the renamed theme.

**Not in DP0.** No layout changes, no new menus beyond removing the dev items, no motion changes.

**Done when.** All twelve tests are green, plus §0.3 checks. Before/after crops of the focus ring, Sprint bar and font go in the PR.

---

## 4. DP1: Home says each fact once

**Job.** When I open Deska in the morning, I want to see what needs me in one glance, so that I can start on the right thing without reading the page four times.

**Change from today's Home (SPEC §4.10).** The five-tile row (`components/pages/home.tsx:197`, `data-home-tiles`) is replaced by one summary line under the greeting. Every number on it is a link. The panels stay; the order and Customize Home (H3) are unchanged.

**Layout, top to bottom.**
1. `<h1>` greeting, `text-dlg`: "Good morning, Alice". The first name comes from the GitHub profile; there is no greeting when the name is unknown.
2. **Summary line**, `text-dsm`, one line, wraps at narrow widths:
   - parts: date · **4 due today** · **2 overdue** · **3 to triage** · **Sprint 23: 11 of 29 done, 18 days left**
   - Each count is a real link (Tab-reachable, visible focus ring) to the page that owns it.
   - "Overdue" carries a clock glyph and uses `--danger`. Nothing else on the line is coloured except links.
   - A zero count is **omitted**, not shown as green "0". If everything is zero, the line reads "Nothing due today".
3. **My Work** is the focal section: `text-dmd` 600 heading, tabs Today / This Sprint / Upcoming with counts. Rows use the list row spec (UI-PASS §7), so a Home row and a Tasks row are the same 13 px row.
4. **Sprint 23**: dates, the done-only bar from DP0, the legend, then "At risk" (top priority with no assignee, or added after the start).
5. Right column: Meetings, Needs Attention, What Changed (unchanged content).

**Empty states.** An empty panel collapses to one line: inline glyph, why it is empty, and one action with its shortcut. For example, What Changed reads "Nothing new in the issues you watch." with a "Watch an Issue… W" button. No illustrations.

**Removed.** The count-up animation on numbers. Duplicate "days left" in the panel header (it lives on the summary line and in the Sprint section only).

**Worst-case dataset (comes with DP1, used by every later milestone).**
- `lib/demo/generate.ts` gains a `stress` dataset beside `demo` and `fixtures`, with:
  - 1,200 issues
  - titles from 1 to 240 characters, some right-to-left
  - 0, 1 and 12 labels
  - every count at 0 and at 1
  - a sprint with 0 done
  - three people with the same initials
- Fictional `acme/widgets` data only.
- Selected with `DESKA_DEMO_SEED=stress` (`lib/db-bootstrap.ts`).

**Tests.**
- the summary line links each count to the right route
- zero counts are omitted
- with all zero, the line reads "Nothing due today"
- `data-home-tiles` no longer exists
- Home rows have the same computed height and font size as `/tasks` rows
- an empty What Changed shows one line and one button

**Docs.** SPEC §4.10 and Part 5 (Phase F) are updated in the same PR. H-A to H-F in HOME-SPEC stand.

---

## 5. DP2: The window and the menu bar

**Job.** When I want to do something I haven't memorised, I want to find it in the menu bar with its shortcut next to it, so that I can learn Deska the way I learned every other Mac app.

### 5.1 The window

- **Title bar.**
  - `titleBarStyle: "hiddenInset"` with the traffic lights placed inside the sidebar (`trafficLightPosition`).
  - The sidebar runs to the top of the window. The content area fills the rest, with no bordered card around it.
  - A 52 px drag region across the top (`-webkit-app-region: drag`, controls `no-drag`).
- **Sidebar material.**
  - `vibrancy: "sidebar"` on the window. The sidebar background is transparent over it.
  - Solid under Reduce Transparency (DP0 #11).
  - The sidebar holds navigation only. Its action buttons move as in DP6.
- **No white flash.**
  - `backgroundColor` is set from the stored theme before the window is created.
  - The window shows on `ready-to-show` (today) with the app frame painted.
- **Hide on close.**
  - ⌘W with one tab, and the red button, **hide** the window instead of destroying it.
  - ⌘0 (Window › Deska) and a Dock click show it again, with tabs, scroll and panels as they were.
  - Quit (⌘Q) still quits.
  - Test: close, then `activate`, gives the same `webContents` id.
- **Inactive window.**
  - When Deska is not the key window, `data-window-active="false"` goes on `<html>` (from `blur`/`focus` on the BrowserWindow, sent over the existing bridge). Then:
    - selection fills turn grey (`--selection-inactive`)
    - the focused-row brand bar turns grey
    - sidebar icons go neutral
  - A selected row in the active list uses the Mac selection colour.

### 5.2 The menu bar

Built by hand in `installMenu()` (`desktop/main.ts:110`). Rules:
- Every command the app has is in a menu.
- Items that don't apply right now are **greyed, not hidden**.
- Title Case (D-03), and an ellipsis on items that open a dialog.
- Shortcuts that are in-page single keys (A, Q, 1–4) are **shown but not registered** (`registerAccelerator: false`), so typing in a field never triggers them.
- Menu state (enabled, checked, labels) is pushed from the renderer over one bridge channel, `menuState`, whenever focus or selection changes.

| Menu | Items |
|---|---|
| **Deska** | About Deska · Check for Updates… (DP8) · ― · Settings… ⌘, · ― · Services ▸ · ― · Hide Deska ⌘H · Hide Others ⌥⌘H · Show All · ― · Quit Deska ⌘Q |
| **File** | New Task ⌘N · New Issue… ⇧⌘N · Quick Add Task… (shows the global shortcut) · ― · New Tab ⌘T · Close Tab ⌘W · Reopen Closed Tab ⇧⌘T · ― · Export… · Import… · ― · Show Backups in Finder |
| **Edit** | Undo *Action* ⌘Z · Redo *Action* ⇧⌘Z · ― · Cut · Copy · Paste · Paste and Match Style · Delete · Select All · ― · Find ⌘F (focuses the list's search) · Find in Deska… ⌘K · ― · Spelling and Grammar ▸ · Substitutions ▸ · Speech ▸ · (system adds AutoFill and Emoji & Symbols) |
| **View** | Show/Hide Sidebar ⌃⌘S · ― · Density ▸ Compact / Comfortable · Appearance ▸ System / Light / Dark · ― · Enter Full Screen ⌃⌘F · (dev builds only: Reload, Toggle Developer Tools) |
| **Go** | Back ⌘[ · Forward ⌘] · ― · Home · Today · Inbox · Upcoming · ― · My Issues · Triage · Backlog · Board · Current Release · Epics · Views · Insights · ― · Previous Tab ⇧⌘[ · Next Tab ⇧⌘] |
| **Issue** (enabled when an issue is focused or selected) | Open ↩ · Open in New Tab ⌘↩ · Open on GitHub ⇧⌘O · ― · Add to Tasks ⇧⌘A · Assign… A · Set Priority ▸ · Set Status ▸ · Move to Sprint… ⇧⌘M · ― · Copy Link ⌥⌘C · Copy Number ⇧⌘C · Watch ⇧⌘W · ― · Close Issue… · Suggest Labels and Priority ⇧⌘I |
| **Task** (enabled on task pages) | Complete ⌘↩ · Edit ↩ · Schedule ▸ Today / Tomorrow / Next Week / Pick Date… · Move to Project ▸ · ― · Delete ⌘⌫ |
| **Window** | Minimize ⌘M · Zoom · ― · Deska ⌘0 · ― · Bring All to Front |
| **Help** | Deska Help (opens the README's user section) · Keyboard Shortcuts ? · Release Notes · ― · Report a Problem… |

**Go menu items carry no accelerators.** The G-sequences stay and are listed under Help › Keyboard Shortcuts; menus cannot display a two-key sequence. ⌘1–9 stay on tabs (`components/app/shortcuts.tsx:46`).

**Write items follow the write gate (SPEC §3.4).** With writes off, Assign, Set Priority/Status, Move to Sprint and Close Issue are greyed. Hovering them gives nothing extra: Settings › GitHub writes is where the reason lives.

### 5.3 Named undo

- Edit › Undo shows what it will undo: "Undo Complete Task", "Undo Move to Sprint 23".
- It works **after the toast is gone**: a per-window undo stack of the last 20 local actions, each with an inverse.
- Remote writes stay undoable only while the outbox job is queued, which is the case today.
- Deleting a task becomes undoable. The delete confirmation dialog is removed.

**Tests.**
- the template contains every menu above
- in a packaged build there are no dev items
- an Issue menu item is disabled with no issue focused and enabled with one
- write items are disabled when the gate is off
- `registerAccelerator` is false for single-key shortcuts
- Undo's label follows the last action
- undo still works 10 s after the toast is gone
- hide-on-close keeps the same `webContents`
- `data-window-active` flips on blur and focus

---

## 6. DP3: Right-click, drag and copy

**Job.** When I'm pointing at an issue or a task, I want its actions right there, and I want to drag or copy it into other apps in a form they understand.

**Context menus** (native `Menu.popup`, built from the same command list as the menu bar so the two can't disagree):

| Where | Items |
|---|---|
| Issue row (list, board card, Home) | Open in New Tab(s) · Open on GitHub · ― · Add to Tasks · Assign… · Priority ▸ · Move to Sprint… · ― · Copy Link(s) · Watch |
| Task row | Complete · Edit · Schedule ▸ · Move to Project ▸ · ― · Copy · ― · Delete |
| Sidebar page | Open in New Tab · ― · Add to Favorites / Remove from Favorites · Hide from Sidebar · ― · Customize Sidebar… |
| Sidebar project | Rename… · Add Section · ― · Hide from Sidebar |
| Tab | (exists today) unchanged |

- **Acts on the whole selection.**
  - Right-clicking a selected row acts on every selected row, and the labels pluralise ("Copy Links", "Open in New Tabs").
  - Right-clicking an unselected row selects it first, as Finder does.
- Single-key shortcuts are shown beside items, as in the menu bar.

**Copy and drag formats.**
- ⌘C on a focused row, or dragging it out, puts three formats on the pasteboard:
  - plain text: `#412 Export fails on large files`
  - URL: the GitHub URL
  - HTML: a link with the same text
- Several rows give one line each.
- Dragging uses `webContents.startDrag` with the same payload.
- **Dropping** plain text or a URL onto Inbox (sidebar or page) opens Quick Add pre-filled. Nothing is created until the user confirms.

**Tests.**
- the template builder returns the right items for each surface and for 1 vs 3 selected
- write items are greyed with the gate off
- ⌘C writes all three formats
- dropping text on Inbox opens Quick Add with that text and creates nothing on its own

---

## 7. DP4: Deska on the desktop

**Job.** When I'm in another app and remember a task, I want to capture or check it without bringing Deska forward, so that I don't lose my place.

1. **Quick Add is a floating panel.**
   - Electron `type: "panel"` on macOS: it floats over full-screen apps without activating Deska.
   - Remove `app.focus({ steal: true })` (`desktop/main.ts:430`) and the `visibleOnFullScreen` workaround.
   - It opens centred on **the display with the cursor**.
   - It **hides** on Escape, Add or blur instead of closing, so the next open is instant and keeps half-typed text for 10 minutes.
   - The footer reads "Deska stays in the background".
2. **Dock menu** (`app.dock.setMenu`):
   - Quick Add Task · New Issue…
   - Today · Inbox · Triage
   - Sync Now
3. **Menu bar icon** (optional, off by default, D-10):
   - a template icon plus the overdue + due-today count
   - menu items:
     - Quick Add Task…
     - today's first five tasks, each with its due time and a click to complete
     - Open Deska
     - Sync Now, with the "2 min ago" status
     - Settings…
     - Quit Deska
   - The count follows the Dock badge rule (D-05).
4. **Notifications.**
   - The body no longer says "Reminder · Deska" (`desktop/reminder-notification.ts:16`); macOS already names the app. The body is the context instead: "Overdue since Saturday · #398 · Q1 Planning".
   - Actions are Complete · Snooze 1 Hour · Tomorrow (`reminder-notification.ts:9`).
   - No banner while Deska is the frontmost app with the Today page open.
5. **Native About panel.** `app.setAboutPanelOptions` replaces the "OK" message box (`showAbout`, `desktop/main.ts:97`). The Releases link moves to Help › Release Notes.
6. **Crash alert.**
   - Today the local server stopping shows an error box with a raw exit code (`desktop/main.ts:529`), and a renderer crash has no handler.
   - Both show one sheet instead: "Deska stopped unexpectedly", with Restart Deska / Quit. Restart relaunches the server or reloads the window, whichever stopped.
   - The exit code goes to the log, not the user.
7. **Appearance reaches native UI.** `nativeTheme.themeSource` follows the in-app setting (D-04), so menus, alerts and the title bar match.
8. **State that survives a relaunch** goes in `app_settings`, as the theme already does:
   - recent issues (⌘K)
   - the last Settings tab
   - the last Home tab
9. **Settings opens with ⌘,** (D-09, as changed for 1.6: a dialog in the main window, not a window of its own; SPEC §4.1).
   - ⌘, opens it; a second ⌘, leaves it open.
   - The **Desktop** tab gains these groups (as prototyped):
     - updates (DP8)
     - menu bar icon, Dock badge choice, Quick Add shortcut
     - Open at Login, with a warning row "Waiting for your approval in System Settings" and an Open Login Items… button when macOS reports `requires-approval`
     - Send Test Notification, Open Notification Settings…
     - Backups: Show in Finder

**Tests.**
- Quick Add does not change the frontmost app
- reopening after Escape restores the text
- the Dock menu template has the items above
- the tray is absent by default and present when the pref is on
- the notification payload has no "Deska" in the body and has "Snooze 1 Hour"
- About uses `setAboutPanelOptions`
- a killed renderer and a stopped server each show the restart sheet
- `nativeTheme.themeSource` follows the setting
- recent issues survive a relaunch (`tests/electron/`)
- ⌘, opens the Settings dialog; a second ⌘, leaves the one dialog open

---

## 8. DP5: Motion that keeps up with the keyboard

**Job.** When I move fast with the keyboard, I want Deska to keep up, so that it feels instant.

**Reverses UI-PASS §5 in three places** (D-07, D-12). UI-PASS is updated in the same PR.

1. **No animation on keyboard-driven changes.**
   - j/k focus moves, selection, tab switches, ⌘K, Quick Add and the shortcuts sheet all appear and change **instantly**.
   - `transition-colors` stays only behind `:hover` (pointer). It never applies to `[data-focused]`, `[aria-selected]` or `:focus-visible`.
   - Test: `tests/e2e/motion.spec.ts`: after `j`, the focused row has its final background on the next frame.
2. **Completing a task.**
   - The check fills in `--dur-1` with no overshoot.
   - The row collapses in `--dur-2` while the rows below slide up.
   - The Undo toast appears at the same time.
   - `deska-check-pop` (320 ms, overshoot) is removed.
   - Test: the task is marked complete in data before any animation ends.
3. **One curve.** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for entering and leaving. `--ease-in-out` is for movement within the screen only (drag, reorder).
4. **Reduce Motion means gentler, not none.**
   - Under `prefers-reduced-motion: reduce`:
     - movement (slide, scale) becomes a `--dur-1` fade
     - spinners and the sync glyph keep turning
     - the AI "asking" state keeps its indicator
   - Today everything freezes.
   - The token layer still owns this (UI-PASS §5 rule kept).
5. **Popovers grow from their trigger.** `transform-origin` is set from the trigger's side.
6. **Board drop.** A dropped card glides from the pointer to its slot in `--dur-2` instead of jumping.
7. **Tabs don't grow on hover.** The compact tab's width transition (`tabs.tsx`, `duration-150`) goes. The close button appears in place.
8. **Skeletons.**
   - Loading rows take the real row height from `lib/density.ts` (today 34 vs 38 px).
   - They appear only after 200 ms, so a fast load shows no skeleton at all.
9. The remaining literal durations (sidebar fold `duration-200`, sprint bar `duration-500`, toast `160`) move to tokens.

**Tests.**
- no transition on focus or selection changes
- reduced motion keeps spinners turning
- skeleton height equals `--row-h`
- no skeleton for a 100 ms load
- `tests/client/motion.test.ts` extended to the components above

---

## 9. DP6: Visual system and words

**Job.** When I scan Deska, I want every screen to use the same few signals the same way, so that I read meaning, not decoration.

**Depth: one strategy.** **[3 guides]**
- Surfaces are separated by a 1 px `--line` **or** a shadow, never both.
- No card inside a card, no double border on popovers.
- The dark gradient strip on the side panels goes.
- Popovers, menus and dialogs: shadow, no border. Cards in a page: border, no shadow.

**Colour has jobs.** **[3 guides]**

| Token | Only for |
|---|---|
| `--accent` | Interactive things: links, the one primary button, selection, focus |
| `--ok` (new, green) | Done and success: the Sprint fill, the completed check, "Synced" |
| `--danger` | Overdue, errors, destructive actions. **Not** the triage count |
| `--warn` | Needs a decision soon: waiting for approval, at risk |

- A zero is not a success. "Nothing overdue" is neutral text, not green.
- The triage count is neutral with a link.
- `accent-color` and `caret-color` follow `--accent`, so checkboxes, radios and the text cursor match.

**One primary action per screen.**
- The green "Add task" and the "Create issue" buttons merge into one **New** button (D-11). It is the only filled button on the screen.
- Everything else is plain or outline.

**The sidebar is for navigation.**
- The +, microphone, filter, bell, Shortcuts, Customize and user-menu buttons leave the sidebar.
- Each one moves to:
  - the New button (+)
  - the menu bar (Shortcuts, Customize)
  - the window toolbar (search); the bell first sat there too and later moved to before Back and Forward, after the traffic lights (SPEC §4.12)
  - Settings (user and account)
- Search moves to the top right of the window. It searches the whole app, and ⌘K is unchanged.
- This replaces UI-PASS §12's footer utility row.

**Type roles.** The UI-PASS scale stays. What changes:
- The same role has the same step everywhere: Home rows are 15 px today, list rows 13 px. Both become `text-dsm`.
- A real heading outline: one `h1` per page, `h2` per section.
- `text-d2xs` (11) and `text-dxs` (12) are too close to tell apart. Merge them into `text-dxs` 12 for read text. 11 stays only for unread metadata (`⌘K` hints, counts in the sidebar).
- Issue numbers use the body font with `tabular-nums`, not monospace (23 `font-mono` uses in `components/`).
- `text-wrap: balance` on headings, `pretty` on paragraphs.

**Empty states.**
- Each empty state has three parts:
  - why it is empty
  - one real button with its shortcut ("Add Task Q")
  - no illustration
- Empty Projects and Labels sections are hidden from the sidebar.

**Fewer controls on the issue list.**
- "Clear all" appears only with two or more filters.
- "Save View…" moves into the Display menu.
- "Ask about this list" opens in the side panel, not in a dialog that hides the list it answers about.

**AI output is marked as a suggestion.**
- It gets a "Suggestion" label, Accept / Edit / Dismiss beside it, and the provider in a tooltip.
- It never looks like data until accepted. This matches SPEC §4.9 and makes it visible.

**Words.** A short rules section goes into this file's successor in SPEC:
- **One verb per action.** "New Task" creates; the toast says "Created …".
- **Ellipsis** on any control that opens a dialog before acting.
- **Errors say what happened and what to do.** "Couldn't reach GitHub. Retry" instead of the raw error.
- **Title Case / sentence case** per D-03.

**Charts and tables.**
- Insights gets:
  - a one-line text summary above each chart
  - arrow-key navigation between points
  - a VoiceOver label per point
- Table columns can be resized; widths are stored per view.

**App icon.**
- One flat master: no baked shadow, plus dark and tinted variants (macOS 15+).
- One signature colour, shared with the default accent. The coral icon and the green UI disagree today.
- Ships as a `.icns` plus the variant assets. The existing icon picker (`appIcon` pref) keeps working.

**Tests.**
- no element has both a border and a shadow (a lint over the computed styles of the main surfaces)
- `--ok` and `--accent` are different tokens and no zero state uses `--ok`
- one filled button per page
- no `font-mono` on issue numbers
- every empty state has a button
- "Clear all" is hidden with one filter
- Insights has a summary line and keyboard focus on points

---

## 10. DP7: Links that last

**Job.** When I paste a Deska link into my notes, I want it to open the same place next week, so that Deska fits into how I already work.

- **`deska://` is a registered URL scheme** (`app.setAsDefaultProtocolClient("deska")`, `open-url` event).
- Link forms:

  | Link | Opens |
  |---|---|
  | `deska://issue/412` | the issue panel |
  | `deska://task/<id>` | a task |
  | `deska://page/triage` | any page |
  | `deska://view/<id>` | a saved view |
  | `deska://add?text=…` | Quick Add, pre-filled, nothing created without confirmation |

- "Copy link to this page" returns (DP0 hid it on non-issue pages) and copies the `deska://` form. On an issue it offers both "Copy Deska Link" and "Copy GitHub Link".
- **A Shortcut** ships in the release assets: "Send to Deska" takes selected text from any app and opens `deska://add`. Nothing native is added to the app for it.
- Incoming links are validated against an allowlist of these forms. Anything else is ignored and logged. A link can never trigger a write.

**Tests.**
- each link form routes correctly
- an unknown form is ignored
- `add` creates nothing on its own
- the scheme is registered in the packaged `Info.plist`

---

## 11. DP8: Updates and distribution

**Job.** When a new version is out, I want to know and install it without security warnings, so that staying current is not a chore.

**Stage A: now, no new credentials.**
- **Check for Updates…** (app menu, and Settings › Desktop):
  - reads the latest GitHub Release of this repo
  - compares versions
  - shows the release notes in a sheet, with Download (opens the release page) / Later
- **Automatic check: off by default**, at most once a day when on. Nothing downloads or installs. SPEC §1.3 gains one clarifying line: "a notify-only update check is in scope".
- **Move to Applications.** On first launch from outside `/Applications`, offer to move (`app.moveToApplicationsFolder`), once.
- **Open at Login status.** Show the `requires-approval` state with Open Login Items… (`app.getLoginItemSettings().status` on macOS 13+), as in DP4 #9.

**Update Now (1.6.2), without a Developer ID.** The maintainer decided against the paid account and asked for one-click updates instead. SPEC §4.12 "Updates" has the steps.

| Option | Why (not) |
|---|---|
| Electron's own updater (Squirrel.Mac) | Refuses an app without a Developer ID signature |
| A command to paste in Terminal | Little work, but clumsy for everyone but the maintainer |
| **Deska downloads, checks and swaps itself** | One click and one restart; needs its own checks and a way back, which is what the tests cover |

**Stage B: dropped (2026-12-27).** It would need a paid Apple Developer account, which isn't worth it for a handful of users. What stays as it is without it is listed here.
- Developer ID signing, the hardened runtime (already on) and notarisation in the release workflow. This removes:
  - the Gatekeeper warning on first open
  - the microphone prompt after every update (SPEC §5 D14 explains why ad-hoc signing causes it)
- Automatic download and install on top of Stage A, after a user confirmation. Requires Stage B signing.

**Tests (Stage A).**
- the version comparison
- the sheet shows the notes from a mocked release response
- no network call with the automatic check off
- the move offer appears once
- the login-item warning shows for a mocked `requires-approval`

---

## 12. Considered and left out

- **Notch overlays, Swift-only update frameworks, Xcode build steps**: they don't apply to an Electron app.
- **Spotlight indexing, AppleScript, App Intents**: these need native code inside the app. `deska://` plus a Shortcut (DP7) covers most of what users would get from them.
- **Open in New Window** for issues: large effort for a single-user app with tabs. Revisit after DP4.
- **A distinctive brand typeface**: see D-01.

---

## 13. How this is checked

- **Every milestone:** §0.3 checks in `docs/SPEC.md`, plus before/after crops in the PR at 1440×900, light and dark, on the demo and the stress dataset (from DP1 on).
- **Desktop-only behaviour** (menus, Dock, tray, window state, hide-on-close, notifications, `deska://`) is tested at two levels:
  - unit tests of the template builders and handlers in `tests/desktop/`
  - the Electron suite (`tests/electron/smoke.spec.ts`, `desktop.spec.ts`) for anything that needs a real window
- **Contrast:** `tests/client/colors.test.ts` gains the focus ring (≥ 3:1), `--text-muted` under Increase Contrast (≥ 7:1), and `--ok` on `--surface` (≥ 3:1 for fills).
- **Motion:** `tests/client/motion.test.ts` and `tests/e2e/motion.spec.ts` gain the DP5 rules.
- **Docs:** each PR moves its behaviour into `docs/SPEC.md` and updates `docs/PROGRESS.md`. DP5 updates `docs/UI-PASS.md` §5. DP1 updates SPEC §4.10.
