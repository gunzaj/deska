# Deska 1.6.0

A macOS app for working with GitHub Issues and a GitHub Project: filtering, fast triage, parent issue progress, a sprint view, and personal tasks that stay on your Mac.

**Writes are possible, and off until you turn them on.** Deska stays read-only until your token has write permissions and you switch on Settings → GitHub writes.

## What's new in 1.6.0

Deska behaves like a Mac app now: a full menu bar, right-click menus, a window that remembers itself, and links other apps can open. Settings is a dialog over the page you are on, and task descriptions show their formatting as you type. No database migration.

### The window and the menu bar

- **A full menu bar.** Every command is in a menu: Deska, File, Edit, View, Go, Issue, Task, Window and Help. The menus follow the page, so an item that does not apply is greyed, and write items stay greyed while GitHub writes are off.
- **Undo is named, and outlives its toast.** Edit › Undo says what it undoes ("Undo Complete Task") and still works after the toast is gone. Deleting a task no longer asks first; Undo brings it back with its links and labels.
- **Closing the window hides it.** The red button and ⌘W on the last tab hide the window. The Dock icon, Window › Deska (⌘0) or launching Deska again bring it back with its tabs, scroll position and open panels as they were. ⌘Q quits.
- **The window remembers its place**: size, position, maximised and full screen.
- **A Mac title bar.** The traffic lights sit in the sidebar, which uses the system's sidebar material. Selections turn grey while another app is in front.
- **The sidebar resizes.** Drag its edge between 184 and 420 px, or double-click the edge for the standard width. Dragged far left it becomes a rail of icons (View › Collapse Sidebar to Icons, ⌥⌘S). View › Hide Sidebar (⌃⌘S) hides it. Deska remembers all three across launches.

### Settings is a dialog

- **Over the page you are on.** Settings opens in the middle of the window and the page behind stays where it was. It keeps one size from page to page.
- **Opens with ⌘,**, from Deska › Settings…, from the sidebar's Settings row, from ⌘K, and from every "Settings" link in the app, at the page that link is about.
- **Appearance has its own page**: light or dark, the accent colour and "My default". Your GitHub account is under General.
- **Escape closes it.** With a search open, the first Escape ends the search.

### Right-click, drag and copy

- **Right-click an issue, a task, a sidebar page or a project** for its menu. A right-click on ticked rows acts on all of them.
- **⌘C on a row** copies it as text, as a link and as its GitHub address, so it pastes well anywhere. Dragging a row out of a list carries the same.
- **Drop text or a link on Inbox** to open Quick Add with it.
- **Hide from Sidebar** hides one page or project. Customize Sidebar lists what is hidden.
- **Right-click on text** gives spelling suggestions, Look Up, Cut, Copy and Paste.

### Deska on the desktop

- **Quick Add is a panel.** It takes the keyboard without bringing Deska to the front, floats over a full-screen app, and keeps half-typed text for ten minutes after Esc.
- **A Dock menu**: Quick Add Task, New Issue…, Today, Inbox, Triage and Sync Now.
- **A menu bar icon**, off until you turn it on in Settings › Desktop: today's count, your first tasks, Quick Add and Sync Now.
- **Reminders say more.** A notification's title is the task; its body says when it is due, the linked issue and the project. Snooze 1 Hour is one of its actions, and no banner shows while Today is in front.
- **One alert when something stops.** If the local server or a window's page stops, "Deska stopped unexpectedly" offers Restart Deska or Quit.
- **Settings › Desktop** gains Send Test Notification, Open Notification Settings…, a warning while macOS waits for you to approve Open at Login, and Backups › Show in Finder.

### Links that last

- **`deska://` links** open an issue, a task, a page with its filters, a saved view, or Quick Add with text. Copy Link to This Page and Copy Deska Link put one on the pasteboard.
- **A link can only show a place or fill in Quick Add.** It never changes anything on its own.

### Updates

- **Check for Updates…** in the Deska menu and Settings › Desktop tells you when a newer release exists and shows its notes, with a Download button that opens the release page. Nothing is downloaded or installed for you.
- **An automatic check**, off by default, looks at most once a day.
- **Move to Applications.** The first launch from a disk image or Downloads offers once to move Deska there.

### Look and words

- **Home says each fact once.** A summary line replaces the tiles: the date, then what is due, overdue or waiting for triage, each a link to its page.
- **The accent follows the Mac.** "Mac Accent" is the default for a new install and uses the colour from System Settings › Appearance.
- **Increase Contrast and Reduce Transparency** are respected: stronger borders and text, a thicker focus ring, solid surfaces.
- **Quieter motion.** Nothing the keyboard does animates, completing a task waits for nothing, and Reduce Motion fades instead of freezing.
- **Icons that answer the pointer.** Refresh and plus turn a quarter on hover, the AI bolt flickers in the accent colour, and the bell rings once when a new notification arrives. Reduce Motion keeps them still.
- **Insights charts** have a summary line, labels and arrow keys. Table columns resize, and a saved view keeps their widths.
- **A new app icon**, flat, in the accent's green, with dark and tinted variants.
- **Commands are in Title Case**, as on the Mac ("Replace Token", "Reload Fields").

### Tasks and meetings

- **Descriptions show their formatting as you type.** In the task panel and in Quick Add, bold, italics, headings, lists, checklists, links and code are styled while you type, and the markdown symbols hide on every line but the one you are on. Tick a checklist item right in the editor. GitHub's shortcuts work: ⌘B, ⌘I, ⌘U, ⌘E, ⇧⌘X, ⇧⌘8, ⇧⌘7, ⇧⌘L and ⇧⌘. (quote).
- **Everything GitHub's markdown has.** Descriptions and notes render tables, quotes and alerts (`> [!NOTE]`), strikethrough, footnotes, `:emoji:`, @mentions and the HTML GitHub allows, such as `<ins>` for underline and `<kbd>`. An issue's description read from the cache while GitHub can't be reached renders the same way.
- **A task added from a meeting is due when the meeting starts.** "Add task" in a meeting's popover opens Quick Add with the date and time set to the meeting's start (the date alone for an all-day meeting). Change or clear it before saving. Linking a meeting to a task that exists still leaves its due date alone.

### AI

- **Claude Code's sign-in is watched.** Settings › AI says until when Claude Code is signed in, warns 7 days before the sign-in ends, and names `claude auth login`. An ended sign-in reads "not signed in" instead of the CLI's raw error.

### Fixes

- **Typing no longer runs menu shortcuts.** On a Mac, typing "a" in a field opened the Assignee picker, and Return, ?, ⌘Return and ⌘Delete could open, complete or delete. Keys typed in a field or with a dialog open now stay in the field.
- **The bell sits after the traffic lights**, with Back and Forward, whether the sidebar is full, a rail or hidden. The rail no longer squeezes the traffic lights, and its top reads as one title bar.
- **The list keeps its highlight.** With an issue open in the side panel, the row you point at or reach with J and K keeps the highlight when the list refreshes.
- **The open sub-issue is marked.** In a parent's sub-issue list, the child open in the side panel is highlighted, as in the lists and the board.
- **Focus on dropdowns.** A native dropdown reached with Tab now shows the focus border.
- **Sprint summary.** The Show/Hide summary button stays on the right when the summary is collapsed.

Everything from 1.5.5 is still included.

## Install

1. Download `Deska-1.6.0-universal.dmg` (Apple silicon and Intel) and drag Deska to Applications (replace the old version; your data stays).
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
- At most 30 tabs. A tab that is not shown does not keep unsaved text, except what the task panel keeps.
- An unsent task comment, comment edit or sub-task line is kept until you quit Deska, not across a relaunch.
- The quick-add window can't link issues (`#1234` stays text); the in-app quick add can.
- Ramble needs an OpenAI-compatible transcription endpoint or a local dictation app's server; that app must be running with its local API on, recordings stop after two minutes and uploads are capped at 25 MB.
- A saved task view holds one label and can be deleted but not edited.
- A checklist saved from an Ask answer has at most 50 sub-tasks. Deska does not remember that an answer was saved, so opening the answer again offers both saves again.
- Settings opened from an old `/settings/…` address appears over the start page, not over the page you were on.
