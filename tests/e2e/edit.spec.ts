import { expect, test, type Page } from "@playwright/test";
import { as, done, editRoute, writesOn, type Sent } from "./helpers";

// W2: editing in the issue panel. The e2e server runs with writes off, so
// these tests turn them on in the /api/data payload and answer the edit route
// themselves: nothing is ever written to GitHub.

const HIGH = "b0000003";
const LOW = "b0000001";

async function openBug(page: Page) {
  await page.goto("/backlog");
  await page.getByText("Bug: crash on start").click();
  const panel = page.getByRole("complementary", { name: "Issue #102" });
  await expect(panel).toBeVisible();
  return panel;
}


test("set Priority: the row moves group at once, and success keeps it", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const sent: Sent[] = [];
  await page.route("**/api/issues/*/edit", async (route) => {
    sent.push(route.request().postDataJSON());
    await gate;
    await route.fulfill({ status: 200, contentType: "application/json", json: { entry: { id: "e", status: "done" } } });
  });
  const panel = await openBug(page);
  await panel.getByRole("button", { name: "Priority: change" }).click();
  await page.getByRole("option", { name: /High/ }).click();
  // Before the server answers, the backlog already groups #102 under High.
  await expect(page.locator("main").getByText(/High/).first()).toBeVisible();
  await expect(page.locator("main").getByText("No priority")).toHaveCount(0);
  release();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ field: "priority", base: null, next: HIGH });
  await expect(page.locator("main").getByText(/High/).first()).toBeVisible();
  await context.close();
});

test("a failed write reverts and shows a toast", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await editRoute(page, () => ({ status: 502, json: { entry: { status: "failed", error: "GitHub said no" } } }));
  const panel = await openBug(page);
  await panel.getByRole("button", { name: "Priority: change" }).click();
  await page.getByRole("option", { name: /High/ }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: "Couldn't save: GitHub said no" })).toBeVisible();
  await expect(page.locator("main").getByText("No priority")).toBeVisible();
  await context.close();
});

test("conflict: Keep theirs shows GitHub's value; Overwrite resends with the new base", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const MEDIUM = "b0000002";
  const sent = await editRoute(page, (body, n) =>
    n === 1
      ? { status: 409, json: { entry: { status: "conflict", remote: LOW, error: "Changed on GitHub" } } }
      : n === 2
        ? { status: 409, json: { entry: { status: "conflict", remote: MEDIUM, error: "Changed on GitHub" } } }
        : done(body),
  );
  const panel = await openBug(page);
  await panel.getByRole("button", { name: "Priority: change" }).click();
  await page.getByRole("option", { name: /High/ }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Conflict" });
  await expect(dialog.getByText("Changed on GitHub by someone")).toBeVisible();
  await expect(dialog.getByTestId("conflict-theirs")).toHaveText(/Low/);
  await expect(dialog.getByTestId("conflict-yours")).toHaveText(/High/);
  await dialog.getByRole("button", { name: "Keep Theirs" }).click();
  await expect(panel.getByRole("button", { name: "Priority: change" })).toContainText(/Low/);

  // Again (someone changed it once more), this time overwriting.
  await panel.getByRole("button", { name: "Priority: change" }).click();
  await page.getByRole("option", { name: /High/ }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ base: LOW, next: HIGH });
  await page.getByRole("dialog", { name: "Edit Conflict" }).getByRole("button", { name: "Overwrite" }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toMatchObject({ field: "priority", base: MEDIUM, next: HIGH });
  await expect(panel.getByRole("button", { name: "Priority: change" })).toContainText(/High/);
  await context.close();
});

test("labels are added and removed as deltas, never the full set", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  const panel = await openBug(page);
  await panel.getByRole("button", { name: "Labels: change" }).click();
  await page.getByRole("option", { name: "UI" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await page.getByRole("option", { name: "UI" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toEqual([
    expect.objectContaining({ field: "labels", next: { added: ["LA_1"], removed: [] } }),
    expect.objectContaining({ field: "labels", next: { added: [], removed: ["LA_1"] } }),
  ]);
  expect(sent.every((s) => !("base" in s))).toBe(true);
  await context.close();
});

test("the labels picker lists the issue's labels, then the most used ones, and keeps its order while open", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  // "dashboard" is the label added most often; the fixture order is UI, dashboard.
  await page.route("**/api/me/frequent", (route) => route.fulfill({ contentType: "application/json", json: { labels: ["LA_2"], assignees: [] } }));
  const sent = await editRoute(page, done);
  const panel = await openBug(page);
  const trigger = panel.getByRole("button", { name: "Labels: change" });
  await trigger.click();
  const options = page.getByRole("option");
  await expect(options).toHaveText(["dashboard", "UI"]);
  // Ticking UI doesn't move it under the pointer.
  await options.filter({ hasText: "UI" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(options).toHaveText(["dashboard", "UI"]);
  // Reopened, the issue's own label leads.
  await page.keyboard.press("Escape");
  await trigger.click();
  await expect(options).toHaveText(["UI", "dashboard"]);
  await context.close();
});

test("a picker opens with the caret in its search field and keeps it there between picks", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  const panel = await openBug(page);
  const trigger = panel.getByRole("button", { name: "Labels: change" });
  await trigger.click();
  const search = page.getByPlaceholder("Set labels…");
  await expect(search).toBeFocused();
  // Typing filters at once, with no click into the field first.
  await page.keyboard.type("UI");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: "UI" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(search).toBeFocused();
  // Escape hands focus back to the property.
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await context.close();
});

test("with writes off every picker is disabled with the tooltip and nothing is sent", async ({ browser }) => {
  const { context, page } = await as(browser);
  const sent = await editRoute(page, done);
  const panel = await openBug(page);
  const pickers = panel.getByRole("button", { name: /: change$/ });
  // Status, Priority, Type, Release, the one mapped dimension (Team), Milestone, Assignees, Labels: all under the title.
  await expect(pickers).toHaveCount(8);
  await expect(panel.locator("[data-issue-fields]").getByRole("button", { name: /: change$/ })).toHaveCount(8);
  await expect(panel.locator("[data-issue-fields] dt")).toHaveText(["Status", "Priority", "Type", "Release", "Team", "Milestone", "Assignees", "Labels"]);
  for (const b of await pickers.all()) {
    await expect(b).toHaveAttribute("aria-disabled", "true");
    await expect(b).toHaveAttribute("title", "Editing is off: this build is read-only");
  }
  // aria-disabled, not disabled: still focusable for the tooltip, so force the click.
  await pickers.first().click({ force: true });
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /Close Issue/ })).toHaveAttribute("title", "Editing is off: this build is read-only");
  await panel.getByRole("button", { name: /Close Issue/ }).click({ force: true });
  expect(sent).toEqual([]);
  await context.close();
});

test("the fields stay pinned over the thread: the release shortcut opens its picker from the activity", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const panel = await openBug(page);
  await panel.getByRole("button", { name: /^Jump to activity/ }).click();
  await expect(panel.getByRole("button", { name: "Release: change" })).toBeInViewport();
  await page.keyboard.press("r");
  await expect(page.getByRole("option", { name: /Sprint 23/ })).toBeVisible();
  await context.close();
});

test("in a short window the fields scroll with the issue, and a shortcut brings its field back", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1100, height: 600 } });
  await writesOn(page);
  await page.route(/\/api\/issues\/102$/, (route) => route.fulfill({ json: { number: 102, body: "Details\n".repeat(80), bodyHtml: null, comments: [], commentsError: null, events: [], eventsError: null, source: "github" } }));
  const panel = await openBug(page);
  const release = panel.getByRole("button", { name: "Release: change" });
  await expect(panel.locator("[data-issue-description]")).toContainText("Details");
  await panel.locator("[data-issue-body]").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(release).not.toBeInViewport();
  await page.keyboard.press("r");
  await expect(page.getByRole("option", { name: /Sprint 23/ })).toBeVisible();
  await expect(release).toBeInViewport();
  await context.close();
});

test("the fields are one card: labels across its last row, Close Issue at the end of it", async ({ browser }) => {
  const { context, page } = await as(browser);
  const panel = await openBug(page);
  const card = panel.locator("[data-issue-fields]");
  const foot = card.locator("[data-issue-fields-foot]");
  // Close Issue is in the card, on the labels' row, not on a row of its own under it.
  const close = foot.getByRole("button", { name: /Close Issue/ });
  await expect(close).toBeVisible();
  await expect(panel.getByRole("button", { name: /Close Issue/ })).toHaveCount(1);
  const labels = foot.getByRole("button", { name: "Labels: change" });
  const [c, l, b] = await Promise.all([card.boundingBox(), labels.boundingBox(), close.boundingBox()]);
  // The labels have the card's width less the button: more of them fill the row before they add a line.
  expect(l!.width).toBeGreaterThan(c!.width - b!.width - 60);
  expect(b!.x + b!.width).toBeLessThanOrEqual(c!.x + c!.width);
  expect(b!.y + b!.height).toBeLessThanOrEqual(c!.y + c!.height);
  await context.close();
});

test("Assign to Me sits beside the assignees and adds the viewer as a delta", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  const panel = await openBug(page);
  // #102 is somebody else's: the button is in the Assignees field, next to its picker.
  const field = panel.locator("[data-issue-fields] dl > div").filter({ has: page.getByRole("button", { name: "Assignees: change" }) });
  // Assignees come last in the grid and take the rest of their row: the name is whole and Assign to Me is right after it.
  const [cell, status, names, me] = await Promise.all([
    field.boundingBox(),
    panel.locator("[data-issue-fields] dl > div").first().boundingBox(),
    field.getByRole("button", { name: "Assignees: change" }).boundingBox(),
    field.getByRole("button", { name: "Assign to Me" }).boundingBox(),
  ]);
  expect(cell!.width).toBeGreaterThan(status!.width * 1.9);
  expect(me!.x - (names!.x + names!.width)).toBeLessThan(16);
  await expect(field.getByText("bob")).toBeVisible();
  expect(await field.getByText("bob").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await field.getByRole("button", { name: "Assign to Me" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual(expect.objectContaining({ field: "assignees", next: { added: ["alice"], removed: [] } }));
  await context.close();
});

test("Settings chooses the fields an issue shows; Status cannot be turned off", async ({ browser }) => {
  const { context, page } = await as(browser);
  const panel = await openBug(page);
  const milestone = panel.getByRole("button", { name: "Milestone: change" });
  await expect(milestone).toBeVisible();
  await page.locator("[data-app-sidebar]").getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Project and fields" }).click();
  const fields = dialog.getByRole("region", { name: "Fields in the issue panel" });
  await expect(fields.getByRole("checkbox")).toHaveCount(7);
  await expect(fields.getByRole("checkbox", { name: "Status" })).toHaveCount(0);
  // The open panel follows the switch at once.
  await fields.getByRole("checkbox", { name: "Milestone" }).uncheck();
  await expect(milestone).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /: change$/ })).toHaveCount(7);
  await dialog.getByRole("button", { name: "Close Settings" }).click();
  await page.reload();
  await expect(panel.getByRole("button", { name: "Status: change" })).toBeVisible();
  await expect(milestone).toHaveCount(0);
  await context.close();
});

test("the dimension, Release, Type and Milestone pickers each write their field and show the new value", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  const panel = await openBug(page);

  // The mapped dimension (#102 has no Team): dim:<field ID>, base null.
  await panel.getByRole("button", { name: "Team: change" }).click();
  await page.getByRole("option", { name: /Checkout/ }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ field: "dim:PVTSSF_acme_team", base: null, next: "c0000002" });
  await expect(panel.getByRole("button", { name: "Team: change" })).toContainText("Checkout");

  // Release: none -> the current Sprint (an iteration ID, not a name).
  await panel.getByRole("button", { name: "Release: change" }).click();
  await page.getByRole("option", { name: /Sprint 23/ }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ field: "release", base: null, next: "e0000023" });
  await expect(panel.getByRole("button", { name: "Release: change" })).toContainText("Sprint 23");

  // Type: Bug -> Feature.
  await panel.getByRole("button", { name: "Type: change" }).click();
  await page.getByRole("option", { name: "Feature" }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toMatchObject({ field: "type", base: "IT_acme_bug", next: "IT_acme_feature" });
  await expect(panel.getByRole("button", { name: "Type: change" })).toContainText("Feature");

  // Milestone: none -> Sprint 23.
  await panel.getByRole("button", { name: "Milestone: change" }).click();
  await page.getByRole("option", { name: "Sprint 23" }).click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toMatchObject({ field: "milestone", base: null, next: "M_1" });
  await expect(panel.getByRole("button", { name: "Milestone: change" })).toContainText("Sprint 23");
  await context.close();
});
