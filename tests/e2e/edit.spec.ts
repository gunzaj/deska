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
  await panel.getByRole("button", { name: "More fields" }).click();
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
  await panel.getByRole("button", { name: "More fields" }).click();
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
  await panel.getByRole("button", { name: "More fields" }).click();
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
  await expect(pickers).toHaveCount(3);
  const more = panel.getByRole("button", { name: "More fields" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  // Status, Priority, Assignees, Release, the one mapped dimension (Team), Type, Milestone, Labels.
  await expect(pickers).toHaveCount(8);
  for (const b of await pickers.all()) {
    await expect(b).toHaveAttribute("aria-disabled", "true");
    await expect(b).toHaveAttribute("title", "Editing is off for this deployment");
  }
  // aria-disabled, not disabled: still focusable for the tooltip, so force the click.
  await pickers.first().click({ force: true });
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /Close Issue/ })).toHaveAttribute("title", "Editing is off for this deployment");
  await panel.getByRole("button", { name: /Close Issue/ }).click({ force: true });
  expect(sent).toEqual([]);
  await context.close();
});

test("the release shortcut reveals secondary fields from Activity", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const panel = await openBug(page);
  await panel.getByRole("tab", { name: "Activity" }).click();
  await page.keyboard.press("r");
  await expect(panel.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByRole("button", { name: "More fields" })).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByRole("button", { name: "Release: change" })).toBeInViewport();
  await expect(page.getByRole("option", { name: /Sprint 23/ })).toBeVisible();
  await context.close();
});

test("the dimension, Release, Type and Milestone pickers each write their field and show the new value", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  const panel = await openBug(page);

  // The mapped dimension (#102 has no Team): dim:<field ID>, base null.
  await panel.getByRole("button", { name: "More fields" }).click();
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
