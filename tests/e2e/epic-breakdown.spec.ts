import { expect, test, type Page } from "@playwright/test";
import { as, done, editRoute, writesOn } from "./helpers";

// Writing an epic and splitting it (SPEC §4.8, §4.9): title and description in
// the panel, a new sub-issue, and Break Down. Writes are turned on in the
// payload and every write route is answered here: nothing reaches GitHub.

const panelOf = (page: Page, n: number) => page.getByRole("complementary", { name: `Issue #${n}` });

async function openEpic(page: Page) {
  await page.goto("/backlog?issue=100");
  const panel = panelOf(page, 100);
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-issue-description]")).toBeVisible();
  return panel;
}

/** The issue's thread, with a description the test can change like GitHub would. */
async function detailRoute(page: Page, state: { body: string }) {
  await page.route(/\/api\/issues\/100(\?.*)?$/, (route) =>
    route.fulfill({ json: { number: 100, body: state.body, bodyHtml: `<p>${state.body}</p>`, comments: [], commentsError: null, events: [], eventsError: null, source: "github" } }),
  );
}

type Created = { title: string; body: string; parentNodeId: string | null; idempotencyKey: string; typeId: string | null; milestoneId: string | null; labelIds: string[]; fields: { field: string; next: string }[] };

/** Answer creates with `reply(body, n)`; returns everything sent. */
async function createRoute(page: Page, reply: (body: Created, n: number) => { status: number; json: unknown }): Promise<Created[]> {
  const sent: Created[] = [];
  await page.route("**/api/issues", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as Created;
    sent.push(body);
    await route.fulfill(reply(body, sent.length));
  });
  return sent;
}
const made = (number: number) => ({ status: 201, json: { entry: { id: `ob-${number}`, status: "done", result: { nodeId: `I_${number}`, number } } } });

test("the title is edited in place: Enter saves it with the old one as base, Escape leaves it", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  const panel = await openEpic(page);
  const before = (await panel.getByRole("heading", { level: 2 }).first().innerText()).trim();
  await panel.getByRole("button", { name: "Edit Title" }).click();
  await panel.getByLabel("Title", { exact: true }).fill("Not this");
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("heading", { name: before })).toBeVisible();
  await panel.getByRole("button", { name: "Edit Title" }).click();
  await panel.getByLabel("Title", { exact: true }).fill("A better title");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("heading", { name: "A better title" })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ field: "title", base: before, next: "A better title" });
  await context.close();
});

test("a title that can't be saved comes back as a draft", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await editRoute(page, () => ({ status: 502, json: { entry: { id: "e", status: "failed", error: "GitHub refused" } } }));
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Edit Title" }).click();
  await panel.getByLabel("Title", { exact: true }).fill("Kept");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-toast]").filter({ hasText: "GitHub refused" })).toBeVisible();
  await expect(panel.getByLabel("Title", { exact: true })).toHaveValue("Kept");
  await context.close();
});

test("the description: the draft survives Escape and another issue, and a saved one is read again", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const github = { body: "Old goal" };
  await detailRoute(page, github);
  const sent = await editRoute(page, (body) => {
    github.body = String(body.next);
    return done(body);
  });
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Edit Description" }).click();
  const editor = panel.getByRole("textbox", { name: "Description" });
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("New goal");
  // Escape neither drops the text nor closes the panel.
  await page.keyboard.press("Escape");
  await expect(editor).toContainText("New goal");
  // To a sub-issue and back through its parent link: the draft is still there, and only on its own issue.
  await panel.locator("[data-sub-issue='101'] [data-tab-issue='101']").click();
  await expect(panelOf(page, 101).locator("[data-issue-description]")).toBeVisible();
  await expect(panelOf(page, 101).locator("[data-description-editor]")).toHaveCount(0);
  await panelOf(page, 101).getByRole("navigation", { name: "Parent issues" }).getByRole("button").click();
  await expect(editor).toContainText("New goal");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(panel.locator("[data-description-editor]")).toHaveCount(0);
  await expect(panel.locator("[data-issue-description]")).toContainText("New goal");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ field: "body", base: "Old goal", next: "New goal" });
  await context.close();
});

test("a description changed on GitHub meanwhile: both texts are shown, and Overwrite sends theirs as the base", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const github = { body: "Old goal" };
  await detailRoute(page, github);
  const sent = await editRoute(page, (body, n) => {
    if (n === 1) return { status: 409, json: { entry: { id: "e", status: "conflict", error: "Changed on GitHub", remote: "Their goal", next: body.next } } };
    github.body = String(body.next);
    return done(body);
  });
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Edit Description" }).click();
  await expect(panel.getByRole("textbox", { name: "Description" })).toBeFocused();
  await page.keyboard.type(" and more");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Conflict" });
  await expect(dialog.getByTestId("conflict-theirs")).toHaveText("Their goal");
  await expect(dialog.getByTestId("conflict-yours")).toHaveText("Old goal and more");
  // Leaving the dialog keeps the draft; saving again asks again.
  await expect(panel.locator("[data-description-editor]")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Overwrite" }).click();
  await expect(panel.locator("[data-description-editor]")).toHaveCount(0);
  await expect(panel.locator("[data-issue-description]")).toContainText("Old goal and more");
  expect(sent[1]).toMatchObject({ field: "body", base: "Their goal", next: "Old goal and more" });
  await context.close();
});

test("a new sub-issue opens the form under its parent; a template fills it and keeps what was typed", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await page.route("**/api/issue-templates", (route) =>
    route.fulfill({
      json: {
        templates: [
          { name: "Feature", about: null, title: "", body: "## Goal", labelIds: ["LA_1", "LA_unknown"], typeId: "IT_acme_feature" },
          { name: "Bug", about: "Something broke", title: "Bug: ", body: "## Steps", labelIds: [], typeId: null },
        ],
      },
    }),
  );
  const sent = await createRoute(page, () => made(999));
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "New Sub-issue…" }).click();
  const dialog = page.getByRole("dialog", { name: "New Issue" });
  await expect(dialog.locator("[data-create-parent]")).toContainText("Under #100");
  await dialog.getByLabel("Title").fill("Child");
  await dialog.getByLabel("Template").selectOption("Bug");
  await expect(dialog.getByLabel("Description")).toHaveValue("## Steps");
  await dialog.getByLabel("Template").selectOption("Feature");
  await expect(dialog.getByLabel("Description")).toHaveValue("## Goal");
  await expect(dialog.getByLabel("Title")).toHaveValue("Child");
  await dialog.getByRole("button", { name: "Create Issue" }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: "Created #999." })).toBeVisible();
  expect(sent[0]).toMatchObject({ title: "Child", body: "## Goal", parentNodeId: "I_epic", typeId: "IT_acme_feature", labelIds: ["LA_1"] });
  await context.close();
});

test("Break Down: a pasted list becomes tickets; a failure stops there, and Create continues without repeating any", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await createRoute(page, (_body, n) => (n === 2 ? { status: 502, json: { entry: { id: "x", status: "failed", error: "GitHub is away", result: null } } } : made(900 + n)));
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Break Down…" }).click();
  const dialog = page.getByRole("dialog", { name: "Break Down #100" });
  const first = dialog.getByLabel("Ticket 1 title");
  await expect(first).toBeFocused();
  await first.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "- One\n- [ ] Two\n3. Three");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(dialog.locator("[data-ticket]")).toHaveCount(3);
  // Enter adds a row; an empty one is not created. Escape keeps the plan.
  await dialog.getByLabel("Ticket 3 title").press("Enter");
  await expect(dialog.getByLabel("Ticket 4 title")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await panel.getByRole("button", { name: "Break Down…" }).click();
  await dialog.getByLabel("Type").selectOption("IT_acme_feature");
  await dialog.getByRole("button", { name: "Add a description to ticket 1" }).click();
  await dialog.getByLabel("Ticket 1 description").fill("The goal.");

  await dialog.getByRole("button", { name: "Create 3 Sub-issues" }).click();
  await expect(dialog.getByRole("alert")).toContainText("GitHub is away");
  await expect(dialog.locator("[data-breakdown-made]")).toContainText("Created #901.");
  await expect(dialog.getByLabel("Ticket 1 title")).toHaveValue("Two");
  await dialog.getByRole("button", { name: "Create 2 Sub-issues" }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: "Created #903, #904 under #100." })).toBeVisible();
  await expect(dialog).toHaveCount(0);

  expect(sent.map((s) => s.title)).toEqual(["One", "Two", "Two", "Three"]);
  expect(sent[0]).toMatchObject({ body: "The goal.", parentNodeId: "I_epic", typeId: "IT_acme_feature" });
  expect(new Set(sent.map((s) => s.idempotencyKey)).size).toBe(4);
  // A finished plan does not come back.
  await panel.getByRole("button", { name: "Break Down…" }).click();
  await expect(dialog.getByLabel("Ticket 1 title")).toHaveValue("");
  await context.close();
});

test("Break Down with AI: suggestions are editable rows and nothing is created until the button", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await createRoute(page, (_b, n) => made(910 + n));
  const job = {
    id: "job-b", feature: "epic-breakdown", subject: "100", state: "done", createdAt: "2026-11-11T10:00:00.000Z", finishedAt: "2026-11-11T10:00:02.000Z", error: null, resultId: null, batchId: null,
    provider: "claude-code", model: "sonnet", startedAt: "2026-11-11T10:00:00.100Z", queueMs: 0, durationMs: 1, providerMs: 1, providerApiMs: 1,
    result: { tickets: [{ title: "Store the setting", description: "So it survives a restart." }, { title: "Show the setting", description: "" }], questions: ["What happens to old data?"] },
  };
  await page.route("**/api/ai/status", (route) => route.fulfill({ json: { ready: true, reason: null } }));
  let note: unknown = null;
  await page.route("**/api/issues/100/breakdown", (route) => {
    note = route.request().postDataJSON();
    return route.fulfill({ json: { job } });
  });
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Break Down…" }).click();
  const dialog = page.getByRole("dialog", { name: "Break Down #100" });
  await dialog.getByLabel("Ticket 1 title").fill("Mine");
  await dialog.getByLabel("Note for the suggestion").fill("keep it small");
  await dialog.getByRole("button", { name: "Suggest Tickets" }).click();
  await expect(dialog.locator("[data-ticket]")).toHaveCount(3);
  expect(note).toEqual({ note: "keep it small" });
  await expect(dialog.getByLabel("Ticket 1 title")).toHaveValue("Mine");
  await expect(dialog.locator("[data-ticket] [data-suggestion-mark]")).toHaveCount(2);
  await expect(dialog.getByRole("region", { name: "Open questions" })).toContainText("What happens to old data?");
  // An edited suggestion is the user's own.
  await dialog.getByLabel("Ticket 3 title").fill("Show it in Settings");
  await expect(dialog.locator("[data-ticket] [data-suggestion-mark]")).toHaveCount(1);
  expect(sent).toHaveLength(0);
  await dialog.getByRole("button", { name: "Create 3 Sub-issues" }).click();
  await expect.poll(() => sent.map((s) => s.title)).toEqual(["Mine", "Store the setting", "Show it in Settings"]);
  await context.close();
});

test("Break Down: ⌘↵ creates nothing while the model is still thinking", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await createRoute(page, () => made(920));
  await page.route("**/api/ai/status", (route) => route.fulfill({ json: { ready: true, reason: null } }));
  await page.route("**/api/issues/100/breakdown", () => {}); // Never answers.
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Break Down…" }).click();
  const dialog = page.getByRole("dialog", { name: "Break Down #100" });
  await dialog.getByLabel("Ticket 1 title").fill("Mine");
  await dialog.getByRole("button", { name: "Suggest Tickets" }).click();
  await expect(dialog.getByText("Reading the issue")).toBeVisible();
  await dialog.getByLabel("Ticket 1 title").press("ControlOrMeta+Enter");
  await expect(dialog.getByRole("button", { name: "Create 1 Sub-issue" })).toBeDisabled();
  await expect(dialog.getByLabel("Ticket 1 title")).toHaveValue("Mine");
  expect(sent).toHaveLength(0);
  await context.close();
});

test("a description that lands while another issue is open is no unsaved draft on return", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const github = { body: "Old goal" };
  await detailRoute(page, github);
  let land = () => {};
  const asked = new Promise<void>((r) => (land = r));
  await editRoute(page, async (body) => {
    await asked;
    github.body = String(body.next);
    return done(body);
  });
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Edit Description" }).click();
  await expect(panel.getByRole("textbox", { name: "Description" })).toBeFocused();
  await page.keyboard.type(" and more");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(panel.locator("[data-description-editor]")).toContainText("Saving to GitHub");
  await panel.locator("[data-sub-issue='101'] [data-tab-issue='101']").click();
  await expect(panelOf(page, 101).locator("[data-issue-description]")).toBeVisible();
  const saved = page.waitForResponse("**/api/issues/100/edit");
  land();
  await saved;
  await panelOf(page, 101).getByRole("navigation", { name: "Parent issues" }).getByRole("button").click();
  await expect(panel.locator("[data-description-editor]")).toHaveCount(0);
  await expect(panel.locator("[data-issue-description]")).toContainText("Old goal and more");
  await context.close();
});

test("a sub-issue removed as another issue is opened leaves that issue's own list alone", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  let land = () => {};
  const asked = new Promise<void>((r) => (land = r));
  await editRoute(page, async (body) => {
    await asked;
    return done(body);
  });
  const panel = await openEpic(page);
  await panel.getByRole("button", { name: "Remove sub-issue #101" }).click();
  await panel.locator("[data-sub-issue='101'] [data-tab-issue='101']").click();
  const child = panelOf(page, 101);
  await expect(child.locator("[data-issue-description]")).toBeVisible();
  const saved = page.waitForResponse("**/api/issues/100/edit");
  land();
  await saved;
  await page.waitForTimeout(500);
  await expect(child.locator("[data-sub-issue='101']")).toHaveCount(0);
  await context.close();
});

test("with writes off nothing can be edited or added, and the buttons say why", async ({ browser }) => {
  const { context, page } = await as(browser);
  const panel = await openEpic(page);
  for (const name of ["Edit Title", "Edit Description", "Break Down…", "New Sub-issue…"]) {
    const button = panel.getByRole("button", { name });
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).toHaveAttribute("title", "Editing is off: this build is read-only");
    // A click says it too: a pencil that does nothing looks broken.
    await button.click({ force: true });
    const said = page.locator("[data-toast]").filter({ hasText: "Editing is off: this build is read-only" });
    await expect(said.first()).toBeVisible();
    await page.reload();
    await expect(panel).toBeVisible();
  }
  await expect(panel.locator("[data-title-editor], [data-description-editor]")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await context.close();
});
