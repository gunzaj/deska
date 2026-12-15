import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// The issue panel's Activity list shows the issue's changes between the
// comments (SPEC §4.8, History). The detail route is answered here, so the
// test reads nothing from GitHub.

const at = (day: number) => `2026-01-0${day}T10:00:00Z`;

test("changes show between the comments, in the order they happened", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route(/\/api\/issues\/102(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        number: 102,
        body: "",
        bodyHtml: null,
        comments: [{ id: "1", author: "bob", avatarUrl: null, createdAt: at(3), body: "On it.", bodyHtml: "<p>On it.</p>", url: "https://github.com/acme/widgets/issues/102#issuecomment-1" }],
        commentsError: null,
        events: [
          { id: "e1", kind: "label", actor: "alice", avatarUrl: null, createdAt: at(1), parts: [{ t: "text", v: "added" }, { t: "label", v: "bug", color: "d73a4a" }, { t: "label", v: "mobile", color: "ededed" }] },
          { id: "e2", kind: "project", actor: "alice", avatarUrl: null, createdAt: at(2), parts: [{ t: "text", v: "moved this from" }, { t: "strong", v: "To do" }, { t: "text", v: "to" }, { t: "strong", v: "In progress" }, { t: "text", v: "in" }, { t: "link", v: "Roadmap", url: "https://github.com/orgs/acme/projects/1" }] },
          { id: "e3", kind: "reference", actor: "bob", avatarUrl: null, createdAt: at(4), parts: [{ t: "text", v: "mentioned this in" }, { t: "link", v: "Fix start #7", url: "https://github.com/acme/widgets/pull/7" }] },
        ],
        eventsError: null,
        source: "github",
      },
    }),
  );
  await page.goto("/backlog");
  await page.getByText("Bug: crash on start").click();
  const panel = page.getByRole("complementary", { name: "Issue #102" });
  await panel.getByRole("tab", { name: "Activity" }).click();
  await expect(panel.getByText("1 comment · 3 changes")).toBeVisible();

  const rows = panel.locator("ol > li");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveText(/alice\s*added\s*bug\s*mobile/);
  await expect(rows.nth(1)).toHaveText(/alice\s*moved this from\s*To do\s*to\s*In progress\s*in\s*Roadmap/);
  await expect(rows.nth(2)).toContainText("On it.");
  await expect(rows.nth(3)).toHaveText(/bob\s*mentioned this in\s*Fix start #7/);
  await expect(panel.locator("[data-issue-event]")).toHaveCount(3);
  await context.close();
});

test("a history that could not be read leaves the comments and says why", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route(/\/api\/issues\/102(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        number: 102,
        body: "",
        bodyHtml: null,
        comments: [{ id: "1", author: "bob", avatarUrl: null, createdAt: at(3), body: "On it.", bodyHtml: "<p>On it.</p>", url: "https://github.com/acme/widgets/issues/102#issuecomment-1" }],
        commentsError: null,
        events: [],
        eventsError: "Could not load the issue's history: request failed",
        source: "github",
      },
    }),
  );
  await page.goto("/backlog");
  await page.getByText("Bug: crash on start").click();
  const panel = page.getByRole("complementary", { name: "Issue #102" });
  await panel.getByRole("tab", { name: "Activity" }).click();
  await expect(panel.locator("[data-events-error]")).toContainText("Could not load the issue's history");
  await expect(panel.getByText("On it.")).toBeVisible();
  await expect(panel.getByText("1 comment", { exact: true })).toBeVisible();
  await context.close();
});
