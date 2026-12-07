import { describe, expect, it } from "vitest";
import { isMenuCommand, ROW_ONLY_COMMANDS } from "../../desktop/menu-state";
import { INBOX_OPTION, isSeparator, issueRowMenu, parseRowMenu, rowMenuTemplate, sidebarPageMenu, sidebarProjectMenu, taskRowMenu, type RowMenuEntry, type RowMenuItem, type RowMenuPick } from "../../desktop/row-menus";

const PRIORITIES = [
  { id: "p0", name: "P0" },
  { id: "p1", name: "P1" },
];
const issue = (over: Partial<Parameters<typeof issueRowMenu>[0]> = {}) => issueRowMenu({ count: 1, watched: false, writes: true, sprints: true, priorities: PRIORITIES, ...over });
/** Labels in order, "―" for a separator: the menu as it reads. */
const labels = (items: RowMenuItem[]) => items.map((i) => (isSeparator(i) ? "―" : i.label));
const entry = (items: RowMenuItem[], command: string): RowMenuEntry => {
  const found = items.find((i): i is RowMenuEntry => !isSeparator(i) && i.command === command);
  if (!found) throw new Error(`no item ${command}`);
  return found;
};
const everyEntry = (items: RowMenuItem[]): RowMenuEntry[] => items.flatMap((i) => (isSeparator(i) ? [] : [i, ...(i.submenu ?? [])]));

describe("right-click menus (DESIGN-PASS-2 §6)", () => {
  it("an issue row", () => {
    expect(labels(issue())).toEqual(["Open in New Tab", "Open on GitHub", "―", "Add to Tasks", "Assign…", "Priority", "Move to Sprint…", "―", "Copy Deska Link", "Copy GitHub Link", "Watch"]);
    expect(entry(issue(), "issue.priority").submenu).toEqual([
      { label: "P0", command: "issue.priority", arg: "p0", enabled: true },
      { label: "P1", command: "issue.priority", arg: "p1", enabled: true },
    ]);
  });

  it("three selected rows: the labels say so", () => {
    expect(labels(issue({ count: 3 }))).toEqual(["Open in New Tabs", "Open on GitHub", "―", "Add to Tasks", "Assign…", "Priority", "Move to Sprint…", "―", "Copy Deska Links", "Copy GitHub Links", "Watch"]);
  });

  it("watched issues offer Stop Watching", () => {
    expect(entry(issue({ watched: true }), "issue.watch").label).toBe("Stop Watching");
  });

  it("items that write to GitHub are greyed with the gate off, not hidden", () => {
    const off = issue({ writes: false, movable: true });
    expect(labels(off)).toEqual(labels(issue({ movable: true })));
    for (const c of ["issue.assign", "issue.priority", "issue.sprint", "issue.move"]) expect(entry(off, c).enabled, c).toBe(false);
    // Reading, copying, watching and local tasks do not write to GitHub.
    for (const c of ["issue.openTab", "issue.github", "issue.addTask", "issue.copyDeskaLink", "issue.copyLink", "issue.watch"]) expect(entry(off, c).enabled, c).not.toBe(false);
  });

  it("no Sprint field greys Move to Sprint; no Priority options greys Priority", () => {
    expect(entry(issue({ sprints: false }), "issue.sprint").enabled).toBe(false);
    expect(entry(issue({ priorities: [] }), "issue.priority").enabled).toBe(false);
  });

  it("a board card that can change column has its move menu, for one card", () => {
    expect(labels(issue({ movable: true }))).toContain("Move to Column…");
    expect(labels(issue())).not.toContain("Move to Column…");
    expect(entry(issue({ movable: true, count: 2 }), "issue.move").enabled).toBe(false);
  });

  it("a task row", () => {
    const menu = taskRowMenu({ done: false, projectId: "x", projects: [{ id: INBOX_OPTION, name: "Inbox" }, { id: "x", name: "Errands" }] });
    expect(labels(menu)).toEqual(["Complete", "Edit", "Schedule", "Move to Project", "―", "Copy", "Copy Link", "―", "Delete"]);
    expect(entry(menu, "task.schedule").submenu?.map((s) => [s.label, s.arg])).toEqual([["Today", "today"], ["Tomorrow", "tomorrow"], ["Next Week", "next-week"], ["Pick Date…", "pick"]]);
    // The project the task is in is ticked.
    expect(entry(menu, "task.project").submenu).toEqual([
      { label: "Inbox", command: "task.project", arg: INBOX_OPTION },
      { label: "Errands", command: "task.project", arg: "x", checked: true },
    ]);
    expect(entry(taskRowMenu({ done: true, projectId: null, projects: [] }), "task.complete").label).toBe("Mark as Not Done");
  });

  it("a sidebar page and a sidebar project", () => {
    expect(labels(sidebarPageMenu({ favorite: false }))).toEqual(["Open in New Tab", "―", "Add to Favorites", "Hide from Sidebar", "―", "Customize Sidebar…"]);
    expect(labels(sidebarPageMenu({ favorite: true }))).toContain("Remove from Favorites");
    expect(labels(sidebarProjectMenu())).toEqual(["Rename…", "Add Section", "―", "Hide from Sidebar"]);
  });

  it("every item names a command from the one list the menu bar uses", () => {
    const all = [...issue({ movable: true }), ...taskRowMenu({ done: false, projectId: null, projects: [{ id: "x", name: "X" }] }), ...sidebarPageMenu({ favorite: false }), ...sidebarProjectMenu()];
    for (const e of everyEntry(all)) expect(isMenuCommand(e.command), e.command).toBe(true);
    // And each command the menu bar leaves out is in one of these.
    const used = new Set(everyEntry(all).map((e) => e.command));
    for (const c of ROW_ONLY_COMMANDS) expect(used.has(c), c).toBe(true);
  });
});

describe("what main accepts from the page", () => {
  it("keeps a well-formed menu", () => {
    const menu = issue({ count: 3, watched: true });
    expect(parseRowMenu(JSON.parse(JSON.stringify(menu)))).toEqual(menu.map((i) => (isSeparator(i) ? i : { ...i, ...(i.enabled === true ? {} : {}), ...(i.submenu && { submenu: i.submenu }) })).map(strip));
  });

  it("drops what is not an item, an unknown command, an empty label and a second level of submenu", () => {
    const raw = [
      null,
      "Open",
      { label: "", command: "issue.open" },
      { label: "Quit", command: "app.quit" },
      { label: "  Copy\n Link  ", command: "issue.copyLink", arg: 7 },
      { separator: true },
      { label: "Priority", command: "issue.priority", submenu: [{ label: "P0", command: "issue.priority", arg: "p0", submenu: [{ label: "Deeper", command: "issue.open" }] }, { separator: true }] },
    ];
    expect(parseRowMenu(raw)).toEqual([{ label: "Copy Link", command: "issue.copyLink" }, { separator: true }, { label: "Priority", command: "issue.priority", submenu: [{ label: "P0", command: "issue.priority", arg: "p0" }] }]);
    expect(parseRowMenu("menu")).toEqual([]);
  });

  it("a label is one short line, and a menu has at most 40 items", () => {
    const [long] = parseRowMenu([{ label: `Open ${"x".repeat(200)}`, command: "issue.open" }]) as RowMenuEntry[];
    expect(long!.label).toHaveLength(60);
    expect(parseRowMenu(Array.from({ length: 80 }, () => ({ label: "Open", command: "issue.open" })))).toHaveLength(40);
  });
});

describe("the native menu", () => {
  it("shows shortcuts without registering them, and reports what was chosen", () => {
    const picks: RowMenuPick[] = [];
    const template = rowMenuTemplate(issue(), (p) => picks.push(p));
    const byLabel = (label: string) => template.find((i) => i.label === label)!;
    // ⌘↩ is the page's: a menu that registered it would take it from a text field.
    expect(byLabel("Open in New Tab")).toMatchObject({ accelerator: "CmdOrCtrl+Enter", registerAccelerator: false });
    expect(byLabel("Assign…")).toMatchObject({ accelerator: "A", registerAccelerator: false });
    for (const i of template) if (i.accelerator) expect(i.registerAccelerator, String(i.label)).toBe(false);
    expect(template.filter((i) => i.type === "separator")).toHaveLength(2);

    (byLabel("Add to Tasks").click as () => void)();
    const p1 = (byLabel("Priority").submenu as { label: string; click: () => void }[])[1]!;
    p1.click();
    expect(picks).toEqual([{ command: "issue.addTask" }, { command: "issue.priority", arg: "p1" }]);
  });

  it("a greyed item is disabled, a ticked one is a checked checkbox", () => {
    const off = rowMenuTemplate(issue({ writes: false }), () => {});
    expect(off.find((i) => i.label === "Assign…")!.enabled).toBe(false);
    const task = rowMenuTemplate(taskRowMenu({ done: false, projectId: null, projects: [{ id: INBOX_OPTION, name: "Inbox" }] }), () => {});
    expect((task.find((i) => i.label === "Move to Project")!.submenu as { type?: string; checked?: boolean }[])[0]).toMatchObject({ type: "checkbox", checked: true });
  });
});

/** What survives main's check: `enabled: true` is the default and is not kept. */
function strip(i: RowMenuItem): RowMenuItem {
  if (isSeparator(i)) return i;
  const { enabled, submenu, ...rest } = i;
  return { ...rest, ...(enabled === false && { enabled: false }), ...(submenu && { submenu: submenu.map((s) => strip(s) as RowMenuEntry) }) };
}
