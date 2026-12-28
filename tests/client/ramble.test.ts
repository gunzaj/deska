// Ramble's dialog: why a recording did not start.
import { describe, expect, it } from "vitest";
import { microphoneProblem } from "@/lib/client/ramble";

describe("microphoneProblem", () => {
  it("sends the user to System Settings only when access was refused", () => {
    expect(microphoneProblem(new DOMException("no", "NotAllowedError"))).toContain("Microphone access was denied");
    for (const e of [new DOMException("no", "NotFoundError"), new DOMException("no", "NotReadableError"), new TypeError("no mediaDevices")]) expect(microphoneProblem(e)).not.toContain("denied");
  });

  it("says when there is no microphone", () => {
    expect(microphoneProblem(new DOMException("no", "NotFoundError"))).toContain("No microphone was found");
  });
});
