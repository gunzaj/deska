import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// D4: Settings → Project and fields on the fixture project. Read-only here:
// the mocked server is shared by every spec, so nothing is saved (saving,
// remapping, renames and deleted fields run in tests/electron and tests/sync).
test("Settings shows the project and the suggested mapping by field ID, with dimensions and the Priority order", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/project");
  await expect(page.getByRole("heading", { name: "Project and fields" })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-project-target]")).toContainText("acme/widgets");
  await expect(page.locator("#map-status")).toHaveValue("PVTSSF_acme_status");
  await expect(page.locator("#map-priority")).toHaveValue("PVTSSF_acme_priority");
  await expect(page.locator("#map-sprint")).toHaveValue("PVTIF_acme_release");
  // Low, Medium, High: the last option reads as the highest.
  await expect(page.getByRole("radio", { name: "Last option is the highest priority" })).toBeChecked();
  await expect(page.locator("[data-priority-preview]")).toContainText("High › Medium › Low");
  // In the mapping form: "Fields in the issue panel" below it has a Team checkbox too.
  await expect(page.locator("[data-mapping-form]").getByRole("checkbox", { name: /^Team/ })).toBeChecked();
  // Changing the order previews it without saving.
  await page.getByRole("radio", { name: "First option is the highest priority" }).check();
  await expect(page.locator("[data-priority-preview]")).toContainText("Low › Medium › High");
  // No token on this server: no project discovery, and no missing fields.
  await expect(page.getByRole("button", { name: "Change Project…" })).toHaveCount(0);
  await expect(page.locator("[data-missing-field]")).toHaveCount(0);
  await context.close();
});

const target = { repo: "acme/widgets", org: "acme", projectNumber: 1, projectId: "PVT_acme_widgets_roadmap", projectTitle: "Roadmap", source: "settings" };
const field = (id: string, name: string) => ({ id, name, dataType: "SINGLE_SELECT", options: [{ id: `${id}_todo`, name: "Todo", color: "GRAY" }], iterations: 0 });
const mappingOf = (f: { id: string; name: string }) => ({ status: { id: f.id, name: f.name }, priority: null, sprint: null, dimensions: [], priorityOrder: "highest-first", doneStatusIds: [] });

test("Change Project shows the fields of the project picked last, whichever answers first", async ({ browser }) => {
  const { context, page } = await as(browser);
  const one = field("F_one", "Status of one");
  const two = field("F_two", "Status of two");
  await page.route("**/api/settings/project", (route) => route.fulfill({ json: { target, mapping: mappingOf(one), suggestion: mappingOf(one), fields: [one], missing: [], canDiscover: true } }));
  await page.route("**/api/settings/projects?*", (route) =>
    route.fulfill({ json: { projects: [2, 3, 4].map((n) => ({ id: `P${n}`, number: n, title: `Project ${n}`, closed: false })) } }),
  );
  let release = () => {};
  const slow = new Promise<void>((r) => (release = r));
  await page.route("**/api/settings/project/preview?*", async (route) => {
    const first = new URL(route.request().url()).searchParams.get("number") === "2";
    if (first) await slow;
    const f = first ? one : two;
    await route.fulfill({ json: { project: { title: first ? "Project 2" : "Project 3" }, fields: [f], suggestion: mappingOf(f) } });
  });
  await page.goto("/settings/project");
  await page.getByRole("button", { name: "Change Project…" }).click();
  await page.getByRole("button", { name: "Find Projects" }).click();
  await page.getByRole("radio", { name: /Project 2/ }).check();
  await page.getByRole("radio", { name: /Project 3/ }).check();
  await expect(page.locator("#map-status")).toHaveValue("F_two");
  const late = page.waitForResponse(/preview\?.*number=2/);
  release();
  await late;
  await expect(page.getByRole("heading", { name: "Map the fields of “Project 3”" })).toBeVisible();
  await expect(page.locator("#map-status")).toHaveValue("F_two");
  await context.close();
});

test("\"Saved\" goes away when the mapping is changed again", async ({ browser }) => {
  const { context, page } = await as(browser);
  const one = field("F_one", "Status of one");
  const team = field("F_team", "Team");
  const state = { target, mapping: mappingOf(one), suggestion: mappingOf(one), fields: [one, team], missing: [], canDiscover: true };
  await page.route("**/api/settings/project", (route) => route.fulfill({ json: state }));
  await page.route("**/api/settings/mapping", (route) => route.fulfill({ json: state }));
  await page.goto("/settings/project");
  const form = page.locator("[data-mapping-form]");
  await form.getByRole("button", { name: "Save Mapping" }).click();
  await expect(form.getByText("Saved", { exact: true })).toBeVisible();
  await form.getByRole("checkbox", { name: /^Team/ }).check();
  await expect(form.getByText("Saved", { exact: true })).toHaveCount(0);
  await context.close();
});
