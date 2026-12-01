# Robustness implementation plan

**Status:** Proposed. This is the build order for [ROBUSTNESS-FIX-SPEC.md](ROBUSTNESS-FIX-SPEC.md). The audit findings and the acceptance cases stay there; this doc says what to build in each step, in what order, and how a step proves itself before the next one starts.

The audit spec is right about all six failures. Three things in it need reshaping before anyone writes code, and each reshape is recorded in the step that adopts it:

- Fix 1 is written like a general authorization system. The guarantee it actually needs is one revision counter and one dispatch lock.
- Fix 2 deletes the title/body lookup. The bug is adopting a found issue, not finding one. Keep the lookup, make it advisory.
- Fix 4 tracks intent per history entry. One outstanding request with the latest destination queued gets the same observable result for a fraction of the churn.

## Order at a glance

| Step | Source fix | What lands | Migration | Why here |
|---|---|---|---|---|
| 1 | Fix 3 | Backup export reads one snapshot | none | Independent, small, no behaviour change beyond the bug |
| 2 | Fix 6 | Task-scoped placement and label reads | none | Independent, small, measurable |
| 3 | Fix 1 | Write authorization revision, dispatch lock, cancellation | 0011 | The only P1 that breaks a promise the app makes in Settings |
| 4 | Fix 2 | Client-owned submission key, dispatch intent, unconfirmed outcome | 0012 | Reuses step 3's job context and terminal-outcome plumbing |
| 5 | Fix 4 | Tab navigation reconciles to the latest selection | none | Must land before 6, so a saved session reflects the selected tab |
| 6 | Fix 5 | Regular-request saves, coalescing, graceful flush on quit | none | Needs step 5's guarantee to be worth much |

Steps 1 and 2 are independent of everything and of each other. Steps 3 and 4 touch the same files and should not run in parallel. Step 6 changes the shutdown path, so it goes last while the desktop build is still quiet.

## Ground rules

These hold for every step.

- One step, one branch, one pull request, green before the next step starts. Do not stack the work on one branch: the write steps want a reviewable diff and the tab step will churn.
- No step removes an existing test. A test that encodes old behaviour gets rewritten in the same commit, and `docs/SPEC.md` gets the matching line, as the audit spec's verification section requires.
- Every acceptance case gets a test with a controllable boundary: a held response, a blocked query, a fake fetch, a stopped worker. A test that waits on timing does not count.
- Fictional fixtures only. `acme/widgets`, mock every GitHub call, never touch `private/`.
- The leak guard runs before every commit. `git config core.hooksPath .githooks` in a fresh worktree, and never `--no-verify`.
- Each step appends a line to `docs/PROGRESS.md` naming the files and the decisions a reviewer should look at.

## Step 1: Backup export reads one snapshot

**Source:** [ROBUSTNESS-FIX-SPEC.md §3](ROBUSTNESS-FIX-SPEC.md#3-export-backups-from-a-consistent-database-snapshot)

**Preflight.** Confirm PGlite accepts `BEGIN ISOLATION LEVEL REPEATABLE READ`. Drizzle's `db.transaction(fn, { isolationLevel: "repeatable read" })` passes the setting through to `BEGIN`, and PGlite is Postgres underneath, but nothing in the repo exercises it today. If PGlite rejects it, take a `pg_advisory_xact_lock` in the export transaction instead and note why in the commit. Do this before writing the rest of the step, because it changes the shape of the code.

**Changes.**

- `lib/backup/local-data.ts`
  - Move the table loop into one `db.transaction(..., { isolationLevel: "repeatable read" })`. Pass `tx` to every query. Today `exportLocalData` (line 131) issues one pool query per table, so a write can land between sections and tasks.
  - Discover tables once instead of per table: one `SELECT tablename FROM pg_tables WHERE schemaname = 'public'` inside the transaction, intersected with `LOCAL_TABLES`. That is one statement instead of a `to_regclass` probe per table, and it cannot disagree with itself mid-export.
  - Read the applied version inside the same transaction. Check `to_regclass('drizzle.__drizzle_migrations')` first, and only count when it exists. A failed statement aborts a Postgres transaction, so the current `try/catch` in `appliedSchemaVersion` (line 116) cannot be reused inside the transaction. Keep `schemaVersion()` as the fallback for the absent-table case, computed inside the transaction so a rollback cannot leave a failed state.
  - Compute `redactDeep`, `schemaVersion` and the document shape after the transaction commits. Today redaction happens in the return expression, which is after the reads; keep that ordering explicit so nobody moves a read after it.
- No caller changes. Daily, manual, pre-migration, pre-reset and Settings export all call `exportLocalData`, and `writeBackup` keeps calling it before it writes the file.

**Tests.**

- New `tests/backup/snapshot.pg.test.ts`.
  - Seed a project, a section and a task. Start `exportLocalData()` and a write that creates a section and a task concurrently. Assert the file never contains a task whose `section_id` is missing from `task_sections`. On PGlite the transaction serializes the writer completely, which proves the property structurally; the repeatable-read setting is what protects a real Postgres, so assert it too.
  - Assert with `onQuery` from `@/db` that `BEGIN` precedes the first table read and `COMMIT` follows the last, and that the applied-version count runs inside that window.
  - Rename `drizzle.__drizzle_migrations` away, export, rename it back. Assert the export succeeds, stamps the fallback version, and leaves no aborted transaction (the rename back must work).
  - Import the file into an empty database and assert zero foreign-key skips for the exported rows, with the placement included.
- Keep `tests/backup/files.pg.test.ts`, `local-data.pg.test.ts` and the round-trip test as they are.

**Acceptance change.** The audit spec asks for "task and section both present or both absent". That only holds when the writer creates both in one transaction. The test writes them as two calls, so the invariant that matters is one-directional: never a task whose section is missing from the file. A section with no tasks is harmless to import. Amend the spec text with the step.

**Done when.** Every export entry point holds a repeatable-read transaction, the migration-table fallback works without an aborted transaction, and the existing backup, retention and round-trip tests pass unchanged.

## Step 2: Task-scoped placement and label reads

**Source:** [ROBUSTNESS-FIX-SPEC.md §6](ROBUSTNESS-FIX-SPEC.md#6-load-task-filing-and-labels-by-task-id)

**Changes.**

- `lib/tasks/store.ts`: add two methods to `TaskRepo`.

  ```ts
  placementsFor(login: string, taskIds: string[]): Promise<Map<string, Placement>>;
  labelLinksFor(login: string, taskIds: string[]): Promise<Map<string, string[]>>;
  ```

  Both return an empty map for an empty `taskIds` without touching the database. Drizzle's `inArray` with `[]` emits invalid SQL, so the early return is load-bearing, not an optimisation.

- `lib/tasks/repo-postgres.ts`: implement with `and(eq(login), inArray(taskId, ids))`. The label read keeps its join to `taskLabels` for the owner check and adds the task-ID filter.
- `lib/tasks/repo-memory.ts`: filter `place` and `labelMap` by the ID set. Same shape as the Postgres result, same empty-map behaviour.
- `lib/tasks/service.ts`
  - Hydrate single-task responses (`get`, `update`, conflict, create) with `placementsFor` and `labelLinksFor` for one ID.
  - Batch create hydrates the whole batch with one call per relation, after the inserts commit.
  - The filing path at line 277 uses `(await repo.placements(me)).get(id)`. Replace it with the scoped read for that one task.
  - Leave `listTasks` (line 84) on the owner-wide reads. It returns every task with every placement and label, so scoping it changes nothing and would add a second query.
  - Leave the retention sweep at line 403 alone. It walks all placements by design.

**Tests.** New `tests/tasks/scoped.pg.test.ts`.

- Seed unrelated placements and labels in other projects. Use `onQuery` to capture statements.
- Create one task, then a 12-task batch across two projects. In both cases assert exactly one `SELECT` from `task_placements` and one from `task_label_links`, both filtered by `task_id`, and that neither is an `INSERT`, a `max(position)` query or a label creation.
- Assert single `get`, `update` and a conflict response make no owner-wide placement or label read.
- Cover a task with no placement (Inbox), a task with no labels, and a batch whose tasks land in different projects. Assert returned `projectId`, `sectionId`, `position` and `labels`.
- An empty ID list issues no query at all.
- Keep `tests/tasks/batch.pg.test.ts`, `undo.pg.test.ts` and `concurrency.pg.test.ts` green. They are the contract for batch atomicity and undo.

**Done when.** The 1-task and 12-task create paths issue the same number of hydration queries per relation, and every existing task test passes without edits.

## Step 3: Write authorization through dispatch

**Source:** [ROBUSTNESS-FIX-SPEC.md §1](ROBUSTNESS-FIX-SPEC.md#1-enforce-write-authorization-through-dispatch)

This is the largest step. Read it against the current code before starting: `lib/writes/gate.ts`, `lib/outbox/store.ts`, `lib/outbox/runtime.ts`, `lib/github/write-client.ts`, `app/api/settings/writes/route.ts`.

### What is actually broken

Four separate holes, and only the first is fixed by the audit spec's wording:

1. `setWritesOn(false)` (line 126) writes the setting and nothing else. Pending rows, including ones on backoff, survive the off period and ship when writes return. `failPendingEdits` exists and runs on token and project changes, but not here.
2. `GitHubWriteClient` takes the gate once at construction (`lib/github/write-client.ts:72`) and `writeClientFor` keeps clients for five minutes. A revocation leaves a client that still says yes.
3. `enqueueEdit` (`lib/outbox/store.ts:101`) never reads the gate or any revision. A request that passes the route check can insert a row after the revocation transaction commits, and the sweep never sees it.
4. Nothing orders the last authorization check against the start of the request, so a revocation can land in the gap.

### Design

**One revision counter.** `app_settings` gets the key `writes.revision`, an integer, seeded to 0 by the migration so the row always exists. It advances on every local transition that invalidates waiting work: writes off, token replace or disconnect, account switch, target change. A same-account CLI token refresh advances nothing; the client-level check in point 4 below covers it.

**Every revocation is one transaction.** The setting write, the revision bump, the sweep of waiting rows and the audit insert happen together. `failPendingEdits` already wraps the sweep and audit insert in a transaction (line 217); it grows a revision bump parameter and runs inside the same `tx`. A failure anywhere rolls back all of it, so a setting change is never published on a half-applied revocation.

**Enqueue binds the revision.** `enqueueEdit` becomes transactional: read the revision with `FOR SHARE`, insert the row with `auth_revision` set. A revocation takes the same row's `UPDATE` lock. So an enqueue either commits before the bump and is swept, or blocks until the bump commits and stores the new revision. There is no window where a job holds a dead context and escapes the sweep.

```ts
// enqueue, inside one transaction
const [{ value }] = await tx
  .select({ value: appSettings.value })
  .from(appSettings)
  .where(eq(appSettings.key, "writes.revision"))
  .for("share");
await tx.insert(outbox).values({ ...e, authRevision: Number(value) });
```

**One dispatch check, bound to the request start.** New `lib/writes/dispatch.ts`.

```ts
export async function guardedStart<T>(check: () => Promise<void>, start: () => Promise<T>): Promise<T>;
```

It holds an async mutex across `check()` and the call that creates the request, then releases. The network wait happens after release. Revocation takes the same mutex around its revision bump, so a request cannot start after a revocation completes, and a revocation cannot interleave inside a check-then-start pair. Put a comment on the limitation: the lock covers check plus request start, not the response, which is what the audit spec asks for.

**The check reads current state.** `dispatchCheck(entry)` re-reads, every time:

- `writeGate()`: build, preference, current token, capabilities, pinned target
- the row's `auth_revision` against the current revision
- the client's token fingerprint against `localToken()`, so a client built before a CLI refresh cannot dispatch

**The client stops holding a gate snapshot.** `GitHubWriteClient` takes `check: () => Promise<WriteGate>` instead of `gate: Pick<WriteGate, "allowed">`, and calls `guardedStart(check, () => request(...))` at the top of every mutation method. `writeClientFor` keeps its five-minute cache; the check is what makes reuse safe. The fast path, followers, the drain loop and every step of a multi-step job all go through the same method, so there is one place to get right.

**Partial results stay.** Record a finished step before the next one starts (this already exists in `saveStep`). Before each later step, run `dispatchCheck`. A refusal marks the row terminal with `error_kind`.

**Terminal outcomes get a kind.** Add `error_kind text` to `outbox`, with `cancelled`, `partial`, `unconfirmed` and null for ordinary failures. Do not add a new status: `pending`/`sending`/`done`/`failed`/`conflict` is queried in several places (`listOpenEdits`, `listPendingCreates`, `claim`, `recoverSending`), and a sixth status ripples through all of them for no gain.

- `cancelled`: nothing was sent for the interrupted part.
- `partial`: an earlier step confirmed and a later one was refused or is unknown.
- `unconfirmed`: a create may have happened (step 4 uses this).

`failPendingEdits` writes `audit_log.result = 'cancelled'` for revocation sweeps and keeps `'failed'` for genuine failures. The audit `result` column is free text, so nothing else changes.

**Recovery respects the revision.** `recoverSending` checks the revision before it turns a `sending` row back into `pending`. A stale row goes terminal `cancelled` with its `step` and `result_json` intact, and never returns to `pending`.

**Legacy rows.** The migration leaves existing `done` and `failed` rows readable and untouched. Rows in `pending` or `sending` with no `auth_revision` become terminal `cancelled` with the message "This edit was queued before Deska could verify its authorization. Nothing was sent. Make the change again." Keep `result_json`, `step` and `issue_node_id` so a partial close still shows its close. Test with rows seeded at the pre-0011 shape.

**Fail closed on a failed transition.** If the revocation transaction throws, its effects roll back, so the old revision and the old setting stay consistent. `setWritesOn` must not return a success body before the commit; read the gate after it. Add a test that forces the transaction to throw and asserts the switch is unchanged and no writes dispatch.

### UI, which the audit spec leaves out

Turning writes off now cancels waiting edits. A bare toggle that eats work is a bad surprise, so:

- `GET /api/settings/writes` returns `waiting`: the count of `pending` rows.
- The Settings toggle confirms before turning off when `waiting > 0`: "Turn off GitHub writes? N waiting edits will be cancelled. Nothing is sent."
- Cancelled rows appear in `components/issue/edits.tsx` (it reads `GET /api/outbox`) with their `error_kind` and reason, not only in the audit log.
- The audit log view, if it filters by `result`, accepts `cancelled`.

### Migration 0011

One Drizzle migration, generated then reviewed:

- `outbox.auth_revision integer` (nullable, no default)
- `outbox.error_kind text` (nullable)
- insert `app_settings` key `writes.revision` with `0` if absent
- the legacy-row sweep described above, as SQL, so it runs before the app starts

No index. The revision is read by primary-key lookup on `app_settings` and compared per row.

### Tests

New `tests/writes/dispatch.pg.test.ts` and `tests/writes/revision.pg.test.ts`, plus additions to `tests/outbox/worker.test.ts` and `tests/writes/gate.pg.test.ts`.

1. One edit on backoff, writes off, then on. Row stays failed with `error_kind = 'cancelled'`, one audit row with `result = 'cancelled'`, and the mock sees zero requests.
2. Block the first mutation of a drain, turn writes off, release. The first result is recorded and the second mutation never starts. Repeat for a fast-path follower and for a delayed client retry. The client retry case is the one the gate provider fixes.
3. Close succeeds, writes off before the Status update. The close result survives, Status is never sent, the response says partial (`error_kind = 'partial'`), and a restart with writes on does not resume the job.
4. Enqueue racing a revocation. Old revision cannot dispatch even when the new context allows writes. Cover a same-account CLI refresh (revision preserved, client fingerprint forces reacquisition) and a revocation transaction that throws (nothing published, writes fail closed).
5. A build with writes off sends no mutations, asserted on the mock's request log, not on the button state.
6. Legacy migration test: seeded pre-0011 rows in every status, assert done and failed are readable, pending and sending are terminal `cancelled` with their step and result kept.

### Done when

The four acceptance cases in the audit spec pass with the tests above, no mutation can start without running the same check, and a revocation is visible to the user before it destroys work.

## Step 4: Retry-safe issue creation

**Source:** [ROBUSTNESS-FIX-SPEC.md §2](ROBUSTNESS-FIX-SPEC.md#2-make-issue-creation-safe-to-retry)

### Design

**The client owns the key.** `components/issue/create-issue.tsx` generates a `submissionKey` per intentional submission, keeps it for retries of that submission, and generates a new one after success or after the user starts over. It sends `submissionKey` in the body. A resubmit after a lost HTTP response reuses it, which is the whole point: today the endpoint mints a fresh `randomUUID()` (`lib/outbox/create.ts:123`), so the retry makes a second job and a second issue.

**The durable key is global.** `idempotencyKey = submissionKey`, not namespaced by user. The row already stores `user_id`. Step 4's migration adds `auth_target text` (the pinned target at submit time) and `request_hash text` (a hash of the normalized payload).

**Replay rules.** On insert conflict, load the existing row and compare:

| Case | Response |
|---|---|
| Same key, same user, same target, same payload hash | Return the stored job and outcome, even if the cache's choices changed since |
| Same key, any difference | `409`, generic body, no other context's job in the response |
| Same key, row was cancelled by a revocation | Return its terminal outcome. A replay cannot create a replacement job |

The route already maps statuses (`app/api/issues/route.ts`): keep 201 done, 202 queued, 409 conflict, 502 failed. Add 409 for the mismatch cases.

**Record dispatch intent before the create.** Before `client.createIssue`, persist the step `create-dispatched` with no result. `saveStep` already writes a step without touching `result_json` when the result argument is undefined. After GitHub returns a valid node ID and number, persist `create-issue` with `{ nodeId, number }`. Every later step reads the node ID from `entry.result`, which it already does at `lib/outbox/worker.ts:201`.

**No automatic retry after an unconfirmed dispatch.** If the step is `create-dispatched` and there is no result, the job ends `failed` with `error_kind = 'unconfirmed'` and the audit spec's message: "Deska could not confirm whether the issue was created. Check GitHub before starting a new submission." A retry with the same key returns that outcome without another create call. The only automatic retry is a failure proven to have happened before dispatch: an error thrown before the intent step was written.

**Keep the lookup, demote it.** `findCreatedIssue` (`lib/github/write-client.ts:467`) stays, but it no longer feeds an adoption. If it finds a candidate, the job still ends unconfirmed, and the message names the candidate: "Deska could not confirm whether the issue was created. An issue with this title and body already exists (#412), but Deska did not touch it. Check GitHub before starting a new submission." No project add, no field write, no `onStep`. That keeps the hint and removes the failure the audit found, where the worker adopted the earlier issue and edited it.

**Legacy rows.** Migration 0012 marks existing `op = 'create'` rows with `attempts > 0` and no `result_json` as `failed` with `error_kind = 'unconfirmed'`, per the audit spec's conservative rule. A create that never dispatched (`attempts = 0`) stays retryable.

**Later-step failures keep the number visible.** `submitCreate` already refreshes the cache when the job failed but made an issue. Extend the response body so the form can render "Created #N, but adding it to the project failed" from `entry.result` and `error_kind = 'partial'`.

**Unconfirmed outcomes need a surface.** A failed create has no issue, so `components/issue/edits.tsx` (which is per issue) cannot show it, and `listPendingCreates` only returns pending and sending. Add:

- `GET /api/outbox?op=create&unconfirmed=1` returning title, stored candidate number if any, created time.
- A compact "Issues Deska could not confirm" block in Settings → GitHub with the title, "Open on GitHub", and Dismiss.
- Dismiss sets `outbox.dismissed_at`, a new column in migration 0012. Dismissing does not change the outcome; it only clears the list.

### Migration 0012

- `outbox.auth_target text`
- `outbox.request_hash text`
- `outbox.dismissed_at timestamptz`
- the legacy create sweep

### Tests

New `tests/outbox/create-key.pg.test.ts`, additions to `tests/outbox/create.pg.test.ts` and `tests/e2e/create.spec.ts`.

1. Two concurrent POSTs with the same key make one job and at most one mock create request. A retry after a lost HTTP response returns the original outcome.
2. Same key with a changed payload, a different account or a different target returns 409 and creates no job. The body contains no other job's fields.
3. Two distinct keys with identical title and body make two jobs and two issues.
4. Lost remote response with an earlier identical issue in the mock: job ends `unconfirmed`, zero project additions, zero field changes on the earlier issue, zero repeat creates. Cover restart after the intent step, a pre-dispatch failure (safe to retry), and a legacy interrupted row.
5. Failure after the confirmed issue is saved: only the remaining steps run on that issue, and the form shows the number.
6. Replay of a cancelled create returns the terminal outcome and makes no replacement.

### Done when

A resubmit cannot create a second issue, a lost response cannot make Deska touch someone else's issue, and the user always learns the issue number when one exists.

## Step 5: Reconcile tab navigation

**Source:** [ROBUSTNESS-FIX-SPEC.md §4](ROBUSTNESS-FIX-SPEC.md#4-reconcile-tab-navigation-with-the-most-recent-selection)

### Design change

The audit spec tracks intent per history entry. Build the simpler design it offers as an alternative: one outstanding tab-driven request, latest destination queued.

Today `components/app/tab-store.ts:88` keeps `pending: { url, at }` with no owner, and `components/app/tabs.tsx:160` navigates with `router.replace(u, { scroll: false })`. Overlapping replaces cannot be told apart, so the completion carries no identity. Give it one.

- `requested: { id: number; tabId: string; entryIndex: number; url: string } | null` and a monotonic `requestSeq`.
- `go(url)` records a request and calls `navigate`. While a request is outstanding, a newer `go` replaces `requested.url` but does not navigate again. On completion, if the committed URL differs from `requested.url`, issue the next navigation. That is the queued latest destination.
- On observing a URL, commit it only when it matches the outstanding request and that request is still current. Otherwise reconcile: navigate to the selected tab's committed entry. A superseded request is dropped without touching history, title or scroll.
- A redirect applies only when its request is current, its tab still exists, and the tab's active entry is the one that asked.
- Scroll restoration stores its request id and cancels when superseded.
- An observed URL that matches no outstanding request means the user navigated (a sidebar link, a back gesture). Commit it to the selected tab as today. Explicit precedence for the latest user action, as the audit spec requires.

Keep `lib/client/tabs.ts`'s history rules for normal navigation, query edits, panel open and close, Back and Forward. This step changes only how completions reconcile.

### Tests

- `tests/client/tab-store.test.ts`: A → B → A before B commits, late B changes neither tab and the display settles on A. A → B → C. Repeated URLs across tabs. Close a tab during its navigation. A redirect on a superseded request.
- `tests/e2e/tabs.spec.ts`: hold the issue request, switch to All issues, release, assert URL and content agree with the selected tab and the issue tab still opens its own page. A sidebar click during a delayed switch wins.
- Existing keyboard and panel history specs unchanged and green.

### Done when

A late completion cannot replace the selected tab's page, and every existing tab and history test passes without edits.

## Step 6: Persist large sessions and flush on quit

**Source:** [ROBUSTNESS-FIX-SPEC.md §5](ROBUSTNESS-FIX-SPEC.md#5-persist-large-tab-sessions-and-save-on-desktop-quit)

### Design

**Regular requests, one in flight.** In `components/app/tab-store.ts:100-110`, drop `keepalive: true` and add a small saver:

```ts
let inflight: Promise<void> | null = null;
let latest: string | null = null; // newest snapshot, unsaved
let sent: string | null = null;   // last acknowledged body

function save() {
  latest = JSON.stringify(serialize(state));
  if (!inflight) inflight = drain();
}

async function drain() {
  try {
    while (latest && latest !== sent) {
      const body = latest;
      try {
        const res = await fetch("/api/settings/tabs", { method: "POST", headers: { "content-type": "application/json" }, body });
        if (!res.ok) throw new Error(String(res.status));
        sent = body;
      } catch {
        break; // `latest` stays set; the next debounce or change retries
      }
    }
  } finally {
    inflight = null;
  }
}
```

`save()` runs from the existing 400 ms debounce. One in flight means a later snapshot can never land before an earlier one, so the "late request overwrites newer" case cannot happen by construction. Mark it in a comment, because someone will be tempted to parallelise it.

**Pagehide fallback keeps a byte budget and a timestamp.** Keep the unload path if it survives the regular-request change, but measure `new TextEncoder().encode(body).length` and skip above 60 KiB, under Chromium's 64 KiB cap. Add `savedAt` to the body; the route ignores a save older than the stored one, so a fallback cannot replace a newer acknowledged snapshot.

**Graceful flush on window close and quit.** In `desktop/main.ts`:

- `before-quit` currently stops the server and waits up to 5 s (line 622). Insert a flush before it: `webContents.send('deska:flush-tabs')`, wait for a `tabs-flushed` ack with a 2 s bound, then stop the server.
- `win.on('close')` for the last window does the same with `e.preventDefault()`, guarded by a `closing` flag so the re-close does not loop.
- If the renderer or server never answers, log the failure, surface a toast in the renderer when it is alive, and continue shutdown. The last acknowledged save is the floor.
- Expose the event through the preload bridge as a no-data listener, following the calendar `onChanged` pattern. No new IPC method, no data crossing the bridge.

Keep `ui.tabs`, the saved format, `parseSaved`, and the tab and history limits. Do not trim entries to fit an unload budget.

### Tests

- `tests/server/tabs-route.test.ts`: a valid multibyte session above 64 KiB if the route has a limit, and an oversized body rejected with 413. Measure bytes after JSON escaping, not characters.
- `tests/client/tab-store.test.ts`: a fake fetch that resolves out of order. Assert the latest snapshot wins, a failed save leaves the snapshot eligible, and only one request is in flight.
- `tests/electron/smoke.spec.ts`: change the active tab and quit before the debounce, relaunch, assert the active tab and its Back and Forward history. Close and reopen the window. A server that never acknowledges still shuts down inside the bound.
- Run the Electron quit tests against the desktop build, with the sandbox off (see the D12 and D14 notes in `PROGRESS.md`).

### Done when

A 64 KiB-plus session persists through the normal save and a quit, and a forced quit loses at most the unsent debounce.

## What changes in the audit spec

Update the audit spec in the step that adopts each change.

| Audit spec | Change | Step |
|---|---|---|
| §1 "Bind each new write job to the authorization context", "apply one dispatch check to ... every mutation" | Reword to the revision counter and the guarded-start helper. The general context object is not built. | 3 |
| §1 "Use a new Drizzle migration for the durable job revision" | Two migrations, 0011 for the revision and outcome kind, 0012 for the create key columns. One per pull request. | 3, 4 |
| §1 has no user-facing requirement | Add the writes-off confirmation, the cancelled rows in the outbox list and the `waiting` count. | 3 |
| §2 "Remove the title/body/time lookup" | Keep the lookup as an advisory candidate. It never adopts, adds to a project or writes a field. | 4 |
| §2 has no surface for an unconfirmed create | Add the Settings block and the dismiss column. | 4 |
| §3 acceptance "both present or both absent" | One-directional invariant: no task whose section is missing. | 1 |
| §4 "Associate tab-driven navigation with its originating tab and history entry", per-entry reconcile | One outstanding request with the latest destination queued. Same observable acceptance. | 5 |
| §5 no failure signal | Add the byte measurement and the visible flush failure. | 6 |

## Definition of done, every step

Run the repository's checks in this order and paste the results into the pull request:

1. `pnpm typecheck`
2. `pnpm lint`
3. `pnpm test` (unit and database)
4. `pnpm test:e2e` for the mocked browser projects (the suite runs one project at a time; see the CI note in `PROGRESS.md`)
5. `pnpm desktop:build` and `pnpm test:desktop` when the step touches `desktop/` or the tabs route
6. The leak guard, via the pre-commit hook

Then:

- `docs/SPEC.md` carries the behaviour change, with a `[Robustness …]` line per changed rule, matching the style the fix passes already use.
- `docs/PROGRESS.md` gets a line under the dated list, naming the step, the files and any decision a reviewer should challenge.
- The audit spec's acceptance case for that step is ticked, or the plan records why it was reshaped.

## Residual risks

- **PGlite serialisation.** Step 1's test proves the snapshot property structurally on PGlite, where one connection serialises the writer. The repeatable-read setting is the part that protects a real Postgres, and no test in this repo runs one. Call it out in the commit.
- **The dispatch lock is in-process.** The app is one process by design (SPEC §2), so this is correct today. If a second writer process ever appears, the lock needs a database-backed form. Note it in `docs/security.md`.
- **Two migrations in one pass.** 0011 and 0012 both touch `outbox`. Take a backup before each migration in testing and confirm the pre-migration backup restores on the previous build.
- **The Electron flush depends on the renderer being alive.** A crashed renderer cannot flush. The last acknowledged save is the floor, and the audit spec accepts that.
- **Advisory create lookup.** It costs one search request per unconfirmed create. It never writes. If it turns noisy against real repositories, remove it in a follow-up; the conservative outcome does not depend on it.
