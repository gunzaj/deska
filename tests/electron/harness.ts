// The harness of the desktop smoke tests: a throwaway profile, a mock GitHub on
// 127.0.0.1 and the few UI steps every test needs. Nothing here talks to real
// GitHub; see smoke.spec.ts for the launch options each test chooses.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { _electron as electron, expect, type ElectronApplication, type Page } from "@playwright/test";
import { altFields } from "../../lib/demo/fixtures-alt";
import { fixtureSnapshot } from "../../lib/demo/fixtures";
import type { SnapshotField } from "../../lib/sync/types";

export const root = process.cwd();

// Obviously fake, and assembled so no token-shaped literal is committed.
export const TOKEN = ["github", "pat", "TEST", "FAKE", "SMOKE", "0".repeat(20)].join("_");
// Obviously fake; not token-shaped, so no literal trips the leak guard.
export const AI_TEST_KEY = "test-ai-key-" + "9".repeat(20);
// What the fake GitHub CLI prints (D15): an OAuth-shaped token, just as fake.
export const GH_TOKEN = ["gho", `TESTFAKESMOKE${"0".repeat(24)}`].join("_");

export function packagedApp(): string | null {
  if (process.env.DESKA_SMOKE_TARGET === "staged") return null;
  const release = path.join(root, "release");
  if (!existsSync(release)) return null;
  for (const dir of readdirSync(release)) {
    const exe = path.join(release, dir, "Deska.app", "Contents", "MacOS", "Deska");
    if (existsSync(exe)) return exe;
  }
  return null;
}

// --- a mock GitHub API --------------------------------------------------------

export type MockProject = { id: string; number: number; title: string; closed: boolean; fields: SnapshotField[] };
export type MockGitHub = {
  url: string;
  requests: { method: string; path: string; auth: string | null; query: string }[];
  projects: "ok" | "forbidden";
  /** The token may edit issues and the project (`viewerCan*`); a read-only token by default. */
  canWrite: boolean;
  /** The org's projects, fields included; a test renames or deletes fields here. */
  orgProjects: MockProject[];
  /** Per-request latency on the issue pages, so a first import's progress can be observed. */
  delayMs: number;
  /** `x-oauth-scopes` GitHub reports for the fake GitHub CLI's token (D15). */
  ghScopes: string;
  close(): Promise<void>;
};

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** More than one REST page of 100, so the first import really pages. */
export const ISSUE_COUNT = 120;
/** Also more than one page: the metadata import must follow `link`. */
export const LABEL_COUNT = 120;

export function mockIssue(number: number, state: "open" | "closed") {
  // A minute apart, so the checkpoint (`since`) moves forward page by page.
  const at = new Date(Date.UTC(2026, 9, 1) + (number - 100) * 60_000).toISOString();
  return {
    node_id: `I_${number}`,
    number,
    title: number === 102 ? "Bug: crash on start" : `Issue ${number}`,
    body: `Body of ${number}`,
    state,
    state_reason: null,
    user: { login: number % 2 ? "bob" : "alice", id: number % 2 ? 2 : 1, avatar_url: null },
    html_url: `https://github.com/acme/widgets/issues/${number}`,
    created_at: at,
    updated_at: at,
    closed_at: state === "closed" ? at : null,
    labels: [],
    assignees: number % 3 ? [] : [{ id: 1, login: "alice", avatar_url: null }],
    milestone: null,
  };
}

export async function mockGitHub(): Promise<MockGitHub> {
  const snapshot = fixtureSnapshot();
  const issues = [...Array.from({ length: ISSUE_COUNT }, (_, i) => mockIssue(100 + i, "open")), mockIssue(900, "closed"), mockIssue(901, "closed")];
  const mock = {
    requests: [] as MockGitHub["requests"],
    projects: "ok" as MockGitHub["projects"],
    canWrite: false,
    delayMs: 0,
    ghScopes: "gist, read:org, read:project, repo",
    orgProjects: [
      { id: "PVT_acme_widgets_roadmap", number: 7, title: "Widgets Roadmap", closed: false, fields: snapshot.fields },
      { id: "PVT_acme_ops_board", number: 3, title: "Ops Board", closed: false, fields: altFields() },
    ] as MockProject[],
  };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => void (async () => {
      const url = new URL(req.url ?? "/", "http://mock");
      const auth = req.headers.authorization ?? null;
      const gql = (JSON.parse(body || "{}") as { query?: string; variables?: Record<string, unknown> }) ?? {};
      mock.requests.push({ method: req.method ?? "", path: url.pathname, auth, query: String(gql.query ?? "") });
      const json = (status: number, data: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(data));
      };
      // Paging as GitHub does it: `page`/`per_page`, and a `link` header the
      // metadata reads follow. A list that fits on one page has no next link.
      const paged = <T,>(rows: T[]) => {
        const perPage = Number(url.searchParams.get("per_page") ?? "30");
        const page = Math.max(1, Number(url.searchParams.get("page") ?? "1"));
        const start = (page - 1) * perPage;
        const headers: Record<string, string> = {};
        if (start + perPage < rows.length) {
          const next = new URL(url.toString());
          next.searchParams.set("page", String(page + 1));
          headers.link = `<http://${req.headers.host}${next.pathname}${next.search}>; rel="next"`;
        }
        return json(200, rows.slice(start, start + perPage), headers);
      };
      // Octokit sends `bearer …` from GraphQL and `token …` from REST.
      const sent = auth?.replace(/^(bearer|token) /i, "");
      if (sent !== TOKEN && sent !== GH_TOKEN) return json(401, { message: "Bad credentials" });
      // The GitHub CLI's OAuth token: classic scopes, no expiry.
      if (sent === GH_TOKEN && req.method === "GET" && url.pathname === "/user") return json(200, { login: "alice", name: "Alice", avatar_url: null }, { "x-oauth-scopes": mock.ghScopes });
      if (req.method === "GET" && url.pathname === "/user") {
        return json(200, { login: "alice", name: "Alice", avatar_url: null }, { "github-authentication-token-expiration": "2027-03-01 00:00:00 UTC" });
      }
      if (req.method === "GET" && url.pathname === "/repos/acme/widgets") return json(200, { full_name: "acme/widgets", private: true });
      if (req.method === "GET" && url.pathname === "/repos/acme/widgets/issues") {
        if (mock.delayMs) await sleep(mock.delayMs);
        const state = url.searchParams.get("state") ?? "open";
        const since = url.searchParams.get("since");
        // `since` is inclusive on updated_at: it is what stops the import re-reading a page it wrote.
        const rows = issues.filter((i) => (state === "all" || i.state === state) && (!since || i.updated_at >= since));
        return paged(rows);
      }
      if (req.method === "GET" && url.pathname === "/repos/acme/widgets/labels") {
        return paged(Array.from({ length: LABEL_COUNT }, (_, i) => ({ id: 1000 + i, name: `label-${i}`, color: "blue", description: "" })));
      }
      if (req.method === "GET" && url.pathname === "/repos/acme/widgets/milestones") {
        return paged([{ number: 12, title: "Sprint 23", state: "open", due_on: null }]);
      }
      if (req.method === "GET" && url.pathname === "/repos/acme/widgets/assignees") {
        return paged([
          { id: 1, login: "alice", avatar_url: null },
          { id: 2, login: "bob", avatar_url: null },
        ]);
      }
      if (req.method === "POST" && url.pathname === "/graphql") {
        const query = String(gql.query ?? "");
        const forbidden = { data: { organization: null }, errors: [{ type: "FORBIDDEN", message: "Resource not accessible by personal access token" }] };
        if (query.includes("DeskaWriteCheck")) {
          // W0: the token's write permissions, detected with read-only
          // viewerCan fields. Nothing is writable unless a test says so.
          const can = mock.canWrite;
          return json(200, {
            data: {
              repository: { issues: { nodes: [{ viewerCanUpdate: can, viewerCanLabel: can, viewerCanAssign: can, viewerCanClose: can }] } },
              organization: { projectV2: { viewerCanUpdate: can } },
            },
          });
        }
        if (query.includes("DeskaOrgProjects")) {
          if (mock.projects === "forbidden") return json(200, forbidden);
          return json(200, { data: { organization: { projectsV2: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: mock.orgProjects.map(({ fields: _f, ...p }) => p) } } } });
        }
        if (query.includes("DeskaProjectFields")) {
          if (mock.projects === "forbidden") return json(200, forbidden);
          const p = mock.orgProjects.find((x) => x.number === Number(gql.variables?.number));
          if (!p) return json(200, { data: { organization: { projectV2: null } }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a ProjectV2" }] });
          const nodes = p.fields.map((f) => ({ id: f.id, name: f.name, dataType: f.dataType, ...(f.options ? { options: f.options } : {}), ...(f.iterations ? { configuration: { iterations: f.iterations, completedIterations: [] } } : {}) }));
          return json(200, { data: { organization: { projectV2: { id: p.id, number: p.number, title: p.title, fields: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } } });
        }
        // The sync's own reads (D5): the first import's metadata, native issue
        // types and parents, and the project items, in their paged shapes.
        if (query.includes("DeskaSyncFields")) {
          if (mock.projects === "forbidden") return json(200, forbidden);
          const p = mock.orgProjects.find((x) => x.number === Number(gql.variables?.num));
          if (!p) return json(200, { data: { organization: { projectV2: null } }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a ProjectV2" }] });
          const nodes = p.fields.map((f) => ({ id: f.id, name: f.name, dataType: f.dataType, ...(f.options ? { options: f.options } : {}), ...(f.iterations ? { configuration: { iterations: f.iterations, completedIterations: [] } } : {}) }));
          return json(200, { data: { organization: { projectV2: { id: p.id, fields: { nodes } } } } });
        }
        if (query.includes("DeskaSyncIssueTypes") || query.includes("DeskaIssueTypesCheck")) {
          return json(200, { data: { organization: { issueTypes: { totalCount: snapshot.issueTypes.length, nodes: snapshot.issueTypes } } } });
        }
        if (query.includes("DeskaIssueExtras")) {
          const ids = (gql.variables?.ids ?? []) as string[];
          const nodes = ids.map((id) => ({ id, issueType: { id: id === "I_102" ? "IT_acme_bug" : "IT_acme_task" }, parent: null }));
          return json(200, { data: { nodes } });
        }
        if (query.includes("DeskaSyncItems")) {
          const rows = [100, 101, 102].map((n, i) => ({
            id: `PVTI_${n}`,
            updatedAt: new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString(),
            content: { id: `I_${n}` },
            fieldValues: {
              nodes: [
                { optionId: i === 0 ? "a0000001" : "a0000002", field: { id: "PVTSSF_acme_status", name: "Status" } },
                { optionId: i === 0 ? "b0000003" : "b0000002", field: { id: "PVTSSF_acme_priority", name: "Priority" } },
                { iterationId: "e0000023", field: { id: "PVTIF_acme_release", name: "Release" } },
              ],
            },
          }));
          // The paged shape even though it fits one page: the import must finish
          // on `hasNextPage: false`, not on a count.
          const after = (gql.variables?.after as string | null) ?? null;
          return json(200, { data: { organization: { projectV2: { items: { totalCount: rows.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: after ? [] : rows } } } } });
        }
        if (query.includes("projectV2")) {
          if (mock.projects === "forbidden") return json(200, { data: { organization: { projectV2: null } }, errors: [{ type: "FORBIDDEN", message: "Resource not accessible by personal access token" }] });
          return json(200, { data: { organization: { projectV2: { id: "PVT_acme_widgets_roadmap" } } } });
        }
        return json(200, { data: { organization: { issueTypes: { totalCount: 3 } } } });
      }
      return json(404, { message: "Not Found" });
    })());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return Object.assign(mock, {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

// --- launching ----------------------------------------------------------------

export type Launched = { app: ElectronApplication; win: Page; origin: string; logs: () => string };

/**
 * `envTarget`: also set GITHUB_REPO / _ORG / _PROJECT_NUMBER (tests may; the
 * token check uses them until a project is chosen). Without it the app knows
 * only what onboarding step 2 stores (D4). `env`: more variables for this
 * launch (a test hook such as DESKA_TEST_CRASH_ANSWER).
 */
export async function launch(
  userData: string,
  github: MockGitHub,
  opts: { seed?: string; envTarget?: boolean; ghDir?: string; beforeWindow?: (app: ElectronApplication) => Promise<void>; env?: Record<string, string>; exe?: string } = {},
): Promise<Launched> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("DESKA_") && !k.startsWith("GITHUB_")) env[k] = v;
  Object.assign(env, {
    DESKA_USER_DATA_DIR: userData,
    DESKA_DEMO_SEED: opts.seed ?? "fixtures",
    DESKA_GITHUB_API_URL: github.url,
    // The PATH `gh` is looked up on (D15): the folder with a fake `gh`, or a
    // folder with nothing in it. Never the login shell's or a system folder,
    // so no test can reach a real GitHub CLI.
    DESKA_TEST_PATH: opts.ghDir ?? path.join(userData, "no-gh"),
    ...(opts.envTarget === false ? {} : { GITHUB_REPO: "acme/widgets", GITHUB_ORG: "acme", GITHUB_PROJECT_NUMBER: "7" }),
    ...opts.env,
  });
  const exe = opts.exe ?? packagedApp();
  const args = ["--use-mock-keychain"];
  const app = await electron.launch(exe ? { executablePath: exe, args, env } : { args: [root, ...args], env });
  let out = "";
  app.process().stdout?.on("data", (d) => (out += String(d)));
  app.process().stderr?.on("data", (d) => (out += String(d)));
  await opts.beforeWindow?.(app);
  const win = await app.firstWindow();
  await win.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//, { timeout: 120_000 });
  return { app, win, origin: new URL(win.url()).origin, logs: () => out };
}

/** Onboarding step 2 through the UI: repository, find projects, pick one; `beforeSave` may change the suggested mapping. */
export async function chooseProject(win: Page, origin: string, title: string, beforeSave?: () => Promise<void>) {
  await expect(win.getByRole("heading", { name: "Choose your project" })).toBeVisible({ timeout: 60_000 });
  await win.getByLabel("Repository", { exact: true }).fill("acme/widgets");
  await win.getByRole("button", { name: "Find Projects" }).click();
  await win.getByRole("radio", { name: new RegExp(`^${title}`) }).check();
  await expect(win.locator("[data-mapping-form]")).toBeVisible({ timeout: 30_000 });
  await beforeSave?.();
  await win.getByRole("button", { name: "Save and open Deska" }).click();
  await win.waitForURL(`${origin}/issues`, { timeout: 60_000 });
}

/** Onboarding through the UI: paste, connect, choose the project, continue to the issue list. */
export async function connect(win: Page, origin: string) {
  if (!new URL(win.url()).pathname.startsWith("/onboarding")) await win.goto(`${origin}/onboarding`);
  await expect(win.getByRole("heading", { name: "Connect GitHub" })).toBeVisible({ timeout: 60_000 });
  await win.getByLabel("Personal access token").fill(TOKEN);
  await win.getByRole("button", { name: "Connect" }).click();
  await expect(win.getByText("Connected as")).toContainText("@alice", { timeout: 30_000 });
  await win.getByRole("button", { name: "Continue" }).click();
  await chooseProject(win, origin, "Widgets Roadmap");
  await expect(win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
}

/** A fake `gh` in `dir`: logged in as alice with GH_TOKEN, or logged out. It logs how it was called. */
export function fakeGh(dir: string, state: "logged-in" | "logged-out") {
  mkdirSync(dir, { recursive: true });
  const log = `printf '%s\\n' "$*" >> "${dir}/calls.log"`;
  const body =
    state === "logged-in"
      ? `case "$1 $2" in\n  "auth token") echo "${GH_TOKEN}" ;;\n  "auth status") echo "  ✓ Logged in to github.com account alice (keyring)" ;;\n  *) exit 2 ;;\nesac`
      : `echo "no oauth token found for github.com" >&2\nexit 1`;
  writeFileSync(path.join(dir, "gh"), `#!/bin/sh\n${log}\n${body}\n`);
  chmodSync(path.join(dir, "gh"), 0o755);
}

/** A raw request from outside the app window, with full control of Host and Cookie. */
export function rawGet(origin: string, pathname: string, headers: Record<string, string>): Promise<number> {
  const u = new URL(origin);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: Number(u.port), path: pathname, method: "GET", headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

export const launchSecret = (app: ElectronApplication) =>
  app.evaluate(async ({ session }) => (await session.defaultSession.cookies.get({ name: "deska_launch" }))[0]?.value ?? "");

/** Files under `dir` whose bytes contain `needle`. */
export function filesContaining(dir: string, needle: string): string[] {
  const hits: string[] = [];
  const bytes = Buffer.from(needle);
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = path.join(d, e);
      const st = statSync(p, { throwIfNoEntry: false });
      if (!st) continue;
      if (st.isDirectory()) walk(p);
      else if (st.isFile() && st.size < 256 * 1024 * 1024 && readFileSync(p).includes(bytes)) hits.push(path.relative(dir, p));
    }
  };
  walk(dir);
  return hits;
}
