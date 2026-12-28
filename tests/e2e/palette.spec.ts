import { expect, test, type Page } from "@playwright/test";
import { as, newMenu, writesOn } from "./helpers";

// U5: ⌘K finds tasks; the New issue button opens the create form (W3).

async function openPalette(page: Page) {
  const input = page.getByLabel("Search commands and issues");
  // The shortcut listener attaches after hydration; retry until the palette opens.
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  return input;
}

test("⌘K finds a task by title", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = `Palette task ${Date.now().toString(36)}`;
  await page.request.post("/api/tasks", { data: { title } });
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const input = await openPalette(page);
  await input.fill(title);
  await page.getByRole("option", { name: title, exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Task" }).getByLabel("Title")).toHaveValue(title);
  await context.close();
});

test("New › New Issue… opens the create form", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await page.goto("/my");
  await newMenu(page, "issue");
  const dialog = page.getByRole("dialog", { name: "New Issue" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Title")).toBeVisible();
  await context.close();
});

test("⌘K finds a task by a word only in its description or in a comment", async ({ browser }) => {
  const { context, page } = await as(browser);
  const stamp = Date.now().toString(36);
  const inDescription = `zebra${stamp}`;
  const inComment = `giraffe${stamp}`;
  const a = await (await page.request.post("/api/tasks", { data: { title: `Palette description ${stamp}`, description: `needs the ${inDescription} report` } })).json();
  const b = await (await page.request.post("/api/tasks", { data: { title: `Palette comment ${stamp}` } })).json();
  await page.request.post(`/api/tasks/${b.task.id}/comments`, { data: { body: `ask about ${inComment}` } });
  expect(a.task.id).not.toBe(b.task.id);

  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const input = await openPalette(page);
  await input.fill(inDescription);
  await expect(page.getByRole("option", { name: new RegExp(`Palette description ${stamp}.*in description`) })).toBeVisible();
  await input.fill(inComment);
  const hit = page.getByRole("option", { name: new RegExp(`Palette comment ${stamp}.*in a comment`) });
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page.getByRole("complementary", { name: "Task" }).getByLabel("Title")).toHaveValue(`Palette comment ${stamp}`);
  await context.close();
});

test("Escape closes the switcher without opening anything", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const input = await openPalette(page);
  await input.fill("#102");
  await expect(page.getByRole("option", { name: /Bug: crash on start/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command Palette" })).toHaveCount(0);
  await expect(page).not.toHaveURL(/issue=/);
  // The switcher still opens, moves and selects afterwards.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Command Palette" })).toHaveCount(0);
  await context.close();
});

test("\"Search all issues\" works on All issues itself, and the sidebar link clears it again", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    await page.goto("/issues");
    const rows = page.locator("[data-row-id]");
    await expect(rows.first()).toBeVisible();
    const all = await rows.count();
    const search = page.getByLabel("Search issues");
    const input = await openPalette(page);
    await input.fill("zzz-no-such-title");
    await page.getByRole("option", { name: /^Search all issues for/ }).click();
    // The page stays mounted: its state has to follow the new URL.
    await expect(search).toHaveValue("zzz-no-such-title");
    await expect(page.locator("[data-list-state=empty]")).toBeVisible();
    await page.getByRole("link", { name: "All Issues" }).first().click();
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(all);
  } finally {
    await context.close();
  }
});

test("⌘K does not offer a GitHub lookup for sample data", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const input = await openPalette(page);
  await input.fill("#999");
  await expect(page.getByRole("option", { name: /Look up #999 on GitHub/ })).toHaveCount(0);
  await context.close();
});

test("⌘K offers a GitHub lookup for a number the cache does not hold", async ({ browser }) => {
  const { context, page } = await as(browser);
  // The fixture dataset is sample data, and sample data is never looked up on
  // GitHub. The dialog only needs the flag: the cache is still the fixtures.
  await page.route("**/api/data", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const res = await route.fetch({ headers });
    const json = await res.json();
    json.meta.demo = false;
    await route.fulfill({ response: res, json, headers: { ...res.headers(), etag: "" } });
  });
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const input = await openPalette(page);
  await input.fill("#9876");
  const option = page.getByRole("option", { name: /Look up #9876 on GitHub/ });
  await expect(option).toBeVisible();
  // A number the cache does hold is a plain jump, not a lookup.
  await input.fill("#101");
  await expect(page.getByRole("option", { name: /Look up #101 on GitHub/ })).toHaveCount(0);
  await context.close();
});

test("⌘K Customize Home works from another page", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const input = await openPalette(page);
  await input.fill("Customize Home");
  await page.getByRole("option", { name: "Customize Home", exact: true }).click();
  await expect(page).toHaveURL(/\/home(\?|$)/);
  await expect(page.locator("[data-home-edit-toolbar]")).toBeVisible({ timeout: 30_000 });
  // The flag is consumed, so a later reload does not reopen the editor.
  await expect(page).not.toHaveURL(/customize=/);
  await context.close();
});

test("the palette never copies a local address: a deska:// link on a page, the GitHub or the Deska link on an issue", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { permissions: ["clipboard-read", "clipboard-write"] });
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await page.goto("/tasks");
  let input = await openPalette(page);
  await input.fill("copy link");
  // The window's own address is 127.0.0.1 on a port that changes at every launch; the link that lasts is deska:// (DP7).
  await expect(page.getByRole("option", { name: /^Copy (GitHub|Deska) Link/ })).toHaveCount(0);
  await page.getByRole("option", { name: "Copy Link to This Page", exact: true }).click();
  await expect.poll(copied).toBe("deska://page/tasks");

  for (const where of ["/issues/102", "/my?issue=102"]) {
    await page.goto(where);
    await expect(page.getByRole("heading", { name: "Bug: crash on start" })).toBeVisible();
    for (const [name, link] of [["Copy GitHub Link to #102", "https://github.com/acme/widgets/issues/102"], ["Copy Deska Link to #102", "deska://issue/102"]]) {
      await page.evaluate(() => navigator.clipboard.writeText(""));
      input = await openPalette(page);
      await input.fill("copy link");
      await page.getByRole("option", { name, exact: true }).click();
      await expect.poll(copied).toBe(link);
    }
  }
  await context.close();
});

test("the palette leaves Enter and Escape to an input method that is composing", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const input = await openPalette(page);
  await input.fill("epics");
  await expect(page.getByRole("option", { name: "Epics" }).first()).toBeVisible();
  for (const key of ["Enter", "Escape"]) {
    await input.evaluate((el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, cancelable: true })), key);
    await expect(input).toBeVisible();
    await expect(page).toHaveURL(/\/my$/);
  }
  // The same keys, no longer composing, are the palette's.
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await context.close();
});

test("closing the palette, or the dialog it opened, gives the focus back to what had it", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  const link = page.getByRole("navigation", { name: "Main" }).locator('a[href="/tasks/today"]');
  await link.focus();
  let input = await openPalette(page);
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();

  // New Task opens as the palette closes: it keeps the focus, then hands it back past the palette.
  input = await openPalette(page);
  await input.fill("new task");
  await page.getByRole("option", { name: /^New Task/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Task" });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(link).toBeFocused();
  await context.close();
});

test("on a dark system the palette offers the light appearance, not the dark one already shown", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/my");
  await expect(page.getByRole("heading", { name: "My Issues" })).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  const input = await openPalette(page);
  await input.fill("switch to");
  await expect(page.getByRole("option", { name: "Switch to Light Appearance" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Switch to Dark Appearance" })).toHaveCount(0);
  await context.close();
});
