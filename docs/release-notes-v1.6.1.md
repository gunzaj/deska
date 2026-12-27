# Deska 1.6.1

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.6.1

A redesign of Home, the sidebar, the task lists and the issue details, help with closing out a triage queue, a sprint and a day, a choice of which notifications you get, quicker new issues, and a fix for typing in Quick Add. One database migration (notification settings); it runs on first launch, after the automatic backup.

### Issue details

- **One view, no tabs.** The title stays at the top and the comment box at the bottom. In between: the fields, Relationships, the AI suggestion, tasks, sub-issues, the description, then the activity.
- **Jump to activity.** The top bar shows "Activity" with the count and scrolls to the thread. Filter it to All, Comments or History; the choice is kept per issue while Deska is open.
- **Every field on top.** Status, Priority, Type, Release, your project's fields, Milestone, then Assignees, each as its name over its value. Assign to Me is in the Assignees field. On a window at least 720 px tall the fields stay in place while you scroll.
- **Choose the fields.** Settings → Project and fields turns off the ones your project doesn't use, such as Milestone. Status is always shown.
- **Labels and Close Issue** share the last row of the fields card. Relationships is its own card, with an Edit button.
- **Expand or open in a tab.** The issue side panel has two buttons at the top: Open Full Page shows the issue as the whole page, and Open in New Tab opens it in a tab behind this one and keeps the panel open (⇧-click switches to the tab; ⌘↩ does the same from the keyboard).
- **New issues start filled in.** The New Issue form opens with Status set to To do and Team set to your "My default" team (Settings → Appearance). Change either before you create the issue, or clear it.

### Triage, planning and sprints

- **The end of a triage walk** lists what became of each issue: how many you handled, a filter per kind of change, and every issue with its change in words. Go Through the N Not Changed walks only the ones you left.
- **Preview the next Release.** In Release Planning, tick leftovers to see what they would add to the next Release, in total, per person and per value of your first dimension. It works with writes off too, and nothing is sent until you move them.
- **Release Planning follows your team.** With a "My default" team set, the load, the leftovers, the preview, the search and Move all cover that team only. Issues with no team are hidden. Turn off the team chip on the page to see and move everything.
- **Sprint replay.** Drag the time bar on a sprint page back to an earlier day to see the numbers as they stood at its end, and what was finished and added that day. Back to Now or Escape returns.
- **Plan My Day has a timeline.** Today's calendar grid sits beside the plan and offers free times around your meetings and planned tasks. Take one, drag it elsewhere, or plan them all, with one Undo. Deska finds the times on your Mac and sends no calendar data to the AI model.
- **Shorter Risk section.** On a Release page it is one row with the two counts. Show Issues opens the lists.
- **Sprint progress bars** mark work in progress with a thin line after the green, and hovering shows the share per Status.
- **Board cards** on a Release page no longer repeat that Release.

### Home, the sidebar and tasks

- **Home** opens on a summary card with the date and a count for each kind of work, over a small landscape that follows light and dark. Each panel has a glyph, and the active My work tab uses the accent colour.
- **A finished day.** When Today is clear and you completed something, the summary says how many tasks you finished and the landscape turns to evening.
- **Needs attention and At risk** are easier to read in narrow panels: the title has its own line in Needs attention, and an At risk row opens the issue wherever you click it.
- **The active page stands out** in the sidebar and the icon rail, in the accent colour with a marker on its edge. A project whose name starts with an emoji uses it as its icon.
- **All Tasks** (after Inbox, and in ⌘K) lists every open task, sub-tasks included, grouped by Overdue, Today, Upcoming and No date.
- **Change a task from its row.** Set the due date, project or priority without opening the task, each with Undo.
- **Density.** List appearance offers Comfortable and Compact.
- **Progress.** Today can show how much of the day is done. A project shows progress once you tick Track this project.

### Insights and ⌘K

- **Insights** bars use the colours of your types, labels and fields, and show the percentage next to the count. The Opened vs closed chart adds the net change when you hover over a week.
- **⌘K** marks the selected row in the accent colour.

### Notifications

- **Completed tasks leave the bell.** A reminder goes away once its task is completed, and comes back if you undo. For a repeating task only that occurrence's reminder goes.
- **Choose what you get.** Settings → Notifications (also linked from the bell) has four switches: reminders for your own tasks, reminders for tasks linked to GitHub issues, watched issues and watched views. Off means no bell entry and no notification.

### Fixes

- **Typing in Quick Add types.** On a Mac, letters and keys typed in the Quick Add window no longer run Deska's shortcuts: "a" no longer opened Assign… and brought the main window forward. ⌘Z undoes your typing, not your last change in the main window.
- **Release pickers start with the current Release.** The new-issue form, the issue panel and bulk edit list the current Release, the coming ones soonest first, then the last three that ended. The issue panel still shows the issue's own Release, however old.
- **One Status icon.** A Status whose name starts with an emoji no longer shows both the icon and the emoji in the issue details.
- **Escape closes one thing at a time.** Closing the issue panel with Escape no longer also acts on the page behind it.
- **Task lists redraw less.** Editing one task no longer redraws every other row.

Everything from 1.6.0 is still included.

## Install

1. Download `Deska-1.6.1-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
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

You only do this the first time after each update. Because the signature is ad hoc, macOS can ask for Calendars access again after an update.

## Known limitations

- Updates are not installed for you: Check for Updates… opens the release page, and you replace the app yourself.
- One repository and one project at a time. macOS only.
- Descriptions don't render math, Mermaid diagrams or code colouring.
- No editing of issue titles or bodies. Comments can be posted, not edited or deleted.
- An issue's history is read from GitHub each time: the offline, cached description has none, and an issue with more than 1,000 changes shows the first 1,000.
- Deska reads only calendars Calendar.app already has, so a calendar account it can't see there doesn't appear here either.
- The Calendar panel shows one day at a time, up to 14 days ahead. There is no week view and no Planner page yet.
- Meeting links: one occurrence of a repeating meeting that is deleted or moved more than 14 days away keeps its last title and time, without "Removed from calendar". A meeting whose calendar gives it a new ID is found again only when its title and times are unchanged. A repeating task's link moves on only when the meeting repeats in step with the task.
- A task's length is set by resizing its block or with ⌥⇧↑ / ⌥⇧↓; the task panel has no length field yet. The mouse can't drop a task outside the hours the grid shows; the keyboard and the task's time field can.
- Relationships: only issues Deska has synced can be linked (none from other repositories), a new issue can't be created as a sub-issue, and sub-issues can't be reordered.
- Sprint replay covers the issues in the sprint now, so one that was taken out is in no day's numbers. Changes from before Deska's first sync count as from the start.
- The summary after a triage walk compares each issue before and after, so a change that a sync brought in meanwhile counts too.
- At most 30 tabs. A tab that is not shown does not keep unsaved text, except what the task panel keeps.
- An unsent task comment, comment edit or sub-task line is kept until you quit Deska, not across a relaunch.
- The quick-add window can't link issues (`#1234` stays text); the in-app quick add can.
- Ramble needs an OpenAI-compatible transcription endpoint or a local dictation app's server; that app must be running with its local API on, recordings stop after two minutes and uploads are capped at 25 MB.
- A saved task view holds one label and can be deleted but not edited.
- A checklist saved from an Ask answer has at most 50 sub-tasks. Deska does not remember that an answer was saved, so opening the answer again offers both saves again.
- Settings opened from an old `/settings/…` address appears over the start page, not over the page you were on.
