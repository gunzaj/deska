# Deska 1.5.2

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.5.2

An issue's history in its panel, a due time you can type, rescheduling a task from its row, and two smaller changes. No database migration.

### Issue history

- **Changes between the comments.** The issue panel's Activity list now shows what happened to the issue, not only its comments: labels, assignees, milestone, title, issue type, close and reopen, the project it was added to and each Status move, parent, sub-issue and blocking links, and the issues, pull requests and commits that mention it.
- **One line each.** Who, what and when, in the order things happened: "moved this from To do to In progress in Roadmap". Labels one person adds in one go share a line, and the header counts both: "1 comment · 10 changes".
- **Links.** An issue Deska has opens in Deska. A pull request, a commit or an issue in another repository opens on GitHub.
- **Read only.** Deska reads the history and changes nothing. If it can't be read, the description and the comments still show, with the reason.

### Due time and rescheduling

- **Type the due time.** The due time is a text field that takes "9", "930", "9:30" or "2pm", with a panel of hours and five-minute steps to pick from. It is in the task panel, quick add and Ramble.
- **Reschedule from the row.** The due date on a task row is a button. Its menu offers Today, Tomorrow, the weekend, next week, any day from a month grid, or no date. The due time is kept, each change has Undo, and the task panel stays closed.
- **More reminder offsets.** 2, 4, 6 and 12 hours before, and 1 week before.

### Also new

- **The Created toast opens the issue.** After you create an issue, click the "Created #12." toast to open it in the side panel (⌘-click: a new tab).

### Fixed

- **Keyboard shortcuts dialog.** A label too long for one line ran over the rows above and below it. A row now grows with its label.

Everything from 1.5.1 is still included.

## Install

1. Download `Deska-1.5.2-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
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
- An issue's history is read from GitHub each time: the offline, cached description has none, and an issue with more than 1,000 changes shows the first 1,000.
- Deska reads only calendars Calendar.app already has, so a calendar account it can't see there doesn't appear here either.
- The Calendar panel shows one day at a time, up to 14 days ahead. There is no week view and no Planner page yet.
- A task's length is set by resizing its block or with ⌥⇧↑ / ⌥⇧↓; the task panel has no length field yet. The mouse can't drop a task outside the hours the grid shows; the keyboard and the task's time field can.
- Relationships: only issues Deska has synced can be linked (none from other repositories), a new issue can't be created as a sub-issue, and sub-issues can't be reordered.
- At most 30 tabs. A tab that is not shown does not keep unsaved text.
- The quick-add window can't link issues (`#1234` stays text); the in-app quick add can.
- Ramble needs an OpenAI-compatible transcription endpoint or a local dictation app's server; that app must be running with its local API on, recordings stop after two minutes and uploads are capped at 25 MB.
- A saved task view holds one label and can be deleted but not edited.
