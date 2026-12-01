# Cleanup and polish plan

Review of the whole codebase (server, UI, desktop shell, tests, CI) plus a visual pass of the app in light and dark mode, 30 November 2026. All five phases are done on `cleanup/polish`; `docs/PROGRESS.md` logs the pass and the decisions worth a second look. Items marked *suspected* were not confirmed in the code.

**Branch note:** `number-search-home-packing` still carries two commits that were already squash-merged as #66 and #67. Rebase onto `origin/main` (dropping them) before opening a PR.

---

## Phase 1: Security and correctness (do first)

1. **Every https link now opens with no limit.** Commit dcf1ae2 made `desktop/navigation.ts` open any https URL in the browser. The `window.deska.openExternal` bridge (`desktop/main.ts:693`) has no callers in the app, only in `tests/electron/smoke.spec.ts`. It now opens any https URL with no click and no rate limit, so a script injected into the page (for example through issue markdown) could open phishing pages in a loop.
   - Remove the channel from `desktop/bridge.ts`, `desktop/preload.ts` and `desktop/main.ts`, or restrict it to github.com plus `meetingUrl()` with a throttle.
   - The log line in `lockDown` (`desktop/main.ts:462`) calls `new URL(url)` on a URL that may not parse; use `URL.canParse` first.
2. **Issue-number routes accept odd numbers, and two of them write.** `app/api/issues/[number]/{route,edit,comments,lookup}` and `lib/server/detail-route.ts` check the number as `z.string().max(20)` and then call `Number()`. So `"0x10"`, `"1e3"` and `" 7 "` all resolve to real issues, and `/api/issues/0x10/edit` writes to #16.
   - Fix: one shared `issueNumberParams = z.object({ number: z.string().regex(/^[1-9]\d{0,8}$/).transform(Number) })` in `lib/server/route.ts`, used by all 9 `[number]` routes. That also drops the manual checks.
3. **A refresh or lookup can write stale data into the cache.** `lib/server/lookup.ts:31-45` and `lib/outbox/runtime.ts:40-47` read the repository and field mapping, call GitHub, then call `importFull` with no lock. If the project is switched or the fields remapped in between, issues from the old repository land in the new cache.
   - `refreshIssue` also has no repository check; `lookupIssue` and reconcile do. A parent or sub-issue from another repo arrives with the wrong labels and milestone, and takes over `issueByNumber`.
   - Fix: one `importIssueFromGitHub(token, nodeId)` helper that checks the repository and a "cache epoch" counter. `withSyncPaused` and `clearGithubCacheLocked` bump the counter, and the import is skipped if it changed. Use it from both places.
4. **Writes can keep going after GitHub writes are switched off.** `lib/outbox/worker-loop.ts:37,71` captures one set of dependencies for up to 50 rows, and `GitHubWriteClient` checks the write gate only when it is constructed. Check `writeGate()` for each row, leave the row pending when it is off, and fix the misleading "no GitHub token" failure.
5. **Routes marked `auth: "public"` have no access check outside the desktop app.** These are local-data (export, import, reset, backup), AI settings and connection. Under `next dev` they are reachable from the local network. Require `desktopGuard()` (or the e2e bypass) for them, or bind dev to 127.0.0.1.
6. **Sync reads its target before taking the lock** (`lib/sync/service.ts:120-127`, *suspected* narrow race). Resolve the target and fields inside the locked callback.
7. **The read cache lives at module level** (`lib/store.ts:16-21`). Next loads server modules more than once, so `invalidateReadCache()` from the sync service doesn't clear the routes' copy. Move it onto `globalThis[Symbol.for(...)]` like the other singletons.
8. **Snoozing a task can overwrite a concurrent edit** (`lib/tasks/service.ts:287-306`). Pass `expectedUpdatedAt`.
9. **`sync:full --db` can open the same database as the running app.** The lock is in-process only, and two processes on one PGlite directory corrupt it. Add a pid lockfile in `db/index.ts` and fail fast.
10. **Desktop lifecycle:**
    - `second-instance` (`desktop/main.ts:967`) does nothing when no window is open, so launching Deska again shows nothing.
    - The wake handler can run before boot finishes; add `if (!booted) return`.
    - `app.exit()` leaves the dev server process running; kill it first and handle `disconnect` in `server-entry.ts`.
    - `writeAtomic` doesn't fsync, so a power cut can leave an empty prefs or token file.
    - An app-origin `window.open` from the quick-add window loads the whole app into that small window.
11. **`pnpm lint` fails.** The git-ignored `promo/` folder has 27 errors. Add `promo/**` to the eslint `ignores`.

## Phase 2: UI bugs

- **Unreadable danger buttons.** In `components/github/local-data-settings.tsx:16` the reset/delete buttons are dark red on dark green (1.6:1 contrast).
- **Wrong class name.** `components/calendar/calendar-settings.tsx:114` uses `text-on-brand`, which doesn't exist, so "Connect calendars" is white on light green in dark mode (1.9:1).
- **See-through error toasts.** `components/ui/toast.tsx:121` uses `bg-critical-soft`, a 30% alpha colour. Use a solid tinted background.
- **⌘K "Customize Home" only works if you're already on Home.** `components/app/palette.tsx:196` sends the event before the page mounts. Navigate to `/home?customize=1` and read it on mount.
- **⌘K highlight jumps.** The highlighted row is tracked by position, and task results arrive about 150 ms later and shift the rows, so Enter can run a different item. Track the active item by id.
- **"Look up #N on GitHub" shows with sample data**, where nothing can be looked up. Hide it in demo mode.
- **`MissingIssue` panel** (`components/issue/missing.tsx`):
  - "Found, but the row didn't arrive" falls through to "couldn't reach GitHub".
  - There is no "Try again" for failed or rate-limited lookups.
  - The request isn't cancelled when the panel closes; use an `AbortController`.
- **Number parsing disagrees.** `palette.tsx`, `explorer.tsx`, `lib/views/engine.ts`, `lib/client/search.ts` and `lib/client/relations.ts` each parse issue numbers with their own regex, and they treat `#0` and `007` differently. Use one `parseIssueNumber()` in `lib/views/`.
- **Issues found by lookup may not stay** (*suspected*). The nightly `ageOut` (`lib/sync/reconcile.ts:241`) probably removes them again unless a task links them.
- **`home-masonry.ts` cleanup** resets only `gridRowEnd` and leaves `gridAutoRows`, `rowGap` and `marginBottom` on the grid. Harmless today; reset all of them.
- **Home "My work" tab flickers.** The saved tab is read in an effect, so "Today" paints first. Read it in a lazy `useState`.

### Accessibility (alongside Phase 2)

- `PickList` (`components/ui/popover.tsx:190-260`, behind 24 popovers) has no combobox roles and no `aria-activedescendant`, and holds `<div>`/`<p>` inside a listbox.
- `Popover` renders `role="dialog"` with no accessible name, and stays open when focus Tabs away.
- Home's "My work" tabs have no arrow-key support. Share the roving-tab logic the tab strip already has.
- Toasts with Undo vanish after 6 s even while hovered or focused (WCAG 2.2.1). Pause on hover and focus.
- Status, priority and progress icons in `components/props.tsx` have `aria-label` but no `role="img"`.
- Sidebar section chevrons are invisible to keyboard users.

## Phase 3: Structure and duplication

- **One button and one field component.** Around 13 primary buttons are hand-rolled with different padding, weight, hover and disabled styles; the outline button class is copied 8 times; danger buttons are improvised three ways; six local `field` constants mix heights and focus styles. Replace them with `components/ui/button.ts` (variants: primary, outline, ghost, danger, icon × sizes sm/md/lg) and a shared `field`.
- **One `useAiJob` hook.** The start → poll → cancel cycle for AI jobs is written six times (`ai/ask.tsx`, `plan-my-day.tsx`, `tidy-inbox.tsx`, `ramble.tsx`, `ai-suggestion.tsx`, `ai-task-assist.tsx`) and the copies have drifted. `ai-suggestion` can bring a cancelled job back (*suspected*).
- **One focus trap.** `ui/dialog.tsx` and the mobile drawer in `app/shell.tsx` each implement it.
- **One `<Spinner>`** with `role="status"` instead of 12 copies.
- **Split large files:**
  - `desktop/main.ts` (1,000 lines): `server-process.ts`, `secrets.ts` (the token, AI key and transcription key stores are three copies of the same code), `recovery.ts`, `windows.ts`, `ipc.ts`, `reminders.ts`, `permissions.ts`. That leaves about 200 lines of lifecycle wiring.
  - `lib/tasks/repo.ts` (1,000 lines): types, memory repo, Postgres repo, row helpers; move notifications and prefs out into their own stores.
  - `lib/tasks/service.ts`: split along its existing `// ---` sections.
  - `lib/github/write-client.ts`: allowlist, project metadata, field codecs, issue operations.
  - `lib/sync/source-github.ts`: queries, error helpers, field mapping.
  - `components/pages/home.tsx`, `components/app/palette.tsx` (mount the palette body only while it's open).
- **Server clean-ups:**
  - One `lib/github/errors.ts` for the rate-limit, not-found and 403 checks, which are copied four times.
  - Use `store.issueByNumber()` instead of seven linear scans (`lookup.ts`, `detail-route.ts`, `issue-detail.ts`, `relationships`, `sub-issues`, `duplicates.ts`).
  - A `withIssueTarget()` helper for the relationships and sub-issues routes, which repeat the same lookup, token and 502 handling.
  - Type the GraphQL responses (`gql<T>`) instead of `any` in `write-client.ts`, `live.ts` and `probe.ts`.
- **Desktop clean-up:** collapse `NavDecision` to `app | external | blocked`. The `github` and `meeting` values no longer change anything; keep `meetingUrl` for `desktop/calendar.ts`.
- **Stale comments:** remove references to pg 8/9, serverless and cron from the hosted era. The comments in `edit/route.ts` and `comments/route.ts` claim a re-read that now runs in the background. A JSDoc in `source-github.ts:544` sits above the wrong declaration.
- **Performance:**
  - Memoize `TaskRow`, pass stable callbacks, and virtualise task lists over about 200 rows.
  - Stop the sidebar re-rendering on every sync tick: move the sync warning into its own child and memoize the item lists.
  - The calendar polls with `setInterval` even when the window is hidden; use `usePoll`.

## Phase 4: Tests and CI

- **Missing tests** for the recent features:
  - "Open #N" and the clear-search button on the list.
  - ⌘K "Look up #N on GitHub".
  - The `MissingIssue` states (`data-issue-lookup`).
  - Home masonry (extract a pure `rowSpan()` and check panel gaps at 1280 px).
- **Fixed sleeps:**
  - `tests/ai/runner.pg.test.ts:428,456` and `tests/server/choose-project.pg.test.ts:84`. Use `vi.waitFor`.
  - Negative assertions after fixed waits in `issue-detail-media`, `ramble`, `quick-add-window`, `explorer-scroll` and the Electron smoke test. Wait for a positive signal first.
- **Fixed e2e ports** (3100–3102) with `reuseExistingServer` silently test another worktree's server. Take ports from `E2E_PORT_BASE` and reuse a server only with `E2E_REUSE=1`.
- **Repeated test code:**
  - One `resetTables()` that reads table names from `information_schema`, instead of 24 copied TRUNCATE lists.
  - Use the shared `as()` login helper in `quick-add-window`, `ramble` and `mobile`.
  - Split the 1,243-line `tests/electron/smoke.spec.ts` and move its harness into `tests/electron/harness.ts`.
  - Test the media permission rule by behaviour, not by searching the source text of `main.ts`.
- **CI** (`.github/workflows/checks.yml`):
  - Run static checks, unit tests, build and an e2e matrix (mocks, e2e-db, mocks-settings) as parallel jobs, with an aggregate `ci` job so the required check name stays the same.
  - Key the Playwright and Electron caches on their own versions, not the whole lockfile.
  - Cache `.next/cache`, electron-builder and the Swift build.
  - Report flaky tests instead of hiding them behind `retries: 1`.
  - Add `"prepare": "git config core.hooksPath .githooks || true"` so the leak guard is on in every fresh clone.
- **Desktop build:**
  - Sign the calendar helper explicitly with its own identifier and entitlements, then sign the bundle without `--deep` (*suspected* that it is only sealed today).
  - In the Swift helper, return an empty list when no calendars are chosen, as the test fixture does.

## Phase 5: Visual polish

- **Loading screen.** Every reload shows a full-screen "Loading issues…" splash. Show the shell (sidebar and header) right away with skeleton rows, so the app feels instant.
- **Home tiles.** They are flat numbers. Add a count-up when a value changes, a small trend ("+12 this week") in green or red, and colour a tile when it needs action (triage above 0).
- **Empty states.** "Nothing due today" and "Nothing new in the issues you watch" are bare gray text. Use a compact `EmptyHint` with an icon, a friendly line and one action ("Plan my day", "Watch an issue"). Give `EmptyHint` sizes and an error tone so all four empty/loading/error layouts become one.
- **Skeletons instead of "Loading…" text** on Home panels, the board, task lists and the ask dialog.
- **Issue panel.** It slides over the list with no dimming. Add a soft shadow edge and keep the selected row visible beside it.
- **Feedback on interaction:**
  - Almost nothing has a pressed state (2 uses in the repo). Add `active:` states to buttons, rows and tiles.
  - Turn Home's "View all" / "Open sprint" text links into ghost buttons with a chevron that nudges on hover.
  - Animate the sprint progress bar when issues move.
  - Fade toasts out instead of cutting them, with a thin time bar.
  - Rotate chevrons and animate height when sections expand.
  - Lift a Home panel with a shadow while it is dragged, with an animated drop line.
- **Consistency:**
  - Replace 16 arbitrary font sizes (`text-[12.5px]` ×256, `[12px]` ×134, `[11.5px]` ×101, …) with the type scale in `tokens.css`, which is defined but unused. Do it as a codemod with a fixed mapping.
  - Add radius tokens (control, card, dialog).
  - Make the closed-issue purple (`#8c6fe6`, hard-coded three times) a theme token, and map `--prio-1..3` in `@theme`.
  - Define the dark palette once (`light-dark()`) instead of copying it into two blocks.
  - The focus ring gives square rows rounded corners only while focused; keep shapes stable.
- **Moments of delight:**
  - A short check animation when a task is completed.
  - A small celebration when a sprint reaches 100%.
  - Under "Good evening", one line of summary ("3 meetings, 2 tasks due").
