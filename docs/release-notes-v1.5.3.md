# Deska 1.5.3

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.5.3

A task can link the calendar meetings it is for, and the task panel saves what you type by itself. One database migration (a new table); Deska takes a backup before it runs.

### Tasks for a meeting

- **Link a task to a meeting.** "Link meeting" in the task panel and in quick add offers today's meetings and the next 14 days. Typing `@` and part of a meeting's name in quick add does the same. A task can link up to 20 meetings.
- **From the meeting.** Click a meeting on Home: its popover lists the tasks linked to it, with checkboxes, and has "Add task". Drag a task from My work onto a meeting to link it; the task's date and time stay as they are, and the toast has Undo.
- **A chip on the task.** A linked meeting shows on the task row and in the task panel as "Weekly sync · Thu 10:00". Click it for the meeting's popover, with Join and Open in Calendar. A meeting that is over reads "ended".
- **A count on the meeting.** A meeting's block on Home shows how many of its tasks are open, and a check when all are done.
- **Links follow the calendar.** When a meeting is renamed, moved to another time or moved to another calendar, the chip follows. A deleted meeting's chip says "Removed from calendar" and stays until you unlink it.
- **One occurrence.** A link to a repeating meeting is to one day's meeting. When you complete a repeating task, its link moves on to the meeting's next occurrence if that is the same number of days later (a weekly task for a weekly meeting); Undo moves it back.
- **Nothing is written to your calendar.** Deska still only reads it. A link never changes the task's due date, and a meeting never completes a task.

### Tasks save themselves

- **No more Save button.** A task's title and description are saved about a second after you stop typing, and at once when you close the panel, open another task or leave the field. Closing the panel in the middle of a sentence loses nothing.
- **Esc keeps your text.** In the description, Esc, ⌘↵ or a click elsewhere closes the editor; a line under it says "Saving…" or "Saved". To take something back, use ⌘Z while typing. An empty title is not saved.
- **If a save fails,** the text stays in the field with "Not saved", and is sent again with your next edit or when you close the panel.
- **Unsent text waits for you.** A comment you didn't post, a comment you were editing and a sub-task line you didn't enter are there again when you reopen the task.

### What Deska now keeps

- **A copy of a linked meeting's title and times.** Until now Deska kept nothing from your calendar. For a meeting you link, the title, start, end and calendar are stored in the local database, and so in backups and exports, so the chip still reads right when the calendar can't be read. Meetings you don't link are still never stored.
- **AI.** Plan my day and Tidy Inbox name a task's linked meetings by title and time.

Everything from 1.5.2 is still included.

## Install

1. Download `Deska-1.5.3-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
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
