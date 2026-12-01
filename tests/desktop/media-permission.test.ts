// Item 13: the microphone is the one media permission the desktop app grants;
// a request for audio and video must not get the camera too.
import { describe, expect, it } from "vitest";
import { installPermissions, permissionAllowed } from "../../desktop/permissions";

describe("desktop media permission", () => {
  it("allows an audio-only request and nothing else", () => {
    expect(permissionAllowed("media", ["audio"])).toBe(true);
    expect(permissionAllowed("media", ["audio", "video"])).toBe(false);
    expect(permissionAllowed("media", ["video"])).toBe(false);
    expect(permissionAllowed("media", [])).toBe(false);
    expect(permissionAllowed("media")).toBe(false);
  });

  it("allows notifications and the sanitized clipboard, and nothing else", () => {
    expect(permissionAllowed("notifications")).toBe(true);
    expect(permissionAllowed("clipboard-sanitized-write")).toBe(true);
    for (const p of ["camera", "geolocation", "clipboard-read", "openExternal", "display-capture"]) expect(permissionAllowed(p)).toBe(false);
  });

  it("installs both handlers, and the check handler applies the same rule", () => {
    const installed: Record<string, (...args: unknown[]) => unknown> = {};
    const fake = {
      setPermissionRequestHandler: (fn: unknown) => (installed.request = fn as never),
      setPermissionCheckHandler: (fn: unknown) => (installed.check = fn as never),
    };
    installPermissions(fake as never);
    expect(installed.request).toBeTypeOf("function");
    expect(installed.check).toBeTypeOf("function");

    const answer = (kind: "request" | "check", permission: string, types?: unknown) => {
      let result: unknown;
      const details = kind === "request" ? { mediaTypes: types } : { mediaType: types };
      const returned = installed[kind]!({}, permission, (v: unknown) => (result = v), details);
      return kind === "request" ? result : returned;
    };
    expect(answer("request", "media", ["audio"])).toBe(true);
    expect(answer("request", "media", ["audio", "video"])).toBe(false);
    expect(answer("check", "media", "audio")).toBe(true);
    expect(answer("check", "media", "video")).toBe(false);
    expect(answer("check", "notifications")).toBe(true);
    expect(answer("check", "geolocation")).toBe(false);
  });
});
