import { expect, test, type Page } from "@playwright/test";
import { as, newMenu } from "./helpers";

// DESIGN-PASS-2 §9 and SPEC §4.12 "Visual system and words", as the browser
// draws it. The class lists are checked in tests/client/visual-system.test.ts;
// this is the computed half: what a box ends up with, whatever set it.

const PAGES = ["/home", "/my", "/issues", "/board", "/backlog", "/epics", "/triage", "/watching", "/releases", "/views", "/insights", "/tasks", "/tasks/today", "/tasks/upcoming", "/tasks/completed"];

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("[data-window-tools]")).toBeVisible();
  await expect(page.locator("h1")).toHaveCount(1);
}

/** Every visible box that draws both a line around itself and a depth shadow. */
const bordersWithShadows = (page: Page) =>
  page.evaluate(() => {
    const clear = (c: string) => c === "transparent" || /,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.boxShadow === "none") continue;
      if (!el.getClientRects().length) continue;
      const line = (["Top", "Right", "Bottom", "Left"] as const).some((s) => parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== "none" && !clear(cs[`border${s}Color`]));
      if (!line) continue;
      // A depth shadow has blur and a colour. A focus ring (spread only) and an inset line are not depth.
      const depth = cs.boxShadow.split(/,(?![^(]*\))/).some((part) => {
        if (/inset/.test(part)) return false;
        const colour = part.match(/[a-z-]+\([^)]*\)/)?.[0] ?? "";
        if (clear(colour)) return false;
        const [, , blur = 0] = part.replace(/[a-z-]+\([^)]*\)/, "").trim().split(/\s+/).map(parseFloat);
        return blur > 0;
      });
      if (depth) out.push(`${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").slice(0, 80)}`);
    }
    return out;
  });

test("depth is a line or a shadow, never both: pages, a dialog, a menu and a side panel", async ({ browser }) => {
  test.setTimeout(120_000);
  const { context, page } = await as(browser);
  for (const path of ["/home", "/issues", "/board", "/tasks/today", "/insights"]) {
    await open(page, path);
    expect(await bordersWithShadows(page), path).toEqual([]);
  }
  // What floats: the New menu, the New Task dialog, the issue panel.
  await page.locator("[data-new-menu-button]").click();
  await expect(page.getByRole("menu", { name: "New" })).toBeVisible();
  expect(await bordersWithShadows(page), "New menu").toEqual([]);
  await page.keyboard.press("Escape");
  await newMenu(page, "task");
  await expect(page.getByRole("dialog", { name: "New Task" })).toBeVisible();
  expect(await bordersWithShadows(page), "New Task dialog").toEqual([]);
  await page.keyboard.press("Escape");
  await page.goto("/issues?issue=101");
  await expect(page.getByRole("complementary", { name: "Issue #101" })).toBeVisible();
  expect(await bordersWithShadows(page), "issue panel").toEqual([]);
  await context.close();
});

test("each page has one h1, and the only filled button is New", async ({ browser }) => {
  test.setTimeout(180_000);
  const { context, page } = await as(browser);
  for (const path of PAGES) {
    await open(page, path);
    // Filled = the New button's own background. Switches and checked boxes are state, not buttons.
    const filled = await page.evaluate(() => {
      const brand = getComputedStyle(document.querySelector<HTMLElement>("[data-new-button]")!).backgroundColor;
      return [...document.querySelectorAll<HTMLElement>("button, a[href]")]
        .filter((el) => el.getClientRects().length && getComputedStyle(el).backgroundColor === brand)
        .filter((el) => !el.closest("[role=dialog], [data-window-tools]") && !/^(switch|checkbox|radio|tab|option)$/.test(el.getAttribute("role") ?? ""))
        .map((el) => (el.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 40));
    });
    expect(filled, path).toEqual([]);
  }
  await context.close();
});

test("New starts from the page: a task made on Today is due today", async ({ browser }) => {
  const { context, page } = await as(browser);
  const dialog = page.getByRole("dialog", { name: "New Task" });
  // Retried as one step: a click before the page hydrated opens nothing.
  const newTask = (date: RegExp) =>
    expect(async () => {
      if (!(await dialog.isVisible())) await page.locator("[data-new-button]").click({ timeout: 2_000 });
      await expect(dialog.getByRole("button", { name: date })).toBeVisible({ timeout: 2_000 });
    }).toPass();
  await open(page, "/my");
  await newTask(/^Set Due Date/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await open(page, "/tasks/today");
  await newTask(/^Due date:/);
  // Its default button says what it makes.
  await expect(dialog.getByRole("button", { name: "Create Task" })).toBeVisible();
  await context.close();
});

test("search sits in the window's tools and opens the palette; the bell comes before Back and Forward", async ({ browser }) => {
  const { context, page } = await as(browser);
  await open(page, "/my");
  const tools = page.locator("[data-window-tools]");
  await expect(tools.getByRole("button", { name: /^Notifications/ })).toBeHidden();
  const cluster = page.locator("[data-titlebar-cluster]");
  const buttons = cluster.getByRole("button");
  await expect(buttons).toHaveCount(3);
  await expect(buttons.nth(0)).toHaveAccessibleName(/^Notifications/);
  await expect(buttons.nth(1)).toHaveAccessibleName("Go back");
  await expect(buttons.nth(2)).toHaveAccessibleName("Go forward");
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  await expect(async () => {
    if (!(await palette.isVisible())) await tools.getByRole("button", { name: "Search" }).click();
    await expect(palette).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await context.close();
});

test("every empty state offers a way on", async ({ browser }) => {
  const { context, page } = await as(browser);
  // No tasks at all: Today and Inbox are empty.
  await page.route("**/api/tasks", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { tasks: [], projects: [], labels: [], sections: [] } }) : route.fallback()));
  const hasAction = async (path: string) => {
    await page.goto(path);
    const empty = page.locator("[data-empty-hint]").first();
    await expect(empty, path).toBeVisible();
    await expect(empty.locator("button, a[href]").first(), path).toBeVisible();
  };
  await hasAction("/tasks/today");
  await hasAction("/tasks");
  // A page that does not exist.
  await hasAction("/tasks/p/no-such-project");
  await hasAction("/views/no-such-view");
  // A list searched down to nothing: its button takes away what hides the rows.
  await page.goto("/issues");
  const search = page.getByLabel("Search issues");
  const empty = page.locator("[data-list-state=empty]");
  await expect(async () => {
    await search.fill("zzzz no such issue zzzz");
    await expect(empty).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await empty.getByRole("button", { name: /^Clear (Filters|Search)$/ }).click();
  await expect(search).toHaveValue("");
  await expect(empty).toHaveCount(0);
  await context.close();
});
