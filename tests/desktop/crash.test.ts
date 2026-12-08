// DESIGN-PASS-2 §7.6: "Deska stopped unexpectedly".
import { describe, expect, it } from "vitest";
import { crashLogLine, crashSheet, isCrash, QUIT, RESTART } from "../../desktop/crash";

describe("the crash sheet", () => {
  it("says what happened in plain words and offers Restart and Quit", () => {
    for (const what of ["server", "window"] as const) {
      const s = crashSheet(what);
      expect(s.message).toBe("Deska stopped unexpectedly");
      expect(s.buttons).toEqual(["Restart Deska", "Quit"]);
      expect(s.buttons![RESTART]).toBe("Restart Deska");
      expect(s.buttons![QUIT]).toBe("Quit");
      // ↩ restarts, Esc quits.
      expect(s.defaultId).toBe(RESTART);
      expect(s.cancelId).toBe(QUIT);
      expect(s.detail).toContain("Your data is saved");
      // The exit code is for the log, not for the person.
      expect(`${s.message} ${s.detail}`).not.toMatch(/exit code|\d/);
    }
  });

  it("the log line keeps the detail", () => {
    expect(crashLogLine("server", { code: 137 })).toBe("the local server stopped unexpectedly (exit code 137)");
    expect(crashLogLine("server", { code: null })).toContain("exit code unknown");
    expect(crashLogLine("window", { reason: "crashed", code: 11 })).toBe("the window's page stopped (crashed, exit code 11)");
    expect(crashLogLine("window", {})).toBe("the window's page stopped (unknown)");
  });

  it("a page closed on purpose is not a crash", () => {
    expect(isCrash("clean-exit")).toBe(false);
    for (const reason of ["crashed", "killed", "oom", "abnormal-exit", "launch-failed"]) expect(isCrash(reason), reason).toBe(true);
  });
});
