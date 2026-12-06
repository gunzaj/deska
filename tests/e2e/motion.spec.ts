import { test, expect, type Page } from "@playwright/test";
import { as } from "./helpers";

// UI pass §5 and DESIGN-PASS-2 §8: a dialog, a popover, a side panel and the
// drawer animate out instead of vanishing. What leaves is a still copy in an
// inert, click-through frame that is no longer a dialog or a side panel: the
// surface itself is already unmounted, so nothing waits for it. What the
// keyboard opens or changes does not animate at all. With reduced motion
// nothing travels, and everything still fades. Rows fade their colour and
// never move.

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

  await page.getByRole("button", { name: "Customize Sidebar" }).click();
  const dialog = page.getByRole("dialog", { name: "Customize Sidebar" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe("deska-pop");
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

test("⌘K, Quick Add and the shortcuts sheet are there at once and gone at once", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await watchClosing(page);

  for (const [key, name] of [
    ["ControlOrMeta+k", "Command Palette"],
    ["q", "New Task"],
    ["Shift+Slash", "Keyboard Shortcuts"],
  ] as const) {
    await page.keyboard.press(key);
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog).toBeVisible();
    // No way in: neither the panel nor the dimmed page behind it animates.
    expect(await dialog.evaluate((el) => [getComputedStyle(el).animationName, getComputedStyle(el.previousElementSibling!).animationName])).toEqual(["none", "none"]);
    // No way out: gone in the same step, with no copy left to fade.
    expect(
      await page.evaluate(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        return new Promise<number>((done) => requestAnimationFrame(() => done(document.querySelectorAll('[role="dialog"], [data-closing]').length)));
      }),
      name,
    ).toBe(0);
  }
  expect(await closings(page)).toEqual([]);
  await context.close();
});

test("after j the focused row has its final colour on the next frame; a hover still fades", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();

  const first = page.locator("[data-issue][data-focused]");
  // The list starts to listen a moment after its rows are drawn: press until it has.
  await expect(async () => {
    await page.keyboard.press("j");
    await expect(first).toHaveCount(1, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await expect(page.locator("html")).toHaveAttribute("data-input", "keyboard");
  const from = await first.getAttribute("data-issue");

  // The next press: read on the frame after it, and again when any fade would be over.
  const seen = await page.evaluate(async () => {
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    const bg = (el: Element | null) => (el ? getComputedStyle(el).backgroundColor : "");
    const before = document.querySelector("[data-issue][data-focused]");
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }));
    // One frame for React to draw it, one for the browser to have painted it.
    await frame();
    await frame();
    const now = document.querySelector("[data-issue][data-focused]");
    const atOnce = { focused: bg(now), left: bg(before), transition: now ? getComputedStyle(now).transitionProperty : "" };
    await new Promise((r) => setTimeout(r, 400));
    return { atOnce, later: { focused: bg(now), left: bg(before) }, moved: now !== before };
  });
  expect(seen.moved).toBe(true);
  expect(seen.atOnce.transition).toBe("none");
  expect(seen.atOnce.focused).not.toBe("rgba(0, 0, 0, 0)");
  expect(seen.atOnce.focused).toBe(seen.later.focused);
  // The row the focus left is back to no highlight just as fast.
  expect(seen.atOnce.left).toBe(seen.later.left);
  await expect(page.locator(`[data-issue="${from}"]`)).not.toHaveAttribute("data-focused", "");

  // The pointer moving puts the fade back, for hover only: never on the focused row.
  const other = page.locator("[data-issue]:not([data-focused])").first();
  await page.mouse.move(5, 5);
  await page.mouse.move(40, 40, { steps: 3 });
  await expect(page.locator("html")).toHaveAttribute("data-input", "pointer");
  expect(await other.evaluate((el) => getComputedStyle(el).transitionProperty)).toContain("background-color");
  expect(await page.locator("[data-issue][data-focused]").evaluate((el) => getComputedStyle(el).transitionProperty)).toBe("none");
  await context.close();
});

test("completing a task: done in data, and Undo up, before the row has closed; a key's completion closes nothing", async ({ browser }) => {
  const { context, page } = await as(browser);
  const stamp = Date.now().toString(36);
  const make = async (title: string) => (await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id as string;
  const byPointer = await make(`Collapse me ${stamp}`);
  const byKey = await make(`Just go ${stamp}`);
  await page.goto("/tasks");
  const row = page.locator(`[data-task-row="${byPointer}"]`);
  await expect(row).toBeVisible();
  const height = (await row.boundingBox())!.height;
  // Slow enough to look at: the row takes as long to close as the token says.
  await page.evaluate(() => document.documentElement.style.setProperty("--dur-2", "3000ms"));

  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/tasks/${byPointer}`) && r.request().method() === "PATCH");
  await row.getByRole("checkbox").click();
  // Still closing: a sealed copy stands where the row was, on its way to no height…
  const leaving = page.locator("[data-row-leaving]");
  await expect(leaving).toHaveCount(1);
  expect(await leaving.evaluate((el) => getComputedStyle(el).animationName)).toBe("deska-row-collapse");
  expect((await leaving.boundingBox())!.height).toBeLessThanOrEqual(height);
  // Sealed: one box, and nothing in it that a query can reach.
  expect(await leaving.evaluate((el) => [el.children.length, el.querySelectorAll(":scope > * *").length])).toEqual([1, 0]);
  // …and the task is already complete, saved and undoable, and its row is in no query.
  await expect(row).toHaveCount(0);
  await expect(page.locator("[data-toast]").getByRole("button", { name: "Undo" })).toBeVisible();
  expect((await saved).status()).toBe(200);
  expect((await (await page.request.get(`/api/tasks/${byPointer}`)).json()).task.completedAt).not.toBeNull();
  await expect(leaving).toHaveCount(1);
  await expect(leaving).toHaveCount(0, { timeout: 6000 });

  // From the keyboard the row is gone on the next frame, with nothing closing.
  const second = page.locator(`[data-task-row="${byKey}"]`);
  await second.focus();
  await page.keyboard.press("e");
  await expect(second).toHaveCount(0);
  await expect(leaving).toHaveCount(0);
  for (const id of [byPointer, byKey]) await page.request.delete(`/api/tasks/${id}`);
  await context.close();
});

test("loading rows are as tall as real rows, and a load that is quick shows none", async ({ browser }) => {
  const { context, page } = await as(browser);
  // Read in the page on every frame: was a placeholder ever on screen?
  await page.addInitScript(() => {
    const w = window as unknown as { __skeleton: boolean };
    w.__skeleton = false;
    const look = () => {
      if ([...document.querySelectorAll("[data-skeleton]")].some((el) => getComputedStyle(el).visibility === "visible")) w.__skeleton = true;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  let wait = 100;
  await page.route("**/api/tasks/completed", async (route) => {
    await new Promise((r) => setTimeout(r, wait));
    await route.fallback();
  });
  // In the page, as a click on the sidebar: no full load, so only the list is waited for.
  const open = () => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Completed", exact: true }).first().click();
  const inbox = async () => {
    await page.goto("/tasks");
    await expect(page.locator("[data-list-state], [data-task-row]").first()).toBeVisible();
    await expect(page.locator("[data-skeleton]")).toHaveCount(0);
    await page.evaluate(() => ((window as unknown as { __skeleton: boolean }).__skeleton = false));
  };

  // 100 ms: the list is simply there, with no placeholder before it. The answer
  // is held back 100 ms and the server adds its own time, which on a busy
  // machine can pass the 200 ms once: so a few tries, of which one must be clean.
  // Without the delay every try shows the placeholder.
  await expect(async () => {
    await inbox();
    await open();
    await expect(page).toHaveURL(/\/tasks\/completed$/);
    await expect(page.locator('[data-list-state="loading"]')).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Completed" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __skeleton: boolean }).__skeleton)).toBe(false);
  }).toPass({ timeout: 45_000, intervals: [100] });

  // A slow one: the placeholder comes, each row exactly as tall as a list row.
  wait = 2500;
  await inbox();
  await open();
  const placeholder = page.locator("[data-skeleton-row]").first();
  await expect(placeholder.locator("[data-skeleton]").first()).toBeVisible();
  const rowH = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--row-h")));
  expect(rowH).toBe(38);
  expect((await placeholder.boundingBox())!.height).toBe(rowH);
  await expect(page.locator('[data-list-state="loading"]')).toHaveCount(0);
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
  // It grows out of the corner that touches its trigger.
  const origin = await page.getByRole("dialog").evaluate((el) => (el as HTMLElement).style.transformOrigin);
  expect(origin).toMatch(/top/);
  expect(origin).toMatch(/left|right/);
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

test("reduced motion: nothing travels, everything still fades, and what turns keeps turning", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/sync-now", async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.fulfill({ json: { skipped: "too-soon" } });
  });
  await page.goto("/backlog");
  const row = page.locator('[data-issue="101"]');
  await expect(row).toBeVisible();
  // Gentler, not none: every step is the shortest one, and distances are multiplied by zero.
  expect(await page.evaluate(() => ["--dur-1", "--dur-2", "--dur-3", "--motion"].map((t) => getComputedStyle(document.documentElement).getPropertyValue(t).trim()))).toEqual(["100ms", "100ms", "100ms", "0"]);
  await expect(row).toHaveCSS("transition-duration", "0.1s");
  await watchClosing(page);

  // The sync glyph keeps turning: it is the only sign that something is happening.
  await page.locator("[data-sync-chip]").click();
  const glyph = page.locator("[data-sync-chip] svg.animate-spin");
  await expect(glyph).toBeVisible();
  const turn = () => glyph.evaluate((el) => ({ name: getComputedStyle(el).animationName, state: getComputedStyle(el).animationPlayState, at: getComputedStyle(el).transform }));
  const t1 = await turn();
  await page.waitForTimeout(150);
  const t2 = await turn();
  expect(t1.name).toBe("spin");
  expect(t1.state).toBe("running");
  expect(t2.at).not.toBe(t1.at);

  await page.getByRole("button", { name: "Display" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-closing]")).toHaveCount(0);

  // The panel fades in where it will stand: slowed down, it is not a pixel off on its first frames.
  await page.evaluate(() => document.documentElement.style.setProperty("--dur-2", "3000ms"));
  await row.locator("[data-peek-title]").click();
  const panel = page.locator("[data-side-panel]");
  await expect(panel).toBeVisible();
  const early = await panel.evaluate((el) => ({ left: el.getBoundingClientRect().left, opacity: Number(getComputedStyle(el).opacity), name: getComputedStyle(el).animationName }));
  expect(early.name).toBe("deska-slide");
  expect(early.opacity).toBeLessThan(1);
  await page.evaluate(() => document.documentElement.style.removeProperty("--dur-2"));
  await expect.poll(() => panel.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
  expect(await panel.evaluate((el) => el.getBoundingClientRect().left)).toBe(early.left);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-side-panel]")).toHaveCount(0);
  await expect(page.locator("[data-closing]")).toHaveCount(0);

  // Both left with a fade of the shortest step.
  const all = await closings(page);
  expect(all.map((c) => c.animation)).toEqual(["deska-pop-out", "deska-slide-out"]);
  expect(all.map((c) => c.duration)).toEqual(["0.1s", "0.1s"]);
  for (const c of all) expectLetGo(c);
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
  expect(style.easing).toBe("cubic-bezier(0.23, 1, 0.32, 1)");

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
