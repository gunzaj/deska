import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// Improvement 2: the description is distinct, its images open larger, its videos
// are playable and its links open; the side panel can be resized.
test("a description stands out and its media works", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route("**/api/issues/101", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.bodyHtml = [
      "<p>See the screenshot and the recording.</p>",
      '<p><a href="https://github.com/acme/widgets/issues/1"><img src="https://github.com/acme/widgets/assets/1/shot.png" alt="Screenshot"></a></p>',
      '<video src="https://github.com/acme/widgets/assets/1/clip.mp4" controls playsinline preload="metadata"></video>',
      '<p><a href="https://github.com/acme/widgets/issues/1" target="_blank" rel="noreferrer noopener">Open issue 1</a></p>',
    ].join("");
    await route.fulfill({ response: res, json, headers: { ...res.headers(), etag: "" } });
  });
  await page.goto("/backlog?issue=101");
  const panel = page.getByRole("complementary", { name: "Issue #101" });
  const description = panel.locator("[data-issue-description]");
  await expect(description).toBeVisible();
  // A card: a line around it and no shadow (SPEC §4.12, depth is a line or a shadow).
  await expect(description).toHaveCSS("border-top-width", "1px");
  await expect(description).toHaveCSS("box-shadow", "none");

  // The video keeps the attributes that make it playable.
  const video = description.locator("video");
  await expect(video).toHaveAttribute("controls", "");
  await expect(video).toHaveAttribute("playsinline", "");
  await expect(video).toHaveAttribute("preload", "metadata");

  // A GitHub link opens in a new page.
  const link = description.getByRole("link", { name: "Open issue 1" });
  await expect(link).toHaveAttribute("target", "_blank");
  const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  expect(popup.url()).toContain("https://github.com/acme/widgets/issues/1");
  await popup.close();

  // An image opens larger instead of following its GitHub link.
  const image = description.locator("img");
  await image.click();
  const dialog = page.getByRole("dialog", { name: "Image: Screenshot" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("img")).toHaveAttribute("src", "https://github.com/acme/widgets/assets/1/shot.png");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/issue=101/);

  // Dragging the panel's left edge widens it and leaves the list usable.
  const before = await panel.boundingBox();
  const handle = page.getByRole("separator", { name: "Resize issue panel" });
  const hb = await handle.boundingBox();
  expect(before && hb).toBeTruthy();
  await page.mouse.move(hb!.x + 2, hb!.y + hb!.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb!.x - 120, hb!.y + hb!.height / 2, { steps: 6 });
  await page.mouse.up();
  const after = await panel.boundingBox();
  expect(after!.width).toBeGreaterThan(before!.width + 100);
  await expect(page.getByRole("heading", { name: "Backlog" })).toBeVisible();
  await context.close();
});

// GitHub signs a private repository's attachment URLs for about five minutes.
// A video that fails gets the URL of a new rendering, once.
test("a video whose signed URL expired gets a new one", async ({ browser }) => {
  const { context, page } = await as(browser);
  const clip = "https://private-user-images.githubusercontent.com/1/clip.mp4";
  let renderings = 0;
  const videoLoads: string[] = [];
  await page.route(
    (url) => url.pathname === "/api/issues/101",
    async (route) => {
      const fresh = new URL(route.request().url()).searchParams.get("fresh") === "1";
      if (fresh) renderings++;
      const res = await route.fetch();
      const json = await res.json();
      json.bodyHtml = `<p>The recording.</p><video src="${clip}?jwt=${fresh ? "new" : "old"}" controls playsinline preload="metadata"></video>`;
      await route.fulfill({ response: res, json, headers: { ...res.headers(), etag: "" } });
    },
  );
  // Both signatures are refused: the second failure must not ask again.
  await page.route(`${clip}*`, async (route) => {
    videoLoads.push(new URL(route.request().url()).search);
    await route.fulfill({ status: 403, body: "expired" });
  });
  await page.goto("/backlog?issue=101");
  const video = page.getByRole("complementary", { name: "Issue #101" }).locator("[data-issue-description] video");
  await expect(video).toHaveAttribute("src", `${clip}?jwt=new`);
  await expect.poll(() => videoLoads.includes("?jwt=new")).toBe(true);
  // The second URL failed too: the refresh gives up and marks the player, so
  // this waits for the settled state rather than a fixed pause.
  await expect(video).toHaveAttribute("data-media-expired", "");
  expect(renderings).toBe(1);
  expect(videoLoads.filter((s) => s === "?jwt=new")).toHaveLength(1);
  await context.close();
});
