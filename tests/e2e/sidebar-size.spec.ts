import { expect, test, type Page } from "@playwright/test";
import { as } from "./helpers";

// The sidebar is resized by its edge and can be a rail: icons only. Three
// states in all (full, rail, hidden); the width and the rail are remembered.

const STANDARD = 232;
const RAIL = 76;

const sidebar = (page: Page) => page.locator("[data-app-sidebar]");
const edge = (page: Page) => page.getByRole("separator", { name: "Resize sidebar" });
const width = async (page: Page) => Math.round((await sidebar(page).boundingBox())!.width);

/** Drag the sidebar's edge to `x` pixels from the window's left side. */
async function dragEdgeTo(page: Page, x: number) {
  const box = (await edge(page).boundingBox())!;
  const y = box.y + 240;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move((box.x + x) / 2, y, { steps: 3 });
  await page.mouse.move(x, y, { steps: 3 });
  await page.mouse.up();
}

test("the sidebar's edge resizes it by drag, keyboard and double-click, and a reload keeps the width", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/tasks");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  expect(await width(page)).toBe(STANDARD);
  await expect(edge(page)).toHaveAttribute("aria-valuenow", String(STANDARD));

  // Retried as one step: a drag before the page hydrated moves nothing.
  await expect(async () => {
    await dragEdgeTo(page, 320);
    expect(await width(page)).toBe(320);
  }).toPass();
  await expect(edge(page)).toHaveAttribute("aria-valuenow", "320");
  await expect(edge(page)).toHaveAttribute("aria-valuetext", "320 pixels");
  // The content takes the rest of the window.
  expect(Math.round((await page.locator("[data-app-content]").boundingBox())!.x)).toBe(320);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await expect.poll(() => width(page)).toBe(320);

  // The keyboard on the edge: a step with the arrows, the limits with Home and End, the standard with Enter.
  await edge(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => width(page)).toBe(336);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => width(page)).toBe(304);
  await page.keyboard.press("End");
  await expect.poll(() => width(page)).toBe(420);
  await page.keyboard.press("Home");
  await expect.poll(() => width(page)).toBe(184);
  await page.keyboard.press("Enter");
  await expect.poll(() => width(page)).toBe(STANDARD);

  // No wider than the limit, and a double-click puts the standard back.
  await dragEdgeTo(page, 900);
  await expect.poll(() => width(page)).toBe(420);
  await edge(page).dblclick();
  await expect.poll(() => width(page)).toBe(STANDARD);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  expect(await width(page)).toBe(STANDARD);
  await context.close();
});

test("dragged far left the sidebar is a rail of icons; the button, the command and the edge open it again at its width", async ({ browser }) => {
  const { context, page } = await as(browser);
  const project = `Rail project ${Date.now()}`;
  const made = (await (await page.request.post("/api/task-projects", { data: { name: project } })).json()) as { id: string };
  try {
    await page.goto("/tasks");
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: project })).toBeVisible();

    await expect(async () => {
      await dragEdgeTo(page, 300);
      expect(await width(page)).toBe(300);
    }).toPass();
    await dragEdgeTo(page, 40);
    await expect.poll(() => width(page)).toBe(RAIL);
    await expect(sidebar(page)).toHaveAttribute("data-sidebar-size", "rail");
    await expect(edge(page)).toHaveAttribute("aria-valuetext", "Icons only");

    // Icons only: the pages keep their names for a screen reader and say them in a tooltip; nothing else is drawn.
    const inbox = nav.getByRole("link", { name: "Inbox" });
    await expect(inbox).toBeVisible();
    await expect(inbox).toHaveAttribute("title", /^Inbox/);
    expect((await inbox.boundingBox())!.width).toBeLessThanOrEqual(RAIL);
    await expect(nav.getByRole("link", { name: "Home" }).first()).toBeVisible();
    await expect(nav.getByRole("heading")).toHaveCount(0);
    await expect(nav.getByRole("button", { name: "Favorite" })).toHaveCount(0);
    await expect(sidebar(page).getByText("acme/widgets")).toHaveCount(0);
    // A project is a coloured dot, which says nothing on its own: it waits for the full sidebar.
    await expect(nav.getByRole("link", { name: project })).toHaveCount(0);
    await expect(sidebar(page).getByRole("button", { name: "Settings" })).toBeVisible();
    // Nothing is wider than the rail.
    expect(await sidebar(page).evaluate((el) => [...el.querySelectorAll("a, button")].every((x) => x.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1))).toBe(true);

    // A rail link still navigates.
    await nav.getByRole("link", { name: "Today" }).click();
    await expect(page).toHaveURL(/\/tasks\/today$/);
    await expect.poll(() => width(page)).toBe(RAIL);

    // Kept across a reload.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect.poll(() => width(page)).toBe(RAIL);

    // The header's button opens it at the width it had, and makes the rail again.
    await expect(async () => {
      if ((await width(page)) === RAIL) await sidebar(page).getByRole("button", { name: "Expand Sidebar" }).click({ timeout: 2_000 });
      expect(await width(page)).toBe(300);
    }).toPass();
    await expect(nav.getByRole("link", { name: project })).toBeVisible();
    await expect(nav.getByRole("heading", { name: "Tasks" })).toBeVisible();
    await sidebar(page).getByRole("button", { name: "Collapse Sidebar to Icons" }).click();
    await expect.poll(() => width(page)).toBe(RAIL);

    // The command (View › Expand Sidebar, ⌥⌘S).
    const command = (c: string) => page.evaluate((name) => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: name } })), c);
    await command("sidebar.collapse");
    await expect.poll(() => width(page)).toBe(300);
    await command("sidebar.collapse");
    await expect.poll(() => width(page)).toBe(RAIL);

    // The edge: dragged out of the rail it is full again; the right arrow does the same.
    await dragEdgeTo(page, 340);
    await expect.poll(() => width(page)).toBe(340);
    await command("sidebar.collapse");
    await expect.poll(() => width(page)).toBe(RAIL);
    await edge(page).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => width(page)).toBe(340);

    // Hidden is the third state: Collapse brings a hidden sidebar back as the rail.
    await command("sidebar.toggle");
    await expect(sidebar(page)).toBeHidden();
    await command("sidebar.collapse");
    await expect(sidebar(page)).toBeVisible();
    await expect.poll(() => width(page)).toBe(RAIL);
    // And Hide Sidebar hides the rail as it hides the full sidebar.
    await command("sidebar.toggle");
    await expect(sidebar(page)).toBeHidden();
    await command("sidebar.toggle");
    await expect.poll(() => width(page)).toBe(RAIL);
  } finally {
    // Projects are archived, never deleted.
    await page.request.patch(`/api/task-projects/${made.id}`, { data: { archived: true } });
    await context.close();
  }
});

test("a narrow screen's drawer is always the full sidebar, and has no edge to drag", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/tasks");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "sidebar.collapse" } })));
    expect(await width(page)).toBe(RAIL);
  }).toPass();
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(sidebar(page)).toBeHidden();
  await expect(edge(page)).toBeHidden();
  await page.getByRole("button", { name: "Open menu" }).click();
  const drawer = page.getByRole("dialog").filter({ has: page.getByRole("navigation", { name: "Main" }) });
  await expect(drawer.getByRole("heading", { name: "Tasks" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: /Sidebar/ })).toHaveCount(0);
  await context.close();
});
