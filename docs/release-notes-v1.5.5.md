# Deska 1.5.5

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.5.5

An AI answer can be copied or kept as a task, and a reminder's date and time use Deska's own pickers. No database migration.

### Keep an Ask answer

Until now an answer stayed in its dialog. You could read it and nothing else. Under every answer in "Ask about this list" and in an issue's "Ask about this issue" there are now three buttons.

- **Copy.** Copies the answer as markdown, so its lists and issue numbers survive a paste into GitHub, a chat or a doc.
- **Save to task.** Creates a task in your Inbox with your question as the title and the answer as the description. A task saved from an issue links that issue.
- **Save as checklist.** Shown when the answer names issues. It creates the same task with one sub-task per issue, in the answer's order, and each sub-task links its issue. Tick them off as you decide what to do with each one. A checklist has at most 50 sub-tasks; a longer answer saves its first 50 and says so.
- **Undo and open.** Both saves show a toast with Undo. One Undo removes a checklist with all its sub-tasks. After saving, the button opens the task.
- **Nothing is sent.** Copying and saving send nothing to the model and nothing to GitHub.

### Reminders

- **The same pickers as the due date.** A reminder at a set date and time still used the browser's own date and time input. It now has the date field and the hour and minute grids the due date has. Type "fri" or "20 oct", or pick from Today, Tomorrow, Next week and the month grid.
- **The time is optional.** A reminder without one is set for 09:00, as before. Days before today can't be picked.

Everything from 1.5.4 is still included.

## Install

1. Download `Deska-1.5.5-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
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
- Meeting links: one occurrence of a repeating meeting that is deleted or moved more than 14 days away keeps its last title and time, without "Removed from calendar". A meeting whose calendar gives it a new ID is found again only when its title and times are unchanged. A repeating task's link moves on only when the meeting repeats in step with the task.
- A task's length is set by resizing its block or with ⌥⇧↑ / ⌥⇧↓; the task panel has no length field yet. The mouse can't drop a task outside the hours the grid shows; the keyboard and the task's time field can.
- Relationships: only issues Deska has synced can be linked (none from other repositories), a new issue can't be created as a sub-issue, and sub-issues can't be reordered.
- At most 30 tabs. A tab that is not shown does not keep unsaved text, except what the task panel keeps (above).
- An unsent task comment, comment edit or sub-task line is kept until you quit Deska, not across a relaunch.
- The quick-add window can't link issues (`#1234` stays text); the in-app quick add can.
- Ramble needs an OpenAI-compatible transcription endpoint or a local dictation app's server; that app must be running with its local API on, recordings stop after two minutes and uploads are capped at 25 MB.
- A saved task view holds one label and can be deleted but not edited.
- A checklist saved from an Ask answer has at most 50 sub-tasks. Deska does not remember that an answer was saved, so opening the answer again offers both saves again.
- A theme does not colour the native window's background, which keeps the default palette.
