# Deska 1.5.1

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.5.1

Plan tasks on the Home calendar, pin tabs, Settings as pages you can search, Back and Forward you can see and reach, and three fixes. One database migration: tasks get a planned length.

### Plan tasks on the Home calendar

- **Step through the days.** The Calendar panel's arrows move a day at a time, from today to 14 days ahead, and **Today** jumps back. Later days are titled by their weekday.
- **Drop a task on the grid.** Drag a task from any task list onto the grid and it gets that day and time. It lands on the quarter hour under the pointer, drawn 30 minutes long, beside any meeting in that slot.
- **Move, resize, clear.** Drag a task's block to another time, drag its bottom edge to change its length, or drop it above the grid to clear its time. Each change has Undo.
- **Keyboard.** On a focused block, ⌥↑ / ⌥↓ move it 15 minutes, ⌥← / ⌥→ move it a day (the panel follows, the time stays), and ⌥⇧↑ / ⌥⇧↓ change its length.
- **Tasks with no time.** Tasks due on a later day with no time are listed above that day's grid, ready to drag in.
- **Nothing is written to your calendar.** A drop sets the task's own due date and time in Deska, so a Today task dropped on Thursday leaves Today.

### Pinned tabs

- **Pin a tab** with the pin button that appears on hover, or with right-click → Pin tab. Pinned tabs sit at the left of the strip, in the order you pinned them.
- **A pinned tab doesn't close.** It has no ×, and ⌘W, a middle click and Delete only say how to unpin it. It never enters the ⌘⇧T reopen list.
- **Small until you need it.** A pinned page tab collapses to its page's icon and shows its name and an unpin button on hover. A pinned issue tab keeps its number and title.
- **Drag tabs anywhere.** Any tab can be dragged to any place in the strip. Dropping one among the pinned tabs pins it; dragging a pinned tab past the first unpinned one unpins it.
- Pinned tabs take their places in ⌘1–⌘9, count toward the 30-tab limit, and come back pinned the next time you open Deska.

### Settings in pages

- **One page per section.** General, GitHub, Project and fields, Calendar, AI, Desktop and Data each have their own page, so Back and Forward work between them. Settings opens on the page you last had open.
- **Search the settings.** The search box above the pages finds individual settings, grouped by page. Choosing one opens its page and flashes the row.
- **⌘K** lists the settings pages too: type "backup" to reach Data.
- The settings themselves are unchanged: the same controls, applied as you change them.

### Back and Forward

- **Buttons.** ← → sit above the content, top left, and grey out when there is nowhere to go.
- **More ways to step.** ⌘← / ⌘→ outside a text field, next to ⌘[ / ⌘]; Go › Back and Go › Forward in the menu bar; and the mouse's back and forward buttons, also on a mouse whose driver sends them as a gesture.
- **Issues in the side panel are steps.** Every issue or task the side panel shows is a step in the tab's history: Back returns to the one before, Forward brings it back. Walking a list with J/K while the panel is open stays one step, and closing the panel drops its steps, so Back never reopens it.
- **The side panel's own ← Back button is gone.** The tab's Back does the same.

### Fixed

- **Quick add's `#` suggestions.** Typing `#` in quick add lists matching issues. A five-digit number such as #15040 was drawn over the issue's title; the number now has its own column.
- **Links in issues and comments.** Any `https://` link now opens in your default browser, including a link to an external document in an issue's description or a comment. Before, only GitHub and calendar meeting links did; anything else did nothing. Non-https links, and links carrying credentials, stay blocked.
- **Bulk edits that GitHub saves later.** When GitHub is slow or rate-limited, Deska queues an edit and sends it later. Bulk edit and "move to the next Release" counted a queued edit as done, and one that then failed flipped back without a word. They now say how many edits are still saving, and report once more when those are through: how many were saved, or which issues failed and why.

Everything from 1.5.0 is still included.

## Install

1. Download `Deska-1.5.1-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
2. Open it. See below: the app is not signed with a Developer ID yet.
3. Connect GitHub with a fine-grained personal access token or your GitHub CLI login, pick your repository and project, and map the fields. [`docs/handoff.md`](https://github.com/gunzaj/deska/blob/main/docs/handoff.md) lists the exact permissions, for read-only use and for writes.
4. For meetings, open Settings → Calendar and click "Connect calendars" when you want them.

## How to open an app without a Developer ID

Deska is signed ad hoc, not with a Developer ID, and isn't notarized, so macOS blocks the first launch.

1. In Applications, **right-click Deska → Open**, then click **Open** in the dialog.
2. If there is no Open button: try to open it once, then go to **System Settings → Privacy & Security**, scroll to Security, and click **Open Anyway** next to Deska.
3. If macOS says the app is damaged (it was downloaded in a browser), run once in Terminal:
   ```bash
   xattr -dr com.apple.quarantine /Applications/Deska.app
   ```

You only do this the first time after each update. Because the signature is ad hoc, macOS can ask for Calendars access again after an update.

## Known limitations

- No auto-update: new versions are on the Releases page.
- One repository and one project at a time. macOS only.
- No editing of issue titles or bodies. Comments can be posted, not edited or deleted.
- Deska reads only calendars Calendar.app already has, so a calendar account it can't see there doesn't appear here either.
- The Calendar panel shows one day at a time, up to 14 days ahead. There is no week view and no Planner page yet.
- A task's length is set by resizing its block or with ⌥⇧↑ / ⌥⇧↓; the task panel has no length field yet. The mouse can't drop a task outside the hours the grid shows; the keyboard and the task's time field can.
- Relationships: only issues Deska has synced can be linked (none from other repositories), a new issue can't be created as a sub-issue, and sub-issues can't be reordered.
- At most 30 tabs. A tab that is not shown does not keep unsaved text.
- The quick-add window can't link issues (`#1234` stays text); the in-app quick add can.
- Ramble needs an OpenAI-compatible transcription endpoint or a local dictation app's server; that app must be running with its local API on, recordings stop after two minutes and uploads are capped at 25 MB.
- A saved task view holds one label and can be deleted but not edited.
