// SPEC §2.2: navigation stays on the app origin; https URLs (GitHub, the
// calendar meeting allowlist, and any other link in an issue body) open in the
// default browser; everything else is blocked. The window loads nothing from
// the network but the app and GitHub images.
import { describe, expect, it } from "vitest";
import { classifyUrl, historyStepOf, meetingUrl, opensExternally, requestAllowed } from "@/desktop/navigation";

const APP = "http://127.0.0.1:43123";

describe("classifyUrl", () => {
  it("keeps the app's own pages in the window", () => {
    expect(classifyUrl(`${APP}/issues?s=1`, APP)).toBe("app");
    expect(classifyUrl(`${APP}/`, APP)).toBe("app");
  });

  it("sends github.com links to the default browser", () => {
    expect(classifyUrl("https://github.com/acme/widgets/issues/101", APP)).toBe("external");
    expect(classifyUrl("https://github.com/", APP)).toBe("external");
  });

  it("sends meeting links on the calendar allowlist there too (CALENDAR-SPEC §6)", () => {
    for (const url of ["https://meet.google.com/abc-defg-hij", "https://teams.microsoft.com/l/meetup-join/x", "https://teams.live.com/meet/1", "https://zoom.us/j/1", "https://acme.zoom.us/j/1", "https://acme.webex.com/meet/alice"]) {
      expect(meetingUrl(url), url).toBe(true);
      expect(classifyUrl(url, APP), url).toBe("external");
    }
  });

  it("sends any other https link there too (a link in an issue body, say)", () => {
    for (const url of [
      "https://example.com/roadmap/1a2b3c",
      "https://docs.example.com/roadmap",
      "https://evil.example/?u=https://github.com/",
      "https://gist.github.com/alice/1",
      "https://github.com.evil.example/x",
      "https://meet.google.com.evil.example/abc",
      "https://sub.meet.google.com/abc",
      "https://meet.google.com:8443/abc",
      "https://notzoom.us/j/1",
    ]) {
      expect(classifyUrl(url, APP), url).toBe("external");
      expect(opensExternally(url, APP), url).toBe(true);
    }
  });

  it("blocks everything else", () => {
    // Credentials in a github.com URL (built, not written out as user:pw@host).
    const withCredentials = Object.assign(new URL("https://github.com/acme"), { username: "user", password: "pw" }).href;
    // Credentials on any other host are the same phishing trick.
    const docsWithCredentials = Object.assign(new URL("https://example.com/acme"), { username: "user", password: "pw" }).href;
    for (const url of [
      withCredentials,
      docsWithCredentials,
      "http://github.com/acme/widgets",
      "http://example.com/acme",
      "http://127.0.0.1:43124/",
      "http://localhost:43123/",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "mailto:alice@example.com",
      "not a url",
      // Meeting links are https only, on exactly these hosts (§6). Anything
      // else on a meeting-looking host is an ordinary external link, but http
      // is always blocked.
      "http://meet.google.com/abc",
    ]) {
      expect(classifyUrl(url, APP), url).toBe("blocked");
      expect(opensExternally(url, APP), url).toBe(false);
    }
  });
});

describe("requestAllowed", () => {
  it("allows the app origin and in-page schemes", () => {
    expect(requestAllowed(`${APP}/_next/static/chunks/app.js`, "script", APP)).toBe(true);
    expect(requestAllowed(`${APP}/api/data`, "xhr", APP)).toBe(true);
    expect(requestAllowed("data:image/png;base64,AAAA", "image", APP)).toBe(true);
    // The hot reload of `pnpm desktop:dev` is a WebSocket to the same server, and only that one.
    expect(requestAllowed(`${APP.replace("http:", "ws:")}/_next/webpack-hmr`, "webSocket", APP)).toBe(true);
    expect(requestAllowed("ws://127.0.0.1:9/_next/webpack-hmr", "webSocket", APP)).toBe(false);
    expect(requestAllowed("wss://evil.example/socket", "webSocket", APP)).toBe(false);
  });

  it("allows GitHub images only", () => {
    expect(requestAllowed("https://avatars.githubusercontent.com/u/1?v=4", "image", APP)).toBe(true);
    expect(requestAllowed("https://github.com/acme/widgets/assets/1/x.png", "image", APP)).toBe(true);
    expect(requestAllowed("https://avatars.githubusercontent.com/u/1", "script", APP)).toBe(false);
    expect(requestAllowed("https://api.github.com/user", "xhr", APP)).toBe(false);
    expect(requestAllowed("https://github.com/acme/widgets/assets/1/clip.mp4", "media", APP)).toBe(true);
    expect(requestAllowed("https://evil.example/clip.mp4", "media", APP)).toBe(false);
    expect(requestAllowed("https://evil.example/pixel.png", "image", APP)).toBe(false);
    expect(requestAllowed("https://fonts.example/font.woff2", "font", APP)).toBe(false);
  });
});

describe("historyStepOf", () => {
  it("maps a mouse's Back and Forward, however they arrive, to a step", () => {
    expect(historyStepOf("swipe", "left")).toBe(-1);
    expect(historyStepOf("swipe", "right")).toBe(1);
    expect(historyStepOf("swipe", "up")).toBeNull();
    expect(historyStepOf("app-command", "browser-backward")).toBe(-1);
    expect(historyStepOf("app-command", "browser-forward")).toBe(1);
    expect(historyStepOf("app-command", "media-play")).toBeNull();
  });
});
