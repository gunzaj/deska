// The reconcile marks an issue deleted when `fetchNodes` says GitHub has no
// such node, so only GitHub's NOT_FOUND may say that.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { githubTarget } from "@/lib/config";
import { EMPTY_FIELD_MAP } from "@/lib/sync/field-map";
import { GitHubSource } from "@/lib/sync/source-github";

const TOKEN = ["github", "pat", "TEST", "NODES", "0".repeat(24)].join("_");
let errors: { type?: string; path: (string | number)[]; message: string }[];

beforeEach(() => {
  process.env.DESKA_GITHUB_API_URL = "http://127.0.0.1:9";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ data: { nodes: [null, null] }, errors }), { status: 200, headers: { "content-type": "application/json" } })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.DESKA_GITHUB_API_URL;
});

describe("fetchNodes", () => {
  const source = () => new GitHubSource(TOKEN, undefined, EMPTY_FIELD_MAP, githubTarget());
  const gone = (i: number) => ({ type: "NOT_FOUND", path: ["nodes", i], message: "Could not resolve to a node with the global id" });

  it("NOT_FOUND nodes are gone", async () => {
    errors = [gone(0), gone(1)];
    expect([...(await source().fetchNodes(["I_a", "I_b"])).values()]).toEqual([null, null]);
  });

  it("a node GitHub failed to load is not gone, even next to one that is", async () => {
    errors = [gone(0), { path: ["nodes", 1], message: "Something went wrong while executing your query" }];
    await expect(source().fetchNodes(["I_a", "I_b"])).rejects.toThrow(/Something went wrong/);
  });
});
