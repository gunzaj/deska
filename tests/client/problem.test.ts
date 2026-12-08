// Errors say what happened and what to do (DESIGN-PASS-2 §9, "Words").
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { problemText, requestProblem } from "@/lib/client/problem";

describe("problem text", () => {
  it("never shows a status code: each failure is a sentence and a next step", () => {
    for (const status of [400, 401, 403, 404, 409, 413, 422, 429, 500, 502, 503]) {
      const text = requestProblem(status);
      expect(text, String(status)).not.toMatch(/\d{3}/);
      expect(text, String(status)).toMatch(/\. (Try again|Reload|Wait|Check|Shorten)/);
    }
    expect(requestProblem(429)).toContain("rate limit");
    expect(requestProblem(401)).toContain("Settings");
  });

  it("turns the browser's words for no answer into ours", () => {
    for (const raw of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "fetch failed"]) {
      expect(problemText(new TypeError(raw)), raw).toBe("Couldn't reach Deska's local server. Check that Deska is running, then try again.");
    }
  });

  it("keeps a message the server wrote for a person, and has words for anything else", () => {
    expect(problemText(new Error("The project has no Status field."))).toBe("The project has no Status field.");
    expect(problemText("Not now.")).toBe("Not now.");
    expect(problemText(new Error(""))).toBe("That did not work. Try again.");
    expect(problemText(null)).toBe("That did not work. Try again.");
    expect(problemText({ code: 7 })).toBe("That did not work. Try again.");
  });

  it("no component shows a raw error or a bare status", () => {
    const raw: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const file = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(file);
        else if (/\.tsx?$/.test(e.name)) {
          const text = readFileSync(path.join(process.cwd(), file), "utf8");
          if (/instanceof Error \? \w+\.message : String\(|Request failed \(\$\{/.test(text)) raw.push(file);
        }
      }
    };
    walk("components");
    walk("app");
    expect(raw).toEqual([]);
  });
});
