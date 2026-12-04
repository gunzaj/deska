import { test, expect, type Page } from "@playwright/test";
import { as } from "./helpers";

// UI pass §5: a dialog, a popover, a side panel and the drawer animate out
// instead of vanishing. What leaves is a still copy in an inert, click-through
// frame that is no longer a dialog or a side panel: the surface itself is
// already unmounted, so nothing waits for it. With reduced motion there is no
// such stretch at all. Rows fade their colour and never move.

type Closing = { tag: string; animation: string; duration: string; inert: boolean; ariaHidden: string | null; pointerEvents: string; copies: number; found: number; named: boolean; dialogs: number; sidePanels: number; swallows: boolean };

/** Record every surface as it starts to leave: read in the page, so no timing in the test. */
async function watchClosing(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __closing: Closing[] };
    w.__closing = [];
    const seen = new WeakSet<Element>();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll<HTMLElement>("[data-closing]")) {
        if (seen.has(el)) continue;
        seen.add(el);
        const moving = el.matches(".anim-pop-out, .anim-slide-out") ? el : el.querySelector<HTMLElement>(".anim-pop-out, .anim-slide-out")!;
        const box = moving.getBoundingClientRect();
        const under = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        const style = getComputedStyle(moving);
        w.__closing.push({
          tag: el.tagName,
          animation: style.animationName,
          duration: style.animationDuration,
          inert: el.inert,
          ariaHidden: el.getAttribute("aria-hidden"),
          pointerEvents: getComputedStyle(el).pointerEvents,
          // What it showed is one sealed copy: a host with nothing in it that a query can reach.
          copies: moving.children.length,
          found: moving.querySelectorAll(":scope > * *").length,
          named: [el, moving].some((x) => x.hasAttribute("role") || x.hasAttribute("aria-label") || x.hasAttribute("aria-modal")),
          dialogs: document.querySelectorAll('[role="dialog"]').length,
          sidePanels: document.querySelectorAll("[data-side-panel]").length,
          swallows: el.contains(under),
        });
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-closing"] });
  });
}

const closings = (page: Page) => page.evaluate(() => (window as unknown as { __closing: Closing[] }).__closing);

/** What every leaving surface has in common. */
function expectLetGo(c: Closing | undefined) {
  expect(c).toBeDefined();
  expect(c!.inert).toBe(true);
  expect(c!.ariaHidden).toBe("true");
  expect(c!.pointerEvents).toBe("none");
  expect(c!.copies).toBe(1);
  expect(c!.found).toBe(0);
  // Neither the surface nor its panel is a dialog or a landmark any more.
  expect(c!.named).toBe(false);
  expect(c!.dialogs).toBe(0);
  expect(c!.swallows).toBe(false);
}

test("a dialog fades out after it closes, and holds nothing while it does", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await watchClosing(page);

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-closing]")).toHaveCount(0);

  const [c, ...rest] = await closings(page);
  expect(rest).toEqual([]);
  expectLetGo(c);
  expect(c!.animation).toBe("deska-pop-out");
  expect(c!.duration).toBe("0.1s");
  await context.close();
});

test("a popover fades out and gives focus back to its trigger at once", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await watchClosing(page);

  const trigger = page.getByRole("button", { name: "Display" });
  await trigger.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-closing]")).toHaveCount(0);

  const [c] = await closings(page);
  expectLetGo(c);
  expect(c!.animation).toBe("deska-pop-out");

  // It opens again in the same place, and an outside click closes it too.
  await trigger.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.locator("h1").first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-closing]")).toHaveCount(0);
  expect(await closings(page)).toHaveLength(2);
  await context.close();
});

test("the issue panel slides out, and is no side panel while it does", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  const row = page.locator('[data-issue="101"]');
  await row.locator("[data-peek-title]").click();
  await expect(page.locator("[data-side-panel]")).toBeVisible();
  await watchClosing(page);

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-side-panel]")).toHaveCount(0);
  await expect(page).not.toHaveURL(/issue=/);
  await expect(page.locator("[data-closing]")).toHaveCount(0);

  const [c] = await closings(page);
  expectLetGo(c);
  expect(c!.tag).toBe("ASIDE");
  expect(c!.animation).toBe("deska-slide-out");
  expect(c!.duration).toBe("0.16s");
  expect(c!.sidePanels).toBe(0);
  await context.close();
});

test("a panel on its way out is on screen but in no query, and opening it again mounts it fresh", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  const row = page.locator('[data-issue="101"]');
  await row.locator("[data-peek-title]").click();
  const panel = page.locator("[data-side-panel]");
  const heading = panel.getByRole("heading", { level: 2 }).first();
  await expect(heading).toBeVisible();
  const title = (await heading.textContent())!.trim();
  const inList = await page.getByText(title, { exact: true }).count();
  // Slow enough to look at: the exit lasts as long as the token says.
  await page.evaluate(() => document.documentElement.style.setProperty("--dur-2", "4000ms"));

  await page.keyboard.press("Escape");
  const leaving = page.locator("aside[data-closing]");
  await expect(leaving).toHaveCount(1);
  await expect(panel).toHaveCount(0);
  // The copy fills the frame it left…
  const box = await leaving.boundingBox();
  expect(box!.width).toBeGreaterThan(300);
  expect(await leaving.evaluate((el) => el.scrollHeight)).toBeGreaterThan(200);
  // …and nothing in it can be found: the title is in the page once less, and no heading is left.
  expect(await page.getByText(title, { exact: true }).count()).toBe(inList - 1);
  await expect(leaving.locator("h2")).toHaveCount(0);

  // Opened again while it leaves: a fresh panel in the same frame, the copy gone.
  await row.locator("[data-peek-title]").click();
  await expect(panel).toHaveCount(1);
  await expect(page.locator("[data-closing]")).toHaveCount(0);
  await expect(panel.getByRole("heading", { level: 2 }).first()).toHaveText(title);
  expect(await panel.evaluate((el) => el.children.length)).toBeGreaterThan(0);
  expect(await panel.evaluate((el) => [...el.children].some((c) => c.shadowRoot !== null || (c as HTMLElement).style.display === "contents"))).toBe(false);
  await context.close();
});

test("375px: the menu drawer slides back out to the left and returns focus", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/backlog");
  const opener = page.getByRole("button", { name: "Open menu" });
  await opener.click();
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await expect(drawer).toBeVisible();
  expect(await drawer.evaluate((el) => getComputedStyle(el).getPropertyValue("--slide-x").trim())).toBe("-16px");
  await watchClosing(page);

  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(drawer).toHaveCount(0);
  await expect(page.locator("[data-closing]")).toHaveCount(0);

  const [c] = await closings(page);
  expectLetGo(c);
  expect(c!.animation).toBe("deska-slide-out");
  await context.close();
});

test("reduced motion: surfaces close in one step, with nothing left behind", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/backlog");
  const row = page.locator('[data-issue="101"]');
  await expect(row).toBeVisible();
  // The tokens are zero, so nothing has a duration to run.
  expect(await page.evaluate(() => ["--dur-1", "--dur-2", "--dur-3"].map((t) => getComputedStyle(document.documentElement).getPropertyValue(t).trim()))).toEqual(["0ms", "0ms", "0ms"]);
  await expect(row).toHaveCSS("transition-duration", "0s");
  await watchClosing(page);

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Display" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await row.locator("[data-peek-title]").click();
  await expect(page.locator("[data-side-panel]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-side-panel]")).toHaveCount(0);

  // No surface ever went through a closing state.
  expect(await closings(page)).toEqual([]);
  await context.close();
});

test("a row fades its colour on hover and does not move", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  const row = page.locator('[data-issue="101"]');
  const other = page.locator('[data-issue="102"]');
  await expect(row).toBeVisible();
  await other.hover();
  await expect(row).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  const style = await row.evaluate((el) => {
    const s = getComputedStyle(el);
    return { property: s.transitionProperty, duration: s.transitionDuration, easing: s.transitionTimingFunction };
  });
  expect(style.property).toContain("background-color");
  // Colour only: nothing that could move or resize the row is animated.
  expect(style.property).not.toMatch(/all|transform|width|height|padding|margin|inset|top|left/);
  expect(style.duration).toBe("0.1s");
  expect(style.easing).toBe("cubic-bezier(0.2, 0, 0, 1)");

  const before = await row.boundingBox();
  await row.hover();
  await expect(row).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(await row.boundingBox()).toEqual(before);
  await context.close();
});

test("switching from a task to an issue: the task panel leaves under the issue panel, not over it", async ({ browser }) => {
  const { context, page } = await as(browser);
  const id = (await (await page.request.post("/api/tasks", { data: { title: `Under the issue ${Date.now().toString(36)}` } })).json()).task.id as string;
  await page.goto(`/backlog?task=${id}`);
  await expect(page.getByRole("complementary", { name: "Task" })).toBeVisible();
  // Slow enough to look at.
  await page.evaluate(() => document.documentElement.style.setProperty("--dur-2", "4000ms"));

  await page.locator('[data-issue="101"]').locator("[data-peek-title]").click();
  const incoming = page.getByRole("complementary", { name: /^Issue #101/ });
  await expect(incoming).toBeVisible();
  const leaving = page.locator("aside[data-closing]");
  await expect(leaving).toHaveCount(1);
  const z = (el: Element) => Number(getComputedStyle(el).zIndex);
  expect(await leaving.evaluate(z)).toBeLessThan(await incoming.evaluate(z));
  await context.close();
});
