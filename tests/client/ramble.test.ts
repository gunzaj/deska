// Ramble's dialog: why a recording did not start, and what a recording does to typed text.
import { describe, expect, it } from "vitest";
import { microphoneProblem, withRecording } from "@/lib/client/ramble";

describe("microphoneProblem", () => {
  it("sends the user to System Settings only when access was refused", () => {
    expect(microphoneProblem(new DOMException("no", "NotAllowedError"))).toContain("Microphone access was denied");
    for (const e of [new DOMException("no", "NotFoundError"), new DOMException("no", "NotReadableError"), new TypeError("no mediaDevices")]) expect(microphoneProblem(e)).not.toContain("denied");
  });

  it("says when there is no microphone", () => {
    expect(microphoneProblem(new DOMException("no", "NotFoundError"))).toContain("No microphone was found");
  });
});

describe("withRecording", () => {
  it("keeps what the user typed, before the recording", () => {
    expect(withRecording("Buy milk\n", "", "Call the dentist")).toBe("Buy milk\nCall the dentist");
    expect(withRecording("Call the dentist on Friday", "Call the dentist", "Buy milk")).toBe("Call the dentist on Friday\nBuy milk");
  });

  it("replaces an earlier recording nobody edited", () => {
    expect(withRecording("", "", "Buy milk")).toBe("Buy milk");
    expect(withRecording("Call the dentist", "Call the dentist", "Buy milk")).toBe("Buy milk");
  });
});
