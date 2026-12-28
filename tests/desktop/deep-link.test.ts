// DESIGN-PASS-2 §10: deska:// links. Each form routes, anything else is ignored, and no link can write.
import { describe, expect, it } from "vitest";
import { ADD_TEXT_MAX, LINK_MAX, LINK_PAGES, LINK_PROTOCOL, addText, linkInArgv, parseDeepLink } from "../../desktop/deep-link";
import { LINK_PAGES as PAGE_SIDE, addLink, issueLink, pageLink, taskLink, viewLink } from "@/lib/client/deska-link";
import { encodeState } from "@/lib/client/explorer";

const TASK = "0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e";

describe("each link form routes", () => {
  it.each([
    ["deska://issue/412", { kind: "issue", number: 412 }],
    [`deska://task/${TASK}`, { kind: "task", id: TASK }],
    ["deska://page/triage", { kind: "page", path: "/triage" }],
    ["deska://page/tasks/today", { kind: "page", path: "/tasks/today" }],
    ["deska://page/tasks/p/0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e", { kind: "page", path: "/tasks/p/0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e" }],
    ["deska://page/settings/github", { kind: "page", path: "/settings/github" }],
    ["deska://page/backlog?s=eyJmIjpbXX0", { kind: "page", path: "/backlog?s=eyJmIjpbXX0" }],
    ["deska://page/triage/", { kind: "page", path: "/triage" }],
    ["deska://view/v-m1abc-x9y8z7", { kind: "page", path: "/views/v-m1abc-x9y8z7" }],
    ["deska://add?text=Call%20the%20bank", { kind: "add", text: "Call the bank" }],
    ["deska://add?text=Buy+milk", { kind: "add", text: "Buy milk" }],
  ])("%s", (link, want) => {
    expect(parseDeepLink(link)).toEqual(want);
  });
});

describe("an unknown form is ignored", () => {
  it.each([
    // Not a Deska link at all.
    "https://github.com/acme/widgets/issues/412",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "deska:issue/412",
    "",
    "deska://",
    // A form that does not exist.
    "deska://delete/412",
    "deska://issue",
    "deska://Issue/412",
    "deska://api/tasks",
    "deska://page/api/tasks",
    "deska://page/onboarding",
    "deska://page/quick-add",
    "deska://page",
    // The right form with the wrong parts.
    "deska://issue/0",
    "deska://issue/-1",
    "deska://issue/41x",
    "deska://issue/412/close",
    "deska://issue/1234567890",
    "deska://issue/412?close=1",
    "deska://issue/412#x",
    "deska://task/412",
    `deska://task/${TASK.toUpperCase()}`,
    `deska://task/${TASK}/done`,
    `deska://task/${TASK}?done=1`,
    "deska://view/a/b",
    "deska://view/v%2F..%2F..",
    "deska://page/triage?issue=1",
    "deska://page/triage?s=a&s=b",
    "deska://page/triage?s=not%20state",
    "deska://page/a/b/c/d/e/f",
    "deska://page/tasks/..%2F..%2Fapi",
    "deska://page/tasks//today",
    "deska://page/tasks/p/a.b",
    "deska://user:pw@issue/412",
    "deska://issue:8080/412",
    // Quick Add takes text and nothing else.
    "deska://add",
    "deska://add?text=",
    "deska://add?text=%20%0A",
    "deska://add?text=a&project=b",
    "deska://add?title=a",
    "deska://add/now?text=a",
  ])("%s", (link) => {
    expect(parseDeepLink(link)).toBeNull();
  });

  it("so is anything that is not a string, or is too long", () => {
    for (const bad of [null, undefined, 412, {}, ["deska://issue/1"]]) expect(parseDeepLink(bad)).toBeNull();
    expect(parseDeepLink(`deska://add?text=${"a".repeat(LINK_MAX)}`)).toBeNull();
  });
});

describe("a link can never write", () => {
  it("every link is a place to show or text to type: the result has no verb in it", () => {
    const kinds = new Set(["issue", "task", "page", "add"]);
    for (const link of ["deska://issue/412", `deska://task/${TASK}`, "deska://page/triage", "deska://view/v-1", "deska://add?text=x"]) {
      const parsed = parseDeepLink(link)!;
      expect(kinds.has(parsed.kind)).toBe(true);
      expect(Object.keys(parsed).sort()).toEqual(["kind", parsed.kind === "issue" ? "number" : parsed.kind === "task" ? "id" : parsed.kind === "page" ? "path" : "text"].sort());
    }
  });

  it("a page link stays inside the app's pages: never the API, never another origin", () => {
    for (const page of LINK_PAGES) {
      const parsed = parseDeepLink(`deska://page/${page}`);
      expect(parsed).toEqual({ kind: "page", path: `/${page}` });
    }
    expect(LINK_PAGES).not.toContain("api");
  });

  it("add only carries one line of text, cut to what Quick Add takes", () => {
    expect(addText("  Call\nthe\tbank\u0000 now  ")).toBe("Call the bank now");
    expect(addText("x".repeat(ADD_TEXT_MAX + 50))).toHaveLength(ADD_TEXT_MAX);
    const long = parseDeepLink(`deska://add?text=${"y".repeat(ADD_TEXT_MAX + 50)}`);
    expect(long).toEqual({ kind: "add", text: "y".repeat(ADD_TEXT_MAX) });
    // Every text that fits the field fits the link, whatever its script, and an emoji on the edge is dropped whole: half of one can't be put in an address again.
    expect(parseDeepLink(`deska://add?text=${encodeURIComponent("日".repeat(ADD_TEXT_MAX))}`)).toEqual({ kind: "add", text: "日".repeat(ADD_TEXT_MAX) });
    expect(addText(`${"x".repeat(ADD_TEXT_MAX - 1)}🚀 launch`)).toBe("x".repeat(ADD_TEXT_MAX - 1));
    // Markup and a second "command" are just text for the field.
    expect(parseDeepLink(`deska://add?text=${encodeURIComponent('<img src=x onerror=alert(1)> p1 #urgent')}`)).toEqual({ kind: "add", text: "<img src=x onerror=alert(1)> p1 #urgent" });
  });
});

describe("the links the app writes", () => {
  it("are read back to the place they were copied from", () => {
    expect(parseDeepLink(issueLink(412))).toEqual({ kind: "issue", number: 412 });
    expect(parseDeepLink(taskLink(TASK))).toEqual({ kind: "task", id: TASK });
    expect(parseDeepLink(viewLink("v-m1abc-x9y8z7"))).toEqual({ kind: "page", path: "/views/v-m1abc-x9y8z7" });
    expect(parseDeepLink(addLink("Ring Zoë: 50% & more?"))).toEqual({ kind: "add", text: "Ring Zoë: 50% & more?" });
    const state = encodeState({ filters: [{ field: "text", op: "contains", value: "účet ✓" }], sort: [{ field: "updated", dir: "desc" }], layout: "table", columnWidths: { status: 220 } });
    for (const [pathname, search, path] of [
      ["/triage", "", "/triage"],
      ["/tasks/today", "?task=abc", "/tasks/today"],
      [`/tasks/p/${TASK}`, "", `/tasks/p/${TASK}`],
      ["/backlog", `?s=${state}&issue=7`, `/backlog?s=${state}`],
      ["/settings/github", "", "/settings/github"],
      ["/", "", "/home"],
    ] as const) {
      expect(parseDeepLink(pageLink(pathname, search)), pathname).toEqual({ kind: "page", path });
    }
  });

  it("an issue page and a saved view copy their own short form", () => {
    expect(pageLink("/issues/412")).toBe("deska://issue/412");
    expect(pageLink("/views/v-1")).toBe("deska://view/v-1");
    expect(pageLink("/issues")).toBe("deska://page/issues");
  });

  it("a place with nothing to come back to has no link", () => {
    for (const path of ["/onboarding", "/importing", "/quick-add", "/views/new", "/issues/abc", "/tasks/p/a.b", "/a/b/c/d/e/f"]) expect(pageLink(path), path).toBeNull();
    // State that is not state is left out, not passed on.
    expect(pageLink("/backlog", "?s=has%20space")).toBe("deska://page/backlog");
  });

  it("both sides list the same pages", () => {
    expect([...PAGE_SIDE]).toEqual([...LINK_PAGES]);
  });
});

describe("the scheme", () => {
  it("is declared for the bundle's Info.plist", () => {
    expect(LINK_PROTOCOL).toEqual({ name: "Deska Link", schemes: ["deska"] });
  });

  it("a second launch hands the link over in its arguments", () => {
    expect(linkInArgv(["/Applications/Deska.app/Contents/MacOS/Deska", "--flag", "deska://issue/412"])).toBe("deska://issue/412");
    expect(linkInArgv(["Deska", "https://example.com", 3, null])).toBeNull();
  });
});
