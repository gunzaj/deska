// D14: the About panel and the build's write switch stamp.
import { describe, expect, it } from "vitest";
import { aboutPanelOptions, parseBuildInfo, RELEASES_URL } from "@/desktop/about";

describe("parseBuildInfo", () => {
  it("is on only when the stamp says so", () => {
    expect(parseBuildInfo({ writes: "on" })).toEqual({ writes: "on" });
    expect(parseBuildInfo({ writes: "off" })).toEqual({ writes: "off" });
  });

  it("treats a missing or damaged stamp as off", () => {
    for (const raw of [null, undefined, "on", 1, {}, { writes: true }, { writes: "ON" }, []]) expect(parseBuildInfo(raw)).toEqual({ writes: "off" });
  });
});

describe("aboutPanelOptions", () => {
  it("names the app and its version, with no build number", () => {
    const o = aboutPanelOptions("1.0.0", { writes: "off" });
    expect(o.applicationName).toBe("Deska");
    expect(o.applicationVersion).toBe("1.0.0");
    expect(o.version).toBe("");
  });

  it("says whether the build can write to GitHub", () => {
    expect(aboutPanelOptions("1.0.0", { writes: "off" }).credits).toContain("read-only");
    expect(aboutPanelOptions("1.0.0", { writes: "on" }).credits).toContain("off until you turn them on");
  });

  it("links to the Releases page on github.com", () => {
    expect(new URL(RELEASES_URL).origin).toBe("https://github.com");
    expect(RELEASES_URL.endsWith("/releases")).toBe(true);
  });
});
