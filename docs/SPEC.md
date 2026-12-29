# Deska — build runbook and spec

> **For the coding agent:** this one file is everything you need. Part 0 tells you how to work, Parts 1–4 define the product, and Part 5 is the build plan, step by step. Work through it on your own. Stop only at the stop points in §0.4.
> **[Default]** marks a decision already taken for you. Don't ask about it; build it, and change it later only if the maintainer says so.

---

# Part 0 — How to work

## 0.1 The loop

Repeat until you reach a stop point (§0.4):

1. Open `docs/PROGRESS.md` (create it in D0, template in §0.5). Pick the first milestone in Part 5 that isn't `done`. Skip Phase C until the maintainer says go (§0.4).
2. Update `main`: `git checkout main && git pull`. Create a branch `d<N>-<short-name>` (e.g. `d2-desktop-shell`).
3. Read the milestone, and the sections of this file it points to. Inspect the existing code before changing anything.
4. Build it. Add or update the tests its acceptance criteria need.
5. Run every check locally (§0.3). Fix until all pass.
6. Commit (small commits are fine), push the branch, open a PR titled `D<N>: <milestone name>`. The PR body lists each acceptance criterion with how you checked it.
7. Wait for CI. If it fails, fix and push again.
8. When CI is green and every acceptance criterion is checked: **squash-merge the PR yourself** and delete the branch. [Default]
9. Update `docs/PROGRESS.md` (status, decisions you took, anything for the maintainer) in a small commit on `main`.
10. **End the session with the handoff message (§0.6).** One milestone per session. Don't start the next milestone in the same session.

## 0.2 Rules that are never broken

**This repo is public.**
- Never add real organization, company, product, repository or people names, real GitHub node IDs, real issue titles, internal links, tokens or emails. Use the fictional dataset: org `acme`, repo `acme/widgets`, project "Widgets Roadmap", people `alice`, `bob`, `carol`, `dave`.
- `private/` is the maintainer's gitignored folder. Don't read it unless the maintainer asks. NEVER copy anything from it into tracked files, commit messages, PR text or fixtures.
- Test fixtures and recorded GitHub responses are synthetic. Never commit a recording of a real repo.
- Never bypass the leak guard (`--no-verify`). If it flags something, remove the content; don't weaken the guard.
- Commits use a GitHub noreply email (`node scripts/leak-guard.mjs --staged --identity` checks it). In a new clone or worktree, run `git config core.hooksPath .githooks` first.

**GitHub safety.**
- Never write to a real GitHub repository or project from code, tests or scripts. Writes are tested with mocks only (until Phase C, see §0.4).
- Never call a delete operation. Never create, rename or delete project fields, options or iterations. Never remove project items.
- Never hardcode field names, option names or emoji. Discover them via GraphQL and store by ID.

**Code.**
- Reuse what works; don't rebuild an existing feature.
- Every bug fix and behavior change ships with a test.
- After D0, new tables/columns get a Drizzle migration; never edit a merged migration.
- If you change behavior this file describes, update this file in the same PR.
- Delete dead code when you remove a feature. No flags for removed features.

## 0.3 Checks before every PR

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e          # Playwright against mocks
node scripts/leak-guard.mjs --all
```

From D2 on, also `pnpm desktop:build` must succeed. CI runs the same checks; D0 extends the existing leak-guard workflow into a full CI workflow.

## 0.4 Stop points — the ONLY times you stop and wait

| When | Why | What you do |
|---|---|---|
| A milestone is merged | One milestone per session keeps your context fresh | Handoff message (§0.6), end the session |
| Your context was summarized/compacted during this milestone, or the milestone clearly won't fit in this session | Quality drops in very long sessions | Finish the current step, push the branch, open or update the PR as a **draft**, write exactly where you stopped in `docs/PROGRESS.md` on that branch, handoff message (§0.6), end |
| A milestone needs a real GitHub token, an Apple account, or any other credential | You don't have them | Build and test everything with mocks, add the step to "Maintainer to-do" in `PROGRESS.md`, **keep going** with the next milestone. Not a real stop. |
| D14 is merged | The read-only v1.0 is done | Create the GitHub Release as a **draft**, write the summary in `PROGRESS.md`, stop. The maintainer publishes it. |
| Phase C (W0–W3) | Writes need the maintainer's explicit go | Start only when the maintainer says so in chat. Until then, skip it and continue with Phase D. |
| Something would break a §0.2 rule | — | Don't do it. Find another way, or record the blocker in `PROGRESS.md` and move on to the next independent milestone. |

Anything else (an unclear detail, a design choice, a missing default): pick the simplest option consistent with this file, record it under "Decisions to review" in `PROGRESS.md`, and keep going. Do NOT stop to ask.

## 0.5 `docs/PROGRESS.md` template

```markdown
# Progress

| Milestone | Status | PR | Notes |
|---|---|---|---|
| D0 | done / in progress / blocked / todo | link | |

## Decisions to review
- D<N>: what you decided and why (one line each)

## Maintainer to-do
- [ ] Things only the maintainer can do (with the exact command or steps)

## Blockers
- (none)
```

`PROGRESS.md` is public: same hygiene rules as code.

## 0.6 Session handoff

Every session ends with this message to the maintainer, filled in. Nothing after it.

```
✅ <D<N> merged: PR link>   — or —   ⏸ D<N> paused: <where you stopped>, draft PR <link>

Next: <milestone> — <name>
Start a new session in this folder with model: <model from the table below>
Paste this:
  Read docs/SPEC.md and follow it, starting with Part 0.

Needs you: <"nothing" | the open Maintainer to-do items, one line each>
```

The paste text is always the same: `PROGRESS.md` tells the next session where to continue.

Recommended model per milestone:

| Model | Milestones | Why |
|---|---|---|
| Claude Opus 5.5 | D0, D2, D3, D4, D5, D9, D10, D12, W0, W1, W2, W3, D15, AI0, AI1 | Risky or cross-cutting: scrubbing private data, the desktop shell, token security, the field model, sync, writes, untrusted text sent to a model |
| Claude Sonnet 5.5 | D1, D6, D7, D8, D11, D13, D14, AI2, AI3, AI4 | Well-bounded: removals, local data features, filters, packaging, features on the AI0 foundation |

When resuming a paused milestone, use that milestone's model.

---

# Part 1 — Product

## 1.1 Problem

- Teams that plan in **GitHub Issues + an org GitHub Project** get weak filtering, no clear progress on parent/overview issues, and no easy view of what's done vs remaining in a sprint.
- Triage on a big repo is slow in GitHub's UI.
- People mix GitHub work with personal to-dos ("update this ticket", "finish the spec for #1234") but keep them in a separate app.
- Hosted tools on top of GitHub need a server, an OAuth app and org approval for both.

## 1.2 Goal

**Deska** (Czech for "board") is a standalone **macOS desktop app** that:

1. Reads one GitHub repository and one **Project (v2)** owned by an organization or, **[changed after D14]**, by a user directly from GitHub with the user's **fine-grained personal access token** (PAT). No backend, no hosting.
2. Gives better filtering, fast triage, **parent issue progress** and a **sprint view**.
3. Has Todoist-like **personal tasks**, stored locally, linkable to GitHub issues.
4. Is **read-only first**. Writes (planning edits, close/reopen, create issue) come in Phase C and work only with a token that has write permissions.
5. **[Added after D14, at the maintainer's request]** Offers **optional AI assist** for triage and tasks (§4.9): through the user's own Claude Code CLI or any OpenAI-compatible endpoint, including a model server on the user's own network. It only suggests; the user decides.

**[Changed after D14, at the maintainer's request]** Instead of a PAT, the user can connect with the login of the **GitHub CLI** they already use (§3.1).

GitHub stays the shared source of truth. Anyone without Deska can open every issue on GitHub.

## 1.3 NOT in scope

- Pull requests in any form.
- Sharing or assigning tasks to other people, shared saved views, any multi-user feature.
- A hosted server, a backend, or an OAuth app or OAuth flow of Deska's own. (Reading the GitHub CLI's existing login, §3.1, is neither.)
- AI that acts on its own: agents with tools, auto-applied suggestions, scheduled or background AI runs, AI over source code or pull requests, bundling or hosting a model.
- Windows and Linux builds.
- Multiple repositories or projects at once; user-owned (non-org) projects.
- Deleting issues, ever. Creating, renaming or deleting project fields, options or iterations. Removing project items.
- Editing or deleting a comment. (**[Changed in 1.6.2, at the maintainer's request]** An issue's title and description can be edited, §4.8. **[Changed after D14, at the maintainer's request]** Relationships — parent, sub-issues, blocked by, blocking, relates to — are editable, and a comment can be posted from the issue panel, §4.8.)
- Updates that install themselves without being asked. Developer ID code signing/notarization (**[1.6.2]** the maintainer decided against a paid Apple Developer account: Deska has a handful of users). The bundle is signed ad hoc (§5 D14). **[Clarified in design pass 2, DP8]** A notify-only update check is in scope (§4.12 "Updates"): it reads this repository's latest release and offers a link to it. **[1.6.2, at the maintainer's request]** Update Now downloads and installs that release after the user chose it, and restarts only when told to.

## 1.4 Starting point

The code comes from a **private predecessor**, `gunzaj/deska-old`, commit `3c2cd2a`: a hosted Next.js web app (Postgres, OAuth, background worker) with the same issue, triage and task features. D0 imports it, scrubbed. Its git history is NOT imported.

| Area | Predecessor | Deska desktop |
|---|---|---|
| Runtime | Next.js 15 web app, hosted, worker / cron | Same Next.js app run **locally inside Electron** (§2) |
| Storage | Postgres via `pg` + Drizzle, ~30 migrations, `pg_trgm` | **PGlite** (embedded Postgres) via Drizzle |
| Auth | GitHub OAuth, allowlist, org access mode, encrypted tokens in DB | **Gone.** One local user = the PAT owner. Token in Keychain-backed storage |
| Sync | REST change check + GraphQL detail + project item scan + nightly reconcile, Postgres advisory lock | Same code, **in-process** while the app runs |
| Writes | Outbox + worker + env write switch; never enabled | Kept, simplified to one process, behind the §3.4 gate |
| Field model | Fixed logical fields (Status, Priority, two extra single-selects, an iteration field), matched by name | **Mapped by the user** in onboarding (§4.1) |
| Issues | Explorer (list/board/table, filters, grouping, URL state), saved views, triage queues + triage mode + snoozes, sprint pages + planning + risk, epics, insights, watchlist, release notes draft, possible duplicates | **All kept**, minus PR parts |
| Parent progress | Counted from cached children only | GitHub's own `subIssuesSummary` (§4.4) |
| Tasks | Inbox/Today/Upcoming, projects, labels, quick add, recurrence, reminders, sub-tasks, comments, issue links, project GitHub source; plus assignees, Delegated, per-user visibility | Kept, **single-user** (§4.6) |
| PRs | PR sync, explorer, queues, panel, links | **Removed** |

---

# Part 2 — Architecture

## 2.1 Processes

```
Electron main process
  ├─ window, menus, dock badge, global shortcut, native notifications
  ├─ token store (safeStorage → Keychain-backed key), AI API key store (same)
  ├─ login-shell PATH, resolved once per launch (finds `gh` and `claude`) [after D14]
  └─ spawns ─► utilityProcess: Next.js standalone server
                 ├─ binds 127.0.0.1:<random free port>
                 ├─ API routes, view engine, task service
                 ├─ sync loop (in-process)
                 ├─ outbox (writes)
                 ├─ AI jobs (§4.9): spawns `claude -p` or calls the configured endpoint [after D14]
                 └─ PGlite DB in ~/Library/Application Support/Deska/db
Renderer (BrowserWindow) loads http://127.0.0.1:<port>/ — the React UI
```

This reuses the Next.js app, API routes and Postgres SQL almost as-is. **[Default]** If PGlite can't be made to work inside Electron after a real attempt, switch to `better-sqlite3`, port the raw SQL, record it in `PROGRESS.md`, and continue.

## 2.2 Local server hardening (all required)

- Binds to `127.0.0.1` only, random free port per launch.
- **Per-launch secret:** main generates 256 random bits, passes them to the server over IPC and sets them as an `HttpOnly`, `SameSite=Strict` cookie on the window session before the first load. Every request (pages and API) without it gets 403. Routes that need no user (`auth: "public"`: onboarding, connection, AI settings, local data) answer 403 outside the desktop app unless the test-only bypass is on, and `pnpm dev` binds to 127.0.0.1, so a dev server on the local network hands nothing out.
- Any `Host` other than `127.0.0.1:<port>` gets 403.
- Origin check on mutating requests and a strict CSP (both exist in the predecessor).
- Renderer: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, a minimal typed preload bridge (token entry, notifications, app info; **[D12]** the desktop settings, closing the quick-add window and a "open this task" event; **[DP4]** a test notification, "show in Finder / open System Settings" for three fixed places, opening the Settings window and handing a page to the main window, never a path or a URL of the page's choosing outside the app; **[AI0]** the AI API key: set, remove and whether one is stored, never the key; **[D15]** the GitHub sign-in source: its state, "use the GitHub CLI login" and "check again", never a token; **[C1]** the calendar permission: its state, the one "Connect calendars" click, "Open in Calendar", "Open System Settings" and a no-data "changed" event) and nothing else.
- Navigation locked to the app origin. The app's own pages stay in the window; any other `https://` URL from a real navigation or `window.open` opens in the default browser via `shell.openExternal` — `https://github.com/*`, a link in an issue body, comment or note (an external doc, say), and **[C1]** a calendar event's Join link on the meeting allowlist of §4.11. Every non-`https` external URL, and any URL carrying credentials, is blocked.
- Nothing is loaded from the network at runtime except the GitHub API and, **[after D14]** once the user sets one up, the AI endpoint of §4.9 (called from the server process only; the CSP doesn't change). (Automated tests may point the API at a mock on `http://127.0.0.1:<port>` with `DESKA_GITHUB_API_URL`; any other value is ignored.) **[Design pass 2, DP8]** Check for Updates is one more request to the GitHub API, made by the main process without a token: the latest release of Deska's own repository (§4.12 "Updates"); with the automatic check off it is made only when the user asks. **[1.6.2]** Update Now downloads that release's `.dmg` from `github.com` (redirected to `*.githubusercontent.com`; anywhere else is refused).
- **[Fix D]** No window opens before startup finishes (after the recovery prompt); a Dock click during startup is remembered and opens exactly one window afterwards, and so does a second launch with no window open. A wake before startup finished syncs nothing (startup syncs by itself). Prefs and token files are written atomically (temp file, fsync, rename, then a best-effort directory fsync), so a power cut leaves the old file whole; an unparsable prefs file is kept as `.bad` and the app starts with defaults. `desktop:stage` strips every `.env*` file from the staged server and fails if any remain. The GitHub CLI token counts as sent only after the server acknowledges it. Quitting outside the graceful path kills the dev server process first, and the server closes its database when its parent disconnects. An app link opened from the quick-add window opens in the main window, never in the small floating one. The release job runs typecheck and `pnpm test` before building.

## 2.3 Token

- Entered in onboarding or Settings through the preload bridge to **main**, never through HTTP.
- Main encrypts it with `safeStorage`, stores the ciphertext in the app data dir, and hands the plaintext to the server over IPC. The server keeps it in memory only.
- Never in the renderer, env vars, logs, error messages, exports or backups. Redaction covers `github_pat_…` and any value equal to the token.
- "Disconnect GitHub" deletes it. GitHub cache and tasks stay.
- **[Changed after D14, at the maintainer's request]** **GitHub CLI source.** With "Use my GitHub CLI login" (§3.1), main stores no token, only `githubAuthSource: "gh"` in `desktop-prefs.json`. It runs `gh auth token --hostname github.com` (from the login-shell PATH, §2.1) at launch, on wake, once after a 401, and on "Check again", and hands the result to the server in the same IPC message as a stored token. Deska never writes this token to disk and never passes it to another process in arguments or environment. "Disconnect GitHub" turns the source off; it doesn't log the GitHub CLI out. Switching source counts as a token change (writes off, §3.4).
- **[Added after D14]** The AI API key (§4.9) follows the same rules as the token: entered through the preload bridge, encrypted by main, held in memory by the server, redacted everywhere, never in backups or exports. "Remove key" deletes it.

## 2.4 Settings (non-secret)

Stored locally: repo, org, project number + node ID (pinned after discovery), field mapping (§4.1), done Status options (§4.5), done Status for close (W2), writes toggle, global shortcut, notifications, launch at login, dock badge, time zone, colour theme (`ui.theme`, ADR-001: in `app_settings` because the window's origin, and with it `localStorage`, changes every launch; a theme change does not refetch data), the colour theme's palette (`ui.colorTheme`, stored the same way: one of the themes in `lib/themes.ts`: "Mac Accent", the default, which draws the accent from the Mac's own (§4.12), or a predefined set of surface and accent colours in `app/styles/themes.css`; each works with System, Light and Dark; picked in Settings › Appearance or the command palette), the Mac's accent as the app last saw it (`ui.macAccent`, so the server draws the first frame in it), **[after D14]** GitHub sign-in source (`desktop-prefs.json`, §2.3), AI provider, model, base URL, timeout and extra instructions, plus the transcription source, its base URL, model and local server URL (§4.9; the API keys are secrets, §2.3). **No defaults point at any real org or repo.** Tests and dev set them through env vars.

**[D4]** Settings live in the `app_settings` table (`github.target`, `project.mapping`), apart from the GitHub cache. The `GITHUB_REPO` / `GITHUB_ORG` / `GITHUB_PROJECT_NUMBER` env vars are only a fallback for tests, dev and the maintainer's CLI tools; the desktop app opens onboarding step 2 until a project and a mapping are stored.

**[Changed after D14, at the maintainer's request]** **Tasks only.** Onboarding step 1 has "Skip, use tasks only". The `app.tasks-only` setting then skips the token, project and first-import gates, the local user is the stand-in `local`, the sidebar hides every GitHub block (the issue lists and the GitHub group, §4.10) and shows "Connect GitHub", Home shows only its task parts, and nothing is sent to GitHub. Choosing a project in onboarding step 2 turns it off.

## 2.5 Removed with the server

OAuth/Auth.js, allowlist and org-access mode, DB token encryption and its key, a shared server token, hosting config (Vercel, Docker), cron routes, the worker script, the health endpoint, and allowlist middleware (replaced by §2.2).

---

# Part 3 — GitHub access and security

## 3.1 Token type

A **fine-grained PAT**, resource owner = the org, repository access = **only the one repository** Deska reads. **[Changed after D14, at the maintainer's request]** A **classic PAT** (`ghp_…`) is also accepted so the app works while an org has not approved a fine-grained token; use it with read-only scopes only (`read:project`, plus `read:org` if needed, for a public repository). Settings warns when its scopes can write (`x-oauth-scopes`).

**[Changed after D14, at the maintainer's request]** **GitHub CLI login.** When the GitHub CLI (`gh`) is installed and logged in, onboarding offers to use that login instead of a pasted token. Deska reads the token with `gh auth token --hostname github.com`. It is an OAuth token (`gho_…`) issued to the GitHub CLI's own OAuth app. An org that restricts OAuth apps approves the GitHub CLI once for all its members, so this often works while a fine-grained PAT is still waiting for approval.
- Scopes are classic: `gh`'s defaults include `repo` and `read:org`; Deska also needs `read:project` (`project` for writes), which the user adds with `gh auth refresh -h github.com -s read:project`. Settings reads them from `x-oauth-scopes` and names any that are missing.
- `repo` can write to every repository the user can, so a GitHub CLI token always counts as able to write. The §3.4 gate is what keeps Deska read-only with it, and Settings says so.
- Deska never runs `gh auth login` or `gh auth refresh` itself (it shows the command), never uses the GitHub CLI's client ID, and has no OAuth app or flow of its own. Those stay NOT supported.

## 3.2 Permissions

| Permission | Read-only | With writes | Used for |
|---|---|---|---|
| Repository → Metadata | Read (mandatory) | Read | Repo info, assignable users, labels, milestones |
| Repository → Issues | **Read** | **Read and write** | Issues, sub-issues, issue types on issues, comments, rendered bodies; with writes: fields, labels, assignees, close/reopen, create, post a comment |
| Organization → Projects | **Read** | **Read and write** | Project fields, options, iterations, item values; with writes: set values, add new issues to the project |
| Organization → Issue types | Read, optional | Read, optional | `organization.issueTypes`. **[Default]** If refused, Type shows as unavailable instead of failing |
| Anything else | NOT requested | NOT requested | — |

Facts for security reviewers (D1 puts them in `docs/security.md`):
- GitHub has no separate "delete issue" permission; deleting needs the **repo admin role**. Deska never calls a delete: the write client has an **operation allowlist** and a test fails on anything else.
- The Projects permission is org-wide; GitHub can't scope a PAT to one project. Deska pins the project node ID and refuses to write anywhere else.
- A read-only PAT makes writes impossible on GitHub's side, whatever the code does.
- Orgs may require admin approval of fine-grained PATs and cap their lifetime.

## 3.3 Token states the app tells apart

Implement from GitHub's documented behavior and test with mocked responses.

| State | Signal | What the user sees |
|---|---|---|
| Missing | no token stored | Onboarding |
| Invalid / revoked / expired | 401 | "Your GitHub token is invalid or expired" + Replace token |
| Expiring soon | `github-authentication-token-expiration` header < 14 days | Warning with the date |
| Awaiting org approval | org resources refused while `GET /user` works | "Your org may still need to approve this token" |
| Missing a permission | 403 "Resource not accessible by personal access token" | Names the permission, e.g. "Organization → Projects: Read" |
| Read-only | write permissions absent (**[W0]** detected with read-only queries: a classic or GitHub CLI token from its scopes, a fine-grained token from GitHub's `viewerCan*` fields — never by trying a write) | App works; edit controls disabled with "Read-only token" |
| Offline / GitHub down | network error / 5xx | "Can't reach GitHub"; cached data stays, marked stale |
| Rate limited | 403/429 with remaining = 0 | "Rate limited until HH:MM" |
| **[after D14]** GitHub CLI not found / logged out | source = gh; `gh` not on the PATH, or `gh auth token` fails | "GitHub CLI isn't installed" / "GitHub CLI isn't logged in", the command to run (`gh auth login`), "Check again", and "Paste a token instead" |
| **[after D14]** GitHub CLI token missing a scope | source = gh; `x-oauth-scopes` lacks `read:project` (or `project` with writes on) | Names the scope and the exact `gh auth refresh -h github.com -s <scope>` command |
| **[after D14]** GitHub CLI not approved by the org | source = gh; org resources refused while `GET /user` works | "Your org may need to approve the GitHub CLI app" |

An error is NEVER shown as an empty list.

## 3.4 Write gate

A GitHub write happens only when all three hold:
1. The token has the write permissions (§3.3). Detected with read-only queries when the token is checked and stored, so a relaunch and an offline session know it. Turning the switch below on re-checks it first.
2. Settings → "GitHub writes" is on. Off by default, and off again after every token change (replace token, disconnect, switch source), and when the token turns out to belong to another GitHub account than the one this install last saw (the GitHub CLI switched accounts). Edits still waiting in the outbox at that moment, or when the project is changed, are failed with the reason, never sent later.
3. The build allows writes. `DESKA_WRITES=off` at build time produces a binary that refuses writes regardless of 1 and 2. v1.0 is built with it off. **[Changed at the maintainer's request]** Releases from v1.1.0 are built with `DESKA_WRITES=on`; parts 1 and 2 still keep writes off until the user turns them on with a token that can write.

---

# Part 4 — Requirements

## 4.1 Project and field mapping

| Role | Field type | Required | Used by |
|---|---|---|---|
| Status | single-select | Yes | Boards, triage, sprint view, close |
| Priority | single-select | No | Sort, triage keys `1`–`4`, risk. Option order is rank; setting "highest first / lowest first" because projects differ |
| Sprint | iteration | No | Sprint view, planning, carry-over. Without it, sprint features are hidden |
| Dimensions | single-select, 0–n | No | Any other single-selects (e.g. Team, Platform): filter, group, board columns. One may be the "My default" dimension (§4.2) |

- Onboarding suggests a mapping by field name and type; the user confirms or changes it. Settings can remap later.
- Stored by **field ID**. A renamed field stays mapped. A deleted field shows "Missing field — remap" instead of blank values.
- **[D4]** Sync keeps every single-select and iteration value of a project item by field ID (`project_item_dims`), besides the Status, Priority and Sprint columns, so a remap needs no new scan. Dimensions are keyed `dim:<fieldId>` in filters, grouping, sort, board columns, edits, saved views and Insights scopes. Suggestions: Status/Priority/Sprint by name and type, every other single-select as a dimension; Priority order guessed from the option names (highest first when unclear). The first mapped dimension is the one triage ("missing Priority or <dimension>"), planning, the sidebar and the triage `T` key use. A field GitHub stops listing gets `missing_at` (never deleted); "Reload fields" in Settings reads the fields again. A remap, "Reload fields" and a project change stop the running sync cycle and hold the sync lock while they store their change, so a cycle's remaining pages can't overwrite a remap and a project change is never half applied; the cycle then starts again. A cycle reads its target repository and field map only after it holds the lock (`triggerSyncResolved`), so a run that started around a project change cannot import the old repository into the new cache. A label, milestone, option or iteration the cache has no name for yet (created on GitHub since the last metadata read) makes that same cycle read the metadata, instead of waiting for the daily reconcile.
- Native properties (type, labels, milestone, assignees, parent, state) need no mapping.
- Current sprint = the iteration whose `start ≤ today < start + duration`; previous/next by date. On a day outside every iteration (a break between two, before the first, after the last) there is no current sprint; next is the first one starting after today and previous the last one that ended.

## 4.2 Issues and filtering

Keep the explorer, saved views, layouts, grouping, URL state, ⌘K, `G` navigation and shortcuts.

Add / change:
- **New filters:** Author; In project (yes / no); Closed reason (completed / not planned); Sub-issue progress (none, not started, in progress, done); any mapped dimension.
- **No hidden filters.** A "My default" dimension value shows as a visible chip ("Default: Platform team ✕"). Each filter is removed on its own chip. "Clear All (n)" shows when there are two or more things to clear, the search counted **[Design pass 2, DP6]**; an empty filtered list always offers "Clear Filters", and a list emptied by the search alone offers "Clear Search".
- **Empty vs loading vs error:** three distinct states in every list. Empty names the active filters and offers "Clear filters". Errors follow §3.3. The error state is for a page with nothing cached: with cached issues and a connection problem, a filter that matches nothing is the empty state (the banner reports the connection).
- A filter whose value list is empty ("is any") is no constraint, in lists, saved views and URLs.
- **[Changed after D14, at the maintainer's request]** Every field with "is empty" also has "is not empty" (`op: "not_empty"`; Assignee: "is assigned"; Type: "has no type" / "has a type"). As on GitHub, the Type picker under "+ Filter" lists **No type** and **Has type** above the types, with counts; the two exclude each other.
- **Saved views are local**, no shared visibility. **Copy view** puts a compact JSON string on the clipboard; **Import view** reads it. Field and option IDs travel inside.
  **[D7]** Copy view is in the view's ⋯ menu; Import view is a button on Views, with a text box to paste into (the window grants clipboard *write* only, §2.2). The string is `{"kind":"deska-view","v":1,"view":{…}}` without the ID. Import checks it with the same strict schema and limits as any view, never takes an ID from it, and saves a new view.
- **A built-in list keeps its own defaults.** My issues, All issues, Backlog, Epics, a Release page and a dimension value page open with the filters and display options (grouping, sort, layout, board columns, display properties) the viewer saved on that page. A change shows the unsaved dot, **Reset** and **Save**; Save stores the state as that page's default, `⋯ → Reset to default` forgets it, and `⋯ → Save as view…` still makes a named view from a modified page. The page's locked base filters are not stored (they always apply). Defaults live in `app_settings` under `ui.lists` (ADR-001), keyed by page (`my`, `issues`, `backlog`, `epics`, `release`, `dimension:<optionId>`), never by name, so a relaunch, a backup and an export carry them; a `?s=` in a link still wins. Saving them changes no issue: it bumps no settings version and refetches no data.
- Parent progress is never recalculated from the filtered list (§4.4).

**[D11]** The new filters are `author` (in / not in, logins, `me` = the PAT owner), `inProject` (`yes` / `no`: the issue has an item in the pinned project, even with no values), `closedReason` (`completed` / `not_planned`, in / not in; "duplicate" counts as not planned, an open issue has no reason) and `subProgress` (`none` / `not_started` / `in_progress` / `done`, from GitHub's counts; a parent whose counts aren't read yet is in no bucket). The last three take only their fixed values, in saved views, URL state and imported views. Rows carry `authorLogin`, `stateReason` and `inProject` (wire key `ip`). The default chip reads "Default: <value> ✕" (`Default off: <value> +` once switched off) on every list it narrows, including the triage queues; the walk-through shows it fixed, since the walk is fixed when it starts. Any list with a filter shows "Clear all (N)". Each list state has its own marker (`data-list-state`: `loading` while the first import runs, `empty`, `error`); the empty state names the active filters, "Default: …" included, and offers "Clear filters".

**[Settings]** Settings is a dialog in the middle of the window, over whatever page is open (the URL and the tab do not change), instead of a page of its own: a column of pages on the left and one page at a time on the right — General (account, start page, time zone), Appearance (light or dark, accent colour, "My default"), GitHub (sign-in, writes, closing issues), Project and fields, Calendar, AI, Desktop and Data. The dialog keeps one size and place from page to page (up to 1000 × 760, less in a smaller window) and its page scrolls inside it. It opens from the sidebar's Settings row and, in the desktop app, ⌘, and Deska › Settings… (§4.12), at the page last opened there (remembered across launches, §4.12 DP4), General the first time; from ⌘K (each page is a command); and from every "Settings" link in the app, at the page that link is about. Escape, the ✕ and a click outside close it, and so does going to another page of the app. Every setting keeps its instant-apply behaviour. The search box over the column finds individual settings, grouped by page with a one-line description: Enter or a click opens that page and flashes the row; Escape ends a search before it closes the dialog. A narrow window swaps the column for a page picker. The version is shown under the column. The URLs Settings had as pages still work as ways in (bookmarks, saved tabs): `/settings/<page>` (with `?highlight=<setting>` for a row), plain `/settings` and the older `/settings#ai`-style anchors open the dialog at what they named, over the start page.

**[Tabs]** In-app tabs, browser-style, in the one window. A plain click still opens an issue in the side panel. ⌘-click (Ctrl-click) or middle-click on an issue anywhere it is clickable (list rows, board cards, sub-issues, the parent trail, ⌘K, task links, AI references, duplicates, Release risk, Plan, Watching) opens its full page `/issues/N` in a **background** tab; ⌘⇧-click opens it and switches. In list rows only the number and title do this, so ⌘-click elsewhere on a row still multi-selects for bulk edit. ⌘-click or middle-click on any in-app link (the sidebar, "Open Full Page") opens that page in a tab; **[The maintainer's request]** The issue side panel has two buttons beside Copy GitHub link: **Open Full Page** (an expand icon) shows the issue as this tab's page, and **Open in New Tab** (⌘↩) opens it in a background tab and leaves the panel open (⇧-click switches to it); pages outside the app shell (onboarding, the import screen, the API) never become tabs. Inside an issue's full page a plain click on a sub-issue, a parent or a reference opens it in the side panel over that page, as everywhere else. An issue already open in a tab is not opened twice: that tab flashes (or, with ⇧, is shown). New background tabs line up after the tab that opened them. In ⌘K, ⌘↵ opens the issue in a background tab and ⌥↵ on GitHub. The strip sits above the content panel (the sidebar is shared and navigates the active tab); the side panels start below it. It starts with ← → buttons for Back and Forward, greyed out with nowhere to go, and shows the tabs after them with two or more tabs (a pinned tab always shows it; with one unpinned tab, a narrow window hides the strip). Each tab keeps its own Back/Forward (the ← → buttons, ⌘[ / ⌘], ⌘← / ⌘→ outside a text field (Alt+← / Alt+→ off macOS), the mouse's back/forward buttons, and Go › Back / Forward in the desktop menu): a new page is a step, and so is every issue or task a side panel shows, so Back returns to the issue shown before and Forward brings it back. Off macOS, a focused element that takes Alt+← / Alt+→ itself and declares it in `aria-keyshortcuts` (a planned task on the Home calendar) keeps the key. Anything else on the same page (filters, J/K walking a list with the panel open) replaces the current step. Closing the panel drops the steps it added on that page: Back never reopens a closed panel. In the desktop app a mouse whose buttons arrive as a swipe (macOS, vendor drivers) or an app command (Windows, Linux) steps the same way. The modifier is ⌘ on macOS and Ctrl elsewhere (Ctrl+W and the like edit text on macOS). The + button opens the home page in a new tab. Keys: ⌘W closes the tab (the window, with one tab), ⌘⇧T reopens the last closed one where it stood, ⌘1–⌘8 by place, ⌘9 the last, ⌘⇧[ / ⌘⇧] and Ctrl+Tab / Ctrl+⇧Tab cycle. A tab pins with the pin button that appears on hover, or with right-click → Pin tab: it moves to the left of the strip and stays there, pinned tabs in pin order, page tabs collapsed to their own page icon (issue tabs keep their number and title with a pin glyph). A collapsed tab keeps its width on hover: its name is its tooltip, and Unpin is in its right-click menu **[Design pass 2, DP5]**. A pinned tab cannot be closed at all: it has no × and ⌘W, the middle click and the keyboard change nothing but show a toast saying how to unpin, and it never enters the reopen stack. Unpinning, from the same hover button or right-click, puts the tab at the left edge of the normal tabs. Tabs drag to any place in the strip; dropping one inside the pinned block pins it and dragging a pinned tab past the block unpins it. Pinned tabs take their place in the ⌘1–⌘9 order and count toward the limit, and an issue already open in a pinned tab is found there, not opened again. Only the active tab is rendered: switching shows the tab's URL again and its scroll position, not unsaved in-page state. At most 30 tabs, 50 history steps each. In the desktop app the tabs are restored on the next launch, pinned tabs pinned (`ui.tabs` in `app_settings`, ADR-001, through `POST /api/settings/tabs`; only in-app paths are kept): launching on the home page shows the saved active tab, a more specific launch URL (a reminder opening a task) opens in it. The browser preview and e2e always start with one tab.

**[Tabs]** The side panel's header shows the issue's parents, outermost first (up to six levels, from the cache), each one clickable. The panel has no Back button of its own: the tab's Back and Forward walk the issues it showed.

**[Cleanup]** One parser reads an issue number wherever it can be typed or put in a URL — the list's search box, `?issue=N`, `/issues/N`, ⌘K and the relation picker: an optional `#`, then up to nine digits, and the number must be above zero. So `#012` is issue 12, while `#0`, `0x10` and `1e3` are not a number at all, and no two screens disagree. ⌘K highlights its row by item rather than by position, so task hits arriving a beat after the issues do not move the row under Enter; its "Look up #N on GitHub" appears only for a real repository, never on sample data; "Customize Home" works from any page by opening `/home?customize=1`. A number the cache does not hold opens the lookup panel, which says which of these happened: GitHub has no such issue, the sample data has none, GitHub is not connected, the rate limit is used up, the read failed, or GitHub had the issue but its data did not arrive. "Try again" is offered when the read failed, the rate limit is used up, or GitHub had the issue but its data did not arrive — not when GitHub has no such issue, has nothing on sample data, or is not connected; closing the panel cancels the request; an issue that arrives stays in the cache, because the nightly age-out only bounds the import window and leaves rows fetched by number alone. Pickers are comboboxes over a named listbox and announce the highlighted row, floating panels carry a name and close when focus moves out of them, a toast with an action waits while the pointer or focus is on it, its thin time bar pauses with it and it fades out rather than vanishing, and error toasts sit on a solid tinted background rather than a translucent one.

## 4.3 Triage

Keep queues (needs triage, new this week, not in a sprint, unassigned in the current sprint, stale), triage mode (one issue at a time) and snoozes. Read-only: triage mode is a walk-through and edit keys say "Read-only token". Snoozes are local.

**[Added in v1.6.1, at the maintainer's request]** **The end of a walk** says what became of each issue instead of only that the queue is over: "9 of 12 issues handled", the handled share as a bar, one filter per kind of change with its count (Priority, each mapped dimension, Release, Assignee, Snoozed, Closed, Other changes, Not changed), and every issue in walk order with its change in words. A row opens the issue beside it, and Escape then closes the issue, not the summary. "Go Through the 3 Not Changed" walks only those again, and the end after it still covers the whole first walk. It is a comparison of each issue when the walk began with the issue now (`lib/client/triage-walk.ts`): an undone or refused edit does not count, and a change that a sync brought in meanwhile does. Nothing is stored and nothing on it animates.

## 4.4 Parent issue progress

- **Source:** GitHub's `Issue.subIssuesSummary { total completed percentCompleted }`, synced and stored per issue. **[Default]** Show GitHub's numbers as they are; tooltip "Counted by GitHub".
- **Display:** `50% · 2/4` in rows (a "Progress" cell/column), the issue panel, the Epics page and the sprint view, with a small bar where there's room.
- **No children** (`total = 0`): nothing. Never 0% or 100%.
- **Not loaded yet:** `— progress not loaded`, never a number.
- **Children list** in the issue panel: number, title, state, Status, link to GitHub. Fetched live on open (`subIssues`, paged), so children outside the cache and in other repos show. Partial failure: "Showing 40 of 52 — couldn't load the rest" + Retry.
- **Filters don't change it.**
- Sort by progress in the explorer and on the Epics page.
- Direct children only.

**[The maintainer's decision, 2026-12-28]** A label, milestone or issue type deleted on GitHub leaves the pickers and the issues that had it, at the next metadata read (daily, or when a sync meets an unknown one). As with options, the row is marked and never deleted (`missing_at`, migration 0014), and comes back if GitHub lists it again. An empty list of issue types marks nothing: a token that may not read them gets the same answer.

**[D9]** The counts are read with every issue fetch (`subIssuesSummary { total completed }`), stored in `issues.sub_total`, `sub_completed`, `sub_summary_at` and sent to the browser as GitHub reports them; nothing is counted from cached children. A poll also re-reads the parents (same repository) of the issues that changed, because a child closing doesn't touch its parent's `updated_at`, and the nightly reconcile re-reads every open issue and every parent, which also catches a child added or removed (an issue deleted on GitHub is skipped, it doesn't fail the others). A reconcile that fails is tried again after an hour, not on the next cycle (`reconcile.failedAt`). `percentCompleted` isn't stored: the percentage is `round(completed / total)`, which is what GitHub shows. Rows with cached children but no counts yet read "— progress not loaded"; rows with neither show nothing. The children list is `GET /api/issues/[n]/sub-issues` (one page of 50 per call, cursor in `after`), with each child's Status read from the pinned project; the panel follows the cursor and says "Showing N of M — couldn't load the rest" + Retry when a page fails. Without a token, or when GitHub can't be reached on the first page, the cached children are served as one page.

**[Fix S-2]** A failed nightly reconcile is retried no sooner than one hour (`reconcile.lastAttempt`), and a node GitHub reports as not found no longer fails the whole refresh.
## 4.5 Sprint view

A sprint is one iteration of the mapped Sprint field. Build on the predecessor's sprint pages (overview, per-sprint board, planning, risk, notes); don't add a parallel one.

- **Picker:** current by default, previous/next (`[` / `]`), any iteration.
- **Header:** done X / Y and %, days left, counts by Status, scope added since the sprint started.
- **Remaining vs Done:** open = Remaining; closed as completed = Done; closed as "not planned" in a collapsed group, excluded from the %. **[Default]** Mapping step offers "Status options that also count as done", empty by default.
- **Layouts:** board by Status (default) and list. All §4.2 filters apply; the header then shows the filtered numbers and says so ("Platform team · 12 / 30").
- Parent progress on items with sub-issues.
- **Missing data:** no Sprint field mapped, project unreadable and empty sprint each get their own message.
- **Planning actions** (drag between columns, backlog drawer, move carry-over, bulk edit, triage keys) are visible but disabled with the reason until writes are on. **[1.6.3]** The issue panel's edit controls stay visible too, and a click on one says the reason in a toast.
- Keep planning (current vs next with carry-over), risk (without PR rules) and the release-notes draft (without PR lines).
- **[Added in v1.6.1, at the maintainer's request]** **Planning preview.** Carry-over issues can be ticked whenever there is a next Release, also while writes are off. The next Release then shows what they would add: "With 5 selected: 14 → 19 open", and per person and per value of the first dimension a hatched piece on the bar and "+2". A line at the bottom of the window repeats it while the list is scrolled, with Clear and, while writes are on, Move Selected. Everyone the leftovers could add work to has a row from the start, so nothing moves under the pointer while ticking. Nothing is sent until a Move. The "My default" team (§4.2) scopes the whole page with its chip: both Releases' load, the leftovers, the preview, the GitHub search and Move all. The count then says "Platform · 4 / 14 (filtered)", "By Team" is left out while the page shows one team, and issues with no team are not shown until the chip is turned off.
- **[Added in v1.6.1, at the maintainer's request]** **Sprint replay.** The bar for the time that has passed is a slider over the days so far. On an earlier day the header has the numbers as they stood at the end of it (done, remaining, not planned, scope added, "day 4 of 28"), and the line of Status counts says what was finished and added on that day, each issue a button. "Back to Now", Escape and any day still ahead return to now. It looks back only: no forecast, no ideal line and no velocity. The closing dates come from GitHub; when an issue was added, or got a Status that counts as done, comes from Deska's own change history (`added` and `done` on the scope-added route), so a change from before Deska first synced counts as from the start. A move from one done Status to another is not finishing again. An issue created after the start that Deska first saw in the sprint is in no numbers before that day and is listed as "Created", not as scope added, so the last day agrees with the header. The history is read again after an edit or a sync. It covers the issues in the sprint now: one that was taken out again is in no day's numbers. When that history can't be read there is no slider.

**[D10]** The sprint page is still `/releases/[id]` (the UI keeps saying "Release" for now). Closed as "not planned" and as "duplicate" both count as Not planned. Header numbers are computed from the rows after filters (`lib/client/sprint.ts`); a filter adds "<values> · 12 / 30 (filtered)". `[` / `]` and the two arrow buttons step through sprints by date. The list layout groups by the new `sprintState` grouping (Remaining, Done, Not planned collapsed); the board stays by Status. An unreadable project (connection problem and nothing cached for the sprint) shows the §3.3 message, never "Nothing planned". Bulk edit, the Backlog drawer, board drag and "Move all to next" stay visible while writes are off, disabled with the token's reason.

## 4.6 Personal tasks (Todoist-like)

Keep for one person: Inbox, Today, Upcoming, projects (with an optional GitHub source filter), labels, natural-language quick add, priorities, due dates and times, recurrence, reminders, sub-tasks, manual ordering, drag and drop, comments (as notes), issue links and "Add to tasks" from issues, undo toasts.

**Task workspace.** All Tasks (`/tasks/all`, after Inbox, also in the palette) shows the open count and only open tasks, including sub-tasks, outside archived projects (a sub-task goes with its parent, here and in Today, Upcoming, the counts, the calendar and the menu bar). Group by Overdue, Today, Upcoming (any future date), and No date. No completed toggle or progress indicator. Task lists offer Comfortable and Compact density in List appearance, and inline scheduling, priority and project controls. Project moves apply to top-level tasks. The 200-row pages skip collapsed sections and offscreen rows can skip layout and paint.

**Progress is scoped.** Today can show daily progress: work due today or earlier completed on the current day in the viewer's zone, including completed occurrences, compared with that work plus what remains on Today. It resets at local midnight. Project progress is off unless the user opts in with Track this project; it counts top-level local tasks, not GitHub issues. The read-only `/api/tasks/progress` count is independent of the completed-row cap. List appearance choices live in `ui.state`. Inbox, Upcoming, labels and saved task views never show progress.

Remove (D7): assignees, the Delegated view, `@person` in quick add, "not on Deska yet" hints, per-user visibility (all local tasks belong to this install, whichever GitHub account is connected), and notifications other than reminders and the watchlist digest.

Add — desktop-native (D12):
- **Global quick add:** system-wide shortcut (default `⌃⌥Space`, configurable) opens the Quick Add panel from any app. Enter saves and hides it; Esc hides it (§4.12, DP4).
- **Native notifications** for reminders with Complete, Snooze 1 Hour and Tomorrow. Clicking opens the task.
- **Dock badge:** overdue + today count (toggle).
- Closing the window hides it and keeps Deska running, so sync and reminders continue and the window comes back as it was (§4.12, DP2); ⌘Q quits. Opt-in launch at login.

**[D12]** The desktop settings (shortcut, notifications, launch at login, Dock badge) are kept by the main process in `desktop-prefs.json` in the profile (no secret in it), not in the database, because main is what registers the shortcut, shows banners and sets the badge. Defaults: `⌃⌥Space` (`Control+Alt+Space`), notifications on, badge on, launch at login off (and only offered in the installed app). A shortcut needs Control, Command or Alt plus one key; one another app holds is refused and the previous one stays. The quick-add window is `/quick-add` in a small frameless panel (§4.12, DP4): same parser as in-app quick add (dates, times, recurrence, priority, `+label`, `=Project`; `#issue` links stay text), Enter saves and hides it, Esc hides it. Reminders fire from a 30 s timer in the server process (`lib/desktop/reminders.ts`), whether or not a page polls; each new reminder notification is handed to main once and shown natively with Complete, Snooze 1 Hour and Tomorrow (clicking opens the task). Snooze adds a one-shot snooze reminder (1 h from now, or 09:00 tomorrow in the task's zone) through `POST /api/tasks/[id]/snooze`; it is written with the `updatedAt` it read, so an edit that landed in between is refused (409) instead of overwritten; unlike the task's own absolute reminders it does not move with a recurring task, and completing the occurrence drops it; all three actions also mark the notification read. If macOS blocks notifications, or they are off, the bell still has every reminder. The Dock badge is `dueCount` (`lib/tasks/counts.ts`, also the sidebar's Today count: open, not in an archived project, due today or earlier, sub-tasks included), refreshed within a second of a task edit and on every tick. Closing the window keeps the app running; the Dock icon opens a window again; a launch by "launch at login" opens none.

**[Changed after D14, at the maintainer's request]** The quick-add window shows the same form as the in-app quick add (the sidebar's +): the typed line with its recognised chips, "+ Description", pickers to set the due date, time, repeat, priority, project and labels with the mouse (a pick wins over the parsed word, as in-app), AI assist, Cancel, Add another and Add task. **[1.6.2, at the maintainer's request]** It reads the cached issues beside the form (`/api/data`, revalidated by its ETag each time the panel opens), so `#1234`, a pasted issue URL of the connected repository and "Link Issue" work as in the app; a line that names an issue waits for that read (at most 8 seconds) instead of being saved without its link. With no issues (tasks only, or the read failed) there is no "Link Issue" button and `#1234` stays text. The window is as tall as the form and grows (up to 480 px) while a picker or the suggestion list is open.

Add — Todoist parity (D13):
- **Sections** in a project (create, rename, reorder, collapse, drag tasks between them).
- **Completed** view: last 30 days grouped by day, with un-complete.
- ⌘K task search covers descriptions and comments.

**[D13]** A section belongs to a project (`task_sections`: name, order, collapsed; a task points at one with `tasks.section_id`, only top-level tasks, and only a section of its own project). Moving a task to another project drops its section unless the same change names one there. Deleting a section keeps its tasks (they lose the section); archived projects take no new sections. A project page with sections lists the tasks in no section first, then each section in order; the header collapses it (the choice is stored), its ⋯ menu renames, moves up/down and deletes, its `+` adds a task into it, and the task panel has a Section picker. Dragging a task onto a task in another section, or onto a section header (end of that section), files it there, with Undo. **Completed** is `/tasks/completed` (`GET /api/tasks/completed`): the last 30 days by day in the viewer's time zone, tasks completed in that time plus each completed occurrence of a recurring task (which stays open); a checkbox reopens a task where it was filed (project, section, order), and only the newest occurrence of a recurring task can be taken back (`undoOccurrence`). ⌘K asks `GET /api/tasks/search?q=` once typing pauses: every word must appear in the title, the description or a live comment (case-insensitive, `%` and `_` literal); title hits show at once from the browser, the others are labelled "in description" / "in a comment".

**[Fix T]** Only the newest completion of a recurring task can be undone, and completing always moves the due date, even when the occurrence is already logged. Deleting a task keeps its notification rows (the reminder dedupe keys), so Undo does not fire old reminders again; an absolute reminder's key is always `abs:<id>:<instant>`. Snooze never removes the user's own reminder: at 10 it drops the oldest snooze, or is refused. Sub-tasks are not counted in a sidebar project count and cannot be given a project. A task not in the store (an older completion) opens from the server; "Task not found" appears only on a 404. A task can be dragged to the end of its group. The label, project and section dialogs show failures inline. Tasks-only mode hides "Pull in from GitHub", "Link issue" and the `#1234` hint.

**[Notify]** The bell only holds work that is still open. A reminder fires only for an open task, and a reminder that already fired leaves the bell (and the unread count) once its task is completed or, for a recurring task, once the occurrence it was for is completed; undoing the completion brings it back. Each reminder row keeps its occurrence (the task's due date when it fired) and its topic: `task` (a task of your own), `issue_task` (a task linked to a GitHub issue) or `watch` (the watchlist digest). Settings → Notifications turns each off: reminders for your own tasks, reminders for tasks linked to GitHub issues, watched issues and watched views (`user_prefs.notify`, null = all on). A topic that is off gets no bell entry and no banner; its reminders are still recorded, already read, so turning it back on does not bring the last day's reminders back as new. The digest counts only the watched kinds that are on and is skipped when both are off. Migration 0013 adds the columns and fills them in for existing rows. **[The maintainer's decisions, 2026-12-28]** Tasks in an archived project, their sub-tasks included, do not remind and their reminders leave the bell; what comes due meanwhile is recorded already read, so taking the project out of the archive rings nothing. A reminder that came due while Deska was closed still comes: up to 24 hours late as usual, later than that once and marked "Missed reminder from 14 Oct" in the bell and the banner (`notifications.missed_at`, migration 0014). It looks back to the last check, kept in `app_settings` to within an hour and left out of an import; without one it looks back 24 hours.

- **Saved task views** (item 12): a named combination of the task filters — project (any, Inbox, or one), label, priority and due window — listed in the Tasks section of the sidebar after Inbox, All Tasks, Today, Upcoming and Completed. "Save view" on Tasks saves one and opens `/tasks/views/[id]`, which renders the Tasks list with those filters; the view's page deletes it and, **[1.6.2, at the maintainer's request]**, changes its name and filters ("Edit View…"). A project archived or a label deleted since stays the choice, and says so, until another is made. Stored in `views` with `kind = tasks`, so backups and exports carry it; a backup from before `kind` reads its views as issue views.

**[D7]** Everything local (tasks, projects, labels, sections, saved views, snoozes, watches, notifications, settings) is keyed by one constant owner, `LOCAL_OWNER` (`lib/local-owner.ts`), never by a GitHub login: connecting a different account changes what `me` means in issue filters and nothing else. Task `creator`, `completedBy` and comment `author` stay in the model and always hold it. Notifications are only `reminder` and `watch_digest`. Migration 0004 collapses data written by the multi-user build (same-name projects and labels are renamed, one placement per task, newest snooze and oldest last-seen kept).

**[Autosave, 1.5.3, at the maintainer's request]** The task panel saves a task's title and description by itself: about a second (800 ms) after typing pauses, when the field loses focus, when the panel closes or shows another task, and when the page is hidden or closed. The description editor has no Save or Cancel: Esc, ⌘↵ and clicking away close it and keep the text, and a line under it reads "Saving…", "Saved" or "Not saved". Esc in the title keeps the typed title too; an empty title is not saved and the last one comes back. A save the server refuses keeps the text in the field (the editor stays open) and sends it again with the next edit or close; text still unsaved when the panel closes is shown again when the task is reopened, and saved then. The panel also keeps what was typed but not sent, per task: an unsent comment, a comment being edited and a sub-task line come back when the task is opened again, and are forgotten once sent, saved or cancelled. All of this is held in memory (`lib/client/task-drafts.ts`), like the issue comment box's draft: it survives closing the panel and changing pages or tabs, not a relaunch. Nothing here adds a route or a column: each save is the task's ordinary `PATCH`, with its `expectedUpdatedAt`.

**[Live description editor and GitHub markdown, 1.6.0, at the maintainer's request]** Task descriptions support everything GitHub's editor does, and show it while it is typed. Rendering: Deska renders markdown itself with one GitHub Flavored Markdown renderer (`lib/markdown/render.ts`, `marked` with footnotes), used for task descriptions and notes, cached issue bodies when GitHub is out of reach, the demo data and AI answers: headings `#` to `######` (and underlined ones), *italics*, **bold**, ~~strikethrough~~, `code` and fenced code, quotes and alerts (`> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`), bullet, numbered, nested and task lists, tables, rules, links, bare URLs, images, footnotes, `:emoji:` shortcodes (GitHub's list), `@name` (a link to the GitHub profile), `#123`, and the raw HTML GitHub keeps, such as `<ins>` (underline), `<kbd>`, `<sub>`, `<sup>`, `<mark>` and `<details>`. Raw HTML is cut down to GitHub's tags and attributes (other tags show as text, `style`, `class` and handlers go, comments are hidden, links are web, mail or relative only), then `sanitizeHtml` runs as before; an AI answer shows its raw HTML as text. Single line breaks are kept, as in GitHub issues and comments. Not rendered: math, Mermaid diagrams and code highlighting. Editing: the task panel's description editor and the Description field of quick add (in-app and the quick-add window) are a CodeMirror 6 editor over the same text (`components/tasks/markdown-editor.tsx`, styling in `markdown-live.ts`); every construct above is styled as it is typed, and its markers hide on every line but the one with the caret: a bullet shows as •, `[ ]` / `[x]` as a checkbox that ticks the item in the text (the editor stays open and the change saves itself like typing), `:tada:` as the emoji, a rule as a line. Enter continues a list, task list or quote (no blank line between items), Backspace after an empty item's marker removes it, and GitHub's shortcuts format the selection: ⌘B bold, ⌘I italic, ⌘E code, ⌘U underline (`<ins>`), ⇧⌘X strikethrough, ⇧⌘8 bullet list, ⇧⌘7 numbered list, ⇧⌘L task list, ⇧⌘. quote; each one again takes it off. ⌘K stays the command palette (a URL pasted over selected text makes a link). Esc and ⌘↵ close the panel's editor as before; in quick add ⌘↵ submits the form and Esc closes it.

Rules: tasks never write to GitHub; a closed linked issue shows a badge but never auto-completes the task; tasks and issues always look distinct (checkbox vs status icon). A task can also link calendar meetings (§4.11, "Tasks for a meeting"); a meeting never completes or reschedules the task.

## 4.7 Local data safety

- **Automatic backup** daily and before every migration: JSON of all local-only data (tasks, projects, labels, sections, views, snoozes, watches, settings) in `~/Library/Application Support/Deska/backups/`. Kept: every backup of the last 14 days, then the newest of each week for 8 weeks. Optionally also copied to a **second folder** the user picks in Settings (iCloud Drive, a sync client's folder, an external drive), so one lost disk doesn't lose the backups too.
- **Export / Import** in Settings. Import merges by ID; never touches the GitHub cache.
- **Reset GitHub cache** (re-import, tasks kept) and **Reset everything** (asks twice).
- A DB that fails to open offers "Restore from latest backup". One that is only open in another process (§2.1) is not damaged: the dialog offers "Try again" and "Quit" and nothing else, and the server refuses to restore over it or move it aside.
- **Second folder** (Settings → Local data → Backups): chosen with the native folder dialog only, kept in `desktop-prefs.json` (`backupFolder`, not in the database, so not in a backup), refused when it is inside Deska's own data. Main hands it to the server (`backup-mirror` message). After every backup, and at each hourly check, the server copies the backups the folder lacks (atomic, 0600), then applies the retention there. The folder must already exist, so an unplugged drive is reported ("Is the drive connected?") rather than recreated on the startup disk, and a failure never blocks the local backup. Settings shows the last failed backup, the folder's state, and a warning when the newest backup is older than 3 days. "Stop copying" leaves the copies already there.
- Backups and exports NEVER contain the token.

**[D8]** Backups and exports are one JSON document, `{"kind":"deska-backup","v":1,"createdAt","schemaVersion","tables":{…}}`, with one array of rows per local table (settings, views, task projects/labels/sections/tasks/placements/links/label links/completions/reminders/comments, notifications, user prefs, snoozes, watches). Rows are read generically (`to_jsonb`), so a backup can be taken from the schema before a migration. Backups are `deska-backup-<UTC time>-<daily|migration|reset|manual>.json` (owner-only), written atomically, kept for 14 days and then one a week for 8 weeks (the newest backup is always kept; the second folder follows the same rule and only files with these names are ever deleted there); a daily check runs hourly while the app runs, "before every migration" means pending migrations on a database that already has data, and "Reset everything" takes a `reset` backup first. Import merges by primary key inside one transaction: an existing row (or one that collides with a unique index) is kept, rows whose parent is missing are skipped, strict-schema-invalid views are skipped, and a file from a newer schema or with an unknown table is refused. Every string is redacted, so a token pasted into a task becomes `[redacted]`. "Reset GitHub cache" empties the cache tables and the sync cursors (the PAT owner, the view seeding flag and the ETag generation stay) and starts a first import; settings (project and mapping) stay. "Reset everything" empties every table; the GitHub token stays until "Disconnect GitHub". A database that fails to open is noted by the server; before it opens the window the shell asks "Restore from latest backup" / "Start empty" / "Quit", and recovery moves the damaged folder to `db.damaged-<time>` (nothing is deleted), opens a fresh database and imports the newest readable backup. An import never changes "GitHub writes" or what the token was found to allow: both belong to the sign-in on this Mac (§3.4), so writes are off after a restore until they are turned on.

**[Fix B]** Import maps a project or label whose ID is new but whose name already exists (same owner, case-insensitive) onto the existing row and moves its sections, placements and label links with it, so their tasks are kept; the result reports per table the rows in the file, added, skipped and remapped. Files up to 100 MB are accepted; a larger one gets a distinct "too large" error. "Restore from latest backup" puts the original database folder back when the fresh one cannot be set up, and the failure is still reported ("could not open" and "migration failed" are worded apart). The second folder gets only the backups retention over its combined contents would keep, so two Macs sharing it do not delete and re-copy each other's. Backups are fsynced before they appear, stale `.tmp` files go after an hour, and an empty newest file does not count as a backup.

## 4.8 Writes (Phase C)

**Issue details.** The side panel and the full page are one continuous view: no tabs. Pinned on top: the issue number with its actions and **Jump to activity**, then the title. Pinned at the bottom: the one comment composer (at most `30dvh` tall; a long draft scrolls inside it). Between them one body scrolls: the fields card (with Close Issue and the sample or editing-off notice in it), Relationships, the AI suggestion, Ask, linked tasks, possible duplicates, sub-issues with their progress, the description, then Activity. What an issue is linked to comes before what it says **[the maintainer's request]**. A section that has nothing to show and nothing to add is left out; Tasks and Relationships keep their empty line, because it carries their add button.

*Fields.* One card, each field as its name over its value: a grid of Status, Priority, Type, Release, the mapped dimensions, Milestone and, last, Assignees, which take what is left of their row (a row of their own when one column is left) so the names, their pictures and Assign to Me fit **[the maintainer's request]**; then a last row with Labels across the card and Close Issue (or Reopen Issue) at its end, so more labels fill the row before they add a line **[the maintainer's request]**. Assign to Me is in the Assignees field, right after the names, while the viewer is not an assignee. Settings → Project and fields → "Fields in the issue panel" turns any field off except Status (`ui.state.hiddenIssueFields`, as `EditField` keys); a field that is off has no picker, so its shortcut does nothing. The card stays pinned under the title while the window is at least 720 px tall; in a shorter one it scrolls with the body, and a field's shortcut scrolls it back into view.

*Jump to activity* shows the number of comments and changes. It scrolls only the issue's body, to the Activity heading (under the pinned fields), and focuses the heading. It honors reduced motion and changes neither the filter, the draft, the URL nor the history.

*Activity filter.* A radio group "Filter activity" beside the heading: All (comments and changes together, oldest first), Comments, History. Arrow keys move the choice and the group is one Tab stop; it is not a tab list. Escape on the filter closes the side panel, as it does from anywhere that is not a text field. It narrows the loaded data and never fetches. The totals stay labeled as comments and changes. "No activity yet.", "No comments yet." and "No history yet." show only when the source they speak for was read; a source that failed shows its warning with the filters that include it, and what was read stays readable. The filter is remembered per issue and surface (panel or page) in memory, for the session and at most 200 issues, and forgotten when the project changes; it holds no issue text.

*Comments.* The composer stays mounted, keyed by issue, so a draft survives a jump or a filter change and never moves to another issue. A posted comment is scrolled to once; from History the filter moves to Comments so it can be seen. A failed post keeps the draft, the filter and the reading position, and a background refresh never moves the reader. The existing write gate applies throughout. Not built: restoring the reading position when an issue is opened again, and collapsing the description.

| Write | API | Milestone |
|---|---|---|
| Sprint, Status, Priority, dimensions | `updateProjectV2ItemFieldValue` / `clearProjectV2ItemFieldValue`; `addProjectV2ItemById` first if needed | W1 |
| Assignees, labels | REST add/remove, as deltas | W1 |
| Type, milestone | `updateIssueIssueType`; REST `PATCH` milestone | W1 |
| Close / reopen | REST `PATCH state, state_reason`; close also sets Status to the done option chosen in Settings | W2 |
| Create issue | REST `POST /issues`, link the parent if there is one, add to project, set fields — one outbox job | W3; parent in 1.6.2 |
| Title, description | REST `PATCH` title or body, one at a time | 1.6.2 |
| Relationships: parent, sub-issues, blocked by, blocking, relates to | `addSubIssue` (with `replaceParent`) / `removeSubIssue`; `addBlockedBy` / `removeBlockedBy`; `addRelatesTo` / `removeRelatesTo` | after D14 |
| Post a comment | REST `POST /issues/{n}/comments` — one outbox job | after D14 |

Every write: only after an intentional user action; optimistic UI; a stale-value check before writing ("Changed on GitHub by X → Keep theirs / Overwrite"); a success or failure toast; then the issue is re-read and GitHub's resulting state shown. Bulk edits over 50 issues confirm first. No delete anywhere.

**[W0]** The outbox is one durable queue in the server process (one process, one local user): a write is claimed by moving its row to `sending`, the GitHub call runs outside any transaction, a transient failure schedules a retry (2 s, 8 s, 30 s), a finished row writes an audit row, and edits to one issue and field run in order. A multi-step job records the step it finished (close = close the issue, then set Status), so a crash between the steps resumes at the second instead of closing again or reporting the user's own close as a conflict. A try cut off by a quit or crash counts as an attempt, so the retry looks at GitHub before it sends again (a create looks for the issue it may already have made). The write gate (§3.4) is read again for every row of a drain, not once per pass: if "GitHub writes" is switched off while rows wait, they stay pending instead of being sent, and a row only fails with "GitHub is not connected" when there is no token at all. A close is refused before its first step when no Done Status is set. A create that fails after GitHub made the issue reports that issue, and the form closes. The write client has an **operation allowlist** (the table above): a test fails when any other mutation or REST write is added, and nothing in it can delete.

**[Changed after D14, at the maintainer's request]** **Relationships.** The issue panel has one Relationships section, as in GitHub's issue sidebar. It lists, under small headings, the **Parent issue** (with GitHub's sub-issue progress), **Blocked by**, **Blocking** and **Relates to**, each issue with its state, title and number and a ✕ to unlink it; with none it says "None yet" beside its name, on one line. It is a bordered card, so it is not missed between the fields and the sections under it. One menu button, **Edit**, opens GitHub's four choices with their keys: "Add parent" / "Change or remove parent" (⌥⇧P), "Mark as blocked by" (B B), "Mark as blocking" (B X) and "Add relates to" (B R). A choice, or its keys while an issue's section is on screen, opens a search of the cached issues by title or `#number`; the parent search also offers "Remove parent". The sub-issues list has "Break Down…" and "New Sub-issue…" (below), "Add Existing" (an issue that is already there) and a remove button per child. An issue can't be linked to itself, a parent can't be one of its own descendants and a sub-issue can't be one of its ancestors (checked in the browser and again on the server, against the cache). Parent is a single value with the stale check (`base` = the cached parent); sub-issues, blocked by, blocking and relates to are `{ added, removed }` deltas of issue node IDs, with no stale check, and the write client reads GitHub's current list first so a retry sends only what's missing. Changing a parent replaces the old one in one step, as GitHub's "Change parent" does. Removing unlinks the two issues; neither is changed or deleted, and `removeSubIssue`, `removeBlockedBy` and `removeRelatesTo` are the only `remove*` mutations on the allowlist. After a write, the issue and the other issues whose cached parent changed are re-read. Blocked by, blocking and relates to are not synced: the panel reads them live on open (`GET /api/issues/[n]/relationships`, GraphQL `blockedBy`, `blocking`, `relatesTo`, up to 50 each); demo data and a missing token show none. Only issues in the synced repository can be linked; one linked from another repository shows as `owner/repo#n` and opens on GitHub but can't be removed in Deska.

**[1.6.2, at the maintainer's request]** **Title and description.** The pencil beside an issue's title turns it into a field (Enter saves, Escape cancels); the one at the description opens the task editor on the issue's markdown (Save or ⌘↵; Escape never drops the text). Both are single values with the stale check, compared as text: a description's `base` is the whole text the editor started from, so it is required, and line endings and outer blank lines don't count as a change (`lib/issue-text.ts`). When GitHub holds something else, the conflict dialog shows both texts whole, and nothing is overwritten until "Overwrite". A failed or refused save keeps the draft; a description's draft is kept per issue in memory, not across a relaunch. The title is at most 256 characters on one line, the description 65 536. The audit row keeps both texts.

**[1.6.2, at the maintainer's request]** **New sub-issues.** "New Sub-issue…" opens the New Issue form under the issue, and the form can take a parent itself ("Add Parent"). A sub-issue starts with its parent's dimensions and milestone and the usual Status; not its Release, priority, labels or assignees, which belong to one ticket (`subIssueDefaults`). The parent is linked right after GitHub made the issue, before the project fields; a retry reads the new issue's parent first, so the link is never sent twice.

**Break Down.** "Break Down…" on an issue opens a dialog of up to 30 tickets, one row each: a title and an optional description. Enter adds a row; a pasted list gives one ticket per line, without its bullets, numbers and checkboxes. Type, Milestone and the mapped fields are set once for all of them. With AI on, "Suggest Tickets" adds rows (§4.9); what the user wrote stays. "Create N Sub-issues" sends them one after another, in order, each as its own create job with its own idempotency key. The first failure stops the run: the tickets GitHub has are named and gone from the list, the failed one says why, and pressing Create again goes on from there without making any twice. Stop ends the run after the ticket being sent. Two tickets with the same title are refused. The plan is kept per issue in memory, so closing the dialog loses nothing until Deska quits.

**[Changed after D14, at the maintainer's request]** **Comments.** The issue panel shows the whole thread (every page of GitHub's comments, in GitHub's rendering) and, under it, a box to add a comment: plain Markdown text, sent with the Comment button or ⌘↵. A comment is one outbox job (`op` `comment`, `POST /api/issues/[n]/comments`) behind the §3.4 gate; with writes off the box is disabled with the reason and offers "Reply on GitHub". It only adds to the thread, so there is no stale check and no conflict; an empty comment is refused, and GitHub's limit of 65 536 characters applies. Comments on one issue are sent in the order they were written. A posted comment shows at once and the thread is then read again from GitHub (`?fresh=1`), which replaces it with GitHub's rendering. The text stays in the box until GitHub has the comment: a failure (a locked issue, a refused token) leaves it there with the reason in a toast, and a draft survives opening another issue (it is kept in memory only, not across a relaunch). A transient failure queues the comment (202): the box says so and watches the outbox until it is sent, or gives the text back when it fails. A try whose answer was lost looks on GitHub for a comment by the same user with the same text, posted since the job was queued, before sending again, so a retry never posts twice. Deska never edits or deletes a comment: `issues.createComment` is the only comment operation on the allowlist. The audit row keeps the comment's text.

**[Changed after D14, at the maintainer's request]** **History.** Between the comments, in the order things happened, the Activity list shows the issue's changes as GitHub records them: labels, assignees, milestone, title, issue type, close and reopen, the project it was added to and each Status move ("moved this from To do to In progress in Roadmap"), parent, sub-issue and blocking links, and the issues, pull requests and commits that mention it. Each is one line: who, what, when; labels one person adds in one go share a line. It is a read, never a write: one GraphQL `timelineItems` query per 100 changes (`lib/server/issue-events.ts`), with the viewer's token, alongside the comments and under the same one-minute cache. A link to an issue Deska has opens in Deska, anything else (a pull request, a commit, another repository) on GitHub. A history that cannot be read leaves the description and the comments in place with a one-line reason; a part the token cannot see (a project, a private repository's issue) is worded without its name; after 1 000 changes the list says the rest are on GitHub. The cached description (GitHub unreachable or not connected) has no history, and nothing of it is stored or sent to an AI feature.

**Frequent choices.** The label and assignee pickers (the issue panel, bulk "Add label" and "Assign", the create form) list the issue's current values first, then up to 3 choices the user adds most often, then the rest in the order GitHub returned them. A choice is promoted after 3 adds in the last 90 days; the most used comes first and a tie goes to the one used last. Only finished adds count (an edit's `added` values and a created issue's labels and assignees), never removals. Adds of one value less than 10 s apart are one use, so a bulk edit counts once. The counts are read from the local audit log (`GET /api/me/frequent`); nothing extra is stored and nothing is sent to GitHub. An open picker keeps the order it opened with.

**[Fix W-4/W-5]** A token change, a disconnect, writes turned off, or a project change fails every waiting edit with the reason ("The GitHub sign-in changed before this was sent…"); nothing queued is sent later, under another account or once writes are back on. With the GitHub CLI source, a token for a different account than the saved one turns "GitHub writes" off and resets write access; a re-read for the same account keeps it.

## 4.9 AI assist (Phase E)

**[Added after D14, at the maintainer's request]** Optional help from a language model with triage and tasks. **Off by default.** Nothing leaves the Mac for AI until the user picks a provider and it passes "Test connection".

**Providers** (Settings → AI, one active at a time):

| Provider | How Deska calls it | Credentials |
|---|---|---|
| Claude Code | The `claude` CLI from the login-shell PATH (§2.1), in print mode: prompt on stdin, `-p --output-format json --json-schema <schema> --system-prompt <prompt> --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --model <model>` and, when set, `--effort <level>`, working folder = an empty temp folder; the result is the output's `structured_output` | The user's own Claude login. Deska stores no Anthropic key |
| OpenAI-compatible | `POST <base URL>/chat/completions` with `response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}`; models listed from `GET <base URL>/models`, or typed | Optional API key (§2.3) |

- **Claude Code.** The Claude desktop app has no API Deska can call, so the CLI is required; Settings says so when it isn't found. "Test connection" checks the installed CLI's flags (`claude --help`) and refuses with a clear message if one Deska needs is missing. Model: `sonnet` (**[Default]**), `opus`, `haiku`, or typed. Effort: Default, `low`, `medium`, `high`, `xhigh` or `max`, passed as `--effort` only when set; Settings hides the picker when the installed CLI has no `--effort`. The child process gets a clean environment: no `GITHUB_TOKEN`, `GH_TOKEN` or `DESKA_*` variables. **[After 1.6.0, at the maintainer's request]** **Sign-in.** The CLI's own subscription sign-in lasts about a month and can't be renewed once it ends. Settings → AI reads `claude auth status --json` while Claude Code is the provider (only `loggedIn` and `loginExpiresAt`; the account's email and organization stay in that function) and says when the sign-in ends; within 7 days of the end it warns, and once signed out or ended it says so. Every notice names `claude auth login`. A model call that fails because the sign-in is missing or ended (including "Failed to authenticate") is reported as not signed in, with the same command. Deska never runs `claude auth login` itself.
- **OpenAI-compatible.** Covers hosted gateways and model servers on the user's own machine or network. `https` for any host; plain `http` only for loopback and private addresses (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `*.local`). Settings lists the endpoint's models from `GET /api/ai/models` when it opens (the saved model stays selected when the list is unavailable), and has no effort setting. **[Default]** If the endpoint rejects `json_schema`, retry once with `{type: "json_object"}` and the schema in the prompt, and remember that for this endpoint.
- **Both.** **[AI0]** Nothing runs until "Test connection" has passed for the current provider, model and base URL (stored in settings; changing any of them clears it). Test connection sends no user data. 120 s timeout (setting). **[Default]** One AI job at a time, since a local model server often serves one request at a time. No streaming in this version.

**Rules for every AI feature**
- **Suggest, never act.** Output is a suggestion with Accept / Edit / Dismiss. Accepting a GitHub change goes through §3.4 and §4.8 like a manual edit, so while writes are off Accept is disabled with the reason (summaries and reasons still help). Accepting a task change is a normal local edit with Undo. AI runs only when the user asks; nothing runs on a schedule.
- **Untrusted input.** Issue and task text is data. The model gets no tools, no files and no network from Deska. Prompts put content in delimited blocks marked as data. Output is only parsed as JSON against a schema and shown as text through the existing markdown sanitizer: never executed, no link other than `https://github.com/…` is clickable, and an answer loads no image or other media (an image keeps its alt text).
- **Closed choices.** When a suggestion names a value, the schema is built per request with enums of real IDs: Status, Priority and dimension options and iterations from the mapping (§4.1), repo labels, cached issue numbers, local task projects, sections and labels. A value that doesn't exist can't come back.
- **Validated.** Every result is checked with a zod schema. On failure, one retry with the error added to the prompt, then "The model returned invalid output" + Retry. Nothing partial becomes a suggestion.
- **Minimal, visible input.** Settings → AI lists, per feature, which fields are sent. Bodies and comments are trimmed (**[Default]** 12 000 characters per issue, newest comments first). Never sent: the token, the API key, backups, settings, tasks the feature doesn't need, and recordings (they go only to the transcription endpoint). Settings states where it goes: the Claude Code provider sends it to Anthropic under the user's Claude account; a local endpoint keeps it on that machine.
- **A cache, not data.** Results are stored in `ai_results` (feature, subject, input hash, provider, model, result JSON, duration, cost when the provider reports it, created, accepted/dismissed). The input hash covers the prompt version, the schema and the subject's `updated_at`; a changed hash shows "Outdated · Run again", and an outdated triage suggestion can't be accepted. Only the newest result for a subject is shown: a dismissed or accepted one is not replaced by the one before it. Not in backups or exports (§4.7). **[AI0]** `subject_kind` (`issue`, `list`, `task`, `day`) tells "Reset GitHub cache" which rows to clear. "Reset GitHub cache" clears the issue-based rows, "Reset everything" all of them.

**[Fix A-1]** Readiness is checked again when each job starts, not only when it is queued: a job fails as `off` or `not-verified` when AI was turned off or the provider, model or base URL changed since it was queued, and saving such a change aborts the running job. Nothing is sent after that change.
- **Jobs.** Background jobs in the server process that the UI polls, with Cancel. A batch shows its count and confirms above 20 items; it takes at most 200 issues (a longer queue sends its first 200 and says so), keeps running when its dialog is closed, and opening the dialog again shows it with its Cancel. A queued job checks the settings again when its turn comes: with AI turned off, or another provider, model or endpoint, it fails without sending anything, and changing those in Settings stops the jobs queued or running for the old ones.
- **Prompts** live in `lib/ai/prompts/`, versioned by content hash. Settings → AI has an optional "Extra instructions" text added to every prompt (team conventions, what labels mean).

**Features**

| Feature | Where | Input | Suggestion | Milestone |
|---|---|---|---|---|
| Issue triage | Issue panel, triage mode, "Suggest for this queue" | Issue, comments, labels, mapped fields, parent, up to 10 candidates from the existing Possible duplicates search | Summary (≤ 3 sentences); Status, Priority, first dimension, Sprint and labels, each with a one-line reason and a confidence; duplicate of (a candidate only); flags: needs info, probably fixed, stale | AI1 |
| Task assist | Quick add (in-app and global) and Inbox | The typed text, or the Inbox tasks; local projects, sections and labels; cached issues whose titles share words with the text | Title, due date/time, recurrence, priority, project, section, labels and linked issue, as chips to check before saving. "Tidy Inbox" proposes the same per task | AI2 |
| Plan my day | Today | Overdue tasks, tasks due within 7 days, Inbox; open issues assigned to `me` in the current sprint; snoozes | An ordered list for today with reasons, new dates for overdue tasks, issues worth turning into tasks | AI3 |
| Ask | Issue panel; any issue list ("Ask About This List", in a side panel beside the list it answers about, **[Design pass 2, DP6]**) | The issue as in triage, or the list's rows (≤ 200: number, title, state, mapped fields, labels) | A text answer with issue references, kept per subject. **Copy** puts its markdown on the clipboard; **Save to task** creates a local task (title = the question, description = the answer; the issue panel's task links its issue) with Undo, and the button then opens that task. **Save as checklist**, shown when the answer names issues, creates that task without a link plus one sub-task per named issue (≤ 50, in the answer's order, titled `#<number> <title>` and linked to the issue) in one batch create; one Undo removes them all | AI4 |
| Break Down | The Break Down dialog of an issue (§4.8) | The issue as in triage without the choices, its sub-issues (number, title, state, ≤ 100) and the user's note | At most 12 tickets (title, short description) as rows to edit, and at most 5 questions the issue leaves open; nothing is created until the user presses Create | 1.6.2 |
| Ramble | Tasks → "Ramble" | The recording, transcribed first; then the transcript and the task projects, sections and labels | One editable row per task — title, due date/time, priority, project, section, labels — then one batch create (≤ 12 tasks) | AI5 |

**Ramble (voice tasks).** Settings → AI has a transcription subsection, visible whether or not an AI provider is chosen. It offers two sources. **OpenAI-compatible:** base URL (defaults to the chat endpoint's), model (default `whisper-1`) and optional key; `POST <base>/audio/transcriptions` as an upload (≤ 25 MB). Claude Code has no audio input, so its users set this separately. **Local dictation app:** the app's local server URL (default `http://127.0.0.1:8787`), no key and no model name from Deska; `POST <base>/v1/transcribe` with the raw recording (≤ 25 MB), so the model already selected in that app transcribes it on this Mac, and "Check server" reads `GET <base>/v1/health`. Deska does not copy or load the model. Both never follow a redirect. Recordings are AAC/MP4 when the recorder supports it (WebM otherwise). The transcript is then parsed by the provider above with the same closed-choice and validated-output rules. The review dialog shows the transcript and one editable row per task before anything is created; Create writes all rows in one atomic batch with an idempotency key, so a retry never duplicates tasks. Electron asks for the microphone permission only when Ramble records and macOS declares `NSMicrophoneUsageDescription`; in a browser the normal permission prompt applies. Denial, AI off, no endpoint, a failed transcription and a failed create all keep the transcript and the rows.

**Plan My Day on a timeline.** **[Added in v1.6.1, at the maintainer's request]** Beside the plan's list is today's calendar grid (§4.11) with the meetings, the tasks that already have a time and, as dashed blocks, a time for each task of the plan that has none. The model gives the order; Deska finds the times on this Mac (`lib/calendar/day-plan.ts`): the first free quarter hours from now, inside working hours, around meetings (not declined or all-day ones) and planned tasks, for the task's own length or 30 minutes. **No calendar data is sent to the model.** A time the model itself suggests for an overdue task is kept to the minute when it is ahead, inside working hours and free, and no other task of the plan is put there. A task due on a later day gets no time, since taking one would move its deadline. Clicking a block, "Plan at 10:00" on its row or "Plan All 3 Tasks" is the ordinary planning edit of §4.11 with one Undo, and the block turns solid; a block can also be dragged to another time. Without calendars connected the grid has tasks only and says so; tasks that no longer fit before the end of the working day are counted under it.

The quick-add parser stays the default: AI task assist is an explicit action (✨ button, **[Default]** `⌘↵` unless taken), and Enter alone saves exactly as before.

## 4.10 Home

**[Added after v1.4.1, at the maintainer's request]** The decision record, with the prototype differences, is [`HOME-SPEC.md`](HOME-SPEC.md).

A page that answers "what needs me right now?" across personal tasks and GitHub work. Home summarises: every number and row leads to the page that owns it, and a number on Home equals what that page shows. It reads only what the client already has (the issue payload, tasks, watches, triage snoozes): no new GitHub call, no new synced data. The only change it makes is completing a local task (with Undo); it opens the existing dialogs (quick add, create issue, Plan my day). No AI runs on its own.

**Start page.** `/` opens Home (`/home`), tasks-only mode included. **[Default H-A]** Settings → General → "Start page" offers Home, My issues and Today (`user_prefs.start_page`; null means Home; My issues is not offered in tasks-only mode and falls back to Home there). A new tab opens the start page. `G H` and the palette's "Go to Home" open Home.

**Sidebar.** From the top: Home, then Triage, My issues and Watching (hidden in tasks-only mode); a **Tasks** group (Inbox, All Tasks, Today, Upcoming, Completed and the saved task views, then the Projects and Labels sub-sections); a **GitHub** group (All issues, Backlog, Releases, Current, Epics, Insights, then the Views sub-section with its own "+", then the first mapped dimension under its own name), hidden in tasks-only mode. The groups are fixed in that order **[Default H-D]**. The section IDs and the stored layout (`user_prefs.sidebar`) are unchanged: a fixed map puts `tasks`, `projects`, `labels` in Tasks and `workspace`, `views`, `teams` in GitHub; `tasks` and `workspace` lead their group with no sub-heading; the other sections keep their stored relative order inside their group, and a stored order that put a GitHub section before a Tasks one reads as Tasks first. Any section can be hidden; a group's heading shows while one of its sections does. Customize sidebar shows the two groups as two lists and moves a sub-section inside its group only.

**Workspace navigation.** All Tasks follows Inbox in the default order (§4.6). The active destination uses the accent tint and an edge marker in the sidebar and rail. A leading emoji in a project name can serve as its icon alongside its colour.

**Header.** A greeting, then one summary line; the row of tiles this section first had is gone **[Design pass 2, DP1; D-08]**, because the tiles said again what the panels under them say. Actions: Plan My Day (hidden while AI is off or untested) and Customize Home. Create Issue and Add Task were here until **[Design pass 2, DP6; D-11]**: they are the window's New button now (§4.12).

- **Greeting.** "Good morning, Alice" (afternoon, evening) in the viewer's time zone, as the page's `<h1>`. The first name is the first word of the GitHub profile's name (`/api/connection`). Without one (tasks-only mode, a profile with no name) there is no greeting and the header's "Home" is the `<h1>`: a page has exactly one.
- **Summary line.** The date above a wrapping line of facts, each shown once. The date takes the greeting's type size when there's no name. A decorative landscape follows light and dark appearance and disappears below 760 px of available Home content width. Each count has a glyph and is a link to the page that owns the number, reachable with Tab. A count of zero is left out, not shown as a "0"; when nothing is due, overdue or waiting for triage the line reads "Nothing due today". Only "overdue" is coloured (the critical colour, with a clock glyph).
- **A finished day.** **[Added in v1.6.1, at the maintainer's request]** When nothing is left on the Today page and at least one task was completed today, the line starts with "4 tasks finished today" in place of "Nothing due today". It opens Completed, whose Today group has the same count, and the first two titles are under it. The landscape turns to evening: a low sun, first stars and a lit window by the lake, in light and dark. No streak, score or confetti. It turns slowly only when the last task is ticked with the pointer while Home is open; when the last task is moved to another day, from the keyboard, on opening Home later and on Undo it switches at once. The completions are read only when Today is clear.

| Part | Reads | Number | Opens | Shown when |
|---|---|---|---|---|
| due | "N due today" | open tasks due today | Today | N > 0 |
| overdue | "N overdue" | open tasks due before today | Today | N > 0 |
| triage | "N to triage" | the Needs triage queue | Triage | N > 0, not tasks-only |
| sprint | "\<Sprint\>: X of Y done, N days left" | the sprint page's own numbers ("\<Sprint\>: N days left" when it counts no issue) | the sprint page | a Sprint field is mapped and a sprint is in progress |

Due today and overdue are the two halves of the Today page's set, so together they equal the sidebar's Today count and the Dock badge (`dueCount`). My open issues and Watching are not on the line: the sidebar shows both counts, and the What changed panel lists what Watching would count. Meetings are counted in their own panel, not here.

**Panels.** A 12-column grid from 900 px, one column below; at 390 px nothing scrolls sideways. Each panel is a third, a half, two-thirds or full width; the defaults pack into the old two columns (My work, Current sprint and Epics two-thirds; Needs attention and What changed a third).

- **My work.** Tabs with counts, up to 8 rows each, then "View all N" to the owning page. *Today*: open tasks due today or earlier (the Today page's set), overdue first, then by time, then priority **[Default H-C: tasks only; a linked task shows its issue's number and Status]**. *This sprint*: open issues assigned to me in the current sprint, in the project's Status order, then Priority; "View all" opens the sprint page filtered to me and open. *Upcoming*: open tasks due tomorrow through the next 7 days. Completing a task uses the task store's normal path with the Undo toast; the summary line and the sidebar follow at once. A task row and an issue row are the list row used everywhere else, with a 13 px title: a task looks the same on Home and on Today. The last tab chosen is remembered per install (`localStorage`), read before the first paint so Today does not flash first, and ←/→/Home/End move between the tabs (one tab in the tab order). "This sprint" needs a sprint in progress.
- **Current sprint.** Title and dates; Done X / Y, % and the days left (said here and on the summary line, not a third time in the panel's header); one bar on a neutral track that fills with what is done and nothing else (so a sprint with nothing done has an empty bar, §4.12), with a legend of the counted issues per Status option, each with its status glyph, not-planned issues left out as in §4.5; "+N added since start"; **At risk**, up to 5 rows from the existing release risk rules (open top-Priority issues with nobody assigned, issues added after the start), each naming its rule. Without a sprint in progress: "No sprint in progress", the next sprint's start date when there is one, and a link to Releases. Without a mapped Sprint field the panel is hidden.
- **Epics in this sprint.** Open current-sprint issues that have sub-issues, with GitHub's progress (§4.4), lowest first, up to 5; "— progress not loaded" as everywhere else.
- **Needs attention.** Up to 6 rows, each saying why: the newest 3 issues of the Needs triage queue, then my open issues not updated for 14 days **[Default H-E]**. "Blocked by" is not listed: it is read live, not synced (§4.8).
- **What changed.** The unseen watched changes, newest first, up to 5, worded as on the Watching page; "Mark all seen" calls the existing seen route.

**Default team scope.** The summary line's sprint part, the sprint and epics panels and the This sprint tab follow the viewer's default dimension value **[Default H-B]**, like the sprint page: the scope chip shows on the sprint panel and turns it off, and filtered numbers say so ("Platform · 12 / 30"). The triage numbers follow it exactly as the Triage page does.

**Customize Home.** The header's Customize Home button (and the palette's "Customize Home", which reaches it from any page by opening `/home?customize=1`) turns Home into edit mode. Each panel gets a bar above it: drag it by the handle or use the up/down buttons to move it, a width menu (narrow · 1/3, half · 1/2, wide · 2/3, full), and Hide. Hidden panels wait in a strip below the grid with a Show button that puts them back in their stored slot; Reset restores the default order, widths and visibility, and Done leaves edit mode. Changes apply at once and are stored in `user_prefs.home` as `{ order, hidden, sizes }`, validated like `sidebar`; `sizes` is optional, so a layout saved before widths existed keeps the defaults. The greeting and the summary line are not configurable.

**Tasks-only mode.** Home shows the summary line with its task parts (due today, overdue), My work with Today and Upcoming, and the Calendar panel; nothing from GitHub.

**[Cleanup]** The first load draws the frame the app is about to show — sidebar, header and skeleton rows — instead of a splash, so a reload reads as instant; the error and disconnected states then appear in the content panel. Lists load as skeleton rows (`data-list-state="loading"` still marks them), each as tall as a real row and shown only after 200 ms, so a load that is quick shows none **[Design pass 2, DP5]**, and empty and failed states share one compact hint with an icon, one line and at most one action. On Home an empty panel is one line: a glyph, why it is empty, and one action with its shortcut when it has one ("Add Task `Q`", "Watch an Issue"), and no action at all when the panel's header already carries the same link. No number on Home counts up: it shows the value **[Design pass 2, DP1]**.

All selection logic is one pure module (`lib/client/home.ts`); the page only renders it. It reuses `dueCount`, `sprintStats`, `sprintTiming`, `releaseRisk`, `releasesOn`, `withDefaultScope`, the triage queue definitions (`lib/client/triage-queues.ts`) and the watchlist store.

## 4.11 Calendar

**[Added after v1.4.3, at the maintainer's request]** The decision record is [`CALENDAR-SPEC.md`](CALENDAR-SPEC.md). C1 (read-only meetings on Home) is built, and so is the Home half of C2 (planning on the Home panel, below); the rest of C2 (the `/planner` page, the week view, quick-add durations), C3 (opt-in generic busy blocks) and C4 (AI meetings) are not.

**Where the meetings come from.** The calendars already in macOS Calendar, through EventKit: Google, iCloud, Exchange/Microsoft 365 and CalDAV accounts all arrive as Calendar.app already has them. There is **no OAuth flow, no client ID and no network call** of Deska's own (`§1.3` stays true). A small native helper, `deska-calendar` (a Swift package in `desktop/calendar/`), is built universal into `Deska.app/Contents/Resources/`; main spawns it once and talks one JSON object per line. The helper's whole interface is `status`, `requestAccess`, `calendars`, `events { from, to, calendarIds }` (window ≤ 42 days) and `event { eventId }` (one event by ID, for a linked meeting), plus a pushed `changed` when Calendar.app or a sync reports a change. It reads **no attendee names or emails** (a count only) and returns **no notes**: it searches an event's notes only for the first link on the meeting allowlist, which becomes Join when the URL and location have none; titles, times, location and URL are held in memory and never written to the database, a log, a backup, an export or an AI input (C-F), except the title and times of a meeting a task links (below). C3 will add the only two write commands, and only for Deska's own generic blocks.

**Permission.** Settings → Calendar reads the Calendars permission. "Connect calendars" is the only click that shows the macOS prompt (`requestFullAccessToEvents`); reading is never turned on silently. `denied` / `restricted` shows "Deska can't read your calendars" with a link to System Settings → Privacy & Security → Calendars, and hides nothing else. Because the app is signed ad hoc, macOS may ask again after an update (accepted, CALENDAR-SPEC §2.4); Settings says so. Missing helper (a dev checkout without the Swift build) reads as `unavailable` and shows the desktop-only line.

**Settings → Calendar.** The calendars grouped by account, each with its colour and a checkbox; first connect turns on every calendar except subscribed holiday and birthday ones. "Hide declined events" (on), "Week starts on" (Monday) and "Working hours" (08:00–18:00). "Disconnect" stops reading and forgets the chosen calendars; it does not change macOS permissions. Stored as `calendar.prefs` in `app_settings` (never a migration); backups and exports carry it. Calendar IDs belong to one Mac, so IDs the current Mac does not know are dropped when prefs are read (and after an import). Tasks-only mode has the same Settings section.

**Home panel.** A `calendar` panel in `HOME_PANELS`, so Customize Home can hide and move it; by default it is first in the narrow column. Header: "Today", "Tomorrow" or the weekday, and the date, with arrows that step a day at a time from today to 14 days ahead (never into the past) and a "Today" button that jumps back; one read covers the whole range. A line under it says "Next: \<title\> in N min" when a timed meeting starts within two hours, "Now: \<title\> · until HH:mm" while one runs, "Free until HH:mm" for a later one, or "No more meetings today". The body is today as a compact grid from the working-hours start (grown to fit anything earlier or later) to the end, with hour lines and a now-line; overlapping meetings sit side by side; all-day events sit in a band above the grid. Clicking an event opens a read-only popover: title, time (and the event's own zone when it differs), calendar, location, attendee count, **Join** when the event has an allowlisted meeting link, and **Open in Calendar**. Nothing is editable. Not connected: one line, "See your meetings here", and "Connect calendars". The meetings of the day are counted here only: Home's summary line does not repeat them **[Design pass 2, DP1]**.

**Join allowlist.** Join opens only `https` links, matched exactly in main: `meet.google.com`, `teams.microsoft.com`, `teams.live.com`, and `zoom.us` / `webex.com` including their subdomains (no credentials, no other port). The link is the event's own URL when it is on the list, else the first allowlisted link in its location. Any other URL stays plain text. Main's copy and the page's copy are kept equal by a test.

**Refresh and time.** The panel reads on page load, on window focus, every 5 minutes, and on the helper's `changed`; a failed read keeps the last result, marked "Couldn't refresh · showing the last read" (an error is never an empty day, §3.3). Events are drawn in the viewer's zone (`user_prefs.tz`); an event created in another zone names that zone in the popover; all-day events are dates and are never shifted; positions are wall-clock, so a spring-forward day skips 02:00 and a fall-back day draws it once. Events crossing midnight are clipped to each day. Declined events are left out server-side when "Hide declined" is on.

**Server routes.** `GET /api/calendar/events?from&to` (ISO instants, ≤ 42 days) returns `{ status, connected, calendars, events, readAt, prefs }`, with the calendar's title and colour on each event and the checked `joinUrl`. `GET /api/calendar` returns the permission, the calendars and the saved prefs; `PATCH /api/calendar` saves a validated patch. Main answers the server's reads over the existing IPC channel; **no event data crosses the preload bridge**. Tests and dev never run the helper: `DESKA_CALENDAR_FIXTURE=<file>` answers with fictional JSON in an unpackaged build only (e2e answers the route in the browser instead). The release build puts the helper in `extraResources` and declares `NSCalendarsFullAccessUsageDescription`; the entitlements file has `com.apple.security.personal-information.calendars`.

**Planning on the Home panel (C2, Home half).** **[Added after v1.5.1, at the maintainer's request]** A task can be dragged onto the panel's grid from any task list (My work on Home, Today, Upcoming, a project). Nothing is written to a calendar (C-C): the drop is one ordinary task edit, with the Undo toast, and reminders, counts and the Dock badge follow as for any edit.

| Gesture | Result |
|---|---|
| Drop a task on the grid | `due_date` = the shown day, `due_time` = the quarter hour under the pointer, `due_tz` = the viewer's zone; the length is kept. So a Today task dropped on Thursday leaves Today |
| Drag a task block to another slot | Moves it, keeps its length |
| Drag a block's bottom edge | Changes `duration_min` in 15-minute steps (15 minutes to 12 hours, never past midnight) |
| Drop on the band above the grid | Sets the date and clears the time (and with it the length) |
| Drop over a meeting | On the meeting itself: links the task to it (C5, §4.11 / CALENDAR-SPEC §7a). While a task is dragged, each meeting narrows to 70 % of its column; a drop on the strip beside it plans the task there, beside the meeting |

Tasks have a nullable **`duration_min`** (5–720, migration 0011): a timed task without one is drawn as 30 minutes and keeps `null` until it is resized; a task with no time has no length (the service clears it). Timed tasks are drawn as tasks (checkbox, priority colour), completed ones dimmed; a click opens the task. On a later day the tasks due that day with no time are listed in the band, to be dragged onto the grid. A focused block moves with ⌥↑/⌥↓ (15 minutes) and ⌥←/⌥→ (a day, within the range; the panel follows it), and ⌥⇧↓/⌥⇧↑ change its length; the toast announces each move. A due date and time are drawn as written, as every task list shows them. The grid only shows the working hours (grown to fit what is on it), so a slot outside them is reached with the keyboard or the task's own time field. `lib/calendar/drop.ts` holds the slot, resize and keyboard rules and `lib/calendar/layout.ts` places tasks in the same columns as meetings; both are pure.

**Tasks for a meeting (C5).** **[Added after v1.5.2, at the maintainer's request; decisions in CALENDAR-SPEC §7a]** A task links any number of meetings, one occurrence each (a repeating meeting's occurrence is its event ID plus its original date; a single meeting is its ID, so a move keeps the link). The link keeps a copy of the meeting's title, start, end, all-day flag and calendar ID (`task_meetings`, migration 0012, in backups and exports), so a chip reads "Weekly sync · Thu 10:00" with the calendar out of reach. Ways to link: "Link meeting" in the task panel and in compose (today and the next 14 days, meetings not over yet), `@` in the compose line (the picked meeting becomes a chip and the word goes), "Add task" in a meeting's popover on Home (quick add opens with the due date and time set to the meeting's start in the viewer's time zone, the date alone for an all-day meeting; both can be changed or cleared before saving), and dropping a task on a meeting in the Home panel (links it, keeps the task's date and time; Undo in the toast). Linking a meeting to an existing task, and a meeting that moves later, never change the task's due date. A linked meeting shows as a chip on the task row and a row in the task panel (unlink there); either opens the meeting's popover (Join and Open in Calendar when Deska can read it, else the copy). Over: greyed, "ended". On Home, a meeting's block shows its open-task count (a check when all are done) and its popover lists its tasks with checkboxes. Every read of `GET /api/calendar/events` refreshes the copies of linked meetings it finds (without changing the task's `updated_at`) and answers `meetingsChanged`, so Home reloads its tasks; a linked meeting whose time the read covered but which is not there is looked up with the helper's `event`: gone → the same meeting read under a new ID (exact title and times) takes the link, else "Removed from calendar" (the link stays until unlinked), a single meeting moved out of the window → followed, one made repeating → linked as that occurrence, anything the helper cannot tell → left, and the helper is not asked again in that read. An all-day meeting's date is read in the viewer's time zone, as the panel reads it. A linked meeting found on a calendar the user left out of Deska has only its calendar ID stored. A task links at most 20 meetings; the pickers stop offering more. Completing an occurrence of a repeating task moves its links to occurrences of repeating meetings on by the same number of days, when the series has an occurrence then (CALENDAR-SPEC C5-L); undo moves them back. Plan my day and Tidy Inbox name a task's linked meetings by title and time.

**Lengths in quick add.** **[1.6.2, at the maintainer's request]** Quick add reads "for 45m", "for 1h30", "for 1.5h", "for 1 hour 30 minutes" and "for half an hour" (5 minutes to 12 hours) as the task's length and shows it as a chip ("45 min"). Only a task with a time has a length, so the words stay in the title until the task has one, typed or picked, and come back when the time is cleared.

**Still not built:** a Planner link (there is no `/planner` yet), the week view and a Duration picker in the task panel (rest of C2), any calendar write (C3, maintainer's go) or any AI input (C4).

---

## 4.12 A Mac app, not a website in a window (design pass 2)

**[Added after v1.5.5, at the maintainer's request]** How Deska looks, moves and behaves as a macOS app. It adds no product feature. `docs/DESIGN-PASS-2.md` is the plan and its decisions (D-01 to D-14); each milestone moves what it built into this section (Phase H in Part 5).

**What you see is true (DP0).**
- **Focus ring.** One ring everywhere: `2px solid var(--focus)`, offset 1 px. `--focus` is a solid colour with no alpha, 3:1 or better against the page, a card, a popover and the sunken sidebar, in light and in dark, in every colour theme (`tests/client/colors.test.ts`).
- **Font.** The system font (`-apple-system, BlinkMacSystemFont, system-ui`). No named font that is not shipped, and no global letter-spacing: the system font carries its own tracking.
- **Sprint bar.** A neutral track that only Done fills, in `--ok`. The other Statuses are in the legend, each with its status glyph, so colour is never the only signal. `--ok` is for done and success only; an action is `--brand`.
- **Group headers.** A list group and a board column show an option's name without its emoji ("To do", not "📋 To do"), as Home and the sidebar do (`plainName`).
- **Copying a link.** Deska never copies its own window's address: that is `127.0.0.1` on a port that changes at every launch. On an issue (the panel or its page), ⌘K's "Copy link to #N" and the panel's link button copy the GitHub address. Other pages have no copy action until `deska://` links exist (DP7).
- **Toasts.** A toast's time runs only while it can be read: it stops while the pointer or focus is on it, and while Deska is hidden, minimised or behind another app, and goes on with the time that was left (`lib/client/toast-clock.ts`). The Undo of a completed task does not expire behind another window.
- **Insights tooltip.** The chart's tooltip is placed before its first paint (centred over its week, kept inside the chart) and only fades in.
- **Colour themes.** Two themes were renamed to neutral names (§0.2): Amber and Royal. A theme stored under its old id loads the renamed theme (`storedColorTheme`).

**Accessibility › Display (DP0).** `app/styles/accessibility.css`, for every colour theme at once.
- **Increase Contrast** (`prefers-contrast: more`): each border steps up to the next-darker border token, secondary text is 7:1 or better on every surface, the focus ring is 3 px.
- **Reduce Transparency** (`prefers-reduced-transparency: reduce`): every material is its solid token. A surface that may be see-through in the desktop app takes its background from a `--material-*` token, never from an alpha of its own.

**The desktop app (DP0).**
- **Menu bar.** The View menu is built by hand (`desktop/menu.ts`). A packaged build has no Reload, Force Reload or Toggle Developer Tools: a reload would throw away an unsaved draft without asking. Development builds keep them.
- **Right-click on text** (`desktop/context-menu.ts`). In a field: the spelling suggestions and Learn Spelling for a misspelled word, Look Up "…" when text is selected, then Cut, Copy, Paste and Select All. On selected text that is not editable: Copy and Look Up. Anywhere else there is no menu yet (rows get theirs in DP3).
- **The window remembers its place** (`desktop/window-state.ts`, `window-state.json` beside the desktop prefs): size, position, maximised and full screen, saved half a second after the window stops moving and when it closes. On launch a saved place is used when a display still shows it, cut down to that display when it is now too large for it; a display that is gone, or no saved place, gives 1280×840 centred on the primary display.

**Home says each fact once (DP1).** §4.10 has the detail: the tile row became one summary line of links under a greeting, an empty panel is one line, task and issue rows are the 13 px list row, "days left" is said twice instead of three times, and no number counts up.

**The worst-case dataset (DP1).** `stressSnapshot` (`lib/demo/generate.ts`), selected with `DESKA_DEMO_SEED=stress` (or `DEMO_DATASET=stress` without a database): 1,200 fictional issues with a title of every length from 1 to 240 characters, every tenth right-to-left; issues with 0, 1 and 12 labels; a status, a sprint, a team, a label and a person with no issue and one of each with exactly one; a parent with one sub-issue; a current sprint with nothing done; three people whose avatars show the same initials, all three on some issues. Every later milestone is looked at on it as well as on the demo data.

**The window (DP2).** macOS only for the frame; the rest is the same everywhere.
- **Title bar.** The Mac window has a hidden title bar with the traffic lights inside the sidebar (`desktop/window-chrome.ts`). The sidebar runs to the top of the window, with 52 px of room for them; the content fills the rest and has no bordered card around it. The top 52 px (the sidebar's top and the tab strip) drags the window; the controls in it do not. Right after the traffic lights come the bell, Back and Forward: over the sidebar's top row while it is full, at the start of the tab strip without it. With the rail the top row is one title bar across the window (the rail's top has the strip's surface and line, and the content's edge starts below it), because the rail is only just as wide as the traffic lights. The app's own server puts `data-desktop="mac"` on `<html>`, so the frame is right from the first paint (`app/styles/window.css`). In a browser, and off macOS, the frame is as before.
- **Sidebar material.** The window has the system's sidebar material behind the page, and the sidebar is see-through over it (`--material-sidebar`). Under Reduce Transparency it is solid. The window's material follows the appearance chosen in Deska: main keeps the choice in `appearance.json` and applies it before the window is created, so the window never opens in the wrong colour.
- **Hide on close.** ⌘W with one tab left, and the red button, hide the window; they do not destroy it. Window › Deska (⌘0), a Dock click and a second launch show it again, with its tabs, scroll position and open panels as they were. ⌘Q quits.
- **Inactive window.** While Deska is not the key window `<html>` has `data-window-active="false"`: selected and open rows turn grey (`--selection-inactive`), the focused row's bar turns grey, and the sidebar's icons go neutral. The desktop app reads this from the window's own focus; a browser tab from its own.
- **Show or hide the sidebar** with View › Hide Sidebar (⌃⌘S). The choice is remembered across launches (DP4).
- **The sidebar's width and its rail** (after design pass 2, at the maintainer's request; `lib/client/sidebar-size.ts`, `components/app/sidebar-edge.tsx`). The sidebar has three states: full, a rail of icons, hidden.
  - **Width.** The sidebar's right edge is dragged between 184 and 420 px; 232 px is the standard. A double-click on the edge puts the standard back. The edge is a focusable separator ("Resize sidebar"): the arrow keys move it 16 px, Home and End go to the limits, Enter is the standard. In the Mac window the edge starts below the title bar, which drags the window.
  - **The rail.** Dragged narrower than 130 px (halfway between the rail and the least width) the sidebar becomes a rail 76 px wide, which is the room the Mac window's traffic lights need. Dragged out again it is full at the width it had before. The header's button, View › Collapse Sidebar to Icons / Expand Sidebar (⌥⌘S) and the palette do the same; on the edge the left arrow at the least width makes the rail and the right arrow opens it.
  - **What the rail shows.** Favorites, whatever they are, and every page and saved view that has an icon, in the sections' order with a line between the groups. A row is its icon; its name and count are its tooltip and stay its accessible name. Projects, labels and the dimension's options are a coloured dot each, which says nothing without its name, so they are shown only when they are favorites or the sidebar is full. The rail has no headings, no stars, no hints and no empty groups; the sync line is its dot and Settings its icon.
  - **Hidden is the third state.** Hide Sidebar hides the rail as it hides the full sidebar. Collapse Sidebar to Icons on a hidden sidebar shows it as the rail.
  - A narrow screen's drawer is always the full sidebar and has no edge.

**The menu bar (DP2).** Built by hand in `desktop/menu.ts`; `desktop/menu-state.ts` is the list of commands and shortcuts, shared with the page.
- **Every command is in a menu**: Deska, File, Edit, View, Go, Issue, Task, Window, Help. The exceptions are about the thing under the pointer and are in its right-click menu (DP3): a sidebar item's four, a project's two, a board card's Move to Column…, and a task's Copy, which is Edit › Copy here. An item that does not apply is greyed, never hidden. Names are in Title Case, with an ellipsis on an item that opens a dialog.
- **The menu follows the page.** The page tells main what applies (`MenuState`: tasks-only mode, the write gate, whether an issue or a task is in reach, the tab count, the sidebar, the appearance, the names of Undo and Redo, the Priority and Status options, the task projects) over one bridge channel, whenever focus or selection changes. Main checks every field and cuts every name to one short line; no issue title and no task text is sent.
- **What the Issue menu acts on**, most deliberate choice first: the ticked rows; else the open issue (side panel or issue page); else the list's focused row. With rows ticked, Assign…, Set Priority, Set Status and Move to Sprint… go through the bulk bar (§4.8), and Open, Close Issue… and Suggest Labels and Priority are greyed. Close Issue… and Reopen Issue… ask first.
- **The Task menu** acts on the focused task row, else the task open in the panel. Schedule ▸ Next Week is the coming Monday; Pick Date… opens the task with its date field.
- **Write items follow the write gate (§3.4).** With writes off, New Issue…, Assign…, Set Priority, Set Status, Move to Sprint… and Close Issue… are greyed.
- **Who answers a shortcut.** ⌘N (New Task), ⇧⌘N (New Issue…), ⌘, (Settings…) and ⌘0 are the menu bar's, so they work with the window hidden. Every other shortcut in the menus is shown there and answered by the page (⌘T, ⌘W, ⇧⌘T, ⌘Z, ⇧⌘Z, ⌘F, ⌘K, ⌃⌘S, ⌘↩, ⇧⌘O, ⇧⌘A, ⇧⌘M, ⌥⌘C, ⇧⌘C, ⇧⌘W, ⇧⌘I, ⌘⌫), because a menu that registered ⌘↩ or ⌘⌫ would take them from the field being typed in. Single keys (↩, A, ?) are shown and never registered. ⌘↩ completes a task when one is focused or open, and otherwise opens the issue in a new tab. ⌘Z, ⌘↩ and ⌘⌫ are the text field's own while one is being typed in. Go items have no shortcut: the G sequences stay and are in Help › Keyboard Shortcuts.
- **Commands are one list.** A menu item, a shortcut and a `deska:command` window event all run the same code (`components/app/commands.tsx`); the right-click menus (DP3) use it too.
- **Not in the menus yet:** Check for Updates… (DP8) and View › Density (Deska has one density).

**Named undo (DP2).** Every action that offers Undo in a toast is also on the window's undo stack (`lib/client/undo-stack.ts`): the last 20, each with a name.
- Edit › Undo says what it will undo ("Undo Complete Task") and works after the toast is gone. ⌘Z does the same outside a text field. The toast's Undo and the menu's are one action: used once, it is gone from both, and a toast still showing goes away.
- Edit › Redo does again what was undone where that is a plain local write (completing a one-off task, a new date, a move). A new action clears Redo.
- The stack is the window's: it is empty after a relaunch. A write to GitHub is undoable only as before (§4.8).
- **Deleting a task asks nothing.** The confirmation dialog is gone; the toast and Edit › Undo bring the task back with its links and labels.

**Right-click menus (DP3).** `desktop/row-menus.ts` builds each menu as plain data; every item names a command from the menu bar's list (`desktop/menu-state.ts`), so the two cannot disagree. The desktop app shows it as a native menu at the pointer (`contextMenu.show` on the bridge; main checks every item, keeps at most 40 and one level of submenu); a browser shows the same items in the page (`components/app/context-menu.tsx`).
- **An issue**, wherever one is shown (a list or table row, a board card, a Home row, a sub-issue, an issue linked to a task): Open in New Tab · Open on GitHub · ― · Add to Tasks · Assign… · Priority ▸ · Move to Sprint… · ― · Copy Link · Watch (Stop Watching when it is watched). A board card that can change column also has Move to Column…, the menu the card had before.
- **A task row:** Complete (Mark as Not Done) · Edit · Schedule ▸ (Today, Tomorrow, Next Week, Pick Date…) · Move to Project ▸ (the task's project is ticked) · ― · Copy · ― · Delete.
- **A sidebar page:** Open in New Tab · ― · Add to Favorites or Remove from Favorites · Hide from Sidebar · ― · Customize Sidebar…. **A sidebar project:** Rename… · Add Section · ― · Hide from Sidebar. A tab keeps the menu it had.
- **The selection.** A right-click on a ticked row is for every ticked row, and the labels say so ("Open in New Tabs", "Copy Links"); writes then go through the bulk bar (§4.8). A right-click on any other row unticks the rest and makes that row the focused one, as Finder does. The menu acts on the row it was opened for, wherever the pointer goes next.
- **Greyed, never hidden.** Assign…, Priority, Move to Sprint… and Move to Column… are greyed while writes are off (§3.4); Move to Sprint… also without a Sprint field. The shortcut of an item is shown beside it and is never registered by the menu.
- **Text keeps its own menu:** a field being typed in, and a text selection under the pointer, get the text menu of DP0.
- **Hide from Sidebar** hides one page or project (`hiddenItems` in the stored sidebar layout; no migration). The toast offers Undo, ⌘K still opens the page, and Customize Sidebar lists "Hidden pages", each with Show. Reset shows them all.

**Copy and drag (DP3).** `lib/client/row-clipboard.ts`.
- **⌘C on a row** (the focused or open issue, the ticked rows, the focused or open task), Edit › Copy and the task menu's Copy put three formats on the pasteboard: plain text (`#412 Export fails on large files`), the GitHub address (`text/uri-list`), and HTML (a link with the same text). Several rows give one line each. A task has no address until DP7: its title as text and as HTML. With text selected, or in a text field, ⌘C copies the text as always.
- **Dragging a row out** of a list or a table carries the same three formats, so the drop is a line of text, a link or the GitHub address, never the window's own address. A ticked row drags every ticked row. Board cards drag between columns only.
- **Dropping text or an address on Inbox** (the page or the sidebar item) opens Quick Add with it as the task's text, on one line, at most 500 characters. Nothing is created until it is confirmed. An issue row dropped there opens Quick Add with its line.

**Deska on the desktop (DP4).** Capture and check without bringing Deska forward.
- **Quick Add is a panel.** On macOS the Quick Add window is a panel (`desktop/quick-add-panel.ts`): it takes the keyboard without making Deska the front app, floats over a full-screen app, and opens centred on the display the pointer is on, with room to grow to its tallest. Esc, Add and a click elsewhere **hide** it; it is not closed, so the next open is instant. Text typed and not added is still there for ten minutes, then the panel opens empty. After Add it is empty. The footer reads "Deska stays in the background".
- **Dock menu** (`desktop/dock-menu.ts`): Quick Add Task · New Issue… · ― · Today · Inbox · Triage · ― · Sync Now. Each runs the menu bar's command. New Issue… is greyed while writes are off (§3.4); New Issue…, Triage and Sync Now are greyed in tasks-only mode.
- **Menu bar icon** (D-10; off until Settings › Desktop turns it on; `desktop/tray.ts`). A template icon with the Dock badge's number beside it (overdue + due today, D-05; nothing at zero). Its menu: Quick Add Task… · ― · the first five open tasks that are overdue or due today, overdue first, each with its time or "Overdue", a click completes it ("Nothing due today" when there are none) · ― · Open Deska · Sync Now and "Synced 2 min ago" (not in tasks-only mode) · Settings… · ― · Quit Deska. The menu is built when it is opened. The server sends the list with the badge count, on its 30 s tick and within a second of a task edit.
- **Notifications.** A reminder's title is the task's title; its body is the task's context, joined with " · ": when it is due ("Overdue since Saturday", "Due today at 14:00"), the first linked issue (`#398`) and the project (`lib/desktop/reminder-context.ts`). The body never names the app: macOS does. The actions are Complete · Snooze 1 Hour · Tomorrow. No banner is shown while Deska is the front app with Today open; the bell has the reminder either way.
- **About** is the native About panel (`app.setAboutPanelOptions`): the name, the version and whether the build can write to GitHub. The Releases page is under Help › Release Notes.
- **"Deska stopped unexpectedly".** One alert for the local server stopping and for a window's page crashing (`desktop/crash.ts`), with Restart Deska and Quit. Restart reloads the window whose page stopped; a stopped server needs a new port, secret and cookie, so the whole app starts again and its tabs come back. The exit code and the reason go to the log, never into the alert.
- **Native UI follows the appearance** chosen in Deska (D-04): `nativeTheme.themeSource`, set before the window is created and on every change (DP2).
- **What a relaunch keeps** (`lib/client/ui-state.ts`, `POST /api/settings/ui-state`): the issues opened recently (⌘K, the last eight), the last Settings tab, the last Home tab, and the sidebar: shown or not, its width, full or a rail. The desktop app keeps them in the local setting `ui.state` (a cosmetic key: no migration, no settings version bump) and hands them to the page with its first HTML, because `localStorage` is emptied at every launch (ADR-001). A browser keeps using `localStorage`.
- **⌘W on the last tab hides the window** as the red button does. The page asks main for it over the bridge (`hideWindow`): Electron destroys a window whose page calls `window.close()`, without the `close` event main turns into a hide.
- **Settings is a dialog in the main window** (§4.1). **[Changed for 1.6, on feedback: D-09's separate Settings window was built and then replaced before it shipped.]** ⌘,, Deska › Settings…, the menu bar icon's Settings… and the sidebar's Settings row all open it over the page that is open; with no window open, ⌘, opens the main window and then the dialog. A `deska://` link to a settings page opens the dialog at that page.
- **Settings › Desktop** gains: Send Test Notification and Open Notification Settings…; "Show Deska in the menu bar"; under Open at Login the row "Waiting for your approval in System Settings." with Open Login Items… while macOS reports the login item as needing approval; Backups › Show in Finder. The updates group comes with DP8.

**Motion (DP5).** Motion answers the pointer; what the keyboard changes is there on the next frame. `docs/UI-PASS.md` §5 has the tokens and the rules, and was changed with this.
- **Nothing the keyboard does animates.** `<html>` says what was used last (`data-input="keyboard"` after a key, `"pointer"` after the pointer moved or pressed; `components/app/input-modality.tsx`). While it says keyboard no colour fades; the focused row (`data-focused`), a selected item and a focus ring never fade in, whoever moved them; a tab switch has no fade. The command palette, Quick Add and the shortcuts sheet open and close in one step, with no fade and no closing copy. A hover still fades its colour in 100 ms.
- **Completing a task waits for nothing.** The click completes it: the list, the save and the Undo toast all happen at once. Undo waits for that save before it reopens the task; if the save fails, the row comes back and the offer is taken away again, from the toast and from Edit › Undo. A repeating task's toast still comes with the save's answer, because only that says which date it moved to. The check fills as a 100 ms colour fade with no overshoot. If the row leaves its list, a sealed copy of it closes up in 160 ms and the rows below slide up; the row itself is already gone from the page. Completed from the keyboard (`E`), the row is simply gone. The 320 ms pop is removed.
- **One curve** (`--ease-out`, `cubic-bezier(0.23, 1, 0.32, 1)`) for everything that enters or leaves; `--ease-in-out` only for movement within the screen.
- **Reduce Motion means gentler, not none.** Nothing travels or changes size (`--motion: 0`): a slide or a scale becomes a 100 ms fade in place, and a collapsing row keeps its height and fades. Colour and opacity still fade. Spinners, the sync glyph and the AI "asking" indicator keep turning. No component asks the media query; the tokens own it.
- **A popover grows from the corner that touches its trigger**, and comes from below when it opens upwards.
- **A board card dropped by the pointer glides** from where it was let go to its slot in 160 ms. A card the keyboard dropped is simply there. A refused move has no glide.
- **A collapsed pinned tab does not grow on hover**; a tab's close and pin buttons appear in place.
- **Loading placeholders** take the height of a real row (38 px: `--row-h`, `ROW_H` in `lib/density.ts`) and stay out of sight for 200 ms (`--skeleton-delay`).
- **A few icons move, for the pointer.** The refresh arrow and the plus turn 90° on their button's hover; the AI bolt takes the brand colour and flickers once; the bell rings once when a poll brings a new unread entry (never on the first load), and only changes colour under Reduce Motion. Plain CSS on the tokens and a `data-icon` name on every icon: no icon library, no animation dependency (`docs/UI-PASS.md` §5, "Icons that move").
- **No literal durations** are left in the components: the sidebar fold and the sprint bar are on `--dur-3`, the toast's exit reads `--dur-2`. The bell's ring, the sprint celebration, the settings flash, the toast's countdown and the placeholder's pulse keep their own lengths on purpose.

**Visual system and words (DP6).** Every screen uses the same few signals the same way.
- **Depth is a line or a shadow, never both.** What floats over the page (a menu, a popover, a dialog, a toast, the bulk bar, the side panels on a wide window) has a shadow and no border; the shadow tokens carry their own hairline. What lies in the page (a card, a field, a board card, a tab) has a 1 px `--line` border and no shadow. The side panels have no gradient strip. The main window pane is the page itself, not a card.
- **Colour has jobs.**

  | Token | Only for |
  |---|---|
  | `--brand` (the accent; with `--brand-text`, `--brand-soft`, `--brand-border`, `--focus`) | What can be acted on: links, the one filled button, selection, focus |
  | `--ok` (with `--ok-text`, `--ok-soft`) | Done and success: the sprint's done share, a completed check, a finished import step, "Synced" |
  | `--critical` | Overdue, errors, destructive actions |
  | `--warning` | Needs a decision soon: waiting for approval, at risk, a sync that is late |

  A zero is not a success: "nothing overdue" and an empty list are neutral text. A colour theme changes the accent and never `--ok`. Checkboxes, radios and the text cursor follow the accent (`accent-color`, `caret-color`).
- **Type roles.** `docs/UI-PASS.md` §2 has the scale. The same role has the same step everywhere (a row's title is `text-dsm`, on Home too). `text-d2xs` (11 px) is only for what is glanced at, not read: key hints, counts, initials, axis labels; anything read is `text-dxs` (12 px) or larger. An issue number is in the body font with `tabular-nums`, never monospace; monospace is for code, tokens, paths and Markdown source. A page has one `h1` (its title, or Home's greeting) and an `h2` per section. Headings balance their lines; paragraphs do not end on one word.
- **Words.**
  - **Title Case names a command; sentence case says something** (D-03). Title Case: menus, buttons, tabs and page names, a dialog's title, a notification's actions, the command palette's commands ("New Task", "Save View…", "My Issues"). Sentence case: descriptions, messages, tooltips that explain, empty states, errors, field and setting labels, and what the shortcuts sheet says a key does. Short joining words stay small ("Add to Tasks", "Save as View…").
  - **One verb per action.** "New Task" creates; the toast says "Created …". A button and its menu item, palette command and tooltip use the same words.
  - **An ellipsis (…) on any control that opens a dialog before it acts** ("Move to Sprint…", "Save as View…"); none on one that acts at once.
  - **An error says what happened and what to do** ("Couldn't reach GitHub. Try Again"), never the raw error alone. `lib/client/problem.ts` is the one place that words a failure with no message of its own: a status becomes a sentence with a next step, and the browser's "Failed to fetch" becomes "Couldn't reach Deska's local server. Check that Deska is running, then try again." A message the server wrote for a person is shown as it is.
- **One New button (D-11).** The top right of the window holds its tools: **New** and Search (`components/app/window-tools.tsx`). The notification bell is at the top left, before Back and Forward (`TitlebarCluster` in `components/app/tabs.tsx`); a narrow screen, whose tab strip is hidden, has it in the window's tools. New is a split button and the only filled button in the main window.
  - Its main part makes a task, as `Q` and ⌘N do. All three start from what the page shows: a task made on Today is due today, one made on a project's page is in that project (the page registers its defaults; `useComposeDefaults`).
  - Its menu: New Task `Q` · New Issue… · Ramble… · ― · New Project… · New Label… · New Task View… · New View. New Issue… is greyed with the reason while writes are off; New Issue… and New View are left out in tasks-only mode.
  - Every other button on a page is outline or plain. A filled button elsewhere is the default button of a dialog, a popover, a settings form or a set-up step, which have no New button of their own.
  - The dialog that makes a task is "New Task" and its default button "Create Task"; "New Issue" and "Create Issue" the same way.
- **The sidebar is for navigation.** It holds pages, the sync line and a Settings row. Its only buttons fold a section, star a page, and (one, in its header) make the sidebar a rail or full again. What it used to hold moved:

  | Was in the sidebar | Is now |
  |---|---|
  | New Issue, the task +, the microphone (Ramble), Save View, the + of Projects, Labels and Views | The New button and its menu |
  | Search | Search in the window's tools (the palette; ⌘K is unchanged) |
  | The bell | Before Back and Forward, after the Mac window's traffic lights |
  | Shortcuts | Help › Keyboard Shortcuts, `?`, the palette |
  | Customize | View › Customize Sidebar…, the palette, a sidebar row's menu |
  | The user menu: appearance, accent, "My default" | Settings › Appearance |
  | The signed-in account | Settings › General › Account |

  A section with nothing in it is not shown: Projects and Labels appear with their first project or label.
- **Empty states.** One line of why it is empty, and one real button, with its shortcut when it has one ("New Task `Q`", "All Issues `G` `I`", "Sync Now", "Clear Search"). No illustration. `EmptyHint` takes no empty state without an action; the one exception is a state that is waiting for something (`pending`: a lookup or a preparation in progress).
- **Fewer controls on a list.** The header keeps Search, Filter, Display and Ask. "Save as View…" and "Reset to Default" are at the foot of the Display menu. A saved view that was changed shows Reset and Save, and so does a built-in list (they save for this page). "Save View…" stays in the header only on the New View page, where saving is the point of the page.
- **A model's words are marked.** Whatever a model wrote and nobody accepted yet carries a dashed "Suggestion" mark (`components/ai/suggestion-mark.tsx`) with the provider and the model in its tooltip, and dashed outlines instead of the solid ones data has: the triage suggestion, the task-assist chips in New Task and Tidy Inbox, Plan My Day's rows, and an answer ("AI Answer"). Accept, edit and dismiss sit beside it. Nothing is data until it is accepted (§4.9).
- **The accent follows the Mac (D-02).** The colour theme "Mac Accent" is the default for a new install: the accent is the colour chosen in System Settings › Appearance, and it changes while Deska is open when that setting does. The main process reads it (`systemPreferences.getAccentColor`), hands it to the page over the bridge (`deska.accent`) and says when it changes. macOS can post the change before it has the new colour, so main reads at once, again after 200 ms and 1 s (`checkUntilSettled`), and whenever one of its windows gets the focus. `lib/accent.ts` turns the one colour into the accent tokens (`--brand`, `--brand-hover`, `--brand-on`, `--brand-text`, `--brand-soft`, `--brand-border`, `--brand-dark`) for light and dark, moving the text shade until it reads at 4.5:1 on the page, a card, a popover and its own tint, and choosing dark or white ink for the filled button. The page saves the colour (`ui.macAccent`), so the next page is drawn in it from the first byte. Where there is no Mac accent (a browser, Linux) "Mac Accent" is Deska green. "Deska" in Settings › Appearance keeps the green whatever the Mac says, and an install that already chose a theme keeps it. The focus ring stays its own fixed blue (§4.12, DP0) and the done colour stays `--ok`. Settings is its own window with its own page (D-09), so the window where the appearance or the colour theme is picked tells the app's other windows (a `BroadcastChannel`, `deska:theme-changed`): they change with it, not at the next launch.
- **Charts in words.** Every chart on Insights has a one-line summary above it, written from the same numbers (`lib/client/insights.ts`: "42 opened and 37 closed in the last 12 weeks: the backlog grew by 5. Busiest week: …"). A chart is one Tab stop; ← → (↑ ↓ in a bar list), Home and End move between its points, the tooltip follows the focus, and each point has a label a screen reader can read ("Week of 3 Nov: 4 opened, 6 closed", "High: 12 issues, 30% of open").
- **Table columns resize.** In the table layout the right edge of a column header is a handle: drag it, or focus it and press ← → (16 px a step; Home and End for the narrowest and the widest, 56 to 800 px), and a double-click or Enter puts the standard width back. The ID and the title resize too; the title fills the room that is left until it is given a width. Widths belong to the view (`columnWidths`, by column key, only the columns that differ from the standard; `lib/client/table-columns.ts`): a resize marks the view as modified like a filter does, **Save** stores it, a built-in list keeps it with its saved defaults, and a copied view carries it. Display has "Reset Column Widths". No migration: a view is stored as JSON.
- **App icon.** One flat master, `desktop/assets/icon/master.svg`: two colours, no shadow, on the macOS icon grid. The ground is the default accent's green and the mark is the ink Deska writes on it, so the icon and the default UI are one colour. `pnpm desktop:icon` (`scripts/app-icon.mjs`) draws everything that ships from it: `icon.icns` (the packaged icon), the Dock image and its dark and tinted variants (`desktop/assets/app-icons/deska*.png`), and the thumbnail in Settings. "Deska green" is the first icon in Settings › Desktop and the default; the eight earlier icons stay and an earlier pick is kept. While Deska runs, the Deska icon in the Dock follows Dark Mode and the system's icon style where it has one (`desktop/app-icon.ts`). A compiled icon that macOS itself switches for a quit app needs a Mac to build (Maintainer to-do).
- **Links that last (DP7).** The window's own address is `127.0.0.1` on a port that changes at every launch, so Deska has an address of its own, `deska://`, registered for the app (`CFBundleURLTypes` in the bundle's `Info.plist`; `app.setAsDefaultProtocolClient` on Windows and Linux).

  | Link | Opens |
  |---|---|
  | `deska://issue/412` | the issue, in the side panel of the page that is open (on its own page when no window is) |
  | `deska://task/<id>` | the task |
  | `deska://page/triage` | a page: `deska://page/<path>`, for the app's sections (`tasks/today`, `tasks/p/<id>`, `settings/github`, …), with a list's filters when the link carries them (`?s=`) |
  | `deska://view/<id>` | a saved view |
  | `deska://add?text=…` | Quick Add with the text typed in |

  - **Copying.** Edit › **Copy Link to This Page** (also in ⌘K) copies the link to where the window is. An issue has two: **Copy Deska Link** (⌃⌘C) and **Copy GitHub Link** (⌥⌘C), in the Issue menu, a row's menu and ⌘K. A task has **Copy Link** (Task menu, a row's menu), and a copied or dragged task carries its link beside its title (`text/uri-list`, and an HTML link).
  - **A link is untrusted.** `desktop/deep-link.ts` takes only the forms above and checks every part (an issue number, a task id, the app's sections, base64url state, one line of at most 500 characters for `add`). Anything else is ignored and the log says a link was ignored, never the link. Every link is a place to show or text to type: `add` fills in Quick Add and creates nothing until the user presses Enter, and no link can change or delete anything.
  - **Send to Deska.** A Shortcut that takes the selected text from any app and opens `deska://add?text=…` (URL-encode the input, then Open URLs). It needs a Mac to make and sign, so it is on the Maintainer to-do; nothing native is added to the app for it.
- **Updates (DP8; Update Now since 1.6.2).** Deska tells the user about a new version, and installs it when they choose Update Now. Nothing is downloaded before that.
  - **Check for Updates…** is in the app menu under About and in Settings › Desktop. The main process asks the GitHub API for the latest release of Deska's own repository (one request, no token, 10 s at most; a draft or a pre-release is never "latest"), compares versions by number, and answers in a sheet: "Deska 1.6.0 is available" with the release notes as plain text (cut at 1,200 characters) and **Update Now** / **Later** / **Open Release Page**; "Deska is up to date"; or "Couldn't check for updates" with what to do. Where Deska can't replace itself (it runs from a disk image, the account can't change its folder, or the release has no `.dmg` with a checksum) the sheet says why and has **Download** / **Later** instead. Download and Open Release Page open the browser, and only on a page under this repository's releases. Settings keeps the last answer on the page.
  - **Check for updates automatically** is a desktop pref, **off by default**; while it is off no request is made. On, Deska checks at most once a day, only while its window is on screen, and speaks up once per new version; a failed check and "up to date" are silent. `update-state.json` in the app's data folder remembers when it last checked and which version it told about.
  - **Move to Applications.** A packaged build started from outside `/Applications` (a disk image, Downloads) asks once, before anything else starts, whether to move itself there (`app.moveToApplicationsFolder`); "Not Now" is remembered.
  - **Open at Login** shows "Waiting for your approval in System Settings" with **Open Login Items…** while macOS reports `requires-approval` (since DP4).
  - **Update Now [1.6.2, at the maintainer's request].** Everything up to the restart happens in a private folder beside the installed app (`.Deska-update-…`), which stays as it is:
    1. Check there is room (five times the download), then download the release's `.dmg`. The Dock icon shows the progress and Deska stays usable.
    2. Check the size and SHA-256 GitHub gives for the file, open the image, copy the app out, and check its identifier, its version, the macOS it needs and its code seal (`codesign --verify --strict`).
    3. Ask: **Restart Now** / **Later**. After Later, Check for Updates… offers the restart again until Deska quits; a plain quit installs nothing.
    4. On Restart Now, Deska quits as always (the database is closed first). A small script waits for the exit, moves the old app aside and the new one in, and opens it. If a move fails it puts the old app back and opens that.
    5. The next start says if the update didn't work and why, and clears the folder away, the replaced app included.
  - **What the check covers.** The checksum comes from GitHub over https, so it catches a broken or swapped file, not someone who can publish releases of this repository. macOS may ask again for the microphone and calendars after an update, and may ask to let Deska manage apps.
  - `desktop/update.ts` holds the rules of the check and every sheet; `desktop/update-install.ts` the download, the checks and the swap.

# Part 5 — Build plan

Build in this order. One PR per milestone. Data model changes are listed inside each milestone.

## Phase A — Groundwork

### D0 — Import the predecessor, scrubbed
Steps:
1. `gh repo clone gunzaj/deska-old "$TMPDIR/deska-old"` (outside this repo), then `git -C "$TMPDIR/deska-old" checkout 3c2cd2a`.
2. Copy into this repo: `app/`, `components/`, `lib/`, `db/`, `scripts/` (except `probe*.ts`), `tests/`, `middleware.ts`, `instrumentation*.ts`, the root config files (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `next.config.ts`, `drizzle.config.ts`, `eslint.config.mjs`, `postcss.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `.env.example`) and `.github/workflows/` (merge with the existing leak-guard workflow).
3. Do NOT copy: `.git`, `.claude/`, `docs/`, `drizzle/` (see 5), `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `vercel.json`, `README.md`, `AGENTS.md`, `node_modules`, `.next*`, `.env`, `test-results`.
4. Replace demo data (`lib/demo/*`), test fixtures and recorded GitHub responses with the fictional dataset (§0.2). Regenerate them; don't search-and-replace real recordings. Remove every real org/repo default from config.
5. Generate one fresh baseline migration from `db/schema.ts` (`pnpm db:generate`). Seed data in it uses the fictional dataset only.
6. Run `node scripts/leak-guard.mjs --all` and fix every finding by removing or replacing content. Delete `$TMPDIR/deska-old` when done.
7. Create `docs/PROGRESS.md` (§0.5).
- No feature work and no removals beyond the above.
- **Acceptance:** `pnpm install && pnpm dev` runs on demo data; all §0.3 checks pass locally and in CI; a test fails if any tracked file contains a GitHub node ID (`PVT_`, `PVTF_`, `PVTSSF_`, `PVTIF_`, `IT_` prefixes) outside the fictional fixture set.

### D1 — Token probe + security doc
- `scripts/probe-pat.ts` (`pnpm probe:pat`): read-only; repo, org and project come from env; output goes to `private/findings/` (gitignored), never a tracked file. Records which of Deska's calls succeed (issues REST with `since`, GraphQL issue detail with `issueType`, `parent`, `subIssues`, `subIssuesSummary`, project fields/options/iterations, items with `items(query:)`, `organization.issueTypes`, assignable users, labels, milestones, comments, rendered body) and the raw status/message of failures.
- `docs/security.md` (public): architecture (§2), read and write permission tables (§3.2), token storage, local server hardening, what's stored on disk, what Deska never does, the write gate (§3.4).
- Add to "Maintainer to-do": create a read-only fine-grained PAT (§3.2) and run `pnpm probe:pat` with the exact env vars.
- **Acceptance:** a test asserts the probe's client rejects non-GET REST calls and any GraphQL `mutation`; `docs/security.md` exists and contains nothing org-specific.

### D2 — Desktop shell on PGlite
- Electron main, preload and a utilityProcess running the Next standalone build. §2.2 complete.
- `db/` uses PGlite via Drizzle (remove the `pg` pool). Migrations run on PGlite, including `pg_trgm`; if it won't load, Possible duplicates uses the existing in-memory similarity fallback.
- Advisory sync lock → in-process mutex. Postgres-backed tests run on PGlite (no Docker).
- **One process per database directory.** `db/index.ts` writes a pid lockfile (`deska.pid`) before PGlite opens a file-backed directory; a second live process (`sync:full --db`, a second launch) is refused with a clear message, and a lockfile left by a crashed process is replaced. The file holds the pid and that process's start time (from `ps`), so a pid that went to another process after a crash or a reboot counts as stale; when the start time cannot be read, a live pid counts as the owner unless the lockfile is from before the machine last started. The lockfile is created atomically (written whole, then hard-linked into place), so two processes starting at once cannot both take it. The lockfile is removed when the database is closed, which the server does on every quit, and again as the process exits; while it closes, a query fails instead of opening the directory again. A recovery takes the lock before it moves a damaged directory aside. In-memory databases take no lock. The sync mutex only serializes cycles inside one process, so this is what keeps two writers off the files.
- **One read-model cache per process.** `lib/store.ts` keeps the hydrated read model on `globalThis` (like the DB and the sync lock), because Next loads the server module into more than one bundle: an invalidation from the sync service or the outbox must clear the copy the routes read. It is keyed by the sync generation, and a hydration that started before an invalidation never stores its result.
- `pnpm desktop:dev`; `pnpm desktop:build` (universal `.dmg`, no Developer ID). Demo data until D5 (in-process sync).
- **Acceptance:** the built app opens with demo data and no server started by hand; a saved view survives relaunch; a request without the secret cookie or with a wrong `Host` gets 403; GitHub links and any other https link open the default browser, non-https external URLs are blocked; a Playwright `_electron` smoke test launches the app and loads the issue list.

### D3 — Local identity and token
- Remove everything in §2.5 not already gone.
- Onboarding step 1: paste PAT (with a "How to create it" guide listing §3.2) → `GET /user` → capability check (§3.3). Settings: replace token, disconnect, detected permissions, expiry. `me` in filters = the PAT owner. Drop token storage from the DB.
- **[D3]** Until D4 stores the repository and project, the capability check reads the ones in `GITHUB_REPO` / `GITHUB_ORG` / `GITHUB_PROJECT_NUMBER`; without them it checks `GET /user` only and lists the permissions as not checked yet. **[D4]** It now checks the stored project first; the env vars remain a fallback for tests and dev.
- **Acceptance:** each §3.3 state has a mocked test and its own message; a test token never appears in logs, error payloads, exports or the renderer bundle; a read-only token reaches the issue list; a token missing Projects read names the permission, never an empty list.

### D4 — Project and field mapping
- Onboarding step 2: repo, org, pick the project (org projects the token can read), pin it; map roles (§4.1) with suggestions, plus "Status options that also count as done" (§4.5).
- Generalize the predecessor's fixed extra fields into dimensions everywhere: field map, sync, read model, filters (`dim:<fieldId>`), grouping, board columns, triage, insights. Migration for dimension values keyed by field ID.
- **Acceptance:** a fixture project with differently named fields maps and works end to end; a project with no iteration field hides sprint features; renaming a mapped field keeps it mapped; deleting one shows "Missing field — remap"; Priority rank follows the highest/lowest-first setting.

## Phase B — Read-only product

### D5 — Local sync
- The existing cycle runs in-process on an interval while the app runs; first connect imports with a progress screen; a cycle on launch, wake from sleep and "Sync now"; reconcile on launch if the last is older than 24 h. Remove cron/worker paths.
- **Acceptance (mocks):** first connect imports with progress; a remote change shows within one cycle; offline keeps data visible and marked stale; a 401 mid-session shows the token message, NOT an empty list; quitting mid-import and relaunching resumes.

### D6 — Remove PRs
- Delete PR sync and tables (migration), explorer, queues, panel, store, PR links in tasks and quick add, PR filters in project sources, PR views, PR tiles, PR risk rules, PR lines in release notes, PR fixtures and tests. Keep shared building blocks issues still use.
- **Acceptance:** no PR route, nav item, palette entry or text in the UI; sync makes no PR calls (request-log test); insights, sprint pages, notes, tasks and the issue panel pass.

### D7 — Single-user tasks and views
- §4.6 removals (migration drops task assignee and the removed notification kinds); §4.2 local views with Copy/Import (drop view visibility).
- **Acceptance:** tasks stay visible after connecting a different GitHub account; quick add keeps `@word` as title text; Copy → Import on a fresh install reproduces filters, sort, grouping and layout; only reminders and the watchlist digest create notifications.

### D8 — Local data safety
- §4.7 in full.
- **Acceptance:** export → Reset everything → import restores all local-only data (minus token); a corrupted DB on launch offers restore and restores; rotation keeps 14; no backup contains the token (test).

### D9 — Parent issue progress
- §4.4 in full. Migration: `issues.sub_total`, `sub_completed`, `sub_summary_at`.
- **Acceptance:** 2 closed + 2 open children shows **50% · 2/4**; no children shows nothing; after a child changes state and sync runs, the parent updates; each child opens in GitHub; partial child loading shows "Showing N of M" + Retry; filtering the list to one child doesn't change the parent; closed children older than the cache window still count.

### D10 — Sprint view
- §4.5 in full.
- **Acceptance:** picking a sprint shows Remaining / Done / Not planned with matching header numbers; Status options marked as done count as done; a filter makes the header say it's filtered; the current sprint resolves by date; no Sprint field, unreadable project and empty sprint each show their own message; planning controls are visible, disabled and say why.

### D11 — Filtering and triage pass
- §4.2 additions and §4.3.
- **Acceptance:** each new filter has engine unit tests and round-trips through URL state and saved views; the default chip is visible and removable on every list it affects; empty / loading / error are distinguishable in every list (E2E); read-only triage mode shows the reason on edit keys.

### D12 — Desktop-native tasks
- §4.6 desktop-native items.
- **Acceptance:** the global shortcut opens quick add from another app and saves a task; a reminder fires as a native notification within 60 s with the window closed and the app running; Complete and Snooze from the notification work; the dock badge matches Today; denying notification permission leaves the in-app bell working.

### D13 — Todoist parity
- §4.6 Todoist parity items. Migration: `task_sections`, `tasks.section_id`.
- **Acceptance:** sections survive restart, reorder and backup/restore; un-completing from the Completed view returns the task to its project and section; ⌘K finds a task by a word only in its description.

### D14 — macOS release v1.0 (read-only)
- `electron-builder` universal `.dmg`, hardened runtime, built with `DESKA_WRITES=off`, no Developer ID. The bundle is signed ad hoc with the microphone entitlement (`desktop/assets/entitlements.mac.plist`): without a sealed signature macOS cannot keep a privacy grant and asks for the microphone on every use. An ad-hoc grant belongs to one build, so macOS asks once after each update. Release notes include "how to open an unsigned app" steps.
- About window: version + link to Releases. No auto-update (since 1.6.2, Update Now installs when asked, §4.12). (Since DP4 the native About panel; Releases is under Help › Release Notes.) (Since DP8: Check for Updates… under About tells about a newer release, §4.12.)
- `docs/handoff.md`: install and run, read and write permissions, what's read-only, where data and backups live, known limitations.
- A GitHub Actions workflow builds the `.dmg` on a `v*` tag.
- Create the GitHub Release `v1.0.0` as a **draft** with the `.dmg` attached. **STOP** (§0.4).
- **Acceptance:** a clean Mac installs from the `.dmg`, connects a read-only PAT, maps a project, uses every core view, and keeps tasks and settings after restart (verify everything except the real-token step with mocks; add the real-token check to "Maintainer to-do"); the Part 6 test list passes.

## Phase C — Writes (only after the maintainer says go)

All write tests use mocks. Real-GitHub verification goes in "Maintainer to-do" (a sandbox org/project with the same field types).

### W0 — Write foundation
- §3.4 gate. Write client **operation allowlist** (§4.8 only); a test fails on any other mutation or REST method/path, including `deleteIssue`, `deleteProjectV2Item`, `transferIssue` and any field/option/iteration mutation.
- Outbox for one process: keep idempotency, per-issue+field ordering, retries, stale check, audit log and per-step tracking of multi-step jobs (close = state + Status); drop multi-worker lease logic.
- **Acceptance:** with any gate part off, nothing is written (one test per part); the allowlist test fails when a forbidden mutation is added; a crash between close and the Status update resumes correctly.

### W1 — Planning writes
- §4.8 planning rows. Enable board drag, backlog drawer, bulk edit, move carry-over, triage keys.
- **Acceptance (mocks):** each field writes and the UI shows the resulting value; a stale edit raises the conflict dialog; two different-label edits both survive; failure reverts with a toast; >50-issue bulk confirms with the count.

### W2 — Close / reopen
- Done Status for close chosen in Settings; close refused with a clear reason until set.
- **Acceptance (mocks):** close sets state, reason and done Status; reopen leaves Status alone; a failed Status write after a successful close resumes on retry.

### W3 — Create issue
- Form: title, body (markdown), Type, labels, assignees, milestone, mapped fields. **[1.6.2, at the maintainer's request]** A parent can be set (§4.8), and the repository's issue templates are offered when it has any (GraphQL `repository.issueTemplates`, read when the form opens and kept for 10 minutes; none when GitHub doesn't answer): a template fills the title when it is empty, and the description, or goes under the text already there, and adds its labels and Type. **[The maintainer's request]** The form opens with Status set to the option named To do (any spelling: "Todo", "📋 To do", "To-do"), or the first Status option when none is, and with the viewer's "My default" team value (§4.2, the saved value even while it is off for the session) in its dimension; both can be changed or cleared (`lib/client/create-defaults.ts`). One outbox job; the local row shows "pending" until GitHub confirms.
- **Acceptance (mocks):** the issue is created with all fields and appears once in Deska; a failure part-way resumes without creating a second issue.

## Phase D — After v1.0

**[Added after D14, at the maintainer's request]**

### D15 — GitHub CLI login
- §3.1, §2.3 and the §3.3 rows for the GitHub CLI. Onboarding step 1 offers, in this order: "Use my GitHub CLI login (signed in as <login>)" when `gh` is found and logged in, "Paste a token", "Skip, use tasks only". Settings → GitHub shows the source, the login, the scopes, and "Use GitHub CLI login" / "Paste a token instead".
- Main resolves the login-shell PATH once per launch (`$SHELL -l -c` printing `PATH`, 5 s timeout; fallback: `/opt/homebrew/bin:/usr/local/bin` plus the default PATH) and passes it to the server for §4.9.
- `docs/security.md`: the GitHub CLI source, its scopes, and why the write gate matters more with it.
- Tests use a fake `gh` script on a test PATH, never the real one.
- **[D15]** Main keeps `gh` to two read-only commands: `gh auth token --hostname github.com`, and `gh auth status --hostname github.com` for the "signed in as <login>" of the onboarding button (the account name only; without it the button shows no name). Switching to the GitHub CLI source deletes the stored token first; asking for it when `gh` gives no token changes nothing. A missing scope is its own state (`missing-scope`), checked right after `GET /user`, before any project read. When the GitHub CLI source loses its token (logged out, uninstalled), the user it last was keeps the app and the cached data open under the banner. "Check again" always re-reads the CLI's token first. A 401 asks main for one re-read (`gh-reread`); the answer is marked, so a 401 on it is final until the next launch, wake or "Check again". The local server is started without any `GH_TOKEN` / `GITHUB_TOKEN` from the environment. The "GitHub writes" setting itself comes with W0: until then "switching source turns writes off" means the switch goes through the same user token change (a new token generation, `changedByUser`) that W0's gate resets on, and the build stays `DESKA_WRITES=off`. Tests set the PATH `gh` is looked up on with `DESKA_TEST_PATH`, honoured only together with `DESKA_USER_DATA_DIR` (a throwaway profile).
- **Acceptance (mocks):** a logged-in fake `gh` connects without pasting anything; no token file is written for the gh source (test); `gh` missing, logged out, missing `read:project` and org not approving each show their own message; a 401 re-reads the token once, then shows the invalid state; switching source turns writes off; the token never appears in logs, the renderer, exports, backups, or any child process's arguments or environment.

## Phase E — AI assist

**[Added after D14, at the maintainer's request]** §4.9. Every milestone tests against AI0's fake `claude` script and mock endpoint. Checks against a real Claude login or a real endpoint go in "Maintainer to-do".

### AI0 — Providers and settings
- §4.9 providers, rules and jobs: Settings → AI (provider, model, base URL, API key, timeout, extra instructions, what is sent, Test connection), job runner with Cancel, schema validation and retry, `ai_results` (migration), the API key through the preload bridge (§2.3) and its redaction.
- Test doubles: a fake `claude` script on a test PATH (`tests/ai/helpers.ts`; it is found through the login-shell PATH the server gets as `DESKA_LOGIN_PATH`, which main takes from `DESKA_TEST_PATH` only with a throwaway profile, D15) and a mock OpenAI-compatible server on `127.0.0.1` (plain `http` to loopback is allowed anyway, so it needs no switch). **[AI0]** No `DESKA_AI_TEST_*` variables exist.
- `docs/security.md`: an AI section (what is sent where, what is stored, no tools for the model).
- **Acceptance (mocks):** with AI off nothing is spawned or sent (request-log test); Test connection tells apart CLI missing, a required flag missing, not logged in, OK, and endpoint unreachable, 401, unknown model, OK; invalid output is retried once, then shown as an error; an endpoint without `json_schema` falls back to `json_object`; the API key never appears in logs, the renderer, exports or backups; the `claude` child gets no GitHub token in its arguments or environment; plain `http` to a public address is refused.

### AI1 — Issue triage suggestions
- §4.9 Issue triage, in the issue panel, in triage mode (one free key, recorded in `PROGRESS.md`) and as "Suggest for this queue". Accept writes through W1 when writes are on.
- **Acceptance (mocks):** suggestions only offer options in the mapping and labels in the repo (schema test); "duplicate of" is always one of the candidates; an issue changed on GitHub shows its suggestion as outdated; with writes off, suggestions show and Accept is disabled with the reason; a queue batch confirms above 20 and can be cancelled; an issue whose body tells the model to close it gets an ordinary suggestion and nothing else happens (fixture).

### AI2 — Task assist
- §4.9 Task assist in both quick-add windows and "Tidy Inbox" on the Inbox.
- **Acceptance (mocks):** ✨ on a typed line gives chips that only name existing projects, sections and labels; Enter without ✨ behaves exactly as before (the existing parser tests are unchanged); Tidy Inbox accepts per task or all, with Undo; when the provider fails, quick add says "AI unavailable" and still saves the plain parse.

### AI3 — Plan my day
- §4.9 Plan my day on Today.
- **Acceptance (mocks):** the plan names only existing tasks and issues; accepting a new date changes it with Undo; "Add to tasks" on a suggested issue creates a linked task; nothing changes without Accept.

### AI4 — Ask
- §4.9 Ask, in the issue panel and on issue lists.
- **Acceptance (mocks):** answers are kept per subject with time and model; a list over 200 rows says only the first 200 were sent; issue references open inside Deska.

## Phase F — Home

**[Added after v1.4.1, at the maintainer's request]** §4.10. No GitHub call is added by any of these.

### H1 — Home page and regrouped sidebar
- §4.10: the route, the start page (migration: `user_prefs.start_page`, `user_prefs.home`), the header, the tiles (replaced by the summary line in DP1), My work and Current sprint; the sidebar's Home link and its Tasks and GitHub groups; `G H` and the palette entry.
- **Acceptance (mocks):** `/` lands on Home; each count opens its page and shows that page's number (tiles when H1 shipped, the summary line since DP1); the tabs switch; completing a task updates the count and the sidebar and Undo restores it; Start page = My issues makes `/` open My issues; tasks-only mode shows only the task parts; axe passes on Home in both themes; no sideways scroll at 390 px.

### H2 — What needs me
- §4.10 Needs attention, What changed and Epics in this sprint.
- **Acceptance (mocks):** each list keeps its cap and says why a row is there; "Mark all seen" clears What changed; a row opens its issue.

### H3 — Make Home yours
- §4.10 Customize Home.
- **Acceptance (mocks):** dragging (or the arrow buttons) moves a panel; its width can be set to a third, a half, two-thirds or full; hiding and showing it again, the order and the widths survive a reload; Reset puts the default back.

## Phase G — Calendar

**[Added after v1.4.3, at the maintainer's request]** §4.11. C1 is one PR; C2–C4 follow as 1.5.x and C3 starts only after the maintainer's go.

### C1 — Meetings on Home (read-only)
- The Swift helper in `desktop/calendar/` and its build step; `desktop/calendar.ts` (spawn, JSON lines, fixture mode); the permission, Join and `changed` parts of `desktop/bridge.ts`, `desktop/main.ts` and `desktop/navigation.ts`; the two `/api/calendar` routes; `lib/calendar/` (types, prefs, layout, join, provider); Settings → Calendar; the `calendar` Home panel; `docs/security.md`.
- **Acceptance (mocks):** the Settings section lists calendars and saves every change; Home shows today's meetings in order with the all-day band, the Next line and "N meetings today"; the popover shows time/calendar/location/people with Join and Open in Calendar; not-connected, denied and unavailable states; the arrows step to tomorrow and back; tasks-only mode shows the panel; a failed read keeps the old result marked stale; axe passes in both themes; no sideways scroll at 390 px.

### C2a — Planning on the Home panel
- `duration_min` (migration 0011); the panel steps 14 days ahead; tasks on the grid; drop, move, resize and keyboard moves on Home (§4.11). `lib/calendar/drop.ts`, `components/calendar/use-planning.ts`.
- **Acceptance (mocks):** the arrows reach day 14 and stop, "Today" jumps back; a task dragged from My work onto a slot gets that time and sits beside a meeting there; ⌥ arrows move it and change its length; the bottom edge resizes; a move to tomorrow leaves Today and Undo restores it; a drop on the band clears the time; axe passes with a task block in both themes.

### C2b — Planner (next)
- The task panel's Duration picker (quick add durations are built, §4.11); `/planner` with the week view and the side list. See CALENDAR-SPEC §4.

## Phase H — Design pass 2

**[Added after v1.5.5, at the maintainer's request]** §4.12, planned in `docs/DESIGN-PASS-2.md`. One milestone per change, in this order; the decisions D-01 to D-14 of that document are the defaults.

### DP0 — Fix the visible bugs
- §4.12 "What you see is true", "Accessibility › Display" and "The desktop app (DP0)". No migration.
- **Acceptance (mocks):** the focus ring is solid and 3:1 on every surface of every theme in light and dark; the sprint bar is empty with nothing done and 38 % ± 1 at 11 of 29; `--font-sans` names no font that is not on the machine; a packaged menu template has no reload or developer-tools role; the text context menu has the right items for a misspelled word, a plain field and a selection; ⌘K has no copy action on `/tasks` and copies the GitHub address on an issue; the window state round-trips and a place on a missing display falls back to the primary one; a 5 s toast shown while hidden is still there after 6 s and goes 5 s after the user is back; a group named "📋 To do" reads "To do"; the Insights tooltip does not move after its first frame; Increase Contrast and Reduce Transparency change the tokens; a stored old theme id loads the renamed theme.

### DP1 — Home says each fact once
- §4.10 header, summary line, empty states and rows; §4.12 "Home says each fact once" and "The worst-case dataset". No migration.
- **Acceptance (mocks):** each count on the summary line is a link that the keyboard reaches and that opens its page; due today plus overdue equals the sidebar's Today count and "to triage" equals the Triage count; a zero count is not on the line, and with nothing due, overdue or to triage it reads "Nothing due today"; `data-home-tiles` does not exist; a task row has the same height and 13 px title on Home and on Today; an empty What changed is one line with one action; the greeting names the first name when GitHub knows it and the page has one `<h1>` either way; the stress dataset has what §4.12 lists.

### DP2 — The window and the menu bar
- §4.12 "The window", "The menu bar" and "Named undo". No migration. The desktop bridge gains `menu` and `onWindowActive`.
- **Acceptance (mocks and unit):** the menu template has the nine menus with their items in order; a packaged build has no development item; the Issue menu's items are greyed with no issue in reach and enabled with one, and its labels do not change; items that write are greyed with the write gate off; no shortcut owned by the page or by a list is registered by the menu; Undo is named after the last action, works 10 s after its toast is gone, and is used once whether from the toast, the menu or ⌘Z; ⌘Z in a text field leaves the stack alone; deleting a task shows no dialog and Undo restores it; `data-window-active` flips on blur and focus and an open row turns `--selection-inactive`; with `data-desktop="mac"` the sidebar has 52 px of title bar, the content has no radius, the strip drags and its buttons do not, and the page background is see-through until Reduce Transparency.
- **Acceptance (desktop, macOS):** closing the window hides it and Window › Deska shows the same `webContents`; a second launch shows it; the menu's Go item runs in the page and an Issue item is enabled after a row is focused.

### DP3 — Right-click, drag and copy
- §4.12 "Right-click menus" and "Copy and drag". No migration (`hiddenItems` is one more optional key in the stored sidebar layout). The desktop bridge gains `contextMenu`.
- **Acceptance (mocks and unit):** the menu builder returns the items above for an issue, a task, a sidebar page and a sidebar project, with "Open in New Tabs" and "Copy Links" for three issues; the items that write are greyed with the write gate off and the rest are not; every item names a command of the shared list; main drops an item with an unknown command or an empty label, a second submenu level and anything past 40 items; no item of the native template registers a shortcut; a right-click on an issue row focuses it and Add to Tasks opens Quick Add with that issue; with three rows ticked the menu is for the three, and a right-click on a fourth unticks them; Priority ▸ Low writes the priority of the row that was right-clicked; a task's menu schedules, moves, deletes (with Undo) and completes it; Hide from Sidebar removes the page, Undo and Customize Sidebar's Show bring it back; ⌘C on a row and a drag out of the list both carry `text/plain`, `text/uri-list` and `text/html`, two ticked rows give two lines, and with text selected ⌘C is left alone; text or an address dropped on Inbox (page and sidebar) opens Quick Add with it and creates no task.
- **Not run where this was built (Linux):** the native menu (`Menu.popup`); the page-drawn menu with the same items is what the tests drive.

### DP4 — Deska on the desktop
- §4.12 "Deska on the desktop". No migration (`ui.state` is one more local setting; `menuBarIcon` one more key of `desktop-prefs.json`). The desktop bridge gains `settings`, `onNavigate`, `desktop.testNotification` and `desktop.reveal`.
- **Acceptance (mocks and unit):** the Quick Add options are a panel on macOS and an always-on-top window elsewhere; it is placed on the display it is given and still fits there at its tallest; a draft is kept for ten minutes and no longer; the page keeps its text when it is hidden and shown, is empty after ten minutes and after Add, and its footer reads "Deska stays in the background"; the Dock menu and the menu bar icon's menu have the items above, greyed as described; "Synced N min ago" rounds down and never goes negative; the summary sent to main has five tasks at most, overdue first, none from an archived project, and is sent only when it changed; a notification's body has no "Deska", its second action is "Snooze 1 Hour", and its context reads "Overdue since Saturday · #398 · Q1 Planning"; no banner with Today in front; the About options carry the version; the crash alert has Restart Deska and Quit and no number in its text; a saved UI state round-trips through the route, keeps eight recent issues and survives a settings cache reset; with the Settings window's user agent the page has no sidebar, tabs along the top and asks for its height; a link to another page there goes to the main window and one to Settings from the main window goes to the Settings window; in a browser ⌘, opens the page; a hidden sidebar is still hidden after a reload.
- **Acceptance (desktop, macOS):** Quick Add hides on Add and on Esc, the same page comes back with the text after Esc; ⌘, opens the Settings dialog in the main window and a second ⌘, leaves the one dialog open; the menu bar icon is absent by default and shown when the setting is on; a crashed page and a stopped server each log the alert; `nativeTheme.themeSource` follows the theme; recent issues and a hidden sidebar survive a relaunch.
- **Not run where this was built (Linux):** everything in the line above, the panel over a full-screen app, the Dock menu and the icon in the menu bar.

### DP5 — Motion that keeps up with the keyboard
- §4.12 "Motion", `docs/UI-PASS.md` §5. No migration, no new setting.
- **Acceptance (mocks and unit):** the tokens hold the three durations, the one curve for entering and leaving and `--motion`; under reduced motion `--motion` is 0, the two longer steps are 100 ms and no duration is zero; every distance and scale in the entrance and exit keyframes is multiplied by `--motion`; the reduced-motion rule limits transitions and never turns an animation off; no `duration-<number>` class, no second easing class and no reduced-motion media query anywhere under `components/`; the completion pop is gone and the checkbox calls its toggle on the click; a bare modifier is not a key press and a move with unchanged screen coordinates is not a pointer move; a popover's origin is the corner at its trigger. In the browser: after `j` the focused row has its final colour on the next frame with no transition, and a hover fades again once the pointer moves; ⌘K, Quick Add and the shortcuts sheet have no animation in and are gone on the frame after Esc; an ordinary dialog still fades out in 100 ms; a task completed with the pointer is complete in data, saved and offers Undo while its copy is still closing, and its row is in no query; a refused save leaves no Undo behind; an undo entry that is forgotten runs nothing; completed with `E`, nothing closes; a 100 ms load shows no placeholder and a slow one shows rows 38 px tall; with reduced motion the sync glyph keeps turning, a panel fades in without moving and both a popover and a panel leave in 100 ms; a card dropped by the pointer glides and ends with nothing of the glide left on it, a card dropped by the keyboard does not glide.

### DP6 — Visual system and words
- §4.12 "Visual system and words", `docs/UI-PASS.md` §2, §9 and §12. No migration.
- **Acceptance (mocks):** no visible box on Home, a list, the board, Today, Insights, the New menu, the New Task dialog or the issue panel computes to both a border and a depth shadow; every page has one `h1`, and no button or link outside a dialog and the window's tools has the New button's fill; New on My Issues starts a task with no date and on Today one due today; the New menu lists its seven items, greys New Issue… with the reason while writes are off, and makes a project, a label, a task view and a view; the sidebar has no action button, Search is in the window's tools and the bell comes before Back and Forward; Projects and Labels are hidden while empty; each empty state has a button; "Clear All" is hidden with one filter and shown with a filter and a search; Display holds "Save as View…" and "Reset to Default"; Ask opens beside the list and steps aside for an issue; Settings › Appearance changes the mode, the accent and "My default", and they persist.
- **Acceptance (unit, part 2):** every `EmptyHint` has an action or is `pending`; only the listed files draw a filled button; the sidebar imports none of the moved controls; the page's defaults reach `openCompose`; each AI surface renders the Suggestion mark; Settings has Appearance after General, with its three entries, and Account under General; no component shows `e.message` or a bare status, and `requestProblem` / `problemText` give a sentence with a next step.
- **Acceptance (mocks, part 3):** "Mac Accent" draws the page in the accent the bridge reports, follows a change without a reload, and "Deska" puts the green back; each Insights chart has a summary line, a label per point and arrow-key movement with one Tab stop; a table column resizes by drag and by keyboard, the cells follow, the view is modified and Save stores the width, a reload draws it, and a double-click and "Reset Column Widths" put the standard widths back.
- **Acceptance (unit, part 3):** every macOS accent, black and white give accent tokens that keep 4.5:1 for text and for the filled button's ink in both modes; the accent watcher reports a change once; a stored theme is kept and a new install is "Mac Accent"; the chart summaries and point labels are written from the data; a view's widths survive the URL, a save and a copy, are clamped, drop back to nothing at the standard width, and the schema refuses anything else; the icon master has two colours and no shadow, gradient or bitmap, its green is the default `--brand`, the `.icns` holds each size as a PNG of that size, and the Dock icon picks its variant from light, dark and the icon style.
- **Acceptance (unit):** no class list under `components/` or `app/` has both a border and a depth shadow; the floating layers have a shadow, the side panels have no gradient strip, a board card has no shadow; `--ok` differs from `--brand` in both modes and no colour theme overrides it; `--ok` is 3:1 and `--ok-text` 4.5:1 on the surface and on its own tint; the done colour is used only in the files that mark something finished; `accent-color` and `caret-color` follow the accent; no `font-mono` on a line that prints an issue number; no paragraph is set in `text-d2xs`; headings balance; `Page` renders its title as the `h1`; every command of the palette, every `Dialog` label and every native menu label is in Title Case.

### DP7 — Links that last
- §4.12 "Links that last". No migration, no new setting.
- **Acceptance (unit):** each link form parses to its place; some forty links that are not one of the forms (another scheme, an unknown form, extra parts or parameters, the API, credentials, a port, text that is not state) parse to nothing; `add` carries one line cut to 500 characters and nothing but text; every link the page writes is read back to the place it was copied from; both sides list the same sections; the scheme is declared for the bundle; the menus have Copy Link to This Page, Copy Deska Link, Copy GitHub Link and a task's Copy Link, and a copied task carries its link.
- **Acceptance (mocks):** Copy Link to This Page copies `deska://page/backlog`, then the same with the list's state after the layout changes, and `deska://issue/101` on an issue's page; an issue's row menu and ⌘K copy both links; a task's Copy Link and a drag of its row carry `deska://task/<id>`; `/quick-add?text=…` shows the text on one line, sends no request that writes, and Enter then creates one task; markup in the text stays text; an issue link from the bridge opens the side panel on the page that is open.
- **Acceptance (Electron, macOS):** `open-url` with each form goes to its place; `add` opens Quick Add with the text and the task count is unchanged; four links that are not forms change nothing and the log has the "ignored" line without the link.

### DP8 — Updates and distribution (Stage A)
- §4.12 "Updates", §1.3. No migration; one new desktop pref (`autoUpdateCheck`, off) and `update-state.json`.
- **Acceptance (unit):** versions compare by number (`1.10.0` is newer than `1.9.9`, an unreadable version is never newer); a check asks only for this repository's latest release; newer is "available", the same, older or no release at all is "up to date"; offline, a 5xx, a rate limit and an unreadable answer each give a sentence with a next step and no raw error; a draft or pre-release is refused and a download link outside this repository's releases is replaced by the Releases page; the sheet shows the notes as plain lines with Download and Later, and only Download opens a page; with the automatic check off nothing is fetched; on, it fetches at most once in 24 hours, tells once per version and stays silent on failure; the move offer is made for a packaged Mac build outside Applications, once; the menu has Check for Updates… under About; the pref is off unless stored as `true`.
- **Acceptance (mocks):** Settings › Desktop shows the Updates row; opening the page checks nothing; Check for Updates… shows "available", "latest version" and a failure in turn; the automatic check is unchecked and ticking it stores the pref; the login-approval warning shows for `requires-approval` (DP4's test).
- **Acceptance (Electron, macOS):** with a canned release, Check for Updates… answers "available", the log has the version and the release page and never the notes, and nothing was asked at launch.
- **Acceptance (Update Now, 1.6.2):** unit: a copy that can't replace itself says why; a wrong size, checksum, app, version, seal or macOS is refused with the installed app untouched; too little disk space is said before the download; the swap waits for the exit, and puts the old app back when the new one can't be moved in; only a folder the update made is removed. Electron, macOS: a copy of the packaged app updates itself from a real disk image, the new version starts on the same data and nothing is left behind; a download that doesn't match changes nothing.

### After design pass 2 — The sidebar's width and its rail
- §4.12 "The sidebar's width and its rail". No migration: two more fields in the stored window state (`sidebarCollapsed`, `sidebarWidth`). One new command, `sidebar.collapse`.
- **Acceptance (unit):** a width is a whole number between the limits and the standard is stored as none; a drag follows the pointer between the limits, makes the rail under the snap point and keeps the width the drag began with; out of the rail the sidebar is full at that width; the keys on the edge step, reach the limits, make and open the rail and reset; the rail is at least as wide as the traffic lights; the window state keeps both fields and refuses a width outside the limits; the View menu has Collapse Sidebar to Icons / Expand Sidebar with ⌥⌘S.
- **Acceptance (mocks):** the edge resizes the sidebar by drag, keyboard and double-click and a reload keeps the width; dragged far left the sidebar is 76 px, its links keep their names and have tooltips, and it has no headings, stars, repository line or project; the button, the command and the edge open it at the width it had; a reload keeps the rail; Collapse shows a hidden sidebar as the rail; the drawer of a narrow screen is the full sidebar.

### v1.6.1 — Five closing and planning moments
- §4.3 the end of a walk, §4.5 planning preview and sprint replay, §4.9 the timeline, §4.10 a finished day. No migration, no new route; the scope-added route also answers `added` and `done`.
- **Acceptance (unit):** the end of a walk names each change, ignores an undone edit and counts an issue in every group it belongs to; a replayed day has the numbers as of its end in the viewer's time zone, an added issue is missing before its day, and a done Status counts from when it was set; the day plan keeps the plan's order, goes around meetings and timed tasks, never starts in the past and says what does not fit; the preview equals the load after the move and keeps every row in place.
- **Acceptance (mocks):** a walk with one Priority, one snooze and the rest skipped ends with those counts, and the second pass adds to them; the default team scopes Release Planning, and Move all moves only that team's issues; ticking a leftover changes the next Release's preview, sends nothing and does not move the list, with writes on and off; the slider shows an earlier day and comes back; a dashed block plans the task at its time with Undo; the last task done turns Home to evening and Undo turns it back.

---

# Part 6 — Test list (all pass for D14)

- Desktop: launch, quit, relaunch persistence, window close keeps the app running, local server rejects a missing secret and a wrong `Host`.
- Connection: every §3.3 state, offline, 5xx, rate limit.
- Mapping: suggested, changed, renamed and deleted fields.
- Issues: load, every filter, saved views, Copy/Import view, empty vs loading vs error.
- Sprint view and parent progress, including partial and out-of-cache children.
- Tasks: create, edit, complete, recurrence, reminders, quick add, global shortcut, sections, persistence, backup/restore.
- PR removal didn't break shared code.
- The token never appears in logs, renderer, exports or backups.
- No mutating GitHub call in a `DESKA_WRITES=off` build (request-log assertion across E2E).
- Leak guard passes on every commit and in CI.
- Home: every count on the summary line equals its page's count, a zero count is left out; tabs, sprint panel and the H2 lists with their caps; the sidebar groups; the start page.
- Calendar: helper fixtures (status, calendars, window, fields dropped), prefs and unknown IDs, overlap columns, all-day band, declined filter, window growth, DST, midnight, next-meeting line, Join allowlist parity with main, both routes, Settings → Calendar, Home panel states, the arrows from today to day 14, planning on the Home panel (slot and snap, resize limits, keyboard moves, Undo patches, tasks beside meetings, `duration_min` in the service and the database, drag from My work in e2e), tasks-only mode, axe in both themes, 390 px.
