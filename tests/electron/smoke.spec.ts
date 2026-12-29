// Desktop smoke test (SPEC D2 and D3 acceptance, §2.2, §2.3). Launches the
// built app against a throwaway profile and a mock GitHub API on 127.0.0.1:
// nothing here talks to real GitHub.
//
// Three launch options decide what a test actually sees, and each one is a trap
// when it is left at its default:
//
// - `seed: ""` — the default seeds the fixture dataset, and seeding also writes
//   the poll cursor (`lib/sync/initial.ts`), so a seeded launch is never asked to
//   import and `/importing` is unreachable. Only the empty-seed test reaches it.
// - `envTarget: false` — otherwise GITHUB_REPO/_ORG/_PROJECT_NUMBER are set and
//   the app has a target before onboarding step 2 stores one, which hides a save
//   that did not persist.
// - `DESKA_SMOKE_TARGET=staged` — otherwise `packagedApp()` prefers any build
//   under `release/`, so a stale packaged app runs instead of the code under test.
//
// `--use-mock-keychain` keeps safeStorage off the real macOS keychain (no
// prompts, nothing left behind); it still encrypts.
// The launching, the mock GitHub and the shared UI steps live in harness.ts.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AI_TEST_KEY, chooseProject, connect, fakeGh, filesContaining, GH_TOKEN, launch, launchSecret, mockGitHub, rawGet, TOKEN, type MockGitHub } from "./harness";

test.describe("desktop shell", () => {
  let userData: string;
  let github: MockGitHub;

  test.beforeEach(async () => {
    userData = mkdtempSync(path.join(os.tmpdir(), "deska-smoke-"));
    github = await mockGitHub();
  });
  test.afterEach(async () => {
    await github.close();
    rmSync(userData, { recursive: true, force: true });
  });

  test("a Dock click during startup opens exactly one window, once the app is ready (FIX-SPEC D-1)", async () => {
    // `activate` is what macOS sends for a Dock click; here it arrives before the
    // server listens, the launch cookie is set or the recovery prompt has run.
    const { app, win } = await launch(userData, github, {
      beforeWindow: async (a) => {
        await a.evaluate(({ app }) => {
          app.emit("activate");
        });
      },
    });
    try {
      await expect(win.locator("body")).not.toBeEmpty({ timeout: 60_000 });
      const status = await win.evaluate(() => (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming & { responseStatus?: number }).responseStatus);
      expect(status).toBe(200);
      // Boot's window decision is made before the page draws anything: once
      // the page has rendered (onboarding here, since no token was pasted),
      // a second window from the early `activate` would already exist.
      await expect(win.locator("main")).toBeVisible({ timeout: 60_000 });
      const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.webContents.getURL().includes("/quick-add")).length);
      expect(windows).toBe(1);
    } finally {
      await app.close();
    }
  });

  test("first launch opens onboarding; a read-only token connects and reaches the issue list; the token stays in main and memory", async () => {
    const { app, win, origin, logs } = await launch(userData, github);
    try {
      expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      await win.waitForURL(`${origin}/onboarding`);
      await expect(win.getByRole("heading", { name: "How to create it" })).toBeVisible({ timeout: 60_000 });
      // The renderer has no Node, only the typed bridge.
      expect(await win.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe("undefined");
      expect(await win.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe("undefined");
      expect(await win.evaluate(() => Object.keys(window.deska ?? {}).sort())).toEqual(["accent", "aiKey", "appInfo", "calendar", "contextMenu", "desktop", "github", "hideWindow", "menu", "notify", "onHistoryStep", "onNavigate", "onOpenIssue", "onOpenTask", "onWindowActive", "quickAdd", "token", "transcribeKey"]);
      expect(await win.evaluate(() => window.deska!.appInfo())).toMatchObject({ name: "Deska", platform: "darwin" });
      // main refuses anything that is not a GitHub PAT, with its own words.
      expect(await win.evaluate(() => window.deska!.token.set("ghp_classic").then(() => "stored", (e: Error) => e.message))).toContain("GitHub personal access token");

      // The AI API key (SPEC §2.3, §4.9): main refuses a malformed one, stores a good one encrypted and answers with a status only.
      expect(await win.evaluate(() => window.deska!.aiKey!.set("has a space in it").then(() => "stored", (e: Error) => e.message))).toContain("does not look like an API key");
      const aiStatus = await win.evaluate((key) => window.deska!.aiKey!.set(key), AI_TEST_KEY);
      expect(aiStatus).toEqual({ stored: true, encryptionAvailable: true });
      expect(await win.evaluate(() => window.deska!.aiKey!.status())).toEqual({ stored: true, encryptionAvailable: true });

      await win.getByLabel("Personal access token").fill(TOKEN);
      await win.getByRole("button", { name: "Connect" }).click();
      await expect(win.getByText("Connected as")).toContainText("@alice", { timeout: 30_000 });
      await expect(win.getByText("Read-only token")).toBeVisible();
      await expect(win.locator('[data-permission="projects"]')).toContainText("Granted");
      await expect(win.getByText("2027-03-01")).toBeVisible();
      await win.getByRole("button", { name: "Continue" }).click();
      await chooseProject(win, origin, "Widgets Roadmap");
      await expect(win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
      await expect(win.getByText("Epic: dashboard overhaul")).toBeVisible();
      await expect(win.getByText(/^Sample data\./)).toBeVisible();
      await expect(win.locator("[data-connection-state]")).toHaveCount(0);
      // `me` is the token's owner.
      await win.goto(`${origin}/settings/general`);
      await expect(win.locator("[data-account-login]")).toHaveText("alice");
      // Edit controls say why they are off.
      await win.goto(`${origin}/issues?issue=101`);
      const panel = win.getByRole("complementary", { name: "Issue #101" });
      // The edit controls say why they are off (W0). A read-only build names the
      // build's write switch; the writes-on build the release job ships (FIX-SPEC
      // D-4) names the next gate instead, here the mock's read-only token.
      const gate = await win.evaluate(async () => ((await (await fetch("/api/settings/writes")).json()) as { writes: { buildAllows: boolean; allowed: boolean } }).writes);
      expect(gate.allowed).toBe(false);
      const close = panel.getByRole("button", { name: /Close Issue/ });
      if (gate.buildAllows) {
        await expect(close).toHaveAttribute("title", /\S/, { timeout: 60_000 });
        await expect(close).not.toHaveAttribute("title", "Editing is off: this build is read-only");
      } else {
        await expect(close).toHaveAttribute("title", "Editing is off: this build is read-only", { timeout: 60_000 });
      }
      // Either way the build's stamp is what the release job asked for.
      if (process.env.DESKA_WRITES === "on" && !process.env.DESKA_SMOKE_TARGET) expect(gate.buildAllows).toBe(true);

      // The server checked the token and discovered the project against the (mock) API with reads only.
      expect(github.requests.length).toBeGreaterThan(0);
      for (const r of github.requests) {
        expect(r.method === "GET" || (r.method === "POST" && r.path === "/graphql"), `${r.method} ${r.path}`).toBe(true);
        expect(r.query).not.toMatch(/\bmutation\b/);
      }

      // The token is nowhere the renderer can reach: page, storage, any API answer, the bundle.
      const leaks = await win.evaluate(async (token) => {
        const found: string[] = [];
        const check = (where: string, text: string) => {
          if (text.includes(token)) found.push(where);
        };
        check("DOM", document.documentElement.outerHTML);
        check("storage", JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
        for (const api of ["/api/connection", "/api/connection?refresh=1", "/api/data", "/api/views", "/api/tasks", "/api/me/prefs", "/api/sync-status", "/api/issues/101"]) {
          check(api, await fetch(api).then((r) => r.text()));
        }
        const scripts = [...new Set([...document.scripts].map((s) => s.src).filter(Boolean).concat(performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.includes("/_next/static/"))))];
        for (const src of scripts) check(src, await fetch(src).then((r) => r.text()));
        return { found, scripts: scripts.length };
      }, TOKEN);
      expect(leaks.scripts).toBeGreaterThan(0);
      expect(leaks.found).toEqual([]);

      // On disk: ciphertext only; the database never holds it.
      expect(existsSync(path.join(userData, "github-token.bin"))).toBe(true);
      expect(filesContaining(userData, TOKEN)).toEqual([]);
      // Not in any log line of main or the server.
      expect(logs()).not.toContain(TOKEN);
      // The AI key: ciphertext on disk, nowhere in the page or any answer, no log line; "Remove Key" deletes the file.
      expect(existsSync(path.join(userData, "ai-key.bin"))).toBe(true);
      expect(filesContaining(userData, AI_TEST_KEY)).toEqual([]);
      expect(logs()).not.toContain(AI_TEST_KEY);
      const aiLeaks = await win.evaluate(async (key) => {
        const texts = [document.documentElement.outerHTML, JSON.stringify({ ...localStorage }) + document.cookie];
        for (const api of ["/api/ai/settings", "/api/connection", "/api/data", "/api/local-data/export"]) texts.push(await fetch(api).then((r) => r.text()));
        return texts.filter((t) => t.includes(key)).length;
      }, AI_TEST_KEY);
      expect(aiLeaks).toBe(0);
      expect(await win.evaluate(() => window.deska!.aiKey!.clear())).toEqual({ stored: false, encryptionAvailable: true });
      expect(existsSync(path.join(userData, "ai-key.bin"))).toBe(false);
    } finally {
      await app.close();
    }
  });

  test("a token that can write turns GitHub writes on in the build that ships; Settings and About show its version", async () => {
    github.canWrite = true;
    const { version } = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as { version: string };
    const { app, win, origin } = await launch(userData, github);
    try {
      await win.waitForURL(`${origin}/onboarding`);
      await connect(win, origin);
      expect(await win.evaluate(() => window.deska!.appInfo())).toMatchObject({ version });
      await win.goto(`${origin}/settings/github`);
      await expect(win.getByText(`Deska ${version}`, { exact: true })).toBeVisible({ timeout: 60_000 });

      const writes = win.locator("#writes");
      const toggle = writes.getByRole("switch", { name: "GitHub writes" });
      const buildAllows = await win.evaluate(async () => ((await (await fetch("/api/settings/writes")).json()) as { writes: { buildAllows: boolean } }).writes.buildAllows);
      if (buildAllows) {
        // What the release job ships: off at first, then on, and the edit controls follow.
        await expect(writes).toContainText("This token can write.", { timeout: 30_000 });
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await expect(writes.locator("[data-writes-on]")).toContainText("Writes are on", { timeout: 30_000 });
        await expect(toggle).toBeChecked();
        const meta = await win.evaluate(async () => ((await (await fetch("/api/data")).json()) as { meta: { writeMode: boolean; editOffReason?: string } }).meta);
        expect([meta.writeMode, meta.editOffReason]).toEqual([true, undefined]);
      } else {
        // A pull request's test build, whatever the token can do.
        await expect(writes).toContainText("This build is read-only");
        await expect(toggle).toBeDisabled();
      }
      // Turning the switch on only reads (SPEC §3.4).
      for (const r of github.requests) expect(r.query).not.toMatch(/\bmutation\b/);
    } finally {
      await app.close();
    }
  });

  test("a token missing Projects read names the permission, also over the issue list", async () => {
    github.projects = "forbidden";
    const { app, win, origin } = await launch(userData, github);
    try {
      await win.waitForURL(`${origin}/onboarding`);
      await win.getByLabel("Personal access token").fill(TOKEN);
      await win.getByRole("button", { name: "Connect" }).click();
      await expect(win.getByText("This token is missing a permission: Organization → Projects: Read").first()).toBeVisible({ timeout: 30_000 });
      await expect(win.locator('[data-permission="projects"]')).toContainText("Missing");
      await win.getByRole("button", { name: "Continue" }).click();
      // Step 2 can't list the projects either: it names the permission, never an empty list.
      await win.getByLabel("Repository", { exact: true }).fill("acme/widgets");
      await win.getByRole("button", { name: "Find Projects" }).click();
      await expect(win.getByRole("alert").filter({ hasText: "This token is missing a permission: Organization → Projects: Read" })).toBeVisible({ timeout: 30_000 });
      await expect(win.getByRole("radio")).toHaveCount(0);
      // The app stays on step 2 until a project is chosen.
      await win.goto(`${origin}/issues`);
      await win.waitForURL(`${origin}/onboarding?step=2`);
    } finally {
      await app.close();
    }
  });

  test("the local server answers 403 without the secret cookie or with a wrong Host", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const secret = await launchSecret(app);
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      const host = new URL(origin).host;
      const cookie = `deska_launch=${secret}`;
      // No cookie, a wrong one, a wrong Host: 403 for pages, API and static files.
      for (const p of ["/", "/issues", "/onboarding", "/api/views", "/api/data", "/api/connection", "/favicon.ico"]) {
        expect(await rawGet(origin, p, { host }), `${p} without cookie`).toBe(403);
        expect(await rawGet(origin, p, { host, cookie: `deska_launch=${"0".repeat(64)}` }), `${p} wrong cookie`).toBe(403);
      }
      for (const badHost of [`localhost:${new URL(origin).port}`, "evil.example", `127.0.0.1:${Number(new URL(origin).port) + 1}`]) {
        expect(await rawGet(origin, "/api/views", { host: badHost, cookie }), badHost).toBe(403);
      }
      // Static files are guarded too.
      const chunk = await win.evaluate(() => [...document.scripts].map((s) => s.src).find((s) => s.includes("/_next/static/")));
      expect(chunk).toBeTruthy();
      const chunkPath = new URL(chunk!).pathname;
      expect(await rawGet(origin, chunkPath, { host })).toBe(403);
      expect(await rawGet(origin, chunkPath, { host, cookie })).toBe(200);
      // The right Host and secret get through, and so does the window itself.
      expect(await rawGet(origin, "/api/views", { host, cookie })).toBe(200);
      expect(await win.evaluate(() => fetch("/api/views").then((r) => r.status))).toBe(200);
      // HttpOnly: page scripts never see the secret.
      expect(await win.evaluate(() => document.cookie)).not.toContain("deska_launch");
    } finally {
      await app.close();
    }
  });

  test("https links open in the default browser; the window never leaves the app", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      // Record instead of opening a real browser.
      await app.evaluate(({ shell }) => {
        const opened: string[] = [];
        (globalThis as { opened?: string[] }).opened = opened;
        shell.openExternal = async (url: string) => {
          opened.push(url);
        };
      });
      const opened = () => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []);

      // A target=_blank link to GitHub, and a same-window navigation to GitHub.
      await win.evaluate(() => {
        const a = document.createElement("a");
        a.href = "https://github.com/acme/widgets/issues/101";
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = "on GitHub";
        document.body.append(a);
        a.click();
      });
      await expect.poll(opened).toEqual(["https://github.com/acme/widgets/issues/101"]);
      await win.evaluate(() => (window.location.href = "https://github.com/acme/widgets/issues/102"));
      await expect.poll(opened).toEqual(["https://github.com/acme/widgets/issues/101", "https://github.com/acme/widgets/issues/102"]);
      expect(win.url()).toBe(`${origin}/issues`);

      // Any other https link (an issue body's external doc) opens there too,
      // with no navigation and no new window.
      await win.evaluate(() => (window.location.href = "https://example.com/roadmap"));
      await win.evaluate(() => window.open("https://example.com/popup"));
      await expect.poll(opened).toEqual(["https://github.com/acme/widgets/issues/101", "https://github.com/acme/widgets/issues/102", "https://example.com/roadmap", "https://example.com/popup"]);
      expect(win.url()).toBe(`${origin}/issues`);
      expect(app.windows()).toHaveLength(1);

      // A non-https link is blocked: no navigation, no window, no browser, no request.
      await win.evaluate(() => (window.location.href = "http://example.com/"));
      // The request layer is the positive signal: once it refuses, the frame
      // has had its chance to navigate too.
      expect(await win.evaluate(() => fetch("https://example.com/").then(() => "loaded", () => "blocked"))).toBe("blocked");
      await expect.poll(() => win.url()).toBe(`${origin}/issues`);
      expect(app.windows()).toHaveLength(1);
      expect(await opened()).toHaveLength(4);
      expect(await win.evaluate(() => fetch("https://example.com/").then(() => "loaded", () => "blocked"))).toBe("blocked");
      // There is no bridge channel that opens a URL: only a real navigation or
      // window.open can reach the browser (the loop above opened four times).
      expect(await win.evaluate(() => "openExternal" in (window.deska ?? {}))).toBe(false);
      expect(await opened()).toHaveLength(4);
    } finally {
      await app.close();
    }
  });

  test("D5: an empty cache imports from GitHub with progress, then opens the issue list", async () => {
    // Each issue page is slow enough that the progress screen is observably on
    // screen before the import finishes; the import itself is real.
    github.delayMs = 3_000;
    // No seed and no env target: an empty cache and a project chosen in step 2,
    // exactly as a user's first launch.
    const { app, win, origin } = await launch(userData, github, { seed: "", envTarget: false });
    try {
      await win.waitForURL(`${origin}/onboarding`);
      await win.getByLabel("Personal access token").fill(TOKEN);
      await win.getByRole("button", { name: "Connect" }).click();
      await expect(win.getByText("Connected as")).toContainText("@alice", { timeout: 30_000 });
      await win.getByRole("button", { name: "Continue" }).click();
      await expect(win.getByRole("heading", { name: "Choose your project" })).toBeVisible({ timeout: 60_000 });
      await win.getByLabel("Repository", { exact: true }).fill("acme/widgets");
      await win.getByRole("button", { name: "Find Projects" }).click();
      await win.getByRole("radio", { name: /^Widgets Roadmap/ }).check();
      await expect(win.locator("[data-mapping-form]")).toBeVisible({ timeout: 30_000 });
      await win.getByRole("button", { name: "Save and open Deska" }).click();

      // The progress screen, never a half-filled issue list (D5).
      await win.waitForURL(`${origin}/importing`, { timeout: 60_000 });
      await expect(win.getByRole("heading", { name: "Importing from GitHub" })).toBeVisible();
      await expect(win.locator("[data-import-steps] li[data-step]")).toHaveCount(4);
      // Every row's label comes from the one copy map the screen renders.
      for (const label of ["Project fields, labels and milestones", "Open issues", "Recently closed issues", "Project items"]) {
        await expect(win.getByText(label, { exact: true })).toBeVisible();
      }
      // The import pages: 120 open issues at 100 a page needs a second request.
      const issuePages = () => github.requests.filter((r) => r.path === "/repos/acme/widgets/issues").length;
      await expect.poll(issuePages, { timeout: 120_000 }).toBeGreaterThan(1);
      await expect(win.locator("[data-import-progress]")).toBeVisible();

      // When it finishes, the app opens on the issue list with GitHub's issues in it.
      await win.waitForURL(`${origin}/issues`, { timeout: 180_000 });
      // The list is virtualized: assert the rows that are on screen, not a
      // title that may be scrolled out of the window.
      await expect(win.locator("[data-row-id]").first()).toBeVisible({ timeout: 60_000 });
      const data = await win.evaluate(() => fetch("/api/data").then((r) => r.json()));
      expect(data.issues.length).toBeGreaterThan(100);
      // Wire rows are compact: `n` is the issue number.
      expect(data.issues.map((i: { n: number }) => i.n)).toContain(102);
      // The metadata followed its `link` header instead of stopping at page 1.
      expect(data.meta.labels.length).toBe(120);
      // Reads only, all along, and never a pull request (D6).
      for (const r of github.requests) {
        expect(r.method === "GET" || (r.method === "POST" && r.path === "/graphql"), `${r.method} ${r.path}`).toBe(true);
        expect(r.query).not.toMatch(/\bmutation\b/);
        expect(r.path).not.toMatch(/\/pulls\b/);
        expect(r.query).not.toMatch(/pullRequest|PullRequest/);
      }
    } finally {
      await app.close();
    }
  });

  test("D8: backups are written without the token; export → Reset everything → import restores local data", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const call = (url: string, method: string, body?: unknown) =>
        win.evaluate(
          async ([u, m, b]) => {
            const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
            return { status: r.status, body: await r.json().catch(() => null) };
          },
          [url, method, body] as const,
        );
      const task = await call("/api/tasks", "POST", { title: "Survives a reset" });
      expect(task.status).toBeLessThan(300);
      const view = await call("/api/views", "POST", { name: "D8 view", layout: "list", filters: [], sort: [] });
      expect(view.status).toBeLessThan(300);

      // The daily backup taken at launch and one on demand; neither holds the token.
      expect((await call("/api/local-data/backup", "POST")).status).toBe(200);
      const dir = path.join(userData, "backups");
      const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
      expect(files.some((f) => f.endsWith("-daily.json"))).toBe(true);
      expect(files.some((f) => f.endsWith("-manual.json"))).toBe(true);
      expect(filesContaining(dir, TOKEN)).toEqual([]);

      const exported = await win.evaluate(() => fetch("/api/local-data/export").then((r) => r.text()));
      expect(exported).not.toContain(TOKEN);
      expect(exported).toContain("Survives a reset");

      // Reset everything needs its confirmation, then local data is gone...
      expect((await call("/api/local-data/reset-all", "POST", {})).status).toBe(400);
      expect((await call("/api/local-data/reset-all", "POST", { confirm: "reset-everything" })).status).toBe(200);
      expect(readdirSync(dir).some((f) => f.endsWith("-reset.json"))).toBe(true);
      const empty = await win.evaluate(() => fetch("/api/data").then((r) => r.status));
      expect(empty).toBeLessThan(500);
      // ...and import brings it back.
      const imported = await win.evaluate(async (text) => {
        const r = await fetch("/api/local-data/import", { method: "POST", headers: { "content-type": "application/json" }, body: text });
        return { status: r.status, body: await r.json() };
      }, exported);
      expect(imported.status).toBe(200);
      expect(imported.body.added).toBeGreaterThan(0);
      const back = await win.evaluate(() => fetch("/api/local-data/export").then((r) => r.text()));
      expect(back).toContain("Survives a reset");
      expect(back).toContain("D8 view");
    } finally {
      await app.close();
    }
  });

  test("D15: a logged-in GitHub CLI connects without pasting; nothing of its token is stored; logged out, missing and missing a scope each say so", async () => {
    const ghDir = path.join(userData, "..", `${path.basename(userData)}-bin`);
    fakeGh(ghDir, "logged-in");
    const first = await launch(userData, github, { ghDir });
    try {
      const { win, origin } = first;
      await win.waitForURL(`${origin}/onboarding`);
      // Offered first, with the account the CLI is signed in as; then paste; then tasks only.
      const useCli = win.getByRole("button", { name: /Use my GitHub CLI login/ });
      await expect(useCli).toContainText("signed in as alice", { timeout: 60_000 });
      const order = await win.evaluate(() => {
        const y = (sel: string) => document.querySelector(sel)?.getBoundingClientRect().top ?? -1;
        return [y("[data-github-cli]"), y("#github-token"), y("[data-skip-github]")];
      });
      expect(order.every((v) => v >= 0) && order[0]! < order[1]! && order[1]! < order[2]!, JSON.stringify(order)).toBe(true);
      await useCli.click();
      await expect(win.getByText("Connected as")).toContainText("@alice", { timeout: 30_000 });
      await expect(win.locator('[data-auth-source="gh"]')).toContainText("GitHub CLI login");
      await expect(win.locator("[data-scopes]")).toHaveText("gist, read:org, read:project, repo");
      // `repo` can write: Settings says the write gate is what keeps Deska read-only.
      await expect(win.getByText(/The GitHub CLI login can also write \(gist, repo\)/)).toBeVisible();
      await win.getByRole("button", { name: "Continue" }).click();
      await chooseProject(win, origin, "Widgets Roadmap");
      await expect(win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
      await expect(win.locator("[data-connection-state]")).toHaveCount(0);
      await win.goto(`${origin}/settings/general`);
      await expect(win.locator("[data-account-login]")).toHaveText("alice");

      // The mock saw the CLI's token, reads only.
      expect(github.requests.some((r) => r.auth?.endsWith(GH_TOKEN))).toBe(true);
      for (const r of github.requests) expect(r.method === "GET" || (r.method === "POST" && r.path === "/graphql"), `${r.method} ${r.path}`).toBe(true);
      // Deska only reads from the CLI: never a login or a refresh.
      const calls = readFileSync(path.join(ghDir, "calls.log"), "utf8").trim().split("\n");
      expect([...new Set(calls)].sort()).toEqual(["auth status --hostname github.com", "auth token --hostname github.com"]);

      // No token file, and the token is in no file of the profile: only the choice of source is stored.
      expect(existsSync(path.join(userData, "github-token.bin"))).toBe(false);
      expect(filesContaining(userData, GH_TOKEN)).toEqual([]);
      expect(JSON.parse(readFileSync(path.join(userData, "desktop-prefs.json"), "utf8"))).toMatchObject({ githubAuthSource: "gh" });
      expect(first.logs()).not.toContain(GH_TOKEN);
      // Nor in any process's arguments or environment (macOS shows both for one's own processes).
      expect(execFileSync("ps", ["-A", "-ww", "-E", "-o", "command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).not.toContain(GH_TOKEN);
      // Nor anywhere the renderer can reach.
      const leaks = await win.evaluate(async (token) => {
        const found: string[] = [];
        if (document.documentElement.outerHTML.includes(token)) found.push("DOM");
        for (const api of ["/api/connection?refresh=1", "/api/data", "/api/sync-status", "/api/local-data/export"]) {
          if ((await fetch(api).then((r) => r.text())).includes(token)) found.push(api);
        }
        return found;
      }, GH_TOKEN);
      expect(leaks).toEqual([]);
    } finally {
      await first.app.close();
    }

    // A relaunch reads the token from the CLI again: no onboarding, nothing stored in between.
    const second = await launch(userData, github, { ghDir });
    try {
      const { win, origin } = second;
      await win.goto(`${origin}/settings/github`);
      await expect(win.locator('[data-connection-summary="ok"]')).toContainText("@alice", { timeout: 60_000 });
      await expect(win.locator('[data-auth-source="gh"]')).toBeVisible();
      const again = win.getByRole("button", { name: "Check Again" }).first();

      // Logged out of the CLI: its own message, the command to run, and the way to a pasted token.
      fakeGh(ghDir, "logged-out");
      await again.click();
      await expect(win.locator('[data-connection-summary="gh-logged-out"]')).toContainText("GitHub CLI isn't logged in", { timeout: 30_000 });
      await expect(win.locator('[data-connection-summary] [data-command]')).toHaveText("gh auth login");
      const banner = win.locator('[data-connection-state="gh-logged-out"]');
      await expect(banner).toContainText("GitHub CLI isn't logged in");
      await expect(banner.getByRole("button", { name: "Paste a Token Instead" })).toBeVisible();
      await expect(win.getByRole("heading", { name: "Paste a Token Instead" })).toBeVisible();
      // The cached data stays up, under the banner: an error is never an empty list.
      await win.goto(`${origin}/issues`);
      await expect(win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
      await expect(win.locator('[data-connection-state="gh-logged-out"]')).toBeVisible();

      // The CLI gone from the PATH: a different message.
      rmSync(path.join(ghDir, "gh"));
      await win.locator("[data-connection-state]").getByRole("button", { name: "Check Again" }).click();
      await expect(win.locator('[data-connection-state="gh-not-found"]')).toContainText("GitHub CLI isn't installed", { timeout: 30_000 });

      // Back, but the login lacks read:project: the scope and the exact command.
      github.ghScopes = "gist, read:org, repo";
      fakeGh(ghDir, "logged-in");
      await win.locator("[data-connection-state]").getByRole("button", { name: "Check Again" }).click();
      const scope = win.locator('[data-connection-state="missing-scope"]');
      await expect(scope).toContainText("Your GitHub CLI login is missing the read:project scope", { timeout: 30_000 });
      await expect(scope).toContainText("gh auth refresh -h github.com -s read:project");

      // The scope added: connected again, without a restart.
      github.ghScopes = "gist, project, read:org, repo";
      await scope.getByRole("button", { name: "Check Again" }).click();
      await expect(win.locator("[data-connection-state]")).toHaveCount(0, { timeout: 30_000 });

      // "Paste a Token Instead": the source switches, and now a token file exists (encrypted).
      await win.goto(`${origin}/settings/github`);
      await win.getByLabel("Personal access token").fill(TOKEN);
      await win.getByRole("button", { name: "Use This Token" }).click();
      await expect(win.locator('[data-auth-source="token"]')).toBeVisible({ timeout: 30_000 });
      expect(existsSync(path.join(userData, "github-token.bin"))).toBe(true);
      expect(JSON.parse(readFileSync(path.join(userData, "desktop-prefs.json"), "utf8"))).toMatchObject({ githubAuthSource: "token" });
      expect(filesContaining(userData, GH_TOKEN)).toEqual([]);
      expect(filesContaining(userData, TOKEN)).toEqual([]);
      // And back from Settings: the stored token is deleted again.
      await win.getByRole("button", { name: /^Use GitHub CLI login/ }).click();
      await expect(win.locator('[data-auth-source="gh"]')).toBeVisible({ timeout: 30_000 });
      expect(existsSync(path.join(userData, "github-token.bin"))).toBe(false);
      expect(second.logs()).not.toContain(GH_TOKEN);
    } finally {
      await second.app.close();
      rmSync(ghDir, { recursive: true, force: true });
    }
  });

  test("D15: without a GitHub CLI, onboarding offers only the token and tasks only", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await win.waitForURL(`${origin}/onboarding`);
      await expect(win.getByRole("heading", { name: "Paste a token" })).toBeVisible({ timeout: 60_000 });
      await expect(win.getByRole("button", { name: /GitHub CLI/ })).toHaveCount(0);
      await expect(win.locator("[data-skip-github]")).toBeVisible();
      expect(await win.evaluate(() => window.deska!.github!.status())).toEqual({ source: "token", cli: "not-found", cliLogin: null });
      // Asking to use a CLI that isn't there changes nothing.
      expect(await win.evaluate(() => window.deska!.github!.useCli())).toMatchObject({ source: "token", cli: "not-found" });
      expect(existsSync(path.join(userData, "desktop-prefs.json")) ? JSON.parse(readFileSync(path.join(userData, "desktop-prefs.json"), "utf8")).githubAuthSource : "token").toBe("token");
    } finally {
      await app.close();
    }
  });

  test("the connection, a saved view and the theme survive a relaunch; disconnecting returns to onboarding", async () => {
    const view = { name: "Smoke: open bugs", layout: "list", filters: [{ field: "state", op: "in", values: ["open"] }], sort: [] };
    const first = await launch(userData, github);
    let saved: { id: string };
    try {
      await connect(first.win, first.origin);
      saved = await first.win.evaluate(async (body) => {
        const r = await fetch("/api/views", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error(`POST /api/views: ${r.status} ${await r.text()}`);
        return r.json();
      }, view);
      expect(saved.id).toBeTruthy();
      // The theme from Settings › Appearance (ADR-001): localStorage dies with the port, the database does not.
      await first.win.goto(`${first.origin}/settings/appearance`);
      const themeSaved = first.win.waitForResponse((r) => r.url().endsWith("/api/settings/theme") && r.request().method() === "POST");
      await first.win.getByRole("radio", { name: "Dark" }).click();
      expect((await themeSaved).status()).toBe(200);
      // Native UI follows it (design pass 2, D-04): menus, alerts and the window's material.
      await expect.poll(() => first.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), { timeout: 15_000 }).toBe("dark");
    } finally {
      await first.app.close();
    }

    const second = await launch(userData, github);
    try {
      // A new launch: a new port and a new secret, the same database and token, no onboarding.
      expect(second.origin).not.toBe(first.origin);
      expect(new URL(second.win.url()).pathname).not.toBe("/onboarding");
      const views = await second.win.evaluate(() => fetch("/api/views").then((r) => r.json()));
      const list = (Array.isArray(views) ? views : (views.views ?? [])) as { id: string; name: string }[];
      expect(list.find((v) => v.id === saved.id)?.name).toBe(view.name);
      await expect(second.win.locator("html")).toHaveAttribute("data-theme", "dark");
      expect(await second.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");

      // Disconnect: the token file goes, the app is back at onboarding, and the API has no user.
      await second.win.goto(`${second.origin}/settings/github`);
      await second.win.getByRole("button", { name: "Disconnect GitHub…" }).click();
      await second.win.getByRole("button", { name: "Disconnect", exact: true }).click();
      await second.win.waitForURL(`${second.origin}/onboarding`);
      expect(existsSync(path.join(userData, "github-token.bin"))).toBe(false);
      expect(await second.win.evaluate(() => fetch("/api/views").then((r) => r.status))).toBe(401);
    } finally {
      await second.app.close();
    }
  });

  test("D4: step 2 maps a project with differently named fields; Settings remaps, follows a rename and reports a deleted field", async () => {
    const { app, win, origin } = await launch(userData, github, { seed: "alt", envTarget: false });
    const data = () => win.evaluate(() => fetch("/api/data").then((r) => r.json()));
    try {
      await win.waitForURL(`${origin}/onboarding`);
      await win.getByLabel("Personal access token").fill(TOKEN);
      await win.getByRole("button", { name: "Connect" }).click();
      await expect(win.getByText("Connected as")).toContainText("@alice", { timeout: 30_000 });
      // No repository or project yet (and no env): only `GET /user` is checked.
      await expect(win.locator('[data-permission="projects"]')).toContainText("Not checked yet");
      await win.getByRole("button", { name: "Continue" }).click();
      await expect(win.getByRole("heading", { name: "Choose your project" })).toBeVisible({ timeout: 60_000 });
      // A connected user without a project is sent back to step 2.
      await win.goto(`${origin}/issues`);
      await win.waitForURL(`${origin}/onboarding?step=2`);

      await chooseProject(win, origin, "Ops Board", async () => {
        // Suggested by name and type: Stage, Urgency (options highest first), Cycle; Squad and Surface as dimensions.
        await expect(win.locator("#map-status")).toHaveValue("PVTSSF_acme_stage");
        await expect(win.locator("#map-priority")).toHaveValue("PVTSSF_acme_urgency");
        await expect(win.locator("#map-sprint")).toHaveValue("PVTIF_acme_cycle");
        await expect(win.locator("[data-priority-preview]")).toContainText("P0 › P1 › P2");
        await expect(win.locator("[data-mapping-form]").getByRole("checkbox", { name: /^Squad/ })).toBeChecked();
        await expect(win.locator("[data-mapping-form]").getByRole("checkbox", { name: /^Surface/ })).toBeChecked();
        await expect(win.getByRole("checkbox", { name: "Estimate" })).toHaveCount(0);
        // "Status options that also count as done": empty by default.
        await expect(win.getByRole("checkbox", { name: "Shipped" })).not.toBeChecked();
        await win.getByRole("checkbox", { name: "Shipped" }).check();
        // No Sprint: sprint features stay hidden.
        await win.locator("#map-sprint").selectOption("");
      });

      // The differently named fields work end to end.
      await expect(win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
      const meta = (await data()).meta;
      expect(meta.mapping).toMatchObject({ status: { name: "Stage" }, priority: { name: "Urgency" }, sprint: null, doneStatusIds: ["f0000003"] });
      expect(meta.dimensions.map((d: { name: string }) => d.name)).toEqual(["Squad", "Surface"]);
      await expect(win.getByRole("link", { name: "All Issues" }).first()).toBeVisible();
      await expect(win.getByRole("link", { name: "Releases", exact: true })).toHaveCount(0);
      await expect(win.getByRole("link", { name: /^Backlog/ })).toHaveCount(0);
      await win.goto(`${origin}/releases`);
      await expect(win.getByText("No Sprint field mapped")).toBeVisible({ timeout: 60_000 });
      const squad = Buffer.from(JSON.stringify({ filters: [{ field: "dim:PVTSSF_acme_squad", op: "in", values: ["h0000001"] }], sort: [{ field: "priority", dir: "desc" }], groupBy: "dim:PVTSSF_acme_squad", layout: "list" })).toString("base64url");
      await win.goto(`${origin}/issues?s=${squad}`);
      await expect(win.locator("[data-row-id]")).toHaveCount(2, { timeout: 60_000 });
      await expect(win.getByRole("button", { name: /Falcons/ }).first()).toBeVisible();
      // P0 (the first option) is the top priority: #100 sorts first.
      await expect(win.locator("[data-row-id]").first()).toHaveAttribute("data-issue", "100");

      // Settings: the stored project is checked now, and the mapping can change.
      // The token's permissions are on the GitHub page, the project and its fields on their own.
      await win.goto(`${origin}/settings/github`);
      await expect(win.locator('[data-permission="projects"]')).toContainText("Granted", { timeout: 60_000 });
      await win.goto(`${origin}/settings/project`);
      await expect(win.locator("[data-project-target]")).toContainText("Ops Board · acme #3", { timeout: 60_000 });
      await expect(win.locator("[data-project-target]")).toContainText("PVT_acme_ops_board");
      await win.locator("#map-sprint").selectOption("PVTIF_acme_cycle");
      await win.getByRole("radio", { name: "Last option is the highest priority" }).check();
      await expect(win.locator("[data-priority-preview]")).toContainText("P2 › P1 › P0");
      await win.getByRole("button", { name: "Save Mapping" }).click();
      await expect(win.getByText("Saved", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(win.getByRole("link", { name: "Releases", exact: true })).toBeVisible({ timeout: 30_000 });
      const remapped = (await data()).meta;
      expect(remapped.mapping.sprint.name).toBe("Cycle");
      expect(remapped.releases.length).toBeGreaterThan(0);
      // Priority rank follows the setting: P2 is now the top.
      expect(remapped.fields.priority.map((o: { name: string }) => o.name)).toEqual(["P0", "P1", "P2"]);

      // GitHub renames Squad and deletes Surface; "Reload Fields" picks it up.
      const ops = github.orgProjects.find((p) => p.number === 3)!;
      ops.fields = ops.fields.filter((f) => f.id !== "PVTSSF_acme_surface").map((f) => (f.id === "PVTSSF_acme_squad" ? { ...f, name: "Crew" } : f));
      await win.getByRole("button", { name: "Reload Fields" }).click();
      // In the mapping form: "Fields in the issue panel" below it lists Crew too.
      await expect(win.locator("[data-mapping-form]").getByRole("checkbox", { name: /^Crew/ })).toBeChecked({ timeout: 30_000 });
      await expect(win.locator("[data-mapping-form] [data-missing-field]")).toContainText("Missing field — remap");
      await expect(win.locator("[data-missing-summary]")).toContainText("Surface");
      const after = (await data()).meta;
      expect(after.dimensions.map((d: { name: string; missing: boolean }) => [d.name, d.missing])).toEqual([
        ["Crew", false],
        ["Surface", true],
      ]);
      // In the app: a banner, and the issue panel shows the renamed field's value and "Missing field — remap" for the deleted one.
      await win.goto(`${origin}/issues?issue=100`);
      await expect(win.locator("[data-missing-banner]")).toContainText("Surface", { timeout: 60_000 });
      const panel = win.getByRole("complementary", { name: "Issue #100" });
      await expect(panel.getByText("Crew", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(panel.getByText("Falcons")).toBeVisible();
      await expect(panel.locator("[data-missing-field]")).toContainText("Missing field — remap");

      // Reads only, all along.
      for (const r of github.requests) {
        expect(r.method === "GET" || (r.method === "POST" && r.path === "/graphql"), `${r.method} ${r.path}`).toBe(true);
        expect(r.query).not.toMatch(/\bmutation\b/);
      }
    } finally {
      await app.close();
    }
  });
});
