# Deska 1.5.1

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.5.1

Back and Forward you can see and reach, and three fixes. No database migration.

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
- The Calendar panel shows one day. There is no week view, no task drag and drop, and no link to a Planner page yet.
- Relationships: only issues Deska has synced can be linked (none from other repositories), a new issue can't be created as a sub-issue, and sub-issues can't be reordered.
- At most 30 tabs. A tab that is not shown does not keep unsaved text.
- The quick-add window can't link issues (`#1234` stays text); the in-app quick add can.
- Ramble needs an OpenAI-compatible transcription endpoint or a local dictation app's server; that app must be running with its local API on, recordings stop after two minutes and uploads are capped at 25 MB.
- A saved task view holds one label and can be deleted but not edited.
