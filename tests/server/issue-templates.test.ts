// The repository's issue templates for the New Issue form (SPEC §4.8).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchIssueTemplates, resetIssueTemplates } from "@/lib/server/issue-templates";

const TOKEN = ["github", "pat", "TEST", "TPL", "0".repeat(24)].join("_");
let calls = 0;
const answer = (body: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls++;
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );

beforeEach(() => {
  process.env.DESKA_GITHUB_API_URL = "http://127.0.0.1:9";
  calls = 0;
  resetIssueTemplates();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.DESKA_GITHUB_API_URL;
});

describe("fetchIssueTemplates", () => {
  it("returns the ones with text, with their labels and Type by ID, and asks GitHub once", async () => {
    answer({
      data: {
        repository: {
          issueTemplates: [
            { name: "Bug", about: " Something broke ", title: "Bug: ", body: "## Steps\r\n1.\r\n", type: { id: "IT_acme_bug" }, labels: { nodes: [{ id: "LA_1" }, null] } },
            { name: "Form", about: null, title: null, body: null, type: null, labels: null },
          ],
        },
      },
    });
    const want = [{ name: "Bug", about: "Something broke", title: "Bug: ", body: "## Steps\n1.", labelIds: ["LA_1"], typeId: "IT_acme_bug" }];
    expect(await fetchIssueTemplates(TOKEN, "acme/widgets")).toEqual(want);
    expect(await fetchIssueTemplates(TOKEN, "acme/widgets")).toEqual(want);
    expect(calls).toBe(1);
  });

  it("a repository without templates, or one the token can't see, has none", async () => {
    answer({ data: { repository: { issueTemplates: null } } });
    expect(await fetchIssueTemplates(TOKEN, "acme/widgets")).toEqual([]);
    answer({ data: { repository: null } });
    expect(await fetchIssueTemplates(TOKEN, "acme/other")).toEqual([]);
  });
});
