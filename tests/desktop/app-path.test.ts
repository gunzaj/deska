import { describe, expect, it } from "vitest";
import { appPath } from "../../desktop/app-path";

describe("appPath", () => {
  it("accepts a page of the app, Settings included (its old URLs open the dialog)", () => {
    for (const ok of ["/", "/issues", "/issues/12?x=1#c", "/tasks/today", "/settings", "/settings/data"]) expect(appPath(ok), ok).toBe(ok);
  });

  it("refuses anything that is not a page of the app", () => {
    for (const bad of [undefined, null, 5, "", "issues", "//evil.example/issues", "https://evil.example/", "/api/data", "/quick-add", `/${"a".repeat(2100)}`]) expect(appPath(bad), String(bad)).toBeNull();
  });
});
