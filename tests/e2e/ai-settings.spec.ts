import { expect, test } from "@playwright/test";
import { as, resetSharedSettings } from "./helpers";

// Shared server settings start and end at their defaults (issue #6).
test.beforeEach(({ request }) => resetSharedSettings(request));
test.afterEach(({ request }) => resetSharedSettings(request));

// Settings → AI (AI0, SPEC §4.9): off by default, the per-feature list of what
// is sent, and no model call until a provider is chosen and tested. The server
// side (jobs, Test connection, the key) is covered by Vitest with test doubles.

test("AI assist is off by default and lists what each feature sends", async ({ browser }) => {
  const { context, page } = await as(browser);
  const modelCalls: string[] = [];
  page.on("request", (r) => /\/api\/ai\/(test|jobs)/.test(r.url()) && modelCalls.push(r.url()));
  await page.goto("/settings/ai");
  await expect(page.getByRole("heading", { name: "AI Assist" })).toBeVisible();
  // The form fills from the saved settings once (the GET asks the local Claude
  // Code CLI what it supports, which can be slow): wait for it, as the others do.
  await expect(page.getByLabel("Provider")).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByLabel("Provider")).toHaveValue("off");
  await expect(page.getByRole("button", { name: "Test Connection" })).toHaveCount(0);
  const sends = page.locator("[data-ai-sends]");
  for (const name of ["Issue triage", "Task assist", "Plan My Day", "Ask"]) await expect(sends.getByText(name, { exact: false }).first()).toBeVisible();
  await expect(sends.getByText("Never sent:")).toContainText("GitHub token");
  expect(modelCalls).toEqual([]);
  await context.close();
});

test("choosing an endpoint shows its fields, refuses plain http to a public address, and says nothing is sent before the test", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/ai");
  await page.getByLabel("Provider").selectOption("openai");
  await expect(page.getByLabel("Base URL", { exact: true })).toBeVisible();
  await expect(page.getByText("Not tested. Nothing is sent until the test passes.")).toBeVisible();
  await page.getByLabel("Base URL", { exact: true }).fill("http://models.example.test/v1");
  await page.getByLabel("Model", { exact: true }).selectOption("__custom");
  await page.getByLabel("Model name").fill("tiny-model");
  await expect(page.getByText("Effort is not available for this provider.")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-ai-message]")).toContainText("Plain http is only allowed");
  // Put it back: the e2e server's database is shared with the other specs.
  await page.getByLabel("Provider").selectOption("off");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-ai-message]")).toContainText("AI assist is off");
  await context.close();
});

test("Ramble's transcription endpoint is saved independently of the provider", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/ai");
  await expect(page.getByRole("heading", { name: "Transcription (Ramble)" })).toBeVisible();
  // The form fills from the saved settings once; wait for it before typing.
  await expect(page.getByLabel("Provider")).toBeEnabled();
  await page.getByLabel("Transcription base URL").fill("http://localhost:8080/v1");
  await page.getByLabel("Transcription model").fill("whisper-large-v3");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-ai-message]")).toContainText("Saved");
  await page.goto("/settings/ai");
  await expect(page.getByLabel("Transcription base URL")).toHaveValue("http://localhost:8080/v1");
  await expect(page.getByLabel("Transcription model")).toHaveValue("whisper-large-v3");
  // Put it back: the e2e server's database is shared with the other specs.
  await page.getByLabel("Transcription base URL").fill("");
  await page.getByLabel("Transcription model").fill("whisper-1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-ai-message]")).toContainText("Saved");
  await context.close();
});

test("a local dictation app has its own URL and hides the model and key", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/ai");
  await expect(page.getByLabel("Provider")).toBeEnabled();
  await page.getByLabel("Transcription source").selectOption("local");
  await expect(page.getByLabel("Local transcription server URL")).toBeVisible();
  await expect(page.getByLabel("Transcription model")).toHaveCount(0);
  await page.getByLabel("Local transcription server URL").fill("http://127.0.0.1:9999/");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-ai-message]")).toContainText("Saved");
  await page.goto("/settings/ai");
  await expect(page.getByLabel("Transcription source")).toHaveValue("local");
  await expect(page.getByLabel("Local transcription server URL")).toHaveValue("http://127.0.0.1:9999");
  // Put it back: the e2e server's database is shared with the other specs.
  await page.getByLabel("Transcription source").selectOption("openai");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-ai-message]")).toContainText("Saved");
  await context.close();
});

test("turning AI on in Settings shows Plan My Day on the Home behind it, without a reload", async ({ browser }) => {
  const { context, page } = await as(browser);
  let ready = false;
  await page.route("**/api/ai/status", (route) => route.fulfill({ json: { ready, reason: ready ? null : "AI assist is off." } }));
  await page.route("**/api/ai/test", (route) => {
    ready = true;
    return route.fulfill({ json: { ok: true, message: "Claude Code answered." } });
  });
  await page.goto("/home");
  const plan = page.getByRole("button", { name: "Plan My Day", includeHidden: true });
  await expect(plan).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const entry = page.locator("[data-app-sidebar]").getByRole("button", { name: "Settings", exact: true });
  await expect(async () => {
    if (!(await dialog.isVisible())) await entry.click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await dialog.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI", exact: true }).click();
  await dialog.getByLabel("Provider").selectOption("claude-code");
  await dialog.getByRole("button", { name: "Test Connection" }).click();
  await expect(dialog.locator("[data-ai-message]")).toContainText("Claude Code answered.");
  await page.keyboard.press("Escape");
  await expect(plan).toHaveCount(1);
  await context.close();
});

test("what is typed while a save is on its way stays in the form", async ({ browser }) => {
  const { context, page } = await as(browser);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.goto("/settings/ai");
  await expect(page.getByLabel("Provider")).toBeEnabled({ timeout: 30_000 });
  await page.route("**/api/ai/settings", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await page.getByLabel("Provider").selectOption("claude-code");
  await page.getByLabel("Extra instructions").fill("First");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByLabel("Extra instructions").fill("First and second");
  release();
  await expect(page.locator("[data-ai-message]")).toContainText("Saved");
  await expect(page.getByLabel("Extra instructions")).toHaveValue("First and second");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await context.close();
});
