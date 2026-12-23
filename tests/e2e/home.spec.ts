import { expect, test, type Page } from "@playwright/test";
import { as, showOnlyTask } from "./helpers";

// HOME-SPEC §3 and §4, and design pass 2 (DP1): the Home page on the fixture
// project. The task store and the watchlist are shared by every spec on this
// server, so counts are compared with the sidebar's (the same store, read at
// the same moment) and the watchlist is answered here.

const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const SPRINT = "e0000023";

async function openHome(page: Page) {
  await page.goto("/home");
  await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();
  await expect(page.locator('[data-home-count="sprint"]')).toBeVisible();
}

/** A count on the summary line; a part that is not there is a zero (zero counts are left out). */
async function summaryCount(page: Page, id: "due" | "overdue" | "triage"): Promise<number> {
  const part = page.locator(`[data-home-count="${id}"]`);
  return (await part.count()) ? Number.parseInt(await part.innerText(), 10) : 0;
}
/** A local day as YYYY-MM-DD, `offset` days from the browser's today. */
const localDay = (page: Page, offset = 0) =>
  page.evaluate((days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toLocaleDateString("en-CA");
  }, offset);
/** The count the sidebar shows next to a link ("" when it shows none, which means 0). */
async function sidebarCount(page: Page, name: string): Promise<string> {
  const text = await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: false }).first().innerText();
  return text.replace(name, "").replace(/\D/g, "") || "0";
}

test("Deska opens on Home, with one line that says the date, what needs triage and the sprint", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/");
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();
  // No GitHub profile name here: no greeting, and the header's title is the page's one h1.
  await expect(page.locator("[data-home-greeting]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-US", { weekday: "long" }));
  await expect(page.locator("[data-home-summary]")).toContainText(today);
  await expect(page.locator('[data-home-count="sprint"]')).toHaveText(/^Sprint 23: \d+ of \d+ done, \d+ days? left$/);
  await expect(page.locator('[data-home-count="triage"]')).toHaveText(/^\d+ to triage$/);
  // The tile row is gone: each fact is on the line once.
  await expect(page.locator("[data-home-tiles], [data-home-tile], [data-home-context]")).toHaveCount(0);
  // Home is the first link of the sidebar and marked as the current page.
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link").first()).toHaveText("Home");
  await expect(nav.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
  await context.close();
});

for (const t of [
  { id: "due", url: /\/tasks\/today$/ },
  { id: "overdue", url: /\/tasks\/today$/ },
  { id: "triage", url: /\/triage$/ },
  { id: "sprint", url: new RegExp(`/releases/${SPRINT}$`) },
]) {
  test(`the "${t.id}" count on the summary line is a link to its page`, async ({ browser }) => {
    const { context, page } = await as(browser);
    await page.goto("/home");
    // A task due today and one overdue, so both counts are on the line.
    for (const offset of [0, -400]) {
      expect((await page.request.post("/api/tasks", { data: { title: unique("Home count"), dueDate: await localDay(page, offset) } })).status()).toBe(201);
    }
    await openHome(page);
    const link = page.locator("[data-home-summary]").getByRole("link").and(page.locator(`[data-home-count="${t.id}"]`));
    await expect(link).toBeVisible();
    // A real link: the keyboard reaches it and Enter follows it.
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(t.url);
    await context.close();
  });
}

test("a zero count is left out; with nothing due and nothing to triage the line reads \"Nothing due today\"", async ({ browser }) => {
  const { context, page } = await as(browser);
  // The task store is shared by every spec on this server, so the list is answered here: first empty, then one task.
  type TaskList = { tasks: { title: string }[]; projects: unknown[]; labels: unknown[]; sections: unknown[] };
  let list: TaskList = { tasks: [], projects: [], labels: [], sections: [] };
  await page.route("**/api/tasks", (route) => (route.request().method() === "GET" ? route.fulfill({ json: list }) : route.fallback()));
  // Everything is snoozed for this viewer, so nothing needs triage. Answered here too: nothing is written.
  const data = (await (await page.request.get("/api/data")).json()) as { issues: { id: string }[] };
  await page.route("**/api/triage/snoozes", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { snoozes: data.issues.map((i) => ({ nodeId: i.id, until: "2999-01-01" })) } }) : route.fallback(),
  );
  await openHome(page);
  const line = page.locator("[data-home-summary]");
  await expect(line.locator("[data-home-summary-nothing]")).toHaveText("Nothing due today");
  await expect(line.locator('[data-home-count="due"], [data-home-count="overdue"], [data-home-count="triage"]')).toHaveCount(0);
  // No "0" anywhere before the sprint.
  expect((await line.innerText()).split("Sprint")[0]).not.toMatch(/\d+ (due|overdue|to triage)/);

  // One overdue task: that count appears (in the critical colour, with its glyph), the others stay out.
  const late = unique("Late");
  expect((await page.request.post("/api/tasks", { data: { title: late, dueDate: await localDay(page, -3) } })).status()).toBe(201);
  const real = (await (await page.request.get("/api/tasks")).json()) as TaskList;
  list = { ...real, tasks: real.tasks.filter((t) => t.title === late) };
  expect(list.tasks).toHaveLength(1);
  await page.reload();
  const overdue = line.locator('[data-home-count="overdue"]');
  await expect(overdue).toHaveText("1 overdue");
  await expect(overdue.locator("svg")).toHaveCount(1);
  const colours = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--critical)";
    document.body.append(probe);
    const critical = getComputedStyle(probe).color;
    probe.remove();
    const of = (id: string) => getComputedStyle(document.querySelector(`[data-home-count="${id}"]`)!).color;
    return { critical, overdue: of("overdue"), sprint: of("sprint") };
  });
  expect(colours.overdue).toBe(colours.critical);
  expect(colours.sprint).not.toBe(colours.critical);
  await expect(line.locator('[data-home-count="due"], [data-home-count="triage"], [data-home-summary-nothing]')).toHaveCount(0);
  await context.close();
});

test("a greeting with the first name when GitHub knows it; it is then the page's one h1", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route("**/api/connection*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), name: "Alice Example" } });
  });
  await page.goto("/home");
  const greeting = page.locator("[data-home-greeting]");
  await expect(greeting).toHaveText(/^Good (morning|afternoon|evening), Alice$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/, Alice$/);
  const summary = page.locator("[data-home-summary]");
  await expect(summary.locator("time")).toHaveAttribute("datetime", await localDay(page));
  await expect(summary.locator("svg.home-landscape")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(summary.locator("svg.home-landscape")).toBeHidden();
  await expect(summary.locator('[data-home-count="sprint"]')).toBeVisible();
  expect(await summary.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await context.close();
});

test("the summary line shows the numbers of the pages it opens", async ({ browser }) => {
  const { context, page } = await as(browser);
  await openHome(page);
  // The sidebar counts are what My issues, Triage and Today list.
  await expect(async () => {
    expect(String(await summaryCount(page, "triage"))).toBe(await sidebarCount(page, "Triage"));
    // Due today and overdue are the two halves of what Today lists.
    expect(String((await summaryCount(page, "due")) + (await summaryCount(page, "overdue")))).toBe(await sidebarCount(page, "Today"));
  }).toPass();
  // The line and the Sprint panel agree with the sprint page's header.
  // "X / Y" without the percentage that follows it in its own element.
  const doneOf = (selector: string) =>
    page.locator(selector).evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("*").forEach((child) => child.remove());
      return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
    });
  const done = await doneOf("[data-home-sprint-done]");
  await expect(page.locator('[data-home-count="sprint"]')).toContainText(`${done.replace(" / ", " of ")} done`);
  // "N days left" is said on the line and in the Sprint section, not a third time in the panel's header.
  const daysLeft = await page.locator("[data-home-days-left]").innerText();
  await expect(page.locator("[data-home-days-left]")).toHaveCount(1);
  await expect(page.locator('[data-home-count="sprint"]')).toContainText(daysLeft);
  await expect(page.locator('[data-home-panel="sprint"] header')).not.toContainText("left");
  await page.locator('[data-home-panel="sprint"]').getByRole("link", { name: "Open sprint" }).click();
  await expect(page).toHaveURL(new RegExp(`/releases/${SPRINT}$`));
  await expect.poll(() => doneOf("[data-sprint-done]")).toBe(done);
  await context.close();
});

test("My work: the tabs switch, the choice is remembered, and an issue row opens the side panel", async ({ browser }) => {
  const { context, page } = await as(browser);
  await openHome(page);
  const panel = page.locator('[data-home-panel="work"]');
  await expect(panel.getByRole("tab", { name: /Today/ })).toHaveAttribute("aria-selected", "true");
  await panel.getByRole("tab", { name: /This sprint/ }).click();
  await expect(panel.getByRole("tabpanel")).toHaveAttribute("data-home-tab", "sprint");
  // Fixture: #100 is alice's, open, in Sprint 23.
  await expect(panel.locator('[data-home-issue="100"]')).toContainText("Epic: dashboard overhaul");
  await page.reload();
  await expect(panel.getByRole("tab", { name: /This sprint/ })).toHaveAttribute("aria-selected", "true");
  await panel.locator('[data-home-issue="100"]').click();
  await expect(page.getByRole("complementary", { name: "Issue #100" })).toBeVisible();
  await page.keyboard.press("Escape");
  await panel.getByRole("tab", { name: /Upcoming/ }).click();
  await expect(panel.getByRole("tabpanel")).toHaveAttribute("data-home-tab", "upcoming");
  await context.close();
});

test("a Home row is the same row as on Tasks: the same height and the same 13 px title", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Same row");
  await page.goto("/home");
  // Overdue and top priority, so it is among the first rows on both pages.
  const created = await page.request.post("/api/tasks", { data: { title, dueDate: await localDay(page, -500), priority: 1 } });
  expect(created.status()).toBe(201);
  const measure = async () => {
    const row = page.locator("[data-task-row]").filter({ hasText: title });
    await expect(row).toBeVisible();
    return row.evaluate((el, text) => {
      const label = [...el.querySelectorAll("*")].find((n) => n.childElementCount === 0 && n.textContent === text)!;
      return { height: Math.round(el.getBoundingClientRect().height), font: getComputedStyle(label).fontSize };
    }, title);
  };
  await openHome(page);
  const panel = page.locator('[data-home-panel="work"]');
  await panel.getByRole("tab", { name: /Today/ }).click();
  const onHome = await measure();
  expect(onHome.font).toBe("13px");
  // An issue row on Home is set in the same size.
  await panel.getByRole("tab", { name: /This sprint/ }).click();
  const issue = panel.locator('[data-home-issue="100"]');
  await expect(issue).toBeVisible();
  expect(await issue.getByText("Epic: dashboard overhaul").evaluate((el) => getComputedStyle(el).fontSize)).toBe("13px");

  await page.goto("/tasks/today");
  expect(await measure()).toEqual(onHome);
  await context.close();
});

test("My work tabs move with the arrow keys and keep one tab in the tab order", async ({ browser }) => {
  const { context, page } = await as(browser);
  await openHome(page);
  const panel = page.locator('[data-home-panel="work"]');
  const today = panel.getByRole("tab", { name: /Today/ });
  await today.focus();
  await page.keyboard.press("ArrowRight");
  await expect(panel.getByRole("tabpanel")).toHaveAttribute("data-home-tab", "sprint");
  await expect.poll(() => panel.getByRole("tab", { name: /This sprint/ }).evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press("ArrowLeft");
  await expect(panel.getByRole("tabpanel")).toHaveAttribute("data-home-tab", "today");
  await expect(today).toHaveAttribute("tabindex", "0");
  await expect(panel.getByRole("tab", { name: /This sprint/ })).toHaveAttribute("tabindex", "-1");
  await context.close();
});

test("completing a task on Home updates the summary line and the sidebar; Undo restores it", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Home task");
  await page.goto("/home");
  const created = await page.request.post("/api/tasks", { data: { title, dueDate: await localDay(page, -1), priority: 1, links: [101] } });
  expect(created.status()).toBe(201);
  const { task } = await created.json();
  await showOnlyTask(page, task.id);
  await openHome(page);
  const panel = page.locator('[data-home-panel="work"]');
  await panel.getByRole("tab", { name: /Today/ }).click();
  const row = panel.getByRole("listitem").filter({ hasText: title });
  await expect(row).toBeVisible();
  // A linked task shows the issue's number on its row.
  await expect(row.locator('[data-tab-issue="101"]')).toContainText("#101");
  await expect(page.locator('[data-home-count="overdue"]')).toHaveText(/^\d+ overdue$/);
  const agree = () =>
    expect(async () => {
      expect(String((await summaryCount(page, "due")) + (await summaryCount(page, "overdue")))).toBe(await sidebarCount(page, "Today"));
    }).toPass();
  await agree();

  await row.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  await expect(row).toHaveCount(0);
  await agree();
  await page.locator("[data-toast]").filter({ hasText: `Completed “${title}”` }).getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();
  await agree();
  await context.close();
});

test("G H and the palette open Home; Add task opens quick add", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  await expect(page.getByText("Bug: crash on start")).toBeVisible();
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await expect(async () => {
    await page.keyboard.press("g");
    await page.keyboard.press("h");
    await expect(page).toHaveURL(/\/home$/, { timeout: 2_000 });
  }).toPass();

  await page.goto("/backlog");
  await expect(page.getByText("Bug: crash on start")).toBeVisible();
  const input = page.getByRole("combobox", { name: "Search commands and issues" });
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await input.fill("Home");
  await page.getByRole("option", { name: /^Home/ }).first().click();
  await expect(page).toHaveURL(/\/home$/);

  // Home has no create button of its own: the window's New button is the one (DESIGN-PASS-2 §9).
  await expect(page.locator("main").getByRole("button", { name: /Add Task|New Task|Create Issue/ })).toHaveCount(0);
  await page.locator("[data-new-button]").click();
  await expect(page.getByRole("dialog", { name: "New Task" })).toBeVisible();
  await context.close();
});

test("New Issue… is in the New menu with writes off, greyed with the reason", async ({ browser }) => {
  const { context, page } = await as(browser);
  await openHome(page);
  const create = page.locator('[data-new-item="issue"]');
  await expect(async () => {
    if (!(await create.isVisible())) await page.locator("[data-new-menu-button]").click();
    await expect(create).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await expect(create).toHaveAttribute("aria-disabled", "true");
  await expect(create).toHaveAttribute("title", /off|Read-only/i);
  // Greyed, not gone: a click does nothing.
  await create.click({ force: true });
  await expect(page.getByRole("dialog", { name: "New Issue" })).toHaveCount(0);
  await context.close();
});

test("Needs attention lists what is new in triage; a row opens the issue", async ({ browser }) => {
  const { context, page } = await as(browser);
  await openHome(page);
  const panel = page.locator('[data-home-panel="attention"]');
  // Fixture: #102 has no Priority and no Team.
  const row = panel.locator('[data-home-issue="102"]');
  await expect(row).toContainText("Bug: crash on start");
  await expect(row.locator('[data-attention="triage"]')).toHaveText("New in triage");
  await row.click();
  await expect(page.getByRole("complementary", { name: "Issue #102" })).toBeVisible();
  await page.keyboard.press("Escape");
  await panel.getByRole("link", { name: "Open triage" }).click();
  await expect(page).toHaveURL(/\/triage$/);
  await context.close();
});

test("What changed shows the unseen watched changes; Mark all seen clears them", async ({ browser }) => {
  const { context, page } = await as(browser);
  const data = await (await page.request.get("/api/data")).json();
  const issue = data.issues.find((i: { n: number }) => i.n === 102) as { id: string };
  const [from, to] = [data.meta.fields.status[0].id, data.meta.fields.status[1].id];
  const watch = { kind: "issue", targetId: issue.id, lastSeenAt: "2026-01-01T00:00:00.000Z" };
  const seen: unknown[] = [];
  // The watchlist is shared with watching.spec.ts: answered here, never written.
  await page.route("**/api/watches", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { watches: [watch] } }) : route.fallback()));
  await page.route("**/api/watches/changes", (route) =>
    route.fulfill({ json: { changes: seen.length ? {} : { [`issue:${issue.id}`]: [{ issueNodeId: issue.id, field: "status", oldValue: from, newValue: to, observedAt: new Date().toISOString(), source: "sync" }] } } }),
  );
  await page.route("**/api/watches/seen", async (route) => {
    seen.push(route.request().postDataJSON());
    await route.fulfill({ json: { watch: { ...watch, lastSeenAt: new Date().toISOString() } } });
  });

  await openHome(page);
  const panel = page.locator('[data-home-panel="changes"]');
  const line = panel.locator('[data-change="status"]');
  await expect(line).toContainText("#102");
  await expect(line).toContainText("Status:");
  await expect(line).toContainText("→");

  await panel.locator("[data-home-mark-seen]").click();
  // Empty, the panel is one line: why it is empty and one action.
  const empty = panel.locator("[data-home-empty]");
  await expect(empty).toHaveCount(1);
  await expect(empty).toContainText("Nothing new in the issues you watch.");
  await expect(empty.getByRole("link").or(empty.getByRole("button"))).toHaveText(["Watch an Issue"]);
  // The action sits beside the text, not under it: one row (two lines of text at most in a narrow panel).
  const [text, action] = await Promise.all([empty.getByText("Nothing new in the issues you watch.").boundingBox(), empty.getByRole("link").boundingBox()]);
  expect(action!.x).toBeGreaterThanOrEqual(text!.x + text!.width - 1);
  expect((await empty.boundingBox())!.height).toBeLessThanOrEqual(60);
  await expect(empty.locator("img, [data-empty-art]")).toHaveCount(0);
  expect(seen).toEqual([{ kind: "issue", targetId: issue.id }]);
  await panel.getByRole("link", { name: "Watching", exact: true }).click();
  await expect(page).toHaveURL(/\/watching$/);
  await context.close();
});

test("Epics in this sprint shows GitHub's progress and links to Epics", async ({ browser }) => {
  const { context, page } = await as(browser);
  await openHome(page);
  const panel = page.locator('[data-home-panel="epics"]');
  // Fixture: #100 has one sub-issue, none completed.
  await expect(panel.getByRole("button", { name: /#100/ })).toContainText("0% · 0/1");
  await panel.getByRole("link", { name: "All epics" }).click();
  await expect(page).toHaveURL(/\/epics$/);
  await context.close();
});

test("panels are packed by their real height at 1280 px, with one gap between them", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1280, height: 900 } });
  await openHome(page);
  const grid = page.locator("[data-home-grid]");
  // The layout runs in a layout effect after the panels mount.
  await expect
    .poll(() => grid.evaluate((el) => [...el.children].every((c) => (c as HTMLElement).style.gridRowEnd.startsWith("span "))))
    .toBe(true);
  const measured = () =>
    grid.evaluate((el) =>
      [...el.children].map((item) => {
        const inner = item.firstElementChild as HTMLElement;
        const a = item.getBoundingClientRect();
        const b = inner.getBoundingClientRect();
        return { extra: a.height - b.height, top: a.top, bottom: a.bottom, left: Math.round(a.left), right: Math.round(a.right), name: item.getAttribute("data-home-widget") };
      }),
    );
  // Each panel's box is its content plus the one gap its span added. A late
  // content change re-spans the panel in a ResizeObserver, so wait for every
  // span to have caught up rather than reading one just before it does.
  await expect.poll(async () => (await measured()).every((p) => p.extra >= 15 && p.extra < 19)).toBe(true);
  const panels = await measured();
  expect(panels.length).toBeGreaterThan(2);
  // Two panels in the same column never overlap: the span is tall enough for its own content.
  for (const a of panels) {
    for (const b of panels) {
      if (a === b || a.left !== b.left || a.right !== b.right) continue;
      const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      expect(overlap, `${a.name} / ${b.name}`).toBeLessThanOrEqual(1);
    }
  }
  // A single panel resizing after load updates its own span.
  const epics = grid.locator('[data-home-widget="epics"]');
  const before = await epics.evaluate((el) => el.getBoundingClientRect().height);
  await epics.evaluate((el) => { (el.firstElementChild as HTMLElement).style.paddingBottom = "40px"; });
  await expect.poll(() => epics.evaluate((el) => el.getBoundingClientRect().height)).toBe(before + 40);
  // Below 900 px the grid is one column on ordinary rows: the inline styles go.
  await page.setViewportSize({ width: 800, height: 900 });
  await expect.poll(() => grid.evaluate((el) => (el as HTMLElement).style.gridAutoRows)).toBe("");
  const columns = await grid.evaluate((el) => new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().left))).size);
  expect(columns).toBe(1);
  await context.close();
});

test("a finished day: the last task done turns the summary to evening and says what was finished; Undo turns it back", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/home");
  const title = unique("Last one today");
  const res = await page.request.post("/api/tasks", { data: { title, dueDate: await localDay(page) } });
  const { task } = (await res.json()) as { task: { id: string } };
  await showOnlyTask(page, task.id);
  // Compiled before it is needed: on a cold server the first answer can outlast the Undo toast.
  await page.request.get("/api/tasks/completed");
  // The Completed list is shared by every spec: only this task's completion counts here.
  await page.route("**/api/tasks/completed", async (route) => {
    const response = await route.fetch();
    const { items } = (await response.json()) as { items: { task: { id: string } }[] };
    await route.fulfill({ response, json: { items: items.filter((i) => i.task.id === task.id) } });
  });
  await openHome(page);
  const summary = page.locator("[data-home-summary]");
  await expect(page.locator('[data-home-count="due"]')).toHaveText("1 due today");
  await expect(summary).not.toHaveAttribute("data-home-finished");
  await page.locator('[data-home-panel="work"]').getByRole("button", { name: `Complete “${title}”` }).or(page.locator('[data-home-panel="work"]').getByRole("checkbox")).first().click();
  await expect(page.locator('[data-home-count="finished"]')).toHaveText("1 task finished today");
  await expect(page.locator('[data-home-count="finished"]')).toHaveAttribute("href", "/tasks/completed");
  await expect(page.locator("[data-home-finished-titles]")).toHaveText(title);
  await expect(page.locator("[data-home-summary-nothing]")).toHaveCount(0);
  await expect(summary).toHaveAttribute("data-home-finished", "live");
  await expect(summary.locator(".home-evening").first()).toHaveCSS("opacity", "1");

  // Opened on a finished day, it is evening already.
  await page.locator("[data-toast]").getByRole("button", { name: "Undo" }).click();
  await expect(summary).not.toHaveAttribute("data-home-finished");
  await expect(page.locator('[data-home-count="due"]')).toHaveText("1 due today");
  await context.close();
});
