import { expect, test, type Page } from "@playwright/test";
import { as, newMenu } from "./helpers";

// W3: creating an issue (SPEC §4.8). The e2e server runs with writes off, so
// these tests turn them on in the payload and answer the create route themselves.

type Pending = { id: string; title: string; status: "pending" | "sending" }[];

/** Writes on in /api/data, with the create jobs GitHub has not confirmed yet. */
async function writesOn(page: Page, pending: () => Pending) {
  await page.route("**/api/data", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const res = await route.fetch({ headers });
    const json = await res.json();
    json.meta.writeMode = true;
    json.meta.closeBlocked = null;
    const p = pending();
    if (p.length) json.meta.pendingCreates = p;
    await route.fulfill({ response: res, json, headers: { ...res.headers(), etag: "" } });
  });
}

async function openForm(page: Page) {
  await newMenu(page, "issue");
  const dialog = page.getByRole("dialog", { name: "New Issue" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * The form while writes are off. The New menu greys "New Issue…" then (with
 * the reason); the command palette still shows the form, with Create off.
 */
async function openFormFromPalette(page: Page) {
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  await expect(async () => {
    if (!(await palette.isVisible())) await page.locator("[data-search-button]").click({ timeout: 2_000 });
    await expect(palette).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await palette.getByLabel("Search commands and issues").fill("New Issue");
  await palette.getByRole("option", { name: "New Issue…" }).click();
  const dialog = page.getByRole("dialog", { name: "New Issue" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("the form sends title, body, Type, labels, assignees, milestone and the mapped fields as one create", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page, () => []);
  let sent: Record<string, unknown> | null = null;
  await page.route("**/api/issues", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { entry: { id: "ob-1", status: "done", result: { nodeId: "I_created", number: 999 } } } });
  });
  await page.goto("/issues");
  const dialog = await openForm(page);
  await dialog.getByLabel("Title").fill("New issue from Deska");
  await dialog.getByLabel("Description").fill("With a body.");
  await dialog.getByLabel("Type").selectOption("IT_acme_feature");
  await dialog.getByLabel("Milestone").selectOption("M_1");
  await dialog.getByLabel("Status").selectOption("a0000001");
  await dialog.getByLabel("Priority").selectOption("b0000003");
  await dialog.getByLabel("Release").selectOption("e0000023");
  await dialog.getByLabel("Team").selectOption("c0000002");
  // Labels: a searchable picker (item 11), not a wall of checkboxes.
  await dialog.getByRole("button", { name: "Labels" }).click();
  await page.getByPlaceholder("Search labels…").fill("ui");
  await page.getByRole("option", { name: "UI" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog.locator('[data-create-chips="labels"]')).toContainText("UI");
  // Assignees: the same searchable picker, so a big org doesn't flood the form.
  await dialog.getByRole("button", { name: "Assignees" }).click();
  await page.getByPlaceholder("Search assignees…").fill("ali");
  await page.getByRole("option", { name: "alice" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog.locator('[data-create-chips="assignees"]')).toContainText("alice");
  await dialog.getByRole("button", { name: "Create Issue" }).click();
  await expect.poll(() => sent).toMatchObject({
    title: "New issue from Deska",
    body: "With a body.",
    typeId: "IT_acme_feature",
    milestoneId: "M_1",
    labelIds: ["LA_1"],
    assigneeLogins: ["alice"],
    fields: expect.arrayContaining([
      { field: "status", next: "a0000001" },
      { field: "priority", next: "b0000003" },
      { field: "release", next: "e0000023" },
      { field: "dim:PVTSSF_acme_team", next: "c0000002" },
    ]),
  });
  const created = page.locator("[data-toast]").filter({ hasText: "Created #999." });
  await expect(created).toBeVisible();
  await expect(page.getByRole("dialog", { name: "New Issue" })).toHaveCount(0);
  // Clicking the toast opens the new issue in the side panel, and the toast goes.
  await created.locator("[data-toast-open]").click();
  await expect(page).toHaveURL(/[?&]issue=999\b/);
  await expect(created).toHaveCount(0);
  await context.close();
});

test("an unconfirmed create shows a pending row until GitHub confirms it", async ({ browser }) => {
  const { context, page } = await as(browser);
  let pending: Pending = [];
  await writesOn(page, () => pending);
  await page.route("**/api/issues", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    pending = [{ id: "ob-1", title: "Slow to create", status: "pending" }];
    await route.fulfill({ status: 202, json: { entry: { id: "ob-1", status: "pending", result: null } } });
  });
  await page.goto("/issues");
  const dialog = await openForm(page);
  await dialog.getByLabel("Title").fill("Slow to create");
  await dialog.getByRole("button", { name: "Create Issue" }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: "Queued" })).toBeVisible();
  // The refresh after the 202 shows the create job as a pending row (never a made-up issue).
  await page.reload();
  await expect(page.locator("[data-pending-create]")).toContainText("Slow to create");
  await expect(page.locator("[data-pending-create]")).toContainText("pending");
  await context.close();
});

test("with writes off the form is visible but Create is disabled with the reason", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues");
  // The New menu says why it will not start one.
  await page.locator("[data-new-menu-button]").click();
  await expect(page.locator('[data-new-item="issue"]')).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator('[data-new-item="issue"]')).toHaveAttribute("title", "Editing is off: this build is read-only");
  await page.keyboard.press("Escape");
  const dialog = await openFormFromPalette(page);
  await dialog.getByLabel("Title").fill("Cannot create this");
  const submit = dialog.getByRole("button", { name: "Create Issue" });
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("title", "Editing is off: this build is read-only");
  await expect(dialog).toContainText("Editing is off: this build is read-only");
  await context.close();
});

test("on a short window the form scrolls and Create stays on screen", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1000, height: 520 } });
  await page.goto("/issues");
  const dialog = await openFormFromPalette(page);
  // The dialog never grows past the window, so its body scrolls instead of being cut off.
  const box = await dialog.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(520);
  expect(await dialog.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  // The footer sticks to the bottom: Cancel and Create are reachable without scrolling.
  await expect(dialog.getByRole("button", { name: "Create Issue" })).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await context.close();
});

test("the form can't be left while GitHub is asked, so a refusal still finds the text", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page, () => []);
  let answer = () => {};
  const asked = new Promise<void>((r) => (answer = r));
  await page.route("**/api/issues", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await asked;
    await route.fulfill({ status: 502, json: { entry: { id: "ob-1", status: "failed", error: "GitHub refused", result: null } } });
  });
  await page.goto("/issues");
  const dialog = await openForm(page);
  await dialog.getByLabel("Title").fill("Worth keeping");
  await dialog.getByRole("button", { name: "Create Issue" }).click();
  await expect(dialog.getByRole("button", { name: "Creating…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  answer();
  await expect(dialog.getByRole("alert")).toContainText("GitHub refused");
  await expect(dialog.getByLabel("Title")).toHaveValue("Worth keeping");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await context.close();
});

test("a queued create that GitHub refuses later says so, and gives its text back", async ({ browser }) => {
  const { context, page } = await as(browser);
  let pending: Pending = [];
  let status = "pending";
  await writesOn(page, () => (status === "pending" ? pending : []));
  await page.route("**/api/outbox?mine=1", (route) =>
    route.fulfill({ json: { entries: pending.length ? [{ id: "ob-1", issueNodeId: "", op: "create", field: null, idempotencyKey: "alice:x", status, error: status === "failed" ? "GitHub refused" : null, next: { title: "Slow to create", body: "Its text" } }] : [] } }),
  );
  await page.route("**/api/issues", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    pending = [{ id: "ob-1", title: "Slow to create", status: "pending" }];
    await route.fulfill({ status: 202, json: { entry: { id: "ob-1", status: "pending", result: null } } });
  });
  await page.goto("/issues");
  const dialog = await openForm(page);
  await dialog.getByLabel("Title").fill("Slow to create");
  const looked = page.waitForResponse("**/api/outbox?mine=1");
  await dialog.getByRole("button", { name: "Create Issue" }).click();
  await looked;
  status = "failed";
  const said = page.locator("[data-toast]").filter({ hasText: "Couldn't create “Slow to create”: GitHub refused" });
  await expect(said).toBeVisible({ timeout: 20_000 });
  await said.locator("[data-toast-open]").click();
  await expect(dialog.getByLabel("Title")).toHaveValue("Slow to create");
  await expect(dialog.getByLabel("Description")).toHaveValue("Its text");
  await context.close();
});
