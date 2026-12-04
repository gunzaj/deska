# Deska 1.5.4

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.5.4

Ten colour themes, one scheduler for a task's due date, panels that close with an animation, and three fixes. No database migration.

### Colour themes

- **Ten themes.** Deska (the default), Vault, Bitcoin, Lakers, Czech, Nord, Dracula, Graphite, Sakura and Solarized. Pick one from the swatches in the user menu, or with "Theme: …" in the command palette.
- **Each works in light and in dark.** The System / Light / Dark switch is now labelled "Appearance", and the theme sits under it. They are two settings: every theme has a light and a dark side.
- **Surfaces and the accent only.** A theme re-tints the page and the brand colour. Status colours, priorities and charts stay as they are, so they read the same in every theme.
- **Kept.** The theme is still there after you quit and reopen Deska.

### One scheduler for the due date

- **One button.** A task's due date is one button ("Tomorrow 15:00") in the task panel, quick add and the quick-add window. It opens a scheduler: a "Type a date" box, Today, Tomorrow, the weekend, Next week and No date, a month grid, and the time and the repeat under it.
- **Type the date.** The box reads what quick add reads: "tomorrow 3pm", "fri", "20 oct", "every weekday at 9". A date typed over the old one moves the task and keeps its time and repeat. Text that isn't a date says so and saves nothing.
- **Keyboard.** The up and down arrows walk from the box through the quick dates into the month grid, and Tab reaches the time and the repeat, also in quick add.
- **The same dates everywhere.** The reschedule menu on a task row is the same scheduler without the time and the repeat. Ramble's rows and the triage snooze dialog take a typed date too; a snooze starts tomorrow at the earliest.

### Motion

- **Panels and dialogs close with an animation.** Dialogs and popovers fade out; the issue panel, the task panel and the menu drawer slide out. They used to vanish.
- **Rows fade on hover.** Issue and task rows, menu options and sidebar rows fade their colour. Nothing moves.
- **The menu drawer comes from the left.** On a narrow window it used to slide in from the right, like a side panel.
- **Reduce motion is respected.** With "Reduce motion" on in macOS, nothing animates.

### Fixed

- **"Database in use" after a normal quit.** Quitting left a lock file behind. A later launch could take it for a running Deska and offer to restore a backup or start empty, and either choice moved a healthy database aside. Quitting now removes the lock, and a leftover lock from a process that is gone is recognised. When the database really is open in another Deska, the dialog offers only Try again and Quit. Two copies of Deska (or a sync in Terminal) starting at the same moment can no longer both open the database.
- **One broken panel no longer takes the window with it.** An error while drawing a page, the issue panel, the task panel or Home's calendar replaced the whole window. Now that page or panel shows a message with "Try again", and the sidebar, the tabs and everything else keep working.
- **An AI spinner that never stopped.** When an AI job was lost, for example after Deska's server restarted, its spinner kept spinning. It now ends with a message.

Everything from 1.5.3 is still included.

## Install

1. Download `Deska-1.5.4-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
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
- A theme does not colour the native window's background, which keeps the default palette.
