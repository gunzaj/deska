# Deska 1.6.2

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.6.2

Write an epic and split it into tickets without leaving Deska, three improvements to tasks, clearer reminders, a long list of bug fixes, and updates with one click. One small database migration runs by itself on the first start, after a backup.

### Break Down

Break Down and the changes under Issues need Settings → GitHub writes; nothing is created or changed until you press the button.

- **Break an issue down into sub-issues.** Open an issue and choose Break Down… next to its sub-issues. Type one ticket per row, or paste a list to get one ticket per line. Set Type, Milestone and your project's fields once for all of them, then create them together.
- **Let AI draft the tickets.** With AI assist on, Suggest Tickets reads the issue and proposes up to 12 tickets and the questions the issue leaves open. Add a note to say how to split it. Every suggestion is a row you can edit or remove, and what you wrote yourself stays.
- **Nothing is made twice.** If GitHub refuses one ticket, Deska stops there, says why, and goes on from that ticket when you press Create again. Your list is kept if you close the dialog.

### Issues

- **Edit the title and the description.** Use the pencil beside each. If someone changed the text on GitHub meanwhile, Deska shows both versions and asks before it overwrites anything.
- **New sub-issues.** New Sub-issue… opens the New Issue form under the issue, with its team and milestone filled in. The New Issue form can also take a parent. "Add sub-issue" is now called Add Existing.
- **Issue templates.** The New Issue form offers your repository's templates when it has any.

### Tasks

- **Edit a saved task view.** Edit View… on the view's page changes its name and filters. Until now you had to delete it and start again.
- **Say how long it takes.** Quick add reads "3pm for 45m", "for 1h30" or "for half an hour", and the task has that length in the Home calendar. A length needs a time: without one the words stay in the title.
- **Link issues from the Quick Add window.** Type `#` and a number or part of a title, paste an issue link, or use Link Issue, as in the app.

### Reminders

- **Missed reminders are not lost.** Reminders that came due while Deska was closed for more than a day show once when you open it, marked "Missed reminder from 14 Oct".
- **Archived projects stay quiet.** Tasks in an archived project, and their sub-tasks, no longer remind you.

### Updates

- **Update Now.** Check for Updates… can install the new version for you: Deska downloads it, checks it against the release on GitHub and asks before it restarts. If anything fails, you keep the version you have. This starts with the update after 1.6.2, so 1.6.2 itself is the last one you install by hand.

### Fixes

- **Labels, milestones and issue types deleted on GitHub leave Deska.** They used to stay in the pickers, where choosing a deleted label could create it again. They go within a day.
- **Turning GitHub writes off cancels the edits still waiting.** They used to go out when writes came back on.
- **Importing a file never turns GitHub writes on.**
- **Autosave no longer puts older text over newer text** in a task.
- **Complete on an old reminder** completes the day the reminder was for, not the next one.
- **A sprint shows 100% only when nothing is left.**
- **Pasted issue links are recognised.** Pasting a link to an issue of your repository into quick add links the issue; before, the link stayed in the title.

Everything from 1.6.1 is still included.

## Install

1. Download `Deska-1.6.2-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
2. Open it. See below: the app is not signed with a Developer ID yet.
3. Connect GitHub with a fine-grained personal access token or your GitHub CLI login, pick your repository and project, and map the fields. [`docs/handoff.md`](https://github.com/gunzaj/deska/blob/main/docs/handoff.md) lists the exact permissions, for read-only use and for writes.
4. For meetings, open Settings → Calendar and click "Connect Calendars" when you want them.

## How to open an app without a Developer ID

Deska is signed ad hoc, not with a Developer ID, and isn't notarized, so macOS blocks the first launch.

1. In Applications, **right-click Deska → Open**, then click **Open** in the dialog.
2. If there is no Open button: try to open it once, then go to **System Settings → Privacy & Security**, scroll to Security, and click **Open Anyway** next to Deska.
3. If macOS says the app is damaged (it was downloaded in a browser), run once in Terminal:
   ```bash
   xattr -dr com.apple.quarantine /Applications/Deska.app
   ```

You do this once, for a version you download in a browser. Updates you install with Update Now should open without it. Because the signature is ad hoc, macOS can ask for Calendars access again after an update.

## Known limitations

- Update Now needs Deska in a folder your account can change, such as Applications, and about 1.2 GB of free space while it works. macOS may ask you to allow Deska under Privacy & Security → App Management.
- One repository and one project at a time. macOS only.
- Descriptions don't render math, Mermaid diagrams or code colouring.
- Comments can be posted, not edited or deleted.
- An issue's description is edited as a whole: there is no merge when someone else changed it, and its checkboxes can't be ticked in place.
- An unsaved description and an unfinished Break Down list are kept until you quit Deska, not across a relaunch.
- An issue's history is read from GitHub each time: the offline, cached description has none, and an issue with more than 1,000 changes shows the first 1,000.
- Deska reads only calendars Calendar.app already has, so a calendar account it can't see there doesn't appear here either.
- The Calendar panel shows one day at a time, up to 14 days ahead. There is no week view and no Planner page yet.
- Meeting links: one occurrence of a repeating meeting that is deleted or moved more than 14 days away keeps its last title and time, without "Removed from calendar". A meeting whose calendar gives it a new ID is found again only when its title and times are unchanged. A repeating task's link moves on only when the meeting repeats in step with the task.
- A task's length is set in quick add, by resizing its block or with ⌥⇧↑ / ⌥⇧↓; the task panel has no length field yet. The mouse can't drop a task outside the hours the grid shows; the keyboard and the task's time field can.
- Relationships: only issues Deska has synced can be linked (none from other repositories), and sub-issues can't be reordered.
- Sprint replay covers the issues in the sprint now, so one that was taken out is in no day's numbers. Changes from before Deska's first sync count as from the start.
- The summary after a triage walk compares each issue before and after, so a change that a sync brought in meanwhile counts too.
- At most 30 tabs. A tab that is not shown does not keep unsaved text, except what the task panel keeps.
- An unsent task comment, comment edit or sub-task line is kept until you quit Deska, not across a relaunch.
- Ramble needs an OpenAI-compatible transcription endpoint or a local dictation app's server; that app must be running with its local API on, recordings stop after two minutes and uploads are capped at 25 MB.
- A saved task view holds one label.
- A checklist saved from an Ask answer has at most 50 sub-tasks. Deska does not remember that an answer was saved, so opening the answer again offers both saves again.
- Settings opened from an old `/settings/…` address appears over the start page, not over the page you were on.
